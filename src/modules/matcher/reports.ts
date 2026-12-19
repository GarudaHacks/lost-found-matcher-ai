import { and, desc, eq, ne } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { embedAttributeText } from "../ai";
import { db, itemImages, itemReports } from "../db";
import type { ItemImage, ItemReport } from "../db/schema";
import {
    hashText,
    upsertImagePoints,
    upsertTextOnlyReportPoint,
} from "../qdrant";
import type { QdrantPointPayload } from "../qdrant";
import { uploadReportImage } from "../r2";
import { embedTextSiglip2, processUploadedImage } from "../vision";

export interface CreateReportImageInput {
    buffer: Buffer;
    role?: "OVERVIEW" | "DETAIL" | "AUTO";
}

export interface CreateReportInput {
    reportType: "LOST" | "FOUND";
    title: string;
    userDescription?: string | null;
    category?: string | null;
    locationText?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    eventOccurredAt?: Date | null;
    reporterContactRef?: string | null;
    images: CreateReportImageInput[];
}

export interface IngestedReportResult {
    report: ItemReport;
    images: ItemImage[];
    inMemoryCleanBuffers: Map<string, Buffer>;
    inMemoryVectors: Array<{
        imageId: string;
        dinov2Vector: number[];
        siglip2Vector: number[];
    }>;
    textSiglipVector: number[] | null;
    attributeVector: number[] | null;
}

/**
 * creating the report record for both lost and found. 
 * 1. runs the local stuff to embed, and process the available data
 * 2. upload the webp img to r2
 * 3. store the data into postgre and upsert to qdreant
 */
export async function createReportRecord(
    input: CreateReportInput
): Promise<IngestedReportResult> {
    const cleanTitle = input.title.trim();
    const cleanDescription = input.userDescription?.trim() || null;

    if (!cleanTitle) {
        throw new Error("Report title is required");
    }
    if (input.images.length === 0 && !cleanDescription) {
        throw new Error("Report must include at least 1 image or a non-empty userDescription");
    }

    const reportId = randomUUID();
    const isTextOnly = input.images.length === 0;
    const reportedAtTs = Math.floor((input.eventOccurredAt ?? new Date()).getTime() / 1000);
    const geoPoint =
        typeof input.latitude === "number" && typeof input.longitude === "number"
            ? { lat: input.latitude, lon: input.longitude }
            : null;

    const inMemoryCleanBuffers = new Map<string, Buffer>();
    const inMemoryVectors: IngestedReportResult["inMemoryVectors"] = [];
    let textSiglipVector: number[] | null = null;
    let attributeVector: number[] | null = null;

    const preparedImages: Array<{
        id: string;
        sortOrder: number;
        role: "OVERVIEW" | "DETAIL" | "AUTO";
        r2Key: string;
        mimeType: string;
        dhash: string;
        width: number;
        height: number;
        dinov2Vector: number[];
        siglip2Vector: number[];
    }> = [];

    if (!isTextOnly) {
        for (let i = 0; i < input.images.length; i++) {
            const imgInput = input.images[i]!;
            const imageId = randomUUID();
            const processed = await processUploadedImage(imgInput.buffer);
            const r2Key = await uploadReportImage(
                reportId,
                imageId,
                processed.cleanBuffer,
                processed.mimeType
            );

            inMemoryCleanBuffers.set(imageId, processed.cleanBuffer);
            inMemoryVectors.push({
                imageId,
                dinov2Vector: processed.dinov2Vector,
                siglip2Vector: processed.siglip2Vector,
            });

            preparedImages.push({
                id: imageId,
                sortOrder: i,
                role: imgInput.role ?? "AUTO",
                r2Key,
                mimeType: processed.mimeType,
                dhash: processed.dhash,
                width: processed.width,
                height: processed.height,
                dinov2Vector: processed.dinov2Vector,
                siglip2Vector: processed.siglip2Vector,
            });
        }
    } else {
        const combinedText = [cleanTitle, cleanDescription].filter(Boolean).join(". ");
        textSiglipVector = await embedTextSiglip2(combinedText);
        attributeVector = await embedAttributeText({
            text: combinedText,
            reportId,
        });
    }

    const contentHash = hashText(
        JSON.stringify({
            title: cleanTitle,
            description: cleanDescription ?? "",
            dhashes: preparedImages.map((img) => img.dhash).sort(),
        })
    );

    const { report, images } = await db.transaction(async (tx) => {
        const [insertedReport] = await tx
            .insert(itemReports)
            .values({
                id: reportId,
                reportType: input.reportType,
                status: "ACTIVE",
                processingStatus: isTextOnly ? "ENRICHED" : "PENDING_ENRICHMENT",
                isEligibleForWideHit: true,
                qdrantSynced: false,
                r2Cleaned: isTextOnly,
                isTextOnly,
                title: cleanTitle,
                userDescription: cleanDescription,
                category: input.category?.trim() || null,
                locationText: input.locationText?.trim() || null,
                latitude: input.latitude ?? null,
                longitude: input.longitude ?? null,
                eventOccurredAt: input.eventOccurredAt ?? null,
                reporterContactRef: input.reporterContactRef?.trim() || null,
                contentHash,
            })
            .returning();

        let insertedImages: ItemImage[] = [];
        if (preparedImages.length > 0) {
            insertedImages = await tx
                .insert(itemImages)
                .values(
                    preparedImages.map((img) => ({
                        id: img.id,
                        reportId,
                        sortOrder: img.sortOrder,
                        role: img.role,
                        r2Key: img.r2Key,
                        mimeType: img.mimeType,
                        dhash: img.dhash,
                        width: img.width,
                        height: img.height,
                        localEmbeddedAt: new Date(),
                    }))
                )
                .returning();
        }

        return { report: insertedReport!, images: insertedImages };
    });

    const basePayload: Omit<QdrantPointPayload, "image_id" | "role"> = {
        report_id: reportId,
        report_type: input.reportType,
        is_eligible_for_wide_hit: true,
        is_text_only: isTextOnly,
        category: input.category?.trim() || null,
        reported_at_ts: reportedAtTs,
        location: geoPoint,
    };

    if (!isTextOnly) {
        await upsertImagePoints(
            preparedImages.map((img) => ({
                id: img.id,
                dinov2Vector: img.dinov2Vector,
                siglip2Vector: img.siglip2Vector,
                payload: {
                    ...basePayload,
                    image_id: img.id,
                    role: img.role,
                },
            }))
        );
    } else if (textSiglipVector) {
        await upsertTextOnlyReportPoint({
            reportId,
            siglip2TextVector: textSiglipVector,
            attributeVector: attributeVector ?? undefined,
            payload: {
                ...basePayload,
                image_id: null,
            },
        });
    }

    const [syncedReport] = await db
        .update(itemReports)
        .set({ qdrantSynced: true, updatedAt: new Date() })
        .where(eq(itemReports.id, reportId))
        .returning();

    return {
        report: syncedReport ?? report,
        images,
        inMemoryCleanBuffers,
        inMemoryVectors,
        textSiglipVector,
        attributeVector,
    };
}

export async function listReports(filters: {
    reportType?: "LOST" | "FOUND";
    status?: "ACTIVE" | "MATCH_FLAGGED" | "CLAIMED" | "EXPIRED";
    includeClaimed?: boolean;
    limit?: number;
    offset?: number;
}) {
    const conditions = [];

    if (filters.reportType) {
        conditions.push(eq(itemReports.reportType, filters.reportType));
    }
    if (filters.status) {
        conditions.push(eq(itemReports.status, filters.status));
    } else if (!filters.includeClaimed) {
        conditions.push(ne(itemReports.status, "CLAIMED"));
    }

    const rows = await db
        .select()
        .from(itemReports)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(itemReports.createdAt))
        .limit(Math.min(100, filters.limit ?? 25))
        .offset(filters.offset ?? 0);

    return rows;
}

export async function getReportWithImages(reportId: string) {
    const [report] = await db
        .select()
        .from(itemReports)
        .where(eq(itemReports.id, reportId))
        .limit(1);

    if (!report) return null;

    const images = await db
        .select()
        .from(itemImages)
        .where(eq(itemImages.reportId, reportId))
        .orderBy(itemImages.sortOrder);

    return { report, images };
}

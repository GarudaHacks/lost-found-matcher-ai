import { and, desc, eq, inArray, ne, or } from "drizzle-orm";
import { runForensicJudge, screenCandidatePair } from "../ai";
import type { ImageInputItem } from "../ai";
import { db, itemImages, itemReports, matchCandidates } from "../db";
import type { ItemImage, ItemReport } from "../db/schema";
import {
    COLLECTION_NAME,
    DENSE_VECTOR_NAME,
    SIGLIP2_VECTOR_NAME,
    hashText,
    qdrant,
    queryChainedMultiImage,
} from "../qdrant";
import type { ChainedCandidateMatch, ChainedImageQueryInput } from "../qdrant";
import { downloadReportImage } from "../r2";
import { embedTextSiglip2 } from "../vision";

const MAX_STAGE3_CANDIDATES = 8;
const MAX_STAGE4_SURVIVORS = 3;
const PHOTO_MIN_SCORE = 0.45;
const TEXT_MIN_SCORE = 0.22;
export const MAX_FLEX_JUDGE_ATTEMPTS = 20;

export interface MatchPipelineOptions {
    triggeredBy: "DIRECT_HIT" | "CRON_WIDE_HIT";
    waitForJudge?: boolean;
    forceStandard?: boolean;
    inMemoryBuffers?: Map<string, Buffer>;
    inMemoryVectors?: Array<{
        imageId: string;
        dinov2Vector: number[];
        siglip2Vector: number[];
    }>;
    textSiglipVector?: number[] | null;
    attributeVector?: number[] | null;
}

async function loadOrderedReportImages(
    report: ItemReport,
    images: ItemImage[],
    prioritizedImageIds: string[],
    bufferCache: Map<string, Buffer>
): Promise<ImageInputItem[]> {
    if (report.isTextOnly || images.length === 0) return [];

    const activeImages = images.filter((img) => img.r2Key && !img.r2DeletedAt);
    if (activeImages.length === 0) return [];

    // order based on the best angle first
    const prioritySet = new Set(prioritizedImageIds);
    const ordered = [
        ...activeImages.filter((img) => prioritySet.has(img.id)),
        ...activeImages.filter((img) => !prioritySet.has(img.id)),
    ].slice(0, 3);

    const items: ImageInputItem[] = [];
    for (const img of ordered) {
        let buf = bufferCache.get(img.id);
        if (!buf && img.r2Key) {
            buf = await downloadReportImage(img.r2Key);
            bufferCache.set(img.id, buf);
        }
        if (buf) {
            items.push({
                buffer: buf,
                mimeType: img.mimeType,
                role: img.role,
                label: prioritySet.has(img.id) ? "matched-angle" : `angle-${img.sortOrder + 1}`,
            });
        }
    }

    return items;
}

export async function processPendingJudgeMatch(
    matchId: string,
    bufferCache = new Map<string, Buffer>(),
    serviceTierOverride?: "flex" | "standard"
): Promise<void> {
    const [match] = await db
        .select()
        .from(matchCandidates)
        .where(eq(matchCandidates.id, matchId))
        .limit(1);

    if (!match) return;
    if (match.reviewStatus === "CLAIMED" || match.reviewStatus === "SUPERSEDED") return;

    const reports = await db
        .select()
        .from(itemReports)
        .where(inArray(itemReports.id, [match.lostReportId, match.foundReportId]));

    const lostReport = reports.find((r) => r.id === match.lostReportId);
    const foundReport = reports.find((r) => r.id === match.foundReportId);

    if (
        !lostReport ||
        !foundReport ||
        !lostReport.isEligibleForWideHit ||
        !foundReport.isEligibleForWideHit ||
        lostReport.status === "CLAIMED" ||
        foundReport.status === "CLAIMED"
    ) {
        await db
            .update(matchCandidates)
            .set({ reviewStatus: "SUPERSEDED", updatedAt: new Date() })
            .where(eq(matchCandidates.id, matchId));
        return;
    }

    const allImages = await db
        .select()
        .from(itemImages)
        .where(inArray(itemImages.reportId, [lostReport.id, foundReport.id]))
        .orderBy(itemImages.sortOrder);

    const lostPriorities = match.bestImagePairs
        .map((p) => p.lost_image_id)
        .filter((id): id is string => Boolean(id));
    const foundPriorities = match.bestImagePairs
        .map((p) => p.found_image_id)
        .filter((id): id is string => Boolean(id));

    const [lostImgs, foundImgs] = await Promise.all([
        loadOrderedReportImages(
            lostReport,
            allImages.filter((i) => i.reportId === lostReport.id),
            lostPriorities,
            bufferCache
        ),
        loadOrderedReportImages(
            foundReport,
            allImages.filter((i) => i.reportId === foundReport.id),
            foundPriorities,
            bufferCache
        ),
    ]);

    try {
        const analysis = await runForensicJudge({
            matchId: match.id,
            serviceTier: serviceTierOverride,
            lostReport: {
                id: lostReport.id,
                title: lostReport.title,
                userDescription: lostReport.userDescription,
                locationText: lostReport.locationText,
                extractedAttributes: lostReport.extractedAttributes,
                images: lostImgs,
            },
            foundReport: {
                id: foundReport.id,
                title: foundReport.title,
                userDescription: foundReport.userDescription,
                locationText: foundReport.locationText,
                extractedAttributes: foundReport.extractedAttributes,
                images: foundImgs,
            },
        });

        const shouldFlag =
            analysis.verdict === "CONFIRMED_HIGH" || analysis.verdict === "LIKELY_MATCH";
        const nextReviewStatus = shouldFlag
            ? "FLAGGED"
            : analysis.verdict === "REJECTED"
                ? "REJECTED"
                : "PENDING";

        const now = new Date();
        await db
            .update(matchCandidates)
            .set({
                stage4JudgeVerdict: analysis.verdict,
                stage4Confidence: analysis.confidence,
                stage4Analysis: analysis,
                reviewStatus: nextReviewStatus,
                judgeAttempts: match.judgeAttempts + 1,
                lastJudgeError: null,
                updatedAt: now,
            })
            .where(eq(matchCandidates.id, match.id));

        if (shouldFlag) {
            await db
                .update(itemReports)
                .set({ status: "MATCH_FLAGGED", updatedAt: now })
                .where(
                    and(
                        inArray(itemReports.id, [lostReport.id, foundReport.id]),
                        eq(itemReports.status, "ACTIVE")
                    )
                );
        }
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`ERR | Judigng failed for reportMatchId=${match.id}:`, msg);
        await db
            .update(matchCandidates)
            .set({
                judgeAttempts: match.judgeAttempts + 1,
                lastJudgeError: msg,
                updatedAt: new Date(),
            })
            .where(eq(matchCandidates.id, match.id));
    }
}

/**
 * to run the matching pipeline for a report
 * 1. qdrant multi image local search
 * 2. pair cache check
 * 3. run a decision model
 * 4. gemini-4 hydrogen to conduct deeper analysis
*/
export async function runMatchForReport(
    reportId: string,
    opts: MatchPipelineOptions
) {
    const [sourceReport] = await db
        .select()
        .from(itemReports)
        .where(eq(itemReports.id, reportId))
        .limit(1);

    if (!sourceReport) {
        throw new Error(`Report not found: ${reportId}`);
    }
    if (!sourceReport.isEligibleForWideHit || sourceReport.status === "CLAIMED") {
        return { reportId, evaluated: 0, flagged: 0, matches: [] };
    }

    const sourceImages = await db
        .select()
        .from(itemImages)
        .where(eq(itemImages.reportId, reportId))
        .orderBy(itemImages.sortOrder);

    const bufferCache = new Map<string, Buffer>(opts.inMemoryBuffers ?? []);

    // query vector comes from the attribute and siglip embeddings~
    let queryImages: ChainedImageQueryInput[] = [];
    let textSiglipVector = opts.textSiglipVector ?? null;
    let attributeVector = opts.attributeVector ?? null;

    if (!sourceReport.isTextOnly && sourceImages.length > 0) {
        if (opts.inMemoryVectors && opts.inMemoryVectors.length > 0) {
            queryImages = opts.inMemoryVectors;
        } else {
            const retrieved = await qdrant.retrieve(COLLECTION_NAME, {
                ids: sourceImages.map((img) => img.id),
                with_vector: true,
                with_payload: false,
            });
            for (const pt of retrieved) {
                const vecs = (pt.vector ?? {}) as Record<string, number[]>;
                if (vecs[DENSE_VECTOR_NAME] && vecs[SIGLIP2_VECTOR_NAME]) {
                    queryImages.push({
                        imageId: String(pt.id),
                        dinov2Vector: vecs[DENSE_VECTOR_NAME]!,
                        siglip2Vector: vecs[SIGLIP2_VECTOR_NAME]!,
                    });
                }
                if (!attributeVector && vecs["attribute_text"]) {
                    attributeVector = vecs["attribute_text"]!;
                }
            }
        }
    } else {
        if (!textSiglipVector) {
            const retrieved = await qdrant.retrieve(COLLECTION_NAME, {
                ids: [reportId],
                with_vector: true,
                with_payload: false,
            });
            const vecs = (retrieved[0]?.vector ?? {}) as Record<string, number[]>;
            textSiglipVector = vecs[SIGLIP2_VECTOR_NAME] ?? null;
            attributeVector = vecs["attribute_text"] ?? null;
        }
        if (!textSiglipVector) {
            const text = [sourceReport.title, sourceReport.userDescription].filter(Boolean).join(". ");
            if (text) textSiglipVector = await embedTextSiglip2(text);
        }
    }

    const oppositeType = sourceReport.reportType === "LOST" ? "FOUND" : "LOST";

    const rawCandidates: ChainedCandidateMatch[] = await queryChainedMultiImage({
        reportId: sourceReport.id,
        oppositeType,
        queryImages,
        textSiglipVector,
        attributeVector,
        latitude: sourceReport.latitude,
        longitude: sourceReport.longitude,
        groupLimit: 15,
    });

    if (rawCandidates.length === 0) {
        await db
            .update(itemReports)
            .set({ lastSweptAt: new Date() })
            .where(eq(itemReports.id, reportId));
        return { reportId, evaluated: 0, flagged: 0, matches: [] };
    }

    const candidateIds = rawCandidates.map((c) => c.candidateReportId);
    const candidateRows = await db
        .select()
        .from(itemReports)
        .where(
            and(
                inArray(itemReports.id, candidateIds),
                eq(itemReports.isEligibleForWideHit, true),
                ne(itemReports.status, "CLAIMED")
            )
        );
    const candidateMap = new Map(candidateRows.map((r) => [r.id, r]));

    // filter by combined score >= threshold and cap the candidate
    const gatedCandidates = rawCandidates
        .filter((c) => {
            const candReport = candidateMap.get(c.candidateReportId);
            if (!candReport) return false;
            const hasTextOnly = sourceReport.isTextOnly || candReport.isTextOnly;
            const threshold = hasTextOnly ? TEXT_MIN_SCORE : PHOTO_MIN_SCORE;
            return c.combinedScore >= threshold;
        })
        .slice(0, MAX_STAGE3_CANDIDATES);

    if (gatedCandidates.length === 0) {
        await db
            .update(itemReports)
            .set({ lastSweptAt: new Date() })
            .where(eq(itemReports.id, reportId));
        return { reportId, evaluated: 0, flagged: 0, matches: [] };
    }

    const allCandidateImages = await db
        .select()
        .from(itemImages)
        .where(inArray(itemImages.reportId, gatedCandidates.map((c) => c.candidateReportId)))
        .orderBy(itemImages.sortOrder);

    const candidateImageMap = new Map<string, ItemImage[]>();
    for (const img of allCandidateImages) {
        const arr = candidateImageMap.get(img.reportId) ?? [];
        arr.push(img);
        candidateImageMap.set(img.reportId, arr);
    }

    const pendingJudgeIds: Array<{ matchId: string; priorityScore: number }> = [];
    let evaluatedCount = 0;

    for (const cand of gatedCandidates) {
        const candReport = candidateMap.get(cand.candidateReportId)!;
        const lostReport = sourceReport.reportType === "LOST" ? sourceReport : candReport;
        const foundReport = sourceReport.reportType === "FOUND" ? sourceReport : candReport;

        const lostImages = lostReport.id === sourceReport.id
            ? sourceImages
            : (candidateImageMap.get(lostReport.id) ?? []);
        const foundImages = foundReport.id === sourceReport.id
            ? sourceImages
            : (candidateImageMap.get(foundReport.id) ?? []);

        const pairContentHash = hashText(`${lostReport.contentHash}::${foundReport.contentHash}`);

        const [existingMatch] = await db
            .select()
            .from(matchCandidates)
            .where(
                and(
                    eq(matchCandidates.lostReportId, lostReport.id),
                    eq(matchCandidates.foundReportId, foundReport.id)
                )
            )
            .limit(1);

        if (
            existingMatch &&
            existingMatch.pairContentHash === pairContentHash
        ) {
            if (
                existingMatch.stage4JudgeVerdict === "PENDING_JUDGE" &&
                opts.triggeredBy === "DIRECT_HIT" &&
                existingMatch.judgeAttempts < MAX_FLEX_JUDGE_ATTEMPTS
            ) {
                const s3 = existingMatch.stage3DecisionScores;
                const rankScore = s3
                    ? s3.same_physical_instance.noul * 0.6 + (s3.match_rubric.score / 4) * 0.4
                    : cand.combinedScore;
                pendingJudgeIds.push({ matchId: existingMatch.id, priorityScore: rankScore });
            }
            continue;
        }

        const bestImagePairs = cand.bestPairs.map((p) => ({
            lost_image_id: sourceReport.reportType === "LOST" ? p.queryImageId : p.candidateImageId,
            found_image_id: sourceReport.reportType === "FOUND" ? p.queryImageId : p.candidateImageId,
            dinov2_sim: p.dinov2Sim,
            siglip2_sim: p.siglip2Sim,
            combined_sim: p.combinedSim,
        }));

        const lostPriorityIds = bestImagePairs
            .map((p) => p.lost_image_id)
            .filter((id): id is string => Boolean(id));
        const foundPriorityIds = bestImagePairs
            .map((p) => p.found_image_id)
            .filter((id): id is string => Boolean(id));

        const [lostInputs, foundInputs] = await Promise.all([
            loadOrderedReportImages(lostReport, lostImages, lostPriorityIds, bufferCache),
            loadOrderedReportImages(foundReport, foundImages, foundPriorityIds, bufferCache),
        ]);

        // gemini-decision-2 to screen the candidate pair
        const stage3 = await screenCandidatePair({
            matchId: existingMatch?.id,
            lostReport: {
                id: lostReport.id,
                title: lostReport.title,
                userDescription: lostReport.userDescription,
                extractedAttributes: lostReport.extractedAttributes,
                images: lostInputs,
            },
            foundReport: {
                id: foundReport.id,
                title: foundReport.title,
                userDescription: foundReport.userDescription,
                extractedAttributes: foundReport.extractedAttributes,
                images: foundInputs,
            },
        });

        evaluatedCount++;
        const now = new Date();
        const nextVerdict = stage3.shouldEscalateToJudge ? "PENDING_JUDGE" : "SKIPPED";
        const nextReview = stage3.shouldEscalateToJudge ? "PENDING" : "REJECTED";

        const [savedMatch] = await db
            .insert(matchCandidates)
            .values({
                lostReportId: lostReport.id,
                foundReportId: foundReport.id,
                pairContentHash,
                bestImagePairs,
                stage1VisualScore: cand.combinedScore,
                stage3DecisionScores: stage3.scores,
                stage4JudgeVerdict: nextVerdict,
                reviewStatus: nextReview,
                triggeredBy: opts.triggeredBy,
                updatedAt: now,
            })
            .onConflictDoUpdate({
                target: [matchCandidates.lostReportId, matchCandidates.foundReportId],
                set: {
                    pairContentHash,
                    bestImagePairs,
                    stage1VisualScore: cand.combinedScore,
                    stage3DecisionScores: stage3.scores,
                    stage4JudgeVerdict: nextVerdict,
                    reviewStatus: nextReview,
                    triggeredBy: opts.triggeredBy,
                    updatedAt: now,
                },
            })
            .returning();

        if (stage3.shouldEscalateToJudge && savedMatch) {
            const rankScore =
                stage3.scores.same_physical_instance.noul * 0.6 +
                (stage3.scores.match_rubric.score / 4) * 0.4;
            pendingJudgeIds.push({ matchId: savedMatch.id, priorityScore: rankScore });
        }
    }

    const topJudgeTargets = pendingJudgeIds
        .sort((a, b) => b.priorityScore - a.priorityScore)
        .slice(0, MAX_STAGE4_SURVIVORS);

    const skippedExtras = pendingJudgeIds.slice(MAX_STAGE4_SURVIVORS).map((x) => x.matchId);
    if (skippedExtras.length > 0) {
        await db
            .update(matchCandidates)
            .set({ stage4JudgeVerdict: "SKIPPED", updatedAt: new Date() })
            .where(inArray(matchCandidates.id, skippedExtras));
    }

    if (topJudgeTargets.length > 0) {
        const tierOverride = opts.forceStandard ? "standard" : "flex";
        const runJudges = async () => {
            for (const target of topJudgeTargets) {
                await processPendingJudgeMatch(target.matchId, bufferCache, tierOverride);
            }
        };

        if (opts.waitForJudge) {
            await runJudges();
        } else {
            void runJudges().catch((err) =>
                console.error("ERR | batch judging err", err)
            );
        }
    }

    await db
        .update(itemReports)
        .set({ lastSweptAt: new Date() })
        .where(eq(itemReports.id, reportId));

    const currentMatches = await listMatchesForReport(reportId);
    const flaggedCount = currentMatches.filter((m) => m.reviewStatus === "FLAGGED").length;

    return {
        reportId,
        evaluated: evaluatedCount,
        queuedForJudge: topJudgeTargets.length,
        flagged: flaggedCount,
        matches: currentMatches,
    };
}

export async function listMatchesForReport(reportId: string, includeClosed = false) {
    const conditions = [
        or(
            eq(matchCandidates.lostReportId, reportId),
            eq(matchCandidates.foundReportId, reportId)
        ),
    ];

    if (!includeClosed) {
        conditions.push(
            ne(matchCandidates.reviewStatus, "CLAIMED"),
            ne(matchCandidates.reviewStatus, "SUPERSEDED")
        );
    }

    return await db
        .select()
        .from(matchCandidates)
        .where(and(...conditions))
        .orderBy(desc(matchCandidates.stage4Confidence), desc(matchCandidates.stage1VisualScore));
}

export async function listMatches(filters: {
    reviewStatus?: "PENDING" | "FLAGGED" | "APPROVED" | "REJECTED" | "CLAIMED" | "SUPERSEDED";
    verdict?: "PENDING_JUDGE" | "CONFIRMED_HIGH" | "LIKELY_MATCH" | "NEEDS_HUMAN_REVIEW" | "REJECTED" | "SKIPPED";
    includeClosed?: boolean;
    limit?: number;
    offset?: number;
}) {
    const conditions = [];

    if (filters.reviewStatus) {
        conditions.push(eq(matchCandidates.reviewStatus, filters.reviewStatus));
    } else if (!filters.includeClosed) {
        conditions.push(
            ne(matchCandidates.reviewStatus, "CLAIMED"),
            ne(matchCandidates.reviewStatus, "SUPERSEDED")
        );
    }

    if (filters.verdict) {
        conditions.push(eq(matchCandidates.stage4JudgeVerdict, filters.verdict));
    }

    return await db
        .select()
        .from(matchCandidates)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(matchCandidates.updatedAt))
        .limit(Math.min(100, filters.limit ?? 25))
        .offset(filters.offset ?? 0);
}

export async function getMatchById(matchId: string) {
    const [match] = await db
        .select()
        .from(matchCandidates)
        .where(eq(matchCandidates.id, matchId))
        .limit(1);
    return match ?? null;
}

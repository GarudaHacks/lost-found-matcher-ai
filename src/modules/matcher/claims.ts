import { and, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { db, itemImages, itemReports, matchCandidates } from "../db";
import { deleteReportsFromQdrant } from "../qdrant";
import { deleteReportImages } from "../r2";

export async function cleanupReportResources(
    reportIds: string[],
    options: { deleteQdrant?: boolean; deleteR2?: boolean } = {}
): Promise<{
    qdrantDeleted: boolean;
    r2DeletedCount: number;
    r2FailedKeys: string[];
}> {
    const uniqueIds = Array.from(new Set(reportIds.filter(Boolean)));
    if (uniqueIds.length === 0) {
        return { qdrantDeleted: true, r2DeletedCount: 0, r2FailedKeys: [] };
    }

    const shouldDeleteQdrant = options.deleteQdrant ?? true;
    const shouldDeleteR2 = options.deleteR2 ?? true;

    let qdrantDeleted = true;
    if (shouldDeleteQdrant) {
        try {
            await deleteReportsFromQdrant(uniqueIds);
            await db
                .update(itemReports)
                .set({ qdrantSynced: true, updatedAt: new Date() })
                .where(inArray(itemReports.id, uniqueIds));
        } catch (err) {
            qdrantDeleted = false;
            console.error("ERR | qdrant cleanup fail, cron retry incoming >.< ", err);
        }
    }

    let r2DeletedCount = 0;
    let r2FailedKeys: string[] = [];

    if (shouldDeleteR2) {
        const pendingImages = await db
            .select()
            .from(itemImages)
            .where(
                and(
                    inArray(itemImages.reportId, uniqueIds),
                    isNull(itemImages.r2DeletedAt)
                )
            );

        const keysToDelete = pendingImages
            .map((img) => img.r2Key)
            .filter((k): k is string => Boolean(k));

        if (keysToDelete.length > 0) {
            const r2Res = await deleteReportImages(keysToDelete);
            r2DeletedCount = r2Res.deletedKeys.length;
            r2FailedKeys = r2Res.failedKeys;

            if (r2Res.deletedKeys.length > 0) {
                await db
                    .update(itemImages)
                    .set({ r2DeletedAt: new Date() })
                    .where(inArray(itemImages.r2Key, r2Res.deletedKeys));
            }
        }

        if (r2FailedKeys.length === 0) {
            await db
                .update(itemReports)
                .set({ r2Cleaned: true, updatedAt: new Date() })
                .where(inArray(itemReports.id, uniqueIds));
        }
    }

    return { qdrantDeleted, r2DeletedCount, r2FailedKeys };
}

/**
 * claim a report and cascades its related lost and found from the matching system. 
 * then it also invalidates the eligibility for a wide hit. 
 * when claim via a matchId or linkedLostReportId, it will also claim the other lost/found from the pair.
 */
export async function claimReport(input: {
    reportId: string;
    matchId?: string;
    linkedLostReportId?: string;
    matchReviewStatus?: "CLAIMED" | "APPROVED";
}) {
    const result = await db.transaction(async (tx) => {
        const [target] = await tx
            .select()
            .from(itemReports)
            .where(eq(itemReports.id, input.reportId))
            .limit(1);

        if (!target) {
            return null;
        }

        const affectedIds = new Set<string>([target.id]);
        let resolvedMatchId = input.matchId ?? null;

        if (input.matchId) {
            const [match] = await tx
                .select()
                .from(matchCandidates)
                .where(eq(matchCandidates.id, input.matchId))
                .limit(1);

            if (match) {
                if (match.lostReportId !== target.id && match.foundReportId !== target.id) {
                    throw new Error("match_id does not belong to the specified report");
                }
                affectedIds.add(match.lostReportId);
                affectedIds.add(match.foundReportId);
            }
        }

        if (input.linkedLostReportId) {
            affectedIds.add(input.linkedLostReportId);
        }

        const idsArray = Array.from(affectedIds);
        const now = new Date();

        const otherId = idsArray.find((id) => id !== target.id) ?? null;

        await tx
            .update(itemReports)
            .set({
                status: "CLAIMED",
                isEligibleForWideHit: false,
                qdrantSynced: false,
                r2Cleaned: false,
                claimedAt: now,
                updatedAt: now,
            })
            .where(inArray(itemReports.id, idsArray));

        if (otherId) {
            await tx
                .update(itemReports)
                .set({ claimedLinkedReportId: otherId })
                .where(eq(itemReports.id, target.id));
            await tx
                .update(itemReports)
                .set({ claimedLinkedReportId: target.id })
                .where(eq(itemReports.id, otherId));
        }

        if (resolvedMatchId) {
            await tx
                .update(matchCandidates)
                .set({
                    reviewStatus: input.matchReviewStatus ?? "CLAIMED",
                    updatedAt: now,
                })
                .where(eq(matchCandidates.id, resolvedMatchId));

            await tx
                .update(matchCandidates)
                .set({
                    reviewStatus: "SUPERSEDED",
                    updatedAt: now,
                })
                .where(
                    and(
                        ne(matchCandidates.id, resolvedMatchId),
                        or(
                            inArray(matchCandidates.lostReportId, idsArray),
                            inArray(matchCandidates.foundReportId, idsArray)
                        )
                    )
                );
        } else {
            await tx
                .update(matchCandidates)
                .set({
                    reviewStatus: "SUPERSEDED",
                    updatedAt: now,
                })
                .where(
                    or(
                        inArray(matchCandidates.lostReportId, idsArray),
                        inArray(matchCandidates.foundReportId, idsArray)
                    )
                );
        }

        return {
            claimedReportIds: idsArray,
            primaryReportId: target.id,
            linkedReportId: otherId,
            matchId: resolvedMatchId,
        };
    });

    if (!result) return null;

    const cleanup = await cleanupReportResources(result.claimedReportIds, {
        deleteQdrant: true,
        deleteR2: true,
    });

    console.log(`CLAIMED | Report was claimed successfully [${result.claimedReportIds.join(", ")}] -> Qdrant deleted=${cleanup.qdrantDeleted}, R2 deleted=${cleanup.r2DeletedCount}`)

    return {
        ...result,
        cleanup,
    };
}

export async function reviewMatchCandidate(input: {
    matchId: string;
    decision: "APPROVED" | "CLAIMED" | "REJECTED";
}) {
    const [match] = await db
        .select()
        .from(matchCandidates)
        .where(eq(matchCandidates.id, input.matchId))
        .limit(1);

    if (!match) return null;

    if (input.decision === "APPROVED" || input.decision === "CLAIMED") {
        return await claimReport({
            reportId: match.foundReportId,
            matchId: match.id,
            linkedLostReportId: match.lostReportId,
            matchReviewStatus: input.decision,
        });
    }

    const now = new Date();
    const [updatedMatch] = await db
        .update(matchCandidates)
        .set({
            reviewStatus: "REJECTED",
            updatedAt: now,
        })
        .where(eq(matchCandidates.id, match.id))
        .returning();

    for (const rid of [match.lostReportId, match.foundReportId]) {
        const otherFlagged = await db
            .select({ id: matchCandidates.id })
            .from(matchCandidates)
            .where(
                and(
                    or(
                        eq(matchCandidates.lostReportId, rid),
                        eq(matchCandidates.foundReportId, rid)
                    ),
                    eq(matchCandidates.reviewStatus, "FLAGGED")
                )
            )
            .limit(1);

        if (otherFlagged.length === 0) {
            await db
                .update(itemReports)
                .set({ status: "ACTIVE", updatedAt: now })
                .where(
                    and(
                        eq(itemReports.id, rid),
                        eq(itemReports.status, "MATCH_FLAGGED")
                    )
                );
        }
    }

    return {
        match: updatedMatch,
        claimedReportIds: [] as string[],
    };
}

import { and, eq, inArray, isNull, lt, ne, or } from "drizzle-orm";
import { embedAttributeText, extractReportAttributes } from "../ai";
import { aiBatchJobs, db, itemImages, itemReports, matchCandidates } from "../db";
import { pingQdrantKeepAlive, updateReportEnrichmentInQdrant } from "../qdrant";
import { downloadReportImage } from "../r2";
import { cleanupReportResources } from "./claims";
import { MAX_FLEX_JUDGE_ATTEMPTS, processPendingJudgeMatch, runMatchForReport } from "./pipeline";

/**
 * cron 1 (~15 mins batch, with count limits on each runs)
 * 1. it adds data and embedding to the ones with image, because waiting for the 'flex' inference to finish first. (yea, im a cheapskate on this, solid savings though)
 * 2. check for pending judgement, if any. 
 * 3. cross-sweeping for the enriched but not yet claimed data.
 * 4. cleanups on the r2 n qdrant.
 */
export async function runBatchPipelineCron(): Promise<{
    enriched: number;
    judged: number;
    swept: number;
    reconciled: number;
}> {
    console.log("⏱️ | CRON_15M_PIPELINE: Batch Enrichment, Judging Queue, Sweep & Cleanup is starting nya nya >.<");
    const [jobRecord] = await db
        .insert(aiBatchJobs)
        .values({
            jobType: "CRON_15M_PIPELINE",
            status: "RUNNING",
        })
        .returning();

    let enriched = 0;
    let judged = 0;
    let swept = 0;
    let reconciled = 0;

    try {
        const toEnrich = await db
            .select()
            .from(itemReports)
            .where(
                and(
                    eq(itemReports.processingStatus, "PENDING_ENRICHMENT"),
                    eq(itemReports.isEligibleForWideHit, true),
                    ne(itemReports.status, "CLAIMED")
                )
            )
            .limit(15);

        for (const report of toEnrich) {
            try {
                const imgs = await db
                    .select()
                    .from(itemImages)
                    .where(eq(itemImages.reportId, report.id))
                    .orderBy(itemImages.sortOrder);

                const activeImgs = imgs.filter((i) => i.r2Key && !i.r2DeletedAt).slice(0, 4);
                const imgInputs = await Promise.all(
                    activeImgs.map(async (img) => ({
                        buffer: await downloadReportImage(img.r2Key!),
                        mimeType: img.mimeType,
                        role: img.role,
                    }))
                );

                const extracted = await extractReportAttributes({
                    reportId: report.id,
                    reportType: report.reportType,
                    title: report.title,
                    userDescription: report.userDescription,
                    images: imgInputs,
                });

                const attributeVector = await embedAttributeText({
                    text: [
                        extracted.canonical_search_text,
                        report.userDescription?.trim() || "",
                    ]
                        .filter(Boolean)
                        .join(". "),
                    reportId: report.id,
                });

                const pointIds = report.isTextOnly
                    ? [report.id]
                    : imgs.map((i) => i.id);

                await updateReportEnrichmentInQdrant({
                    pointIds,
                    attributeVector,
                    category: extracted.category || report.category,
                });

                await db
                    .update(itemReports)
                    .set({
                        extractedAttributes: extracted,
                        category: extracted.category || report.category,
                        processingStatus: "ENRICHED",
                        updatedAt: new Date(),
                    })
                    .where(eq(itemReports.id, report.id));

                enriched++;
            } catch (err) {
                console.error(`ERR | Batch Enrichment failed for ${report.id}`, err);
            }
        }

        const pendingJudges = await db
            .select()
            .from(matchCandidates)
            .where(
                and(
                    eq(matchCandidates.stage4JudgeVerdict, "PENDING_JUDGE"),
                    lt(matchCandidates.judgeAttempts, MAX_FLEX_JUDGE_ATTEMPTS),
                    ne(matchCandidates.reviewStatus, "CLAIMED"),
                    ne(matchCandidates.reviewStatus, "SUPERSEDED")
                )
            )
            .limit(10);

        for (const match of pendingJudges) {
            await processPendingJudgeMatch(match.id);
            judged++;
        }

        const toSweep = await db
            .select()
            .from(itemReports)
            .where(
                and(
                    eq(itemReports.isEligibleForWideHit, true),
                    ne(itemReports.status, "CLAIMED"),
                    or(
                        isNull(itemReports.lastSweptAt),
                        lt(itemReports.lastSweptAt, itemReports.updatedAt)
                    )
                )
            )
            .limit(10);

        for (const report of toSweep) {
            try {
                await runMatchForReport(report.id, {
                    triggeredBy: "CRON_WIDE_HIT",
                    waitForJudge: true,
                });
                swept++;
            } catch (err) {
                console.error(`ERR | Sweep failed for ${report.id}`, err);
            }
        }

        const dirtyReports = await db
            .select()
            .from(itemReports)
            .where(
                or(
                    and(
                        eq(itemReports.isEligibleForWideHit, false),
                        eq(itemReports.qdrantSynced, false)
                    ),
                    and(
                        inArray(itemReports.status, ["CLAIMED", "EXPIRED"]),
                        eq(itemReports.r2Cleaned, false)
                    )
                )
            )
            .limit(25);

        if (dirtyReports.length > 0) {
            const qdrantIds = dirtyReports
                .filter((r) => !r.isEligibleForWideHit && !r.qdrantSynced)
                .map((r) => r.id);
            const r2Ids = dirtyReports
                .filter((r) => (r.status === "CLAIMED" || r.status === "EXPIRED") && !r.r2Cleaned)
                .map((r) => r.id);

            if (qdrantIds.length > 0) {
                await cleanupReportResources(qdrantIds, { deleteQdrant: true, deleteR2: false });
            }
            if (r2Ids.length > 0) {
                await cleanupReportResources(r2Ids, { deleteQdrant: false, deleteR2: true });
            }
            reconciled = dirtyReports.length;
        }

        if (jobRecord) {
            await db
                .update(aiBatchJobs)
                .set({
                    status: "COMPLETED",
                    itemCount: enriched + judged + swept + reconciled,
                    details: { enriched, judged, swept, reconciled },
                    completedAt: new Date(),
                })
                .where(eq(aiBatchJobs.id, jobRecord.id));
        }

        console.log(`✅ | CRON_15M_PIPELINE: enriched=${enriched}, judged=${judged}, swept=${swept}, reconciled=${reconciled} is completed nya nya >.< `)
        return { enriched, judged, swept, reconciled };
    } catch (err) {
        if (jobRecord) {
            await db
                .update(aiBatchJobs)
                .set({
                    status: "FAILED",
                    details: { error: err instanceof Error ? err.message : String(err) },
                    completedAt: new Date(),
                })
                .where(eq(aiBatchJobs.id, jobRecord.id));
        }
        throw err;
    }
}

export async function runQdrantKeepAliveCron(): Promise<void> {
    const res = await pingQdrantKeepAlive();
    if (res.ok) {
        console.log(`✅ | KEEPALIVE | Daily Qdrant keepalive OK (points=${res.pointsCount}, status=${res.status})`);
    } else {
        console.error(`❌ | KEEPALIVE | Daily Qdrant keepalive FAILED: ${res.error}`);
    }
}

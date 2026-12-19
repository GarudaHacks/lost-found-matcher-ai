import Elysia, { t } from "elysia";
import { identityMacro } from "../middleware";
import {
    ClaimReportBodySchema,
    CreateReportBodySchema,
    ListReportsQuerySchema,
    ReportIdParamsSchema,
    TriggerMatchQuerySchema,
} from "../models/reports_schema";
import {
    claimReport,
    createReportRecord,
    getReportWithImages,
    listMatchesForReport,
    listReports,
    runMatchForReport,
} from "../modules/matcher";

export const reportsRoutes = new Elysia({ prefix: "/reports" }).use(identityMacro);

reportsRoutes.get("/", async ({ query, status }) => {
    const rows = await listReports({
        reportType: query.report_type,
        status: query.status,
        includeClaimed: query.include_claimed === "true",
        limit: query.limit ? Number(query.limit) : undefined,
        offset: query.offset ? Number(query.offset) : undefined,
    });
    return status(200, {
        count: rows.length,
        reports: rows,
    });
}, {
    auth: true,
    query: ListReportsQuerySchema,
    detail: {
        tags: ["Reports"],
        description: "Get list of reports (excludes CLAIMED by default).",
    },
});

reportsRoutes.get("/:id", async ({ params, status }) => {
    const data = await getReportWithImages(params.id);
    if (!data) {
        return status(404, { message: "Report not found" });
    }
    return status(200, data);
}, {
    auth: true,
    params: ReportIdParamsSchema,
    detail: {
        tags: ["Reports"],
        description: "Get a single report and its image datas.",
    },
});

reportsRoutes.post("/", async ({ body, status }) => {
    const rawFiles = Array.isArray(body.images)
        ? body.images
        : body.images
            ? [body.images]
            : [];

    let parsedRoles: Array<"OVERVIEW" | "DETAIL" | "AUTO"> = [];
    if (Array.isArray(body.image_roles)) {
        parsedRoles = body.image_roles;
    } else if (typeof body.image_roles === "string") {
        try {
            const arr = JSON.parse(body.image_roles);
            if (Array.isArray(arr)) parsedRoles = arr;
        } catch {
        }
    }

    const images = await Promise.all(
        rawFiles.map(async (file, idx) => ({
            buffer: Buffer.from(await file.arrayBuffer()),
            role: parsedRoles[idx] ?? "AUTO",
        }))
    );

    if (images.length === 0 && !body.user_description?.trim()) {
        return status(400, {
            message: "Provide at least 1 image or a non-empty userDescription",
        });
    }

    const lat = body.latitude !== undefined && body.latitude !== "" ? Number(body.latitude) : null;
    const lon = body.longitude !== undefined && body.longitude !== "" ? Number(body.longitude) : null;
    const occurredAt = body.event_occurred_at ? new Date(body.event_occurred_at) : null;

    const ingested = await createReportRecord({
        reportType: body.report_type,
        title: body.title,
        userDescription: body.user_description ?? null,
        category: body.category ?? null,
        locationText: body.location_text ?? null,
        latitude: Number.isFinite(lat) ? lat : null,
        longitude: Number.isFinite(lon) ? lon : null,
        eventOccurredAt: occurredAt && !Number.isNaN(occurredAt.getTime()) ? occurredAt : null,
        reporterContactRef: body.reporter_contact_ref ?? null,
        images,
    });

    const shouldRunMatch =
        body.run_match === undefined
            ? true
            : body.run_match === true || body.run_match === "true";

    const waitForJudge =
        body.wait_for_judge === true || body.wait_for_judge === "true";

    const forceStandard =
        body.force === true || body.force === "true";

    let matchResult = null;
    if (shouldRunMatch) {
        matchResult = await runMatchForReport(ingested.report.id, {
            triggeredBy: "DIRECT_HIT",
            waitForJudge,
            forceStandard,
            inMemoryBuffers: ingested.inMemoryCleanBuffers,
            inMemoryVectors: ingested.inMemoryVectors,
            textSiglipVector: ingested.textSiglipVector,
            attributeVector: ingested.attributeVector,
        });
    }

    return status(201, {
        report: ingested.report,
        images: ingested.images,
        match_summary: matchResult,
    });
}, {
    auth: true,
    body: CreateReportBodySchema,
    detail: {
        tags: ["Reports"],
        description: "Submit a LOST or FOUND report.",
    },
});

reportsRoutes.post("/:id/match", async ({ params, query, status }) => {
    const existing = await getReportWithImages(params.id);
    if (!existing) {
        return status(404, { message: "Report not found" });
    }
    if (existing.report.status === "CLAIMED" || !existing.report.isEligibleForWideHit) {
        return status(409, { message: "Report is claimed or not eligible for matching" });
    }

    const result = await runMatchForReport(params.id, {
        triggeredBy: "DIRECT_HIT",
        waitForJudge: query.sync === "true",
        forceStandard: query.force === "true",
    });

    return status(200, result);
}, {
    auth: true,
    params: ReportIdParamsSchema,
    query: TriggerMatchQuerySchema,
    detail: {
        tags: ["Reports"],
        description: "Trigger an immediate multi-stage match check for a report.",
    },
});

reportsRoutes.get("/:id/matches", async ({ params, status }) => {
    const existing = await getReportWithImages(params.id);
    if (!existing) {
        return status(404, { message: "Report not found" });
    }
    const matches = await listMatchesForReport(params.id);
    return status(200, {
        report_id: params.id,
        count: matches.length,
        matches,
    });
}, {
    auth: true,
    params: ReportIdParamsSchema,
    detail: {
        tags: ["Reports"],
        description: "List active/flagged match candidates for a specific report.",
    },
});

reportsRoutes.post("/:id/claim", async ({ params, body, status }) => {
    try {
        const res = await claimReport({
            reportId: params.id,
            matchId: body?.match_id,
            linkedLostReportId: body?.linked_lost_report_id,
        });
        if (!res) {
            return status(404, { message: "Report not found" });
        }
        return status(200, res);
    } catch (err) {
        return status(400, {
            message: err instanceof Error ? err.message : "Failed to claim report",
        });
    }
}, {
    auth: true,
    params: ReportIdParamsSchema,
    body: t.Optional(ClaimReportBodySchema),
    detail: {
        tags: ["Reports"],
        description: "Mark a report as CLAIMED.",
    },
});

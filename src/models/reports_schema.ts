import { t } from "elysia";

export const ListReportsQuerySchema = t.Object({
    report_type: t.Optional(t.Union([t.Literal("LOST"), t.Literal("FOUND")])),
    status: t.Optional(
        t.Union([
            t.Literal("ACTIVE"),
            t.Literal("MATCH_FLAGGED"),
            t.Literal("CLAIMED"),
            t.Literal("EXPIRED"),
        ])
    ),
    include_claimed: t.Optional(t.String()),
    limit: t.Optional(t.String()),
    offset: t.Optional(t.String()),
});

export const ReportIdParamsSchema = t.Object({
    id: t.String({ format: "uuid" }),
});

export const CreateReportBodySchema = t.Object({
    report_type: t.Union([t.Literal("LOST"), t.Literal("FOUND")]),
    title: t.String({ minLength: 1, maxLength: 200 }),
    user_description: t.Optional(t.String({ maxLength: 4000 })),
    category: t.Optional(t.String({ maxLength: 100 })),
    location_text: t.Optional(t.String({ maxLength: 300 })),
    latitude: t.Optional(t.Union([t.Number(), t.String()])),
    longitude: t.Optional(t.Union([t.Number(), t.String()])),
    event_occurred_at: t.Optional(t.String()),
    reporter_contact_ref: t.Optional(t.String({ maxLength: 200 })),
    image_roles: t.Optional(
        t.Union([
            t.String(),
            t.Array(t.Union([t.Literal("OVERVIEW"), t.Literal("DETAIL"), t.Literal("AUTO")])),
        ])
    ),
    run_match: t.Optional(t.Union([t.Boolean(), t.String()])),
    wait_for_judge: t.Optional(t.Union([t.Boolean(), t.String()])),
    force: t.Optional(t.Union([t.Boolean(), t.String()])),
    images: t.Optional(t.Files()),
});

export const TriggerMatchQuerySchema = t.Object({
    sync: t.Optional(t.String()),
    force: t.Optional(t.String()),
});

export const ClaimReportBodySchema = t.Object({
    match_id: t.Optional(t.String({ format: "uuid" })),
    linked_lost_report_id: t.Optional(t.String({ format: "uuid" })),
});

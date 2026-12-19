import { t } from "elysia";

export const ListMatchesQuerySchema = t.Object({
    review_status: t.Optional(
        t.Union([
            t.Literal("PENDING"),
            t.Literal("FLAGGED"),
            t.Literal("APPROVED"),
            t.Literal("REJECTED"),
            t.Literal("CLAIMED"),
            t.Literal("SUPERSEDED"),
        ])
    ),
    verdict: t.Optional(
        t.Union([
            t.Literal("PENDING_JUDGE"),
            t.Literal("CONFIRMED_HIGH"),
            t.Literal("LIKELY_MATCH"),
            t.Literal("NEEDS_HUMAN_REVIEW"),
            t.Literal("REJECTED"),
            t.Literal("SKIPPED"),
        ])
    ),
    include_closed: t.Optional(t.String()),
    limit: t.Optional(t.String()),
    offset: t.Optional(t.String()),
});

export const MatchIdParamsSchema = t.Object({
    id: t.String({ format: "uuid" }),
});

export const JudgeMatchQuerySchema = t.Object({
    force: t.Optional(t.String()),
});

export const ReviewMatchBodySchema = t.Object({
    decision: t.Union([
        t.Literal("APPROVED"),
        t.Literal("CLAIMED"),
        t.Literal("REJECTED"),
    ]),
});

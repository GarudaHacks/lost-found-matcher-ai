import Elysia from "elysia";
import { identityMacro } from "../middleware";
import {
    JudgeMatchQuerySchema,
    ListMatchesQuerySchema,
    MatchIdParamsSchema,
    ReviewMatchBodySchema,
} from "../models/matches_schema";
import {
    getMatchById,
    listMatches,
    processPendingJudgeMatch,
    reviewMatchCandidate,
} from "../modules/matcher";

export const matchesRoutes = new Elysia({ prefix: "/matches" }).use(identityMacro);

matchesRoutes.get("/", async ({ query, status }) => {
    const rows = await listMatches({
        reviewStatus: query.review_status,
        verdict: query.verdict,
        includeClosed: query.include_closed === "true",
        limit: query.limit ? Number(query.limit) : undefined,
        offset: query.offset ? Number(query.offset) : undefined,
    });
    return status(200, {
        count: rows.length,
        matches: rows,
    });
}, {
    auth: true,
    query: ListMatchesQuerySchema,
    detail: {
        tags: ["Matches"],
        description: "Get list of matches (excludes CLAIMED & SUPERSEDED by default).",
    },
});

matchesRoutes.get("/:id", async ({ params, status }) => {
    const match = await getMatchById(params.id);
    if (!match) {
        return status(404, { message: "Match candidate not found" });
    }
    return status(200, { match });
}, {
    auth: true,
    params: MatchIdParamsSchema,
    detail: {
        tags: ["Matches"],
        description: "Get full match details including verification questions that can be used to verify the match.",
    },
});

matchesRoutes.post("/:id/judge", async ({ params, query, status }) => {
    const existing = await getMatchById(params.id);
    if (!existing) {
        return status(404, { message: "Match candidate not found" });
    }
    if (existing.reviewStatus === "CLAIMED" || existing.reviewStatus === "SUPERSEDED") {
        return status(409, { message: "Match is already claimed or superseded" });
    }

    const tier = query.force === "true" ? "standard" : "flex";
    await processPendingJudgeMatch(params.id, new Map(), tier);
    const updated = await getMatchById(params.id);

    return status(200, {
        service_tier_used: tier,
        match: updated,
    });
}, {
    auth: true,
    params: MatchIdParamsSchema,
    query: JudgeMatchQuerySchema,
    detail: {
        tags: ["Matches"],
        description: "Run or retry the AI analysis on a report (to override and make it just run asap use ?force=true)",
    },
});

matchesRoutes.post("/:id/review", async ({ params, body, status }) => {
    const res = await reviewMatchCandidate({
        matchId: params.id,
        decision: body.decision,
    });
    if (!res) {
        return status(404, { message: "Match candidate not found" });
    }
    return status(200, res);
}, {
    auth: true,
    params: MatchIdParamsSchema,
    body: ReviewMatchBodySchema,
    detail: {
        tags: ["Matches"],
        description: "Approve, claim, or reject a match. APPROVED/CLAIMED cascades CLAIMED to both reports, purges Qdrant & deletes R2 images.",
    },
});
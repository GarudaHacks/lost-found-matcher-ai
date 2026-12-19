import {
    boolean,
    doublePrecision,
    index,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    real,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from "drizzle-orm/pg-core";

export const reportTypeEnum = pgEnum("report_type", ["LOST", "FOUND"]);

export const reportStatusEnum = pgEnum("report_status", [
    "ACTIVE",
    "MATCH_FLAGGED",
    "CLAIMED",
    "EXPIRED",
]);

export const processingStatusEnum = pgEnum("processing_status", [
    "PENDING_LOCAL",
    "PENDING_ENRICHMENT",
    "ENRICHED",
    "FAILED",
]);

export const imageRoleEnum = pgEnum("image_role", ["OVERVIEW", "DETAIL", "AUTO"]);

export const judgeVerdictEnum = pgEnum("judge_verdict", [
    "PENDING_JUDGE",
    "CONFIRMED_HIGH",
    "LIKELY_MATCH",
    "NEEDS_HUMAN_REVIEW",
    "REJECTED",
    "SKIPPED",
]);

export const reviewStatusEnum = pgEnum("review_status", [
    "PENDING",
    "FLAGGED",
    "APPROVED",
    "REJECTED",
    "CLAIMED",
    "SUPERSEDED",
]);

export const matchTriggerEnum = pgEnum("match_trigger", [
    "DIRECT_HIT",
    "CRON_WIDE_HIT",
]);

export interface PermanentMark {
    type: string;
    location: string;
    severity: string;
}

export interface AttachedAccessory {
    type: string;
    description: string;
    removable: boolean;
}

export interface ExtractedAttributes {
    category: string;
    brand: string | null;
    model_guess: string | null;
    primary_colors: string[];
    lighting_adjusted_color_range: string[];
    material_finish: string | null;
    permanent_marks: PermanentMark[];
    attached_accessories: AttachedAccessory[];
    visible_text_ocr: string[];
    user_description_extra_claims: string[];
    canonical_search_text: string;
}

export interface BestImagePair {
    lost_image_id: string | null;
    found_image_id: string | null;
    dinov2_sim: number | null;
    siglip2_sim: number | null;
    combined_sim: number;
}

export interface Stage3DecisionScores {
    same_item_type: { noul: number; confidence: number };
    same_physical_instance: { noul: number; confidence: number };
    hard_contradiction: { noul: number; confidence: number };
    match_rubric: { score: number; confidence: number; probabilities: Record<string, number> };
}

export interface ForensicJudgeAnalysis {
    verdict: "CONFIRMED_HIGH" | "LIKELY_MATCH" | "NEEDS_HUMAN_REVIEW" | "REJECTED";
    confidence: number;
    matching_features: string[];
    conflicting_features: string[];
    removable_accessory_notes: string | null;
    lighting_shift_assessment: string;
    user_description_alignment: "STRONG" | "PARTIAL" | "NEUTRAL" | "CONTRADICTS";
    reasoning_summary: string;
    verification_questions_for_claimant: string[];
}

export const itemReports = pgTable(
    "item_reports",
    {
        id: uuid("id").defaultRandom().primaryKey(),
        reportType: reportTypeEnum("report_type").notNull(),
        status: reportStatusEnum("status").default("ACTIVE").notNull(),
        processingStatus: processingStatusEnum("processing_status").default("PENDING_LOCAL").notNull(),
        isEligibleForWideHit: boolean("is_eligible_for_wide_hit").default(true).notNull(),
        qdrantSynced: boolean("qdrant_synced").default(false).notNull(),
        r2Cleaned: boolean("r2_cleaned").default(false).notNull(),
        isTextOnly: boolean("is_text_only").default(false).notNull(),

        title: text("title").notNull(),
        userDescription: text("user_description"),
        category: text("category"),
        locationText: text("location_text"),
        latitude: doublePrecision("latitude"),
        longitude: doublePrecision("longitude"),
        eventOccurredAt: timestamp("event_occurred_at", { withTimezone: true }),
        reporterContactRef: text("reporter_contact_ref"),

        extractedAttributes: jsonb("extracted_attributes").$type<ExtractedAttributes>(),
        contentHash: text("content_hash").notNull(),

        lastSweptAt: timestamp("last_swept_at", { withTimezone: true }),
        claimedAt: timestamp("claimed_at", { withTimezone: true }),
        claimedLinkedReportId: uuid("claimed_linked_report_id"),

        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [
        index("idx_reports_wide_hit").on(table.reportType, table.isEligibleForWideHit, table.status),
        index("idx_reports_processing_status").on(table.processingStatus),
        index("idx_reports_qdrant_synced").on(table.qdrantSynced),
        index("idx_reports_r2_cleaned").on(table.r2Cleaned),
    ]
);

export const itemImages = pgTable(
    "item_images",
    {
        id: uuid("id").defaultRandom().primaryKey(), // todo: use this on the qdrant point id
        reportId: uuid("report_id")
            .notNull()
            .references(() => itemReports.id, { onDelete: "cascade" }),
        sortOrder: integer("sort_order").default(0).notNull(),
        role: imageRoleEnum("role").default("AUTO").notNull(),
        r2Key: text("r2_key"),
        r2DeletedAt: timestamp("r2_deleted_at", { withTimezone: true }),
        mimeType: text("mime_type").notNull(),
        dhash: text("dhash").notNull(),
        width: integer("width").notNull(),
        height: integer("height").notNull(),
        localEmbeddedAt: timestamp("local_embedded_at", { withTimezone: true }),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [
        index("idx_images_report_id").on(table.reportId),
    ]
);

export const matchCandidates = pgTable(
    "match_candidates",
    {
        id: uuid("id").defaultRandom().primaryKey(),
        lostReportId: uuid("lost_report_id")
            .notNull()
            .references(() => itemReports.id, { onDelete: "cascade" }),
        foundReportId: uuid("found_report_id")
            .notNull()
            .references(() => itemReports.id, { onDelete: "cascade" }),
        pairContentHash: text("pair_content_hash").notNull(),
        bestImagePairs: jsonb("best_image_pairs").$type<BestImagePair[]>().notNull(),
        stage1VisualScore: real("stage1_visual_score").notNull(),
        stage3DecisionScores: jsonb("stage3_decision_scores").$type<Stage3DecisionScores>(),
        stage4JudgeVerdict: judgeVerdictEnum("stage4_judge_verdict").default("SKIPPED").notNull(),
        stage4Confidence: real("stage4_confidence"),
        stage4Analysis: jsonb("stage4_analysis").$type<ForensicJudgeAnalysis>(),
        reviewStatus: reviewStatusEnum("review_status").default("PENDING").notNull(),
        triggeredBy: matchTriggerEnum("triggered_by").default("DIRECT_HIT").notNull(),
        judgeAttempts: integer("judge_attempts").default(0).notNull(),
        lastJudgeError: text("last_judge_error"),
        createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    },
    (table) => [
        uniqueIndex("uq_match_lost_found").on(table.lostReportId, table.foundReportId),
        index("idx_match_verdict_review").on(table.stage4JudgeVerdict, table.reviewStatus),
        index("idx_match_lost_id").on(table.lostReportId),
        index("idx_match_found_id").on(table.foundReportId),
    ]
);

export const aiBatchJobs = pgTable("ai_batch_jobs", {
    id: uuid("id").defaultRandom().primaryKey(),
    jobType: text("job_type").notNull(),
    status: text("status").notNull(),
    itemCount: integer("item_count").default(0).notNull(),
    details: jsonb("details").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
});

export type ItemReport = typeof itemReports.$inferSelect;
export type NewItemReport = typeof itemReports.$inferInsert;
export type ItemImage = typeof itemImages.$inferSelect;
export type NewItemImage = typeof itemImages.$inferInsert;
export type MatchCandidate = typeof matchCandidates.$inferSelect;
export type NewMatchCandidate = typeof matchCandidates.$inferInsert;

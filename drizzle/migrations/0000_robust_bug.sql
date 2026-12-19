CREATE TYPE "public"."image_role" AS ENUM('OVERVIEW', 'DETAIL', 'AUTO');--> statement-breakpoint
CREATE TYPE "public"."judge_verdict" AS ENUM('PENDING_JUDGE', 'CONFIRMED_HIGH', 'LIKELY_MATCH', 'NEEDS_HUMAN_REVIEW', 'REJECTED', 'SKIPPED');--> statement-breakpoint
CREATE TYPE "public"."match_trigger" AS ENUM('DIRECT_HIT', 'CRON_WIDE_HIT');--> statement-breakpoint
CREATE TYPE "public"."processing_status" AS ENUM('PENDING_LOCAL', 'PENDING_ENRICHMENT', 'ENRICHED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."report_status" AS ENUM('ACTIVE', 'MATCH_FLAGGED', 'CLAIMED', 'EXPIRED');--> statement-breakpoint
CREATE TYPE "public"."report_type" AS ENUM('LOST', 'FOUND');--> statement-breakpoint
CREATE TYPE "public"."review_status" AS ENUM('PENDING', 'FLAGGED', 'APPROVED', 'REJECTED', 'CLAIMED', 'SUPERSEDED');--> statement-breakpoint
CREATE TABLE "ai_batch_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_type" text NOT NULL,
	"status" text NOT NULL,
	"item_count" integer DEFAULT 0 NOT NULL,
	"details" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "item_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"role" "image_role" DEFAULT 'AUTO' NOT NULL,
	"r2_key" text,
	"r2_deleted_at" timestamp with time zone,
	"mime_type" text NOT NULL,
	"dhash" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"local_embedded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "item_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report_type" "report_type" NOT NULL,
	"status" "report_status" DEFAULT 'ACTIVE' NOT NULL,
	"processing_status" "processing_status" DEFAULT 'PENDING_LOCAL' NOT NULL,
	"is_eligible_for_wide_hit" boolean DEFAULT true NOT NULL,
	"qdrant_synced" boolean DEFAULT false NOT NULL,
	"r2_cleaned" boolean DEFAULT false NOT NULL,
	"is_text_only" boolean DEFAULT false NOT NULL,
	"title" text NOT NULL,
	"user_description" text,
	"category" text,
	"location_text" text,
	"latitude" double precision,
	"longitude" double precision,
	"event_occurred_at" timestamp with time zone,
	"reporter_contact_ref" text,
	"extracted_attributes" jsonb,
	"content_hash" text NOT NULL,
	"last_swept_at" timestamp with time zone,
	"claimed_at" timestamp with time zone,
	"claimed_linked_report_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "match_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lost_report_id" uuid NOT NULL,
	"found_report_id" uuid NOT NULL,
	"pair_content_hash" text NOT NULL,
	"best_image_pairs" jsonb NOT NULL,
	"stage1_visual_score" real NOT NULL,
	"stage3_decision_scores" jsonb,
	"stage4_judge_verdict" "judge_verdict" DEFAULT 'SKIPPED' NOT NULL,
	"stage4_confidence" real,
	"stage4_analysis" jsonb,
	"review_status" "review_status" DEFAULT 'PENDING' NOT NULL,
	"triggered_by" "match_trigger" DEFAULT 'DIRECT_HIT' NOT NULL,
	"judge_attempts" integer DEFAULT 0 NOT NULL,
	"last_judge_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "item_images" ADD CONSTRAINT "item_images_report_id_item_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."item_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_candidates" ADD CONSTRAINT "match_candidates_lost_report_id_item_reports_id_fk" FOREIGN KEY ("lost_report_id") REFERENCES "public"."item_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_candidates" ADD CONSTRAINT "match_candidates_found_report_id_item_reports_id_fk" FOREIGN KEY ("found_report_id") REFERENCES "public"."item_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_images_report_id" ON "item_images" USING btree ("report_id");--> statement-breakpoint
CREATE INDEX "idx_reports_wide_hit" ON "item_reports" USING btree ("report_type","is_eligible_for_wide_hit","status");--> statement-breakpoint
CREATE INDEX "idx_reports_processing_status" ON "item_reports" USING btree ("processing_status");--> statement-breakpoint
CREATE INDEX "idx_reports_qdrant_synced" ON "item_reports" USING btree ("qdrant_synced");--> statement-breakpoint
CREATE INDEX "idx_reports_r2_cleaned" ON "item_reports" USING btree ("r2_cleaned");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_match_lost_found" ON "match_candidates" USING btree ("lost_report_id","found_report_id");--> statement-breakpoint
CREATE INDEX "idx_match_verdict_review" ON "match_candidates" USING btree ("stage4_judge_verdict","review_status");--> statement-breakpoint
CREATE INDEX "idx_match_lost_id" ON "match_candidates" USING btree ("lost_report_id");--> statement-breakpoint
CREATE INDEX "idx_match_found_id" ON "match_candidates" USING btree ("found_report_id");
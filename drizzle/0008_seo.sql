CREATE TABLE "hq"."aeo_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"question" text NOT NULL,
	"cited" boolean NOT NULL,
	"rank" integer,
	"competitors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hq"."content_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"kind" text DEFAULT 'blog' NOT NULL,
	"keyword" text,
	"status" text DEFAULT 'idea' NOT NULL,
	"due_date" text,
	"brief" text,
	"website_task_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hq"."seo_keywords" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"keyword" text NOT NULL,
	"market" text DEFAULT 'qa' NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"target_url" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seo_keywords_keyword_unique" UNIQUE("keyword")
);
--> statement-breakpoint
CREATE TABLE "hq"."seo_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"keyword_id" uuid NOT NULL,
	"period_end" text NOT NULL,
	"position" numeric(6, 1),
	"impressions" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hq"."seo_snapshots" ADD CONSTRAINT "seo_snapshots_keyword_id_seo_keywords_id_fk" FOREIGN KEY ("keyword_id") REFERENCES "hq"."seo_keywords"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "aeo_checks_q_idx" ON "hq"."aeo_checks" USING btree ("question","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "seo_snapshots_uq" ON "hq"."seo_snapshots" USING btree ("keyword_id","period_end");
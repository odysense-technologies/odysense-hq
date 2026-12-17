CREATE TABLE "hq"."website_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"number" integer NOT NULL,
	"url" text NOT NULL,
	"title" text NOT NULL,
	"branch" text,
	"head_sha" text,
	"status" text DEFAULT 'open' NOT NULL,
	"flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approval_id" uuid,
	"task_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "website_changes_uq" ON "hq"."website_changes" USING btree ("kind","number");
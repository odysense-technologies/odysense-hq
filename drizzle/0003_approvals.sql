CREATE TABLE "hq"."approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"kind" text NOT NULL,
	"email_kind" text,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"why" text,
	"risk" text DEFAULT 'low' NOT NULL,
	"agent_id" text,
	"run_id" uuid,
	"thread_id" uuid,
	"payload" jsonb,
	"payload_hash" text,
	"approved_hash" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"edits" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"decided_by" text,
	"decided_via" text,
	"decided_at" timestamp with time zone,
	"reason" text,
	"snoozed_until" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_message_id" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approvals_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "hq"."approvals" ADD CONSTRAINT "approvals_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hq"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approvals_status_idx" ON "hq"."approvals" USING btree ("status","created_at");
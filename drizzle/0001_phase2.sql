CREATE TABLE "hq"."agent_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hq"."outbound_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"idempotency_key" text NOT NULL,
	"channel" text DEFAULT 'whatsapp' NOT NULL,
	"kind" text NOT NULL,
	"template_name" text,
	"body" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"provider_message_id" text,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbound_messages_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "hq"."reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"period_key" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hq"."scheduled_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" text NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hq"."scheduler_days" (
	"day" text PRIMARY KEY NOT NULL,
	"workflow_run_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hq"."task_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"author" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hq"."agents" ADD COLUMN "tools_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "hq"."agent_notes" ADD CONSTRAINT "agent_notes_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "hq"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hq"."task_comments" ADD CONSTRAINT "task_comments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hq"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_notes_agent_idx" ON "hq"."agent_notes" USING btree ("agent_id","updated_at");--> statement-breakpoint
CREATE INDEX "outbound_created_idx" ON "hq"."outbound_messages" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "reports_kind_period_uq" ON "hq"."reports" USING btree ("kind","period_key");--> statement-breakpoint
CREATE UNIQUE INDEX "scheduled_jobs_uq" ON "hq"."scheduled_jobs" USING btree ("day","kind");--> statement-breakpoint
CREATE INDEX "task_comments_task_idx" ON "hq"."task_comments" USING btree ("task_id","created_at");
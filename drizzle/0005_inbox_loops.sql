CREATE TABLE "hq"."inbox_loops" (
	"day" text PRIMARY KEY NOT NULL,
	"workflow_run_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Email triage runs as the BD agent, often several times a day; money caps still apply.
UPDATE "hq"."budgets" SET "max_runs_per_day" = 100 WHERE "agent_id" = 'bd' AND "max_runs_per_day" = 20;

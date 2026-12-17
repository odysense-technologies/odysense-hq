CREATE TABLE "hq"."task_links" (
	"task_id" uuid PRIMARY KEY NOT NULL,
	"thread_id" uuid,
	"lead_id" uuid,
	"follow_up_id" uuid,
	"last_run_at" timestamp with time zone,
	"run_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hq"."task_links" ADD CONSTRAINT "task_links_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hq"."tasks"("id") ON DELETE cascade ON UPDATE no action;
CREATE TABLE "hq"."email_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"folder" text NOT NULL,
	"uid" integer,
	"message_id" text NOT NULL,
	"in_reply_to" text,
	"references" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"direction" text NOT NULL,
	"sent_by_hq" boolean DEFAULT false NOT NULL,
	"from_addr" text NOT NULL,
	"from_name" text,
	"to_addrs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cc_addrs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"subject" text NOT NULL,
	"text" text NOT NULL,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"bulk" boolean DEFAULT false NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_messages_message_id_unique" UNIQUE("message_id")
);
--> statement-breakpoint
CREATE TABLE "hq"."email_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject" text NOT NULL,
	"subject_key" text NOT NULL,
	"counterpart" text,
	"counterpart_name" text,
	"category" text,
	"urgent" boolean DEFAULT false NOT NULL,
	"summary" text,
	"status" text DEFAULT 'open' NOT NULL,
	"answered_by" text,
	"last_message_at" timestamp with time zone NOT NULL,
	"last_inbound_at" timestamp with time zone,
	"triaged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hq"."leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"external_id" text,
	"name" text,
	"email" text,
	"phone" text,
	"company" text,
	"service" text,
	"message" text,
	"page" text,
	"stage" text DEFAULT 'new' NOT NULL,
	"thread_id" uuid,
	"received_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hq"."mail_sync" (
	"folder" text PRIMARY KEY NOT NULL,
	"uid_validity" bigint,
	"last_uid" integer DEFAULT 0 NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hq"."email_messages" ADD CONSTRAINT "email_messages_thread_id_email_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "hq"."email_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "email_messages_thread_idx" ON "hq"."email_messages" USING btree ("thread_id","sent_at");--> statement-breakpoint
CREATE INDEX "email_threads_last_idx" ON "hq"."email_threads" USING btree ("last_message_at");--> statement-breakpoint
CREATE INDEX "email_threads_subject_idx" ON "hq"."email_threads" USING btree ("subject_key","counterpart");--> statement-breakpoint
CREATE UNIQUE INDEX "leads_source_external_uq" ON "hq"."leads" USING btree ("source","external_id");--> statement-breakpoint
CREATE INDEX "leads_received_idx" ON "hq"."leads" USING btree ("received_at");
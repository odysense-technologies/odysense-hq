CREATE TABLE "hq"."activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid,
	"contact_id" uuid,
	"kind" text NOT NULL,
	"summary" text NOT NULL,
	"by" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hq"."call_list_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"list_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"contact_id" uuid,
	"channel" text NOT NULL,
	"talking_points" text NOT NULL,
	"outcome" text DEFAULT 'pending' NOT NULL,
	"outcome_note" text,
	"outcome_at" timestamp with time zone,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hq"."call_lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"agent_id" text,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hq"."companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"domain" text,
	"website" text,
	"country" text,
	"city" text,
	"industry" text,
	"phone" text,
	"notes" text,
	"source" text NOT NULL,
	"signals" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"score" integer,
	"score_reason" text,
	"stage" text DEFAULT 'research' NOT NULL,
	"next_action" text,
	"last_contact_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hq"."contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid,
	"name" text NOT NULL,
	"role" text,
	"email" text,
	"phone" text,
	"source_url" text,
	"consent" text DEFAULT 'none' NOT NULL,
	"consent_source" text,
	"consent_at" timestamp with time zone,
	"lead_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hq"."suppression_list" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"value" text NOT NULL,
	"reason" text NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hq"."activities" ADD CONSTRAINT "activities_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hq"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hq"."call_list_items" ADD CONSTRAINT "call_list_items_list_id_call_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "hq"."call_lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hq"."call_list_items" ADD CONSTRAINT "call_list_items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hq"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hq"."contacts" ADD CONSTRAINT "contacts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hq"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activities_company_idx" ON "hq"."activities" USING btree ("company_id","at");--> statement-breakpoint
CREATE INDEX "call_list_items_list_idx" ON "hq"."call_list_items" USING btree ("list_id");--> statement-breakpoint
CREATE UNIQUE INDEX "companies_domain_uq" ON "hq"."companies" USING btree ("domain");--> statement-breakpoint
CREATE UNIQUE INDEX "companies_name_key_uq" ON "hq"."companies" USING btree ("name_key");--> statement-breakpoint
CREATE INDEX "companies_score_idx" ON "hq"."companies" USING btree ("score");--> statement-breakpoint
CREATE INDEX "contacts_company_idx" ON "hq"."contacts" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "contacts_email_idx" ON "hq"."contacts" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "suppression_uq" ON "hq"."suppression_list" USING btree ("kind","value");
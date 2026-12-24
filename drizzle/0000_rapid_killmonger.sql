CREATE TABLE "action_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_user_id" uuid,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"action" text NOT NULL,
	"payload_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "merchants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"node_id" text NOT NULL,
	"owner_user_id" uuid,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"address" text NOT NULL,
	"location_raw" text DEFAULT '' NOT NULL,
	"story" text NOT NULL,
	"owner_name" text NOT NULL,
	"phone" text NOT NULL,
	"phone_public" boolean DEFAULT false NOT NULL,
	"photos_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"public_consent" boolean DEFAULT true NOT NULL,
	"featured_items" text,
	"open_hours" text,
	"owner_semi_handle" text,
	"owner_xjdao_handle" text,
	"remark" text,
	"shops_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"lat_wgs84" double precision NOT NULL,
	"lng_wgs84" double precision NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nodes" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"short_name" text NOT NULL,
	"cluster_id" text,
	"cluster_name" text,
	"province" text NOT NULL,
	"city" text NOT NULL,
	"description" text NOT NULL,
	"logo_url" text,
	"lat_wgs84" double precision NOT NULL,
	"lng_wgs84" double precision NOT NULL,
	"safe_box_json" jsonb,
	"contact_name" text,
	"contact_phone" text,
	"status" text DEFAULT 'upcoming' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_identities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"issuer" text NOT NULL,
	"provider_uid" text NOT NULL,
	"handle" text,
	"profile_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"display_name" text NOT NULL,
	"avatar_url" text,
	"role" text DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "action_events" ADD CONSTRAINT "action_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_node_id_nodes_id_fk" FOREIGN KEY ("node_id") REFERENCES "public"."nodes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_identities" ADD CONSTRAINT "user_identities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "action_events_actor_idx" ON "action_events" USING btree ("actor_user_id");--> statement-breakpoint
CREATE INDEX "action_events_subject_idx" ON "action_events" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "merchants_node_id_name_idx" ON "merchants" USING btree ("node_id","name");--> statement-breakpoint
CREATE INDEX "merchants_node_id_idx" ON "merchants" USING btree ("node_id");--> statement-breakpoint
CREATE INDEX "merchants_owner_user_id_idx" ON "merchants" USING btree ("owner_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_identities_provider_issuer_uid_idx" ON "user_identities" USING btree ("provider","issuer","provider_uid");--> statement-breakpoint
CREATE INDEX "user_identities_user_id_idx" ON "user_identities" USING btree ("user_id");
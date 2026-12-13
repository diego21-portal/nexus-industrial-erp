BEGIN;

CREATE TYPE "membership_role" AS ENUM ('OWNER', 'MEMBER');

CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" VARCHAR(254) NOT NULL,
    "display_name" VARCHAR(120) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "users_email_normalized" CHECK (
        "email" = lower(btrim("email")) AND char_length("email") > 0
    ),
    CONSTRAINT "users_display_name_not_blank" CHECK (char_length(btrim("display_name")) > 0)
);

CREATE TABLE "organizations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "organizations_name_normalized" CHECK (
        "name" = btrim("name") AND char_length("name") > 0
    )
);

CREATE TABLE "memberships" (
    "user_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "role" "membership_role" NOT NULL DEFAULT 'MEMBER',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("user_id", "organization_id"),
    CONSTRAINT "memberships_owner_active" CHECK (
        "role" <> 'OWNER' OR "revoked_at" IS NULL
    )
);

CREATE TABLE "sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "token_digest" VARCHAR(64) NOT NULL,
    "user_id" UUID NOT NULL,
    "active_organization_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idle_expires_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sessions_token_digest_format" CHECK ("token_digest" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "sessions_idle_inside_absolute" CHECK ("idle_expires_at" <= "expires_at")
);

CREATE TABLE "auth_challenges" (
    "token_digest" VARCHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "auth_challenges_pkey" PRIMARY KEY ("token_digest"),
    CONSTRAINT "auth_challenges_token_digest_format" CHECK ("token_digest" ~ '^[0-9a-f]{64}$')
);

CREATE TABLE "audit_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" VARCHAR(64) NOT NULL,
    "user_id" UUID,
    "organization_id" UUID,
    "subject_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE INDEX "memberships_organization_id_revoked_at_idx" ON "memberships"("organization_id", "revoked_at");
CREATE UNIQUE INDEX "memberships_one_owner_per_organization" ON "memberships"("organization_id")
    WHERE "role" = 'OWNER';
CREATE UNIQUE INDEX "sessions_token_digest_key" ON "sessions"("token_digest");
CREATE INDEX "sessions_user_id_active_organization_id_idx" ON "sessions"("user_id", "active_organization_id");
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");
CREATE INDEX "auth_challenges_expires_at_idx" ON "auth_challenges"("expires_at");
CREATE INDEX "audit_events_organization_id_created_at_idx" ON "audit_events"("organization_id", "created_at");
CREATE INDEX "audit_events_user_id_created_at_idx" ON "audit_events"("user_id", "created_at");

ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id")
    REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id")
    REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_active_organization_id_fkey"
    FOREIGN KEY ("user_id", "active_organization_id")
    REFERENCES "memberships"("user_id", "organization_id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_user_id_fkey" FOREIGN KEY ("user_id")
    REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_organization_id_fkey" FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_subject_user_id_fkey" FOREIGN KEY ("subject_user_id")
    REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- nexus_migrator owns the schema and applies migrations. The API uses nexus_app.
GRANT SELECT ON TABLE "users", "organizations", "memberships", "sessions", "auth_challenges" TO nexus_app;
GRANT INSERT ON TABLE "organizations", "memberships", "sessions", "auth_challenges", "audit_events" TO nexus_app;
GRANT UPDATE ("revoked_at") ON TABLE "memberships" TO nexus_app;
GRANT UPDATE ("active_organization_id", "last_seen_at", "idle_expires_at", "revoked_at") ON TABLE "sessions" TO nexus_app;
GRANT DELETE ON TABLE "auth_challenges" TO nexus_app;

COMMIT;

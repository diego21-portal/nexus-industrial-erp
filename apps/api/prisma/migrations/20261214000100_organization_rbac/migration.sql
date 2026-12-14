BEGIN;

CREATE TYPE "organization_permission" AS ENUM ('MEMBERS_READ', 'MEMBERS_MANAGE');

CREATE TABLE "organization_roles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "name_key" TEXT NOT NULL,
    "permissions" "organization_permission"[] NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_roles_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "organization_roles_name_not_blank" CHECK (
        "name" = btrim("name") AND "name" <> '' AND "name_key" <> ''
    ),
    CONSTRAINT "organization_roles_permission_set" CHECK (
        cardinality("permissions") BETWEEN 1 AND 2
        AND array_position("permissions", NULL) IS NULL
        AND "permissions" @> ARRAY['MEMBERS_READ']::"organization_permission"[]
        AND (
            cardinality("permissions") = 1
            OR "permissions" @> ARRAY['MEMBERS_MANAGE']::"organization_permission"[]
        )
    ),
    CONSTRAINT "organization_roles_organization_id_fkey" FOREIGN KEY ("organization_id")
        REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "organization_roles_organization_id_id_key"
    ON "organization_roles"("organization_id", "id");
CREATE UNIQUE INDEX "organization_roles_organization_id_name_key_key"
    ON "organization_roles"("organization_id", "name_key");

ALTER TABLE "memberships"
    ADD COLUMN "custom_role_id" UUID,
    ADD CONSTRAINT "memberships_custom_role_requires_active_member" CHECK (
        "custom_role_id" IS NULL OR ("role" = 'MEMBER' AND "revoked_at" IS NULL)
    ),
    ADD CONSTRAINT "memberships_organization_id_custom_role_id_fkey"
        FOREIGN KEY ("organization_id", "custom_role_id")
        REFERENCES "organization_roles"("organization_id", "id")
        ON DELETE RESTRICT ON UPDATE NO ACTION;
CREATE INDEX "memberships_organization_id_custom_role_id_idx"
    ON "memberships"("organization_id", "custom_role_id");

-- La identidad auditada se conserva aunque se elimine el rol.
ALTER TABLE "audit_events" ADD COLUMN "target_role_id" UUID;

GRANT SELECT, DELETE ON TABLE "organization_roles" TO nexus_app;
GRANT INSERT ("organization_id", "name", "name_key", "permissions")
    ON TABLE "organization_roles" TO nexus_app;
GRANT UPDATE ("name", "name_key", "permissions")
    ON TABLE "organization_roles" TO nexus_app;
GRANT UPDATE ("custom_role_id") ON TABLE "memberships" TO nexus_app;

COMMIT;

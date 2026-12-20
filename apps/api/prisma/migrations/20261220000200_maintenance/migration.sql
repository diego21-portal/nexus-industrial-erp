BEGIN;

ALTER TABLE "organization_roles"
    DROP CONSTRAINT "organization_roles_permission_set",
    ADD CONSTRAINT "organization_roles_permission_set" CHECK (
        cardinality("permissions") BETWEEN 1 AND 14
        AND array_ndims("permissions") = 1
        AND cardinality("permissions") = (
            (('MEMBERS_READ'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('MEMBERS_MANAGE'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('INVENTORY_READ'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('INVENTORY_MANAGE'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('PURCHASES_READ'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('PURCHASES_MANAGE'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('PURCHASES_APPROVE'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('PURCHASES_RECEIVE'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('WORK_ORDERS_READ'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('WORK_ORDERS_PLAN'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('WORK_ORDERS_SUPERVISE'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('WORK_ORDERS_EXECUTE'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('MAINTENANCE_READ'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('MAINTENANCE_MANAGE'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
        )
        AND (
            NOT ('MEMBERS_MANAGE'::"organization_permission" = ANY ("permissions"))
            OR 'MEMBERS_READ'::"organization_permission" = ANY ("permissions")
        )
        AND (
            NOT ('INVENTORY_MANAGE'::"organization_permission" = ANY ("permissions"))
            OR 'INVENTORY_READ'::"organization_permission" = ANY ("permissions")
        )
        AND (
            NOT (ARRAY['PURCHASES_MANAGE', 'PURCHASES_APPROVE', 'PURCHASES_RECEIVE']::"organization_permission"[] && "permissions")
            OR 'PURCHASES_READ'::"organization_permission" = ANY ("permissions")
        )
        AND (
            NOT (ARRAY['WORK_ORDERS_PLAN', 'WORK_ORDERS_SUPERVISE']::"organization_permission"[] && "permissions")
            OR 'WORK_ORDERS_READ'::"organization_permission" = ANY ("permissions")
        )
        AND (
            NOT ('MAINTENANCE_MANAGE'::"organization_permission" = ANY ("permissions"))
            OR 'MAINTENANCE_READ'::"organization_permission" = ANY ("permissions")
        )
    );

CREATE TABLE "assets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "location" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "assets_code_normalized" CHECK ("code" <> '' AND "code" = upper(btrim("code"))),
    CONSTRAINT "assets_details_not_blank" CHECK (btrim("name") <> '' AND btrim("location") <> ''),
    CONSTRAINT "assets_organization_id_fkey" FOREIGN KEY ("organization_id")
        REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "assets_organization_id_id_key" ON "assets"("organization_id", "id");
CREATE UNIQUE INDEX "assets_organization_id_code_key" ON "assets"("organization_id", "code");

CREATE TABLE "maintenance_plans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "instructions" VARCHAR(1000) NOT NULL,
    "priority" "work_order_priority" NOT NULL,
    "interval_days" INTEGER NOT NULL,
    "next_due_date" DATE NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "maintenance_plans_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "maintenance_plans_details_not_blank" CHECK (btrim("title") <> '' AND btrim("instructions") <> ''),
    CONSTRAINT "maintenance_plans_interval_bounds" CHECK ("interval_days" BETWEEN 1 AND 3650),
    CONSTRAINT "maintenance_plans_date_bounds" CHECK ("next_due_date" BETWEEN DATE '1900-01-01' AND DATE '9999-12-31'),
    CONSTRAINT "maintenance_plans_asset_fkey" FOREIGN KEY ("organization_id", "asset_id")
        REFERENCES "assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "maintenance_plans_organization_id_id_key" ON "maintenance_plans"("organization_id", "id");
CREATE INDEX "maintenance_plans_organization_id_asset_id_idx" ON "maintenance_plans"("organization_id", "asset_id");

ALTER TABLE "work_orders"
    ADD COLUMN "maintenance_plan_id" UUID,
    ADD COLUMN "maintenance_due_date" DATE,
    ADD CONSTRAINT "work_orders_maintenance_plan_fkey"
        FOREIGN KEY ("organization_id", "maintenance_plan_id") REFERENCES "maintenance_plans"("organization_id", "id")
        ON DELETE RESTRICT ON UPDATE NO ACTION,
    ADD CONSTRAINT "work_orders_maintenance_origin" CHECK (
        ("maintenance_plan_id" IS NULL AND "maintenance_due_date" IS NULL)
        OR ("maintenance_plan_id" IS NOT NULL AND "maintenance_due_date" IS NOT NULL
            AND "maintenance_due_date" BETWEEN DATE '1900-01-01' AND DATE '9999-12-31')
    );

-- A manual order retains two null origin fields. Preventive orders claim
-- exactly one slot per tenant, plan and due date.
CREATE UNIQUE INDEX "work_orders_maintenance_occurrence_key"
    ON "work_orders"("organization_id", "maintenance_plan_id", "maintenance_due_date");

ALTER TABLE "audit_events"
    ADD COLUMN "asset_id" UUID,
    ADD COLUMN "maintenance_plan_id" UUID,
    ADD CONSTRAINT "audit_events_asset_fkey"
        FOREIGN KEY ("organization_id", "asset_id") REFERENCES "assets"("organization_id", "id")
        ON DELETE RESTRICT ON UPDATE NO ACTION,
    ADD CONSTRAINT "audit_events_maintenance_plan_fkey"
        FOREIGN KEY ("organization_id", "maintenance_plan_id") REFERENCES "maintenance_plans"("organization_id", "id")
        ON DELETE RESTRICT ON UPDATE NO ACTION,
    ADD CONSTRAINT "audit_events_maintenance_scope" CHECK (
        ("asset_id" IS NULL AND "maintenance_plan_id" IS NULL)
        OR ("organization_id" IS NOT NULL AND "user_id" IS NOT NULL)
    );

GRANT SELECT ON TABLE "assets", "maintenance_plans" TO nexus_app;
GRANT INSERT ("organization_id", "code", "name", "location") ON TABLE "assets" TO nexus_app;
GRANT INSERT ("organization_id", "asset_id", "title", "instructions", "priority", "interval_days", "next_due_date", "active")
    ON TABLE "maintenance_plans" TO nexus_app;
GRANT UPDATE ("active", "next_due_date") ON TABLE "maintenance_plans" TO nexus_app;
GRANT INSERT ("maintenance_plan_id", "maintenance_due_date") ON TABLE "work_orders" TO nexus_app;
-- Preserve the fields used by Prisma, including its audit timestamp.
REVOKE INSERT ON TABLE "audit_events" FROM nexus_app;
GRANT INSERT ("kind", "user_id", "organization_id", "subject_user_id", "target_role_id",
    "work_order_event_id", "asset_id", "maintenance_plan_id", "created_at") ON TABLE "audit_events" TO nexus_app;

COMMIT;

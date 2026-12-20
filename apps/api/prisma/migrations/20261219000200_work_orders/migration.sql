BEGIN;

ALTER TABLE "organization_roles"
    DROP CONSTRAINT "organization_roles_permission_set",
    ADD CONSTRAINT "organization_roles_permission_set" CHECK (
        cardinality("permissions") BETWEEN 1 AND 12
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
    );

CREATE TYPE "work_order_status" AS ENUM ('SOLICITADA', 'EVALUADA', 'APROBADA', 'PLANIFICADA', 'ASIGNADA', 'EN_EJECUCION', 'EN_CONTROL', 'CERRADA', 'CANCELADA');

CREATE TYPE "work_order_priority" AS ENUM ('BAJA', 'MEDIA', 'ALTA', 'URGENTE');

ALTER TABLE "audit_events" ADD COLUMN "work_order_event_id" UUID;

ALTER TABLE "stock_reservations" ADD COLUMN "work_order_id" UUID;

ALTER TABLE "stock_movements" ADD COLUMN "work_order_event_id" UUID;

CREATE TABLE "work_orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "requester" VARCHAR(120) NOT NULL,
    "priority" "work_order_priority" NOT NULL,
    "status" "work_order_status" NOT NULL DEFAULT 'SOLICITADA',
    "version" INTEGER NOT NULL DEFAULT 1,
    "scope" VARCHAR(1000),
    "material_needs" VARCHAR(1000),
    "planned_start" DATE,
    "planned_end" DATE,
    "assignee_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "work_orders_fields" CHECK (btrim("title") <> '' AND btrim("requester") <> '' AND "version" > 0),
    CONSTRAINT "work_orders_evaluation" CHECK (
        ("scope" IS NULL AND "material_needs" IS NULL AND "status" IN ('SOLICITADA', 'CANCELADA'))
        OR ("scope" IS NOT NULL AND "material_needs" IS NOT NULL
            AND btrim("scope") <> '' AND btrim("material_needs") <> '')
    ),
    CONSTRAINT "work_orders_plan" CHECK (
        ("planned_start" IS NULL AND "planned_end" IS NULL
            AND "status" IN ('SOLICITADA', 'EVALUADA', 'APROBADA', 'CANCELADA'))
        OR ("planned_start" IS NOT NULL AND "planned_end" IS NOT NULL AND "planned_start" <= "planned_end")
    ),
    CONSTRAINT "work_orders_assignment" CHECK (
        "status" NOT IN ('ASIGNADA', 'EN_EJECUCION', 'EN_CONTROL', 'CERRADA') OR "assignee_id" IS NOT NULL
    ),
    CONSTRAINT "work_orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "work_order_lines" (
    "organization_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,

    CONSTRAINT "work_order_lines_quantity" CHECK ("quantity" <> 'NaN'::DECIMAL AND "quantity" > 0),
    CONSTRAINT "work_order_lines_pkey" PRIMARY KEY ("organization_id", "order_id", "material_id", "warehouse_id")
);

CREATE TABLE "work_order_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "action" VARCHAR(24) NOT NULL,
    "request_id" UUID NOT NULL,
    "payload_hash" VARCHAR(64) NOT NULL,
    "version" INTEGER NOT NULL,
    "from_status" "work_order_status",
    "to_status" "work_order_status" NOT NULL,
    "assignee_id" UUID,
    "note" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "work_order_events_valid" CHECK (
        "payload_hash" ~ '^[0-9a-f]{64}$'
        AND (("version" = 1 AND "from_status" IS NULL AND "action" = 'create' AND "to_status" = 'SOLICITADA')
            OR ("version" > 1 AND "from_status" IS NOT NULL AND "action" IN (
                'evaluate', 'approve', 'plan', 'assign', 'reassign', 'reserve', 'release',
                'start', 'consume', 'submit', 'return', 'close', 'cancel'
            )))
        AND ("action" NOT IN ('cancel', 'return', 'submit', 'close') OR ("note" IS NOT NULL AND btrim("note") <> ''))
    ),
    CONSTRAINT "work_order_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "work_orders_organization_id_created_at_id_idx" ON "work_orders"("organization_id", "created_at" DESC, "id" DESC);

CREATE INDEX "work_orders_assigned_idx" ON "work_orders"("organization_id", "assignee_id", "created_at" DESC, "id" DESC);

CREATE UNIQUE INDEX "work_orders_organization_id_id_key" ON "work_orders"("organization_id", "id");

CREATE UNIQUE INDEX "work_order_events_organization_id_id_key" ON "work_order_events"("organization_id", "id");

CREATE UNIQUE INDEX "work_order_events_version_key" ON "work_order_events"("organization_id", "order_id", "version");

CREATE UNIQUE INDEX "work_order_events_request_key" ON "work_order_events"("organization_id", "actor_user_id", "action", "request_id");

CREATE UNIQUE INDEX "audit_events_work_order_event_key" ON "audit_events"("organization_id", "work_order_event_id");

CREATE INDEX "stock_reservations_organization_id_work_order_id_idx" ON "stock_reservations"("organization_id", "work_order_id");

CREATE INDEX "stock_movements_organization_id_work_order_event_id_idx" ON "stock_movements"("organization_id", "work_order_event_id");

ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_work_order_event_fkey"
    FOREIGN KEY ("organization_id", "work_order_event_id")
    REFERENCES "work_order_events"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "stock_reservations" ADD CONSTRAINT "stock_reservations_work_order_line_fkey"
    FOREIGN KEY ("organization_id", "work_order_id", "material_id", "warehouse_id")
    REFERENCES "work_order_lines"("organization_id", "order_id", "material_id", "warehouse_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_work_order_event_fkey"
    FOREIGN KEY ("organization_id", "work_order_event_id")
    REFERENCES "work_order_events"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_organization_id_fkey"
    FOREIGN KEY ("organization_id")
    REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_creator_fkey"
    FOREIGN KEY ("created_by_user_id", "organization_id")
    REFERENCES "memberships"("user_id", "organization_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_assignee_fkey"
    FOREIGN KEY ("assignee_id", "organization_id")
    REFERENCES "memberships"("user_id", "organization_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "work_order_lines" ADD CONSTRAINT "work_order_lines_order_fkey"
    FOREIGN KEY ("organization_id", "order_id")
    REFERENCES "work_orders"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "work_order_lines" ADD CONSTRAINT "work_order_lines_material_fkey"
    FOREIGN KEY ("organization_id", "material_id")
    REFERENCES "materials"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "work_order_lines" ADD CONSTRAINT "work_order_lines_warehouse_fkey"
    FOREIGN KEY ("organization_id", "warehouse_id")
    REFERENCES "warehouses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "work_order_events" ADD CONSTRAINT "work_order_events_order_fkey"
    FOREIGN KEY ("organization_id", "order_id")
    REFERENCES "work_orders"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "work_order_events" ADD CONSTRAINT "work_order_events_actor_fkey"
    FOREIGN KEY ("actor_user_id", "organization_id")
    REFERENCES "memberships"("user_id", "organization_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "work_order_events" ADD CONSTRAINT "work_order_events_assignee_fkey"
    FOREIGN KEY ("assignee_id", "organization_id")
    REFERENCES "memberships"("user_id", "organization_id") ON DELETE RESTRICT ON UPDATE NO ACTION;


-- Existing reservations and movements retain their original provenance.
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_work_reservation"
    CHECK ("work_order_event_id" IS NULL OR "reservation_id" IS NOT NULL);
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_work_scope"
    CHECK ("work_order_event_id" IS NULL OR ("organization_id" IS NOT NULL AND "user_id" IS NOT NULL));

GRANT SELECT ON TABLE "work_orders", "work_order_lines", "work_order_events" TO nexus_app;
GRANT INSERT ("organization_id", "created_by_user_id", "title", "requester", "priority", "status", "version")
    ON TABLE "work_orders" TO nexus_app;
GRANT UPDATE ("status", "version", "scope", "material_needs", "planned_start", "planned_end", "assignee_id")
    ON TABLE "work_orders" TO nexus_app;
GRANT INSERT ("organization_id", "order_id", "material_id", "warehouse_id", "quantity")
    ON TABLE "work_order_lines" TO nexus_app;
GRANT INSERT ("organization_id", "order_id", "actor_user_id", "action", "request_id", "payload_hash",
    "version", "from_status", "to_status", "assignee_id", "note")
    ON TABLE "work_order_events" TO nexus_app;
GRANT INSERT ("work_order_id") ON TABLE "stock_reservations" TO nexus_app;
GRANT INSERT ("work_order_event_id") ON TABLE "stock_movements" TO nexus_app;

COMMIT;

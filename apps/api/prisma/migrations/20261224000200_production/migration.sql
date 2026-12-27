BEGIN;

ALTER TABLE "organization_roles"
    DROP CONSTRAINT "organization_roles_permission_set",
    ADD CONSTRAINT "organization_roles_permission_set" CHECK (
        cardinality("permissions") BETWEEN 1 AND 19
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
            + (('DOCUMENTS_READ'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('DOCUMENTS_MANAGE'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('DOCUMENTS_APPROVE'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('PRODUCTION_READ'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('PRODUCTION_MANAGE'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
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
        AND (
            NOT (ARRAY['DOCUMENTS_MANAGE', 'DOCUMENTS_APPROVE']::"organization_permission"[] && "permissions")
            OR 'DOCUMENTS_READ'::"organization_permission" = ANY ("permissions")
        )
        AND (
            NOT ('PRODUCTION_MANAGE'::"organization_permission" = ANY ("permissions"))
            OR 'PRODUCTION_READ'::"organization_permission" = ANY ("permissions")
        )
    );

ALTER TABLE "work_order_events"
    DROP CONSTRAINT "work_order_events_valid",
    ADD CONSTRAINT "work_order_events_valid" CHECK (
        "payload_hash" ~ '^[0-9a-f]{64}$'
        AND (("version" = 1 AND "from_status" IS NULL AND "action" = 'create' AND "to_status" = 'SOLICITADA')
            OR ("version" > 1 AND "from_status" IS NOT NULL AND "action" IN (
                'evaluate', 'approve', 'plan', 'assign', 'reassign', 'reserve', 'release',
                'start', 'consume', 'submit', 'return', 'close', 'cancel', 'attach-document',
                'schedule', 'unschedule', 'add-dependency', 'remove-dependency'
            )))
        AND ("action" NOT IN ('cancel', 'return', 'submit', 'close', 'attach-document',
            'schedule', 'unschedule', 'add-dependency', 'remove-dependency')
            OR ("note" IS NOT NULL AND btrim("note") <> ''))
        AND ("action" <> 'attach-document' OR (
            "from_status" = "to_status"
            AND "from_status" IN ('SOLICITADA', 'EVALUADA', 'APROBADA', 'PLANIFICADA', 'ASIGNADA')
        ))
        AND ("action" NOT IN ('schedule', 'unschedule', 'add-dependency', 'remove-dependency') OR (
            "from_status" = "to_status"
            AND "from_status" IN ('PLANIFICADA', 'ASIGNADA')
        ))
    );

CREATE TABLE "production_bookings" (
    "organization_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "released_at" TIMESTAMPTZ(3),

    CONSTRAINT "production_bookings_pkey" PRIMARY KEY ("organization_id", "order_id"),
    CONSTRAINT "production_bookings_window_valid" CHECK (
        isfinite("starts_at") AND isfinite("ends_at")
        AND "starts_at" < "ends_at"
        AND "ends_at" - "starts_at" <= INTERVAL '168 hours'
        AND ("released_at" IS NULL OR isfinite("released_at"))
    ),
    CONSTRAINT "production_bookings_order_fkey" FOREIGN KEY ("organization_id", "order_id")
        REFERENCES "work_orders"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "production_bookings_asset_fkey" FOREIGN KEY ("organization_id", "asset_id")
        REFERENCES "assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE INDEX "production_bookings_asset_start_idx"
    ON "production_bookings"("organization_id", "asset_id", "starts_at");
CREATE INDEX "production_bookings_start_idx"
    ON "production_bookings"("organization_id", "starts_at", "order_id");

CREATE TABLE "production_dependencies" (
    "organization_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "predecessor_id" UUID NOT NULL,

    CONSTRAINT "production_dependencies_pkey" PRIMARY KEY ("organization_id", "order_id", "predecessor_id"),
    CONSTRAINT "production_dependencies_no_self_loop" CHECK ("order_id" <> "predecessor_id"),
    CONSTRAINT "production_dependencies_order_fkey" FOREIGN KEY ("organization_id", "order_id")
        REFERENCES "work_orders"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "production_dependencies_predecessor_fkey" FOREIGN KEY ("organization_id", "predecessor_id")
        REFERENCES "work_orders"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE INDEX "production_dependencies_predecessor_idx"
    ON "production_dependencies"("organization_id", "predecessor_id", "order_id");

GRANT SELECT ON TABLE "production_bookings", "production_dependencies" TO nexus_app;
GRANT INSERT ("organization_id", "order_id", "asset_id", "starts_at", "ends_at", "released_at")
    ON TABLE "production_bookings" TO nexus_app;
GRANT UPDATE ("asset_id", "starts_at", "ends_at", "released_at") ON TABLE "production_bookings" TO nexus_app;
GRANT INSERT ("organization_id", "order_id", "predecessor_id") ON TABLE "production_dependencies" TO nexus_app;
GRANT DELETE ON TABLE "production_dependencies" TO nexus_app;

COMMIT;

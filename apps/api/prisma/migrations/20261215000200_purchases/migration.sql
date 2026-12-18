BEGIN;

ALTER TABLE "organization_roles"
    DROP CONSTRAINT "organization_roles_permission_set",
    ADD CONSTRAINT "organization_roles_permission_set" CHECK (
        cardinality("permissions") BETWEEN 1 AND 8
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
    );

CREATE TYPE "purchase_order_status" AS ENUM (
    'BORRADOR', 'PENDIENTE', 'APROBADA', 'RECHAZADA', 'PARCIAL', 'RECIBIDA', 'CANCELADA'
);

CREATE UNIQUE INDEX "stock_movements_organization_id_id_key" ON "stock_movements" ("organization_id", "id");

CREATE TABLE "suppliers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "suppliers_code_normalized" CHECK ("code" <> '' AND "code" = upper(btrim("code"))),
    CONSTRAINT "suppliers_name_not_blank" CHECK ("name" <> '' AND "name" = btrim("name")),
    CONSTRAINT "suppliers_organization_id_fkey" FOREIGN KEY ("organization_id")
        REFERENCES "organizations" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "suppliers_organization_id_id_key" ON "suppliers" ("organization_id", "id");
CREATE UNIQUE INDEX "suppliers_organization_id_code_key" ON "suppliers" ("organization_id", "code");

CREATE TABLE "purchase_orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "status" "purchase_order_status" NOT NULL DEFAULT 'BORRADOR',
    "total" DECIMAL(18,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "purchase_orders_total_bounds" CHECK ("total" >= 0 AND "total" <> 'NaN'::DECIMAL),
    CONSTRAINT "purchase_orders_supplier_fkey" FOREIGN KEY ("organization_id", "supplier_id")
        REFERENCES "suppliers" ("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "purchase_orders_creator_fkey" FOREIGN KEY ("created_by_user_id", "organization_id")
        REFERENCES "memberships" ("user_id", "organization_id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "purchase_orders_organization_id_id_key" ON "purchase_orders" ("organization_id", "id");
CREATE INDEX "purchase_orders_organization_id_supplier_id_idx" ON "purchase_orders" ("organization_id", "supplier_id");
CREATE INDEX "purchase_orders_organization_id_created_at_id_idx"
    ON "purchase_orders" ("organization_id", "created_at" DESC, "id" DESC);

CREATE FUNCTION "purchase_order_terms_require_draft"() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog AS $draft$
BEGIN
    IF OLD.status <> 'BORRADOR' AND (
        NEW.supplier_id IS DISTINCT FROM OLD.supplier_id OR NEW.total IS DISTINCT FROM OLD.total
    ) THEN
        RAISE EXCEPTION 'Purchase order terms may be changed only in a draft' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$draft$;

REVOKE ALL ON FUNCTION "purchase_order_terms_require_draft"() FROM PUBLIC;

CREATE TRIGGER "purchase_order_terms_require_draft"
    BEFORE UPDATE OF "supplier_id", "total" ON "purchase_orders"
    FOR EACH ROW EXECUTE FUNCTION "purchase_order_terms_require_draft"();

CREATE TABLE "purchase_order_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "received_quantity" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "unit_price" DECIMAL(18,2) NOT NULL,
    "line_total" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "purchase_order_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "purchase_order_lines_bounds" CHECK (
        "quantity" > 0 AND "quantity" <> 'NaN'::DECIMAL
        AND "received_quantity" >= 0 AND "received_quantity" <= "quantity"
        AND "unit_price" > 0 AND "unit_price" <> 'NaN'::DECIMAL
        AND "line_total" = round("unit_price" * "quantity", 2)
    ),
    CONSTRAINT "purchase_order_lines_order_fkey" FOREIGN KEY ("organization_id", "order_id")
        REFERENCES "purchase_orders" ("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "purchase_order_lines_material_fkey" FOREIGN KEY ("organization_id", "material_id")
        REFERENCES "materials" ("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "purchase_order_lines_scope_key" ON "purchase_order_lines" ("organization_id", "order_id", "id");
CREATE UNIQUE INDEX "purchase_order_lines_material_key"
    ON "purchase_order_lines" ("organization_id", "order_id", "material_id");
CREATE INDEX "purchase_order_lines_organization_id_material_id_idx"
    ON "purchase_order_lines" ("organization_id", "material_id");

CREATE FUNCTION "purchase_order_lines_require_draft"() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog AS $draft$
DECLARE
    affected_line public.purchase_order_lines;
BEGIN
    IF TG_OP = 'DELETE' THEN
        affected_line := OLD;
    ELSE
        affected_line := NEW;
        IF affected_line.received_quantity <> 0 THEN
            RAISE EXCEPTION 'A new purchase order line must start with zero received quantity' USING ERRCODE = '23514';
        END IF;
    END IF;

    PERFORM 1 FROM public.purchase_orders
    WHERE organization_id = affected_line.organization_id AND id = affected_line.order_id AND status = 'BORRADOR'
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Purchase order lines may be added or deleted only in a draft' USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$draft$;

REVOKE ALL ON FUNCTION "purchase_order_lines_require_draft"() FROM PUBLIC;

CREATE TRIGGER "purchase_order_lines_require_draft"
    BEFORE INSERT OR DELETE ON "purchase_order_lines"
    FOR EACH ROW EXECUTE FUNCTION "purchase_order_lines_require_draft"();

CREATE TABLE "purchase_approval_limits" (
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "max_amount" DECIMAL(18,2) NOT NULL,
    "changed_by_user_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "purchase_approval_limits_pkey" PRIMARY KEY ("organization_id", "user_id"),
    CONSTRAINT "purchase_approval_limits_bounds" CHECK ("max_amount" >= 0 AND "max_amount" <> 'NaN'::DECIMAL),
    CONSTRAINT "purchase_approval_limits_member_fkey" FOREIGN KEY ("user_id", "organization_id")
        REFERENCES "memberships" ("user_id", "organization_id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "purchase_approval_limits_editor_fkey" FOREIGN KEY ("changed_by_user_id", "organization_id")
        REFERENCES "memberships" ("user_id", "organization_id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE TABLE "purchase_receipts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "reference" VARCHAR(120) NOT NULL,
    "request_id" UUID NOT NULL,
    "payload_hash" VARCHAR(64) NOT NULL,
    "order_status" "purchase_order_status" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "purchase_receipts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "purchase_receipts_reference_not_blank" CHECK ("reference" <> '' AND "reference" = btrim("reference")),
    CONSTRAINT "purchase_receipts_payload_hash_format" CHECK ("payload_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "purchase_receipts_order_status" CHECK ("order_status" IN ('PARCIAL', 'RECIBIDA')),
    CONSTRAINT "purchase_receipts_order_fkey" FOREIGN KEY ("organization_id", "order_id")
        REFERENCES "purchase_orders" ("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "purchase_receipts_actor_fkey" FOREIGN KEY ("actor_user_id", "organization_id")
        REFERENCES "memberships" ("user_id", "organization_id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "purchase_receipts_warehouse_fkey" FOREIGN KEY ("organization_id", "warehouse_id")
        REFERENCES "warehouses" ("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "purchase_receipts_scope_key" ON "purchase_receipts" ("organization_id", "order_id", "id");
CREATE UNIQUE INDEX "purchase_receipts_request_key" ON "purchase_receipts" ("organization_id", "actor_user_id", "request_id");
CREATE INDEX "purchase_receipts_organization_id_warehouse_id_idx"
    ON "purchase_receipts" ("organization_id", "warehouse_id");

CREATE TABLE "purchase_receipt_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "order_line_id" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "stock_movement_id" UUID NOT NULL,

    CONSTRAINT "purchase_receipt_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "purchase_receipt_lines_quantity_bounds" CHECK ("quantity" > 0 AND "quantity" <> 'NaN'::DECIMAL),
    CONSTRAINT "purchase_receipt_lines_receipt_fkey" FOREIGN KEY ("organization_id", "order_id", "receipt_id")
        REFERENCES "purchase_receipts" ("organization_id", "order_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "purchase_receipt_lines_order_line_fkey" FOREIGN KEY ("organization_id", "order_id", "order_line_id")
        REFERENCES "purchase_order_lines" ("organization_id", "order_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "purchase_receipt_lines_stock_movement_fkey" FOREIGN KEY ("organization_id", "stock_movement_id")
        REFERENCES "stock_movements" ("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "purchase_receipt_lines_order_line_key"
    ON "purchase_receipt_lines" ("organization_id", "order_id", "receipt_id", "order_line_id");
CREATE UNIQUE INDEX "purchase_receipt_lines_stock_movement_key"
    ON "purchase_receipt_lines" ("organization_id", "stock_movement_id");
CREATE INDEX "purchase_receipt_lines_order_line_idx"
    ON "purchase_receipt_lines" ("organization_id", "order_id", "order_line_id");

CREATE TABLE "purchase_order_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "from_status" "purchase_order_status",
    "to_status" "purchase_order_status" NOT NULL,
    "reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "purchase_order_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "purchase_order_events_transition" CHECK (
        CASE "from_status"
            WHEN 'BORRADOR' THEN "to_status" IN ('BORRADOR', 'PENDIENTE', 'CANCELADA')
            WHEN 'PENDIENTE' THEN "to_status" IN ('APROBADA', 'RECHAZADA', 'CANCELADA')
            WHEN 'APROBADA' THEN "to_status" IN ('PARCIAL', 'RECIBIDA', 'CANCELADA')
            WHEN 'PARCIAL' THEN "to_status" IN ('PARCIAL', 'RECIBIDA')
            ELSE "from_status" IS NULL AND "to_status" = 'BORRADOR'
        END
    ),
    CONSTRAINT "purchase_order_events_reason" CHECK (
        CASE WHEN "to_status" IN ('RECHAZADA', 'CANCELADA')
            THEN "reason" IS NOT NULL AND "reason" <> '' AND "reason" = btrim("reason")
            ELSE "reason" IS NULL OR ("reason" <> '' AND "reason" = btrim("reason"))
        END
    ),
    CONSTRAINT "purchase_order_events_order_fkey" FOREIGN KEY ("organization_id", "order_id")
        REFERENCES "purchase_orders" ("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "purchase_order_events_actor_fkey" FOREIGN KEY ("actor_user_id", "organization_id")
        REFERENCES "memberships" ("user_id", "organization_id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE INDEX "purchase_order_events_history_idx"
    ON "purchase_order_events" ("organization_id", "order_id", "created_at", "id");

GRANT SELECT ON TABLE "suppliers", "purchase_orders", "purchase_order_lines", "purchase_approval_limits",
    "purchase_receipts", "purchase_receipt_lines", "purchase_order_events" TO nexus_app;

GRANT INSERT ("organization_id", "code", "name") ON TABLE "suppliers" TO nexus_app;
GRANT INSERT ("organization_id", "supplier_id", "created_by_user_id", "status", "total")
    ON TABLE "purchase_orders" TO nexus_app;
GRANT UPDATE ("supplier_id", "status", "total") ON TABLE "purchase_orders" TO nexus_app;
GRANT INSERT ("organization_id", "order_id", "material_id", "quantity", "received_quantity", "unit_price", "line_total")
    ON TABLE "purchase_order_lines" TO nexus_app;
GRANT UPDATE ("received_quantity") ON TABLE "purchase_order_lines" TO nexus_app;
GRANT DELETE ON TABLE "purchase_order_lines" TO nexus_app;
GRANT INSERT ("organization_id", "user_id", "max_amount", "changed_by_user_id")
    ON TABLE "purchase_approval_limits" TO nexus_app;
GRANT UPDATE ("max_amount", "changed_by_user_id", "updated_at") ON TABLE "purchase_approval_limits" TO nexus_app;
GRANT DELETE ON TABLE "purchase_approval_limits" TO nexus_app;
GRANT INSERT ("organization_id", "order_id", "actor_user_id", "warehouse_id", "reference", "request_id", "payload_hash", "order_status")
    ON TABLE "purchase_receipts" TO nexus_app;
GRANT INSERT ("organization_id", "order_id", "receipt_id", "order_line_id", "quantity", "stock_movement_id")
    ON TABLE "purchase_receipt_lines" TO nexus_app;
GRANT INSERT ("organization_id", "order_id", "actor_user_id", "from_status", "to_status", "reason")
    ON TABLE "purchase_order_events" TO nexus_app;

COMMIT;

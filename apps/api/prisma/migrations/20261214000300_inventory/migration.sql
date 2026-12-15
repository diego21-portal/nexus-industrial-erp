BEGIN;

ALTER TABLE "organization_roles"
    DROP CONSTRAINT "organization_roles_permission_set",
    ADD CONSTRAINT "organization_roles_permission_set" CHECK (
        cardinality("permissions") BETWEEN 1 AND 4
        AND array_ndims("permissions") = 1
        AND cardinality("permissions") = (
            (('MEMBERS_READ'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('MEMBERS_MANAGE'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('INVENTORY_READ'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
            + (('INVENTORY_MANAGE'::"organization_permission" = ANY ("permissions")) IS TRUE)::INTEGER
        )
        AND (
            NOT ('MEMBERS_MANAGE'::"organization_permission" = ANY ("permissions"))
            OR 'MEMBERS_READ'::"organization_permission" = ANY ("permissions")
        )
        AND (
            NOT ('INVENTORY_MANAGE'::"organization_permission" = ANY ("permissions"))
            OR 'INVENTORY_READ'::"organization_permission" = ANY ("permissions")
        )
    );

CREATE TYPE "stock_movement_kind" AS ENUM ('IN', 'OUT', 'RESERVE', 'CONSUME', 'RELEASE');

CREATE TABLE "materials" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "sku" VARCHAR(64) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "unit" VARCHAR(32) NOT NULL,
    "is_divisible" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "materials_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "materials_sku_normalized" CHECK ("sku" <> '' AND "sku" = upper(btrim("sku"))),
    CONSTRAINT "materials_details_not_blank" CHECK (btrim("name") <> '' AND btrim("unit") <> ''),
    CONSTRAINT "materials_organization_id_fkey" FOREIGN KEY ("organization_id")
        REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "materials_organization_id_id_key" ON "materials"("organization_id", "id");
CREATE UNIQUE INDEX "materials_organization_id_sku_key" ON "materials"("organization_id", "sku");

CREATE TABLE "warehouses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "warehouses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "warehouses_code_normalized" CHECK ("code" <> '' AND "code" = upper(btrim("code"))),
    CONSTRAINT "warehouses_name_not_blank" CHECK (btrim("name") <> ''),
    CONSTRAINT "warehouses_organization_id_fkey" FOREIGN KEY ("organization_id")
        REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "warehouses_organization_id_id_key" ON "warehouses"("organization_id", "id");
CREATE UNIQUE INDEX "warehouses_organization_id_code_key" ON "warehouses"("organization_id", "code");

CREATE TABLE "stock_balances" (
    "organization_id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "physical" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "reserved" DECIMAL(18,3) NOT NULL DEFAULT 0,

    CONSTRAINT "stock_balances_pkey" PRIMARY KEY ("organization_id", "material_id", "warehouse_id"),
    CONSTRAINT "stock_balances_bounds" CHECK (
        "physical" <> 'NaN'::DECIMAL AND "reserved" >= 0 AND "reserved" <= "physical"
    ),
    CONSTRAINT "stock_balances_material_fkey" FOREIGN KEY ("organization_id", "material_id")
        REFERENCES "materials"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "stock_balances_warehouse_fkey" FOREIGN KEY ("organization_id", "warehouse_id")
        REFERENCES "warehouses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE INDEX "stock_balances_organization_id_warehouse_id_idx"
    ON "stock_balances"("organization_id", "warehouse_id");

CREATE TABLE "stock_reservations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "remaining" DECIMAL(18,3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_reservations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_reservations_bounds" CHECK (
        "quantity" <> 'NaN'::DECIMAL AND "quantity" > 0 AND "remaining" >= 0 AND "remaining" <= "quantity"
    ),
    CONSTRAINT "stock_reservations_material_fkey" FOREIGN KEY ("organization_id", "material_id")
        REFERENCES "materials"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "stock_reservations_warehouse_fkey" FOREIGN KEY ("organization_id", "warehouse_id")
        REFERENCES "warehouses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "stock_reservations_scope_key"
    ON "stock_reservations"("organization_id", "id", "material_id", "warehouse_id");
CREATE INDEX "stock_reservations_organization_id_material_id_idx"
    ON "stock_reservations"("organization_id", "material_id");
CREATE INDEX "stock_reservations_organization_id_warehouse_id_idx"
    ON "stock_reservations"("organization_id", "warehouse_id");

CREATE TABLE "stock_movements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "material_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "kind" "stock_movement_kind" NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "physical_delta" DECIMAL(18,3) NOT NULL,
    "reserved_delta" DECIMAL(18,3) NOT NULL,
    "reason" VARCHAR(500),
    "request_id" UUID NOT NULL,
    "reservation_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_movements_positive_quantity" CHECK ("quantity" <> 'NaN'::DECIMAL AND "quantity" > 0),
    CONSTRAINT "stock_movements_reason_not_blank" CHECK ("reason" IS NULL OR btrim("reason") <> ''),
    CONSTRAINT "stock_movements_origin" CHECK (
        ("kind" IN ('IN', 'OUT') AND "reservation_id" IS NULL AND "reason" IS NOT NULL)
        OR ("kind" IN ('RESERVE', 'CONSUME', 'RELEASE') AND "reservation_id" IS NOT NULL)
    ),
    CONSTRAINT "stock_movements_deltas" CHECK (
        CASE "kind"
            WHEN 'IN' THEN "physical_delta" = "quantity" AND "reserved_delta" = 0
            WHEN 'OUT' THEN "physical_delta" = -"quantity" AND "reserved_delta" = 0
            WHEN 'RESERVE' THEN "physical_delta" = 0 AND "reserved_delta" = "quantity"
            WHEN 'CONSUME' THEN "physical_delta" = -"quantity" AND "reserved_delta" = -"quantity"
            WHEN 'RELEASE' THEN "physical_delta" = 0 AND "reserved_delta" = -"quantity"
            ELSE FALSE
        END
    ),
    CONSTRAINT "stock_movements_material_fkey" FOREIGN KEY ("organization_id", "material_id")
        REFERENCES "materials"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "stock_movements_warehouse_fkey" FOREIGN KEY ("organization_id", "warehouse_id")
        REFERENCES "warehouses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "stock_movements_actor_fkey" FOREIGN KEY ("actor_user_id", "organization_id")
        REFERENCES "memberships"("user_id", "organization_id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "stock_movements_reservation_fkey"
        FOREIGN KEY ("organization_id", "reservation_id", "material_id", "warehouse_id")
        REFERENCES "stock_reservations"("organization_id", "id", "material_id", "warehouse_id")
        ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "stock_movements_request_key"
    ON "stock_movements"("organization_id", "actor_user_id", "request_id");
CREATE UNIQUE INDEX "stock_movements_one_reserve_per_reservation"
    ON "stock_movements"("reservation_id") WHERE "kind" = 'RESERVE';
CREATE INDEX "stock_movements_organization_id_created_at_id_idx"
    ON "stock_movements"("organization_id", "created_at" DESC, "id" DESC);
CREATE INDEX "stock_movements_organization_id_material_id_warehouse_id_idx"
    ON "stock_movements"("organization_id", "material_id", "warehouse_id");
CREATE INDEX "stock_movements_organization_id_warehouse_id_idx"
    ON "stock_movements"("organization_id", "warehouse_id");
CREATE INDEX "stock_movements_organization_id_reservation_id_idx"
    ON "stock_movements"("organization_id", "reservation_id");

GRANT SELECT ON TABLE "materials", "warehouses", "stock_balances", "stock_reservations", "stock_movements"
    TO nexus_app;
GRANT INSERT ("organization_id", "sku", "name", "unit", "is_divisible") ON TABLE "materials" TO nexus_app;
GRANT INSERT ("organization_id", "code", "name") ON TABLE "warehouses" TO nexus_app;
GRANT INSERT ("organization_id", "material_id", "warehouse_id")
    ON TABLE "stock_balances" TO nexus_app;
GRANT INSERT ("organization_id", "material_id", "warehouse_id", "quantity", "remaining")
    ON TABLE "stock_reservations" TO nexus_app;
GRANT INSERT (
    "organization_id", "material_id", "warehouse_id", "actor_user_id", "kind", "quantity",
    "physical_delta", "reserved_delta", "reason", "request_id", "reservation_id"
) ON TABLE "stock_movements" TO nexus_app;
GRANT UPDATE ("physical", "reserved") ON TABLE "stock_balances" TO nexus_app;
GRANT UPDATE ("remaining") ON TABLE "stock_reservations" TO nexus_app;

COMMIT;

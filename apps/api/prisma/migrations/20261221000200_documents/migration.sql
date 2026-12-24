BEGIN;

ALTER TABLE "organization_roles"
    DROP CONSTRAINT "organization_roles_permission_set",
    ADD CONSTRAINT "organization_roles_permission_set" CHECK (
        cardinality("permissions") BETWEEN 1 AND 17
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
    );

CREATE TABLE "documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "documents_code_normalized" CHECK ("code" <> '' AND "code" = upper(btrim("code"))),
    CONSTRAINT "documents_name_not_blank" CHECK (btrim("name") <> ''),
    CONSTRAINT "documents_organization_id_fkey" FOREIGN KEY ("organization_id")
        REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "documents_organization_id_id_key" ON "documents"("organization_id", "id");
CREATE UNIQUE INDEX "documents_organization_id_code_key" ON "documents"("organization_id", "code");

CREATE TABLE "document_revisions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "content" BYTEA NOT NULL,
    "byte_length" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "upload_request_id" UUID NOT NULL,
    "uploaded_by_user_id" UUID NOT NULL,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "document_revisions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "document_revisions_number_positive" CHECK ("number" > 0),
    CONSTRAINT "document_revisions_content_valid" CHECK (
        "byte_length" BETWEEN 1 AND 2097152
        AND "byte_length" = octet_length("content")
        AND "sha256" = encode(pg_catalog.sha256("content"), 'hex')
    ),
    CONSTRAINT "document_revisions_approval_valid" CHECK (
        ("approved_by_user_id" IS NULL AND "approved_at" IS NULL)
        OR ("approved_by_user_id" IS NOT NULL AND "approved_at" IS NOT NULL
            AND "approved_by_user_id" <> "uploaded_by_user_id"
            AND "approved_at" >= "created_at")
    ),
    CONSTRAINT "document_revisions_document_fkey" FOREIGN KEY ("organization_id", "document_id")
        REFERENCES "documents"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "document_revisions_uploader_fkey" FOREIGN KEY ("uploaded_by_user_id", "organization_id")
        REFERENCES "memberships"("user_id", "organization_id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "document_revisions_approver_fkey" FOREIGN KEY ("approved_by_user_id", "organization_id")
        REFERENCES "memberships"("user_id", "organization_id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "document_revisions_organization_id_id_key"
    ON "document_revisions"("organization_id", "id");
CREATE UNIQUE INDEX "document_revisions_scope_key"
    ON "document_revisions"("organization_id", "document_id", "id");
CREATE UNIQUE INDEX "document_revisions_number_key"
    ON "document_revisions"("organization_id", "document_id", "number");
CREATE UNIQUE INDEX "document_revisions_request_key"
    ON "document_revisions"("organization_id", "document_id", "uploaded_by_user_id", "upload_request_id");

ALTER TABLE "work_order_events"
    DROP CONSTRAINT "work_order_events_valid",
    ADD CONSTRAINT "work_order_events_valid" CHECK (
        "payload_hash" ~ '^[0-9a-f]{64}$'
        AND (("version" = 1 AND "from_status" IS NULL AND "action" = 'create' AND "to_status" = 'SOLICITADA')
            OR ("version" > 1 AND "from_status" IS NOT NULL AND "action" IN (
                'evaluate', 'approve', 'plan', 'assign', 'reassign', 'reserve', 'release',
                'start', 'consume', 'submit', 'return', 'close', 'cancel', 'attach-document'
            )))
        AND ("action" NOT IN ('cancel', 'return', 'submit', 'close', 'attach-document')
            OR ("note" IS NOT NULL AND btrim("note") <> ''))
        AND ("action" <> 'attach-document' OR (
            "from_status" = "to_status"
            AND "from_status" IN ('SOLICITADA', 'EVALUADA', 'APROBADA', 'PLANIFICADA', 'ASIGNADA')
        ))
    );

CREATE UNIQUE INDEX "work_order_events_order_reference_key"
    ON "work_order_events"("organization_id", "order_id", "id");

CREATE TABLE "work_order_documents" (
    "organization_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "revision_id" UUID NOT NULL,
    "work_order_event_id" UUID NOT NULL,

    CONSTRAINT "work_order_documents_pkey" PRIMARY KEY ("organization_id", "order_id", "document_id"),
    CONSTRAINT "work_order_documents_order_fkey" FOREIGN KEY ("organization_id", "order_id")
        REFERENCES "work_orders"("organization_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "work_order_documents_revision_fkey" FOREIGN KEY ("organization_id", "document_id", "revision_id")
        REFERENCES "document_revisions"("organization_id", "document_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "work_order_documents_event_fkey" FOREIGN KEY ("organization_id", "order_id", "work_order_event_id")
        REFERENCES "work_order_events"("organization_id", "order_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "work_order_documents_event_key"
    ON "work_order_documents"("organization_id", "order_id", "work_order_event_id");

ALTER TABLE "audit_events"
    ADD COLUMN "document_id" UUID,
    ADD COLUMN "document_revision_id" UUID,
    ADD CONSTRAINT "audit_events_document_fkey"
        FOREIGN KEY ("organization_id", "document_id") REFERENCES "documents"("organization_id", "id")
        ON DELETE RESTRICT ON UPDATE NO ACTION,
    ADD CONSTRAINT "audit_events_document_revision_fkey"
        FOREIGN KEY ("organization_id", "document_id", "document_revision_id")
        REFERENCES "document_revisions"("organization_id", "document_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    ADD CONSTRAINT "audit_events_document_scope" CHECK (
        ("document_id" IS NULL AND "document_revision_id" IS NULL)
        OR ("document_id" IS NOT NULL AND "organization_id" IS NOT NULL AND "user_id" IS NOT NULL)
    );

CREATE FUNCTION "document_revision_approval_is_final"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $function$
BEGIN
    IF OLD.approved_at IS NOT NULL AND (
        NEW.approved_at IS DISTINCT FROM OLD.approved_at
        OR NEW.approved_by_user_id IS DISTINCT FROM OLD.approved_by_user_id
    ) THEN
        RAISE EXCEPTION 'Document revision approval is final' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE TRIGGER "document_revisions_preserve_approval"
    BEFORE UPDATE OF "approved_at", "approved_by_user_id" ON "document_revisions"
    FOR EACH ROW EXECUTE FUNCTION "document_revision_approval_is_final"();

CREATE FUNCTION "work_order_document_has_approval_and_event"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.document_revisions AS revision
        WHERE (revision.organization_id, revision.document_id, revision.id) =
            (NEW.organization_id, NEW.document_id, NEW.revision_id)
            AND revision.approved_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'An attachment requires an approved revision' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM public.work_order_events AS event
        WHERE (event.organization_id, event.order_id, event.id) =
            (NEW.organization_id, NEW.order_id, NEW.work_order_event_id)
            AND event.action = 'attach-document'
    ) THEN
        RAISE EXCEPTION 'An attachment requires its own work order event' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE TRIGGER "work_order_documents_validate_links"
    BEFORE INSERT ON "work_order_documents"
    FOR EACH ROW EXECUTE FUNCTION "work_order_document_has_approval_and_event"();

REVOKE EXECUTE ON FUNCTION "document_revision_approval_is_final"() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION "work_order_document_has_approval_and_event"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "document_revision_approval_is_final"() TO nexus_app;
GRANT EXECUTE ON FUNCTION "work_order_document_has_approval_and_event"() TO nexus_app;

GRANT SELECT ON TABLE "documents", "document_revisions", "work_order_documents" TO nexus_app;
GRANT INSERT ("organization_id", "code", "name") ON TABLE "documents" TO nexus_app;
GRANT INSERT ("organization_id", "document_id", "number", "content", "byte_length", "sha256",
    "upload_request_id", "uploaded_by_user_id") ON TABLE "document_revisions" TO nexus_app;
GRANT UPDATE ("approved_at", "approved_by_user_id") ON TABLE "document_revisions" TO nexus_app;
GRANT INSERT ("organization_id", "order_id", "document_id", "revision_id", "work_order_event_id")
    ON TABLE "work_order_documents" TO nexus_app;
GRANT INSERT ("document_id", "document_revision_id") ON TABLE "audit_events" TO nexus_app;

COMMIT;

-- QA-19 a QA-21. Run on a quiescent v0.8 database after backup and restore.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';

WITH business AS (
    SELECT 'documents' AS source, organization_id AS tenant, to_jsonb(d) AS item FROM documents AS d
    UNION ALL
    SELECT 'revisions', organization_id, to_jsonb(r) - 'content' FROM document_revisions AS r
    UNION ALL
    SELECT 'attachments', organization_id, to_jsonb(l) FROM work_order_documents AS l
), fingerprints AS (
    SELECT source, tenant, sha256(convert_to(item::text, 'UTF8')) AS digest FROM business
)
SELECT source, count(*), encode(sha256(string_agg(digest, ''::bytea ORDER BY digest)), 'hex')
FROM fingerprints GROUP BY source, tenant ORDER BY source, tenant;

DO $verify$
BEGIN
    IF EXISTS (
        SELECT 1 FROM document_revisions
        WHERE byte_length <> octet_length(content) OR sha256 <> encode(sha256(content), 'hex')
    ) THEN
        RAISE EXCEPTION 'La revisión del plano tiene un contenido distinto del registrado.';
    END IF;
    IF EXISTS (
        SELECT 1 FROM work_order_documents AS l
        JOIN document_revisions AS r
          ON (r.organization_id, r.document_id, r.id) = (l.organization_id, l.document_id, l.revision_id)
        JOIN work_order_events AS e
          ON (e.organization_id, e.order_id, e.id) = (l.organization_id, l.order_id, l.work_order_event_id)
        WHERE r.approved_at IS NULL OR r.approved_at > e.created_at OR e.action <> 'attach-document'
    ) THEN
        RAISE EXCEPTION 'Hay un plano adjunto sin revisión aprobada o sin evento de vinculación.';
    END IF;
END;
$verify$;
COMMIT;

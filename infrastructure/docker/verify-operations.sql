-- Compare inbox read receipts after backup and restore on a quiescent database.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';

WITH fingerprints AS (
    SELECT organization_id, sha256(convert_to(to_jsonb(r)::text, 'UTF8')) AS digest
    FROM work_order_notice_reads AS r
)
SELECT 'notice_reads', count(*), encode(sha256(string_agg(digest, ''::bytea ORDER BY digest)), 'hex')
FROM fingerprints
GROUP BY organization_id
ORDER BY organization_id;

DO $verify$
BEGIN
    IF EXISTS (
        SELECT 1 FROM work_order_notice_reads AS r
        JOIN work_order_events AS e ON (e.organization_id, e.id) = (r.organization_id, r.event_id)
        WHERE e.assignee_id IS DISTINCT FROM r.user_id
           OR e.action NOT IN ('assign', 'reassign', 'schedule', 'unschedule') OR r.read_at < e.created_at
    ) THEN
        RAISE EXCEPTION 'Un acuse no corresponde al evento o al destinatario del aviso.';
    END IF;
END;
$verify$;
COMMIT;

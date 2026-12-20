-- QA-16 a QA-18. Compare preventive-maintenance data after restore.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';

WITH rows AS (
    SELECT 'assets' AS source, organization_id AS tenant, to_jsonb(t) AS item FROM assets AS t
    UNION ALL SELECT 'maintenance', organization_id, to_jsonb(t) FROM maintenance_plans AS t
), fingerprints AS (
    SELECT source, tenant, sha256(convert_to(item::text, 'UTF8')) AS digest FROM rows
)
SELECT source, count(*), encode(sha256(string_agg(digest, ''::bytea ORDER BY digest)), 'hex')
FROM fingerprints
GROUP BY source, tenant
ORDER BY source, tenant;

DO $verify$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM work_orders AS w
        JOIN maintenance_plans AS p ON (p.organization_id, p.id) = (w.organization_id, w.maintenance_plan_id)
        LEFT JOIN work_order_events AS e
            ON (e.organization_id, e.order_id) = (w.organization_id, w.id) AND e.version = 1
        LEFT JOIN audit_events AS a ON (a.organization_id, a.work_order_event_id) = (e.organization_id, e.id)
        WHERE a.asset_id IS DISTINCT FROM p.asset_id OR a.maintenance_plan_id IS DISTINCT FROM p.id
    ) THEN
        RAISE EXCEPTION 'Hay diferencias entre el origen preventivo y la auditoría de creación.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM maintenance_plans AS p
        JOIN work_orders AS w ON (w.organization_id, w.maintenance_plan_id) = (p.organization_id, p.id)
        GROUP BY p.id
        HAVING p.next_due_date <> max(w.maintenance_due_date) + p.interval_days
    ) THEN
        RAISE EXCEPTION 'Hay diferencias entre el próximo vencimiento y las órdenes preventivas.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM (
            SELECT w.maintenance_due_date AS due_date, p.interval_days,
                   lag(w.maintenance_due_date) OVER (PARTITION BY p.id ORDER BY w.maintenance_due_date) AS previous
            FROM maintenance_plans AS p
            JOIN work_orders AS w ON (w.organization_id, w.maintenance_plan_id) = (p.organization_id, p.id)
        ) AS timeline WHERE due_date <> previous + interval_days
    ) THEN
        RAISE EXCEPTION 'Falta un vencimiento en el historial preventivo.';
    END IF;
END;
$verify$;
COMMIT;

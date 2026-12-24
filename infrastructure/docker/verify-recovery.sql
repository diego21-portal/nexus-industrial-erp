-- QA-12. Compare the tab-separated outputs in two quiescent, disposable v0.6 databases.
-- Omit accounts, sessions and CSRF challenges. No individual record leaves PostgreSQL.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';

-- Include every business column, grouped by table and tenant. Hash each row
-- before ordering to bound the size of the aggregate on the small demo dataset.
WITH business AS (
    SELECT 'organizations' AS source, id AS tenant, to_jsonb(t) AS item FROM organizations AS t
    UNION ALL SELECT 'memberships', organization_id, to_jsonb(t) FROM memberships AS t
    UNION ALL SELECT 'roles', organization_id, to_jsonb(t) FROM organization_roles AS t
    UNION ALL SELECT 'materials', organization_id, to_jsonb(t) FROM materials AS t
    UNION ALL SELECT 'warehouses', organization_id, to_jsonb(t) FROM warehouses AS t
    UNION ALL SELECT 'balances', organization_id, to_jsonb(t) FROM stock_balances AS t
    UNION ALL SELECT 'reservations', organization_id, to_jsonb(t) FROM stock_reservations AS t
    UNION ALL SELECT 'movements', organization_id, to_jsonb(t) FROM stock_movements AS t
    UNION ALL SELECT 'suppliers', organization_id, to_jsonb(t) FROM suppliers AS t
    UNION ALL SELECT 'limits', organization_id, to_jsonb(t) FROM purchase_approval_limits AS t
    UNION ALL SELECT 'purchases', organization_id, to_jsonb(t) FROM purchase_orders AS t
    UNION ALL SELECT 'purchase_lines', organization_id, to_jsonb(t) FROM purchase_order_lines AS t
    UNION ALL SELECT 'purchase_events', organization_id, to_jsonb(t) FROM purchase_order_events AS t
    UNION ALL SELECT 'receipts', organization_id, to_jsonb(t) FROM purchase_receipts AS t
    UNION ALL SELECT 'receipt_lines', organization_id, to_jsonb(t) FROM purchase_receipt_lines AS t
    UNION ALL SELECT 'orders', organization_id, to_jsonb(t) FROM work_orders AS t
    UNION ALL SELECT 'lines', organization_id, to_jsonb(t) FROM work_order_lines AS t
    UNION ALL SELECT 'history', organization_id, to_jsonb(t) FROM work_order_events AS t
    UNION ALL SELECT 'audit', organization_id, to_jsonb(t) FROM audit_events AS t
), fingerprints AS (
    SELECT source, tenant, sha256(convert_to(item::text, 'UTF8')) AS digest FROM business
)
SELECT source, count(*), encode(sha256(string_agg(digest, ''::bytea ORDER BY digest)), 'hex')
FROM fingerprints
GROUP BY source, tenant
ORDER BY source, tenant;

DO $verify$
BEGIN
    IF EXISTS (
        WITH totals AS (
            SELECT organization_id, material_id, warehouse_id,
                   sum(physical_delta) AS physical, sum(reserved_delta) AS reserved
            FROM stock_movements GROUP BY 1, 2, 3
        ), pending AS (
            SELECT organization_id, material_id, warehouse_id, sum(remaining) AS held
            FROM stock_reservations GROUP BY 1, 2, 3
        )
        SELECT 1 FROM totals AS t
        FULL JOIN stock_balances AS b USING (organization_id, material_id, warehouse_id)
        FULL JOIN pending AS p USING (organization_id, material_id, warehouse_id)
        WHERE b.physical IS DISTINCT FROM t.physical OR b.reserved IS DISTINCT FROM t.reserved
           OR b.reserved IS DISTINCT FROM coalesce(p.held, 0)
    ) THEN
        RAISE EXCEPTION 'Hay diferencias entre el Kardex, las reservas y los saldos.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM work_orders AS w
        LEFT JOIN work_order_events AS e ON (e.organization_id, e.order_id) = (w.organization_id, w.id)
        LEFT JOIN audit_events AS a ON (a.organization_id, a.work_order_event_id) = (e.organization_id, e.id)
        GROUP BY w.id
        HAVING count(e.id) <> w.version OR max(e.version) <> w.version
           OR count(a.id) <> w.version OR bool_or(e.version = w.version AND e.to_status <> w.status)
           OR bool_or(a.user_id <> e.actor_user_id OR a.kind <> 'WORK_ORDER_' || upper(replace(e.action, '-', '_')))
    ) THEN
        RAISE EXCEPTION 'Hay diferencias entre la orden, el historial y la auditoría.';
    END IF;
END;
$verify$;
COMMIT;

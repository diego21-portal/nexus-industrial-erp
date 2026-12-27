-- QA-22 a QA-24. Compare scheduler records in a backup and a restored v0.9 database.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';

WITH business AS (
    SELECT 'bookings' AS source, organization_id AS tenant, to_jsonb(b) AS item FROM production_bookings AS b
    UNION ALL
    SELECT 'dependencies', organization_id, to_jsonb(d) FROM production_dependencies AS d
), fingerprints AS (
    SELECT source, tenant, sha256(convert_to(item::text, 'UTF8')) AS digest FROM business
)
SELECT source, count(*), encode(sha256(string_agg(digest, ''::bytea ORDER BY digest)), 'hex')
FROM fingerprints
GROUP BY source, tenant ORDER BY source, tenant;

DO $verify$
BEGIN
    IF EXISTS (
        SELECT 1 FROM production_bookings AS l
        JOIN production_bookings AS r
          ON (l.organization_id, l.asset_id) = (r.organization_id, r.asset_id)
         AND l.order_id < r.order_id
        WHERE l.released_at IS NULL AND r.released_at IS NULL
          AND l.starts_at < r.ends_at AND r.starts_at < l.ends_at
    ) THEN
        RAISE EXCEPTION 'Hay franjas activas de una máquina que se solapan.';
    END IF;
    IF EXISTS (
        SELECT 1 FROM production_dependencies AS d
        JOIN production_bookings AS p
          ON (p.organization_id, p.order_id) = (d.organization_id, d.predecessor_id)
        JOIN production_bookings AS n
          ON (n.organization_id, n.order_id) = (d.organization_id, d.order_id)
        WHERE p.released_at IS NULL AND n.released_at IS NULL AND p.ends_at > n.starts_at
    ) THEN
        RAISE EXCEPTION 'Hay franjas incompatibles con una dependencia vigente.';
    END IF;
    IF EXISTS (
        WITH RECURSIVE reach(organization_id, order_id, ancestor_id) AS (
            SELECT organization_id, order_id, predecessor_id FROM production_dependencies
            UNION
            SELECT r.organization_id, r.order_id, d.predecessor_id FROM reach AS r
            JOIN production_dependencies AS d
              ON (d.organization_id, d.order_id) = (r.organization_id, r.ancestor_id)
        )
        SELECT 1 FROM reach WHERE order_id = ancestor_id
    ) THEN
        RAISE EXCEPTION 'El grafo de dependencias tiene un ciclo.';
    END IF;
    IF EXISTS (
        SELECT 1 FROM production_bookings AS b
        JOIN work_orders AS w ON (w.organization_id, w.id) = (b.organization_id, b.order_id)
        WHERE b.released_at IS NULL AND w.status = 'CANCELADA'
    ) THEN
        RAISE EXCEPTION 'Una OT cancelada conserva una franja activa.';
    END IF;
END;
$verify$;
COMMIT;

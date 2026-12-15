BEGIN;

-- PostgreSQL requires the new enum values to be committed before a constraint uses them.
ALTER TYPE "organization_permission" ADD VALUE 'INVENTORY_READ';
ALTER TYPE "organization_permission" ADD VALUE 'INVENTORY_MANAGE';

COMMIT;

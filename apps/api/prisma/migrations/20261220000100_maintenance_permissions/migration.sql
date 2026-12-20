-- New values must commit before the CHECK in the next migration references them.
BEGIN;
ALTER TYPE "organization_permission" ADD VALUE 'MAINTENANCE_READ';
ALTER TYPE "organization_permission" ADD VALUE 'MAINTENANCE_MANAGE';
COMMIT;

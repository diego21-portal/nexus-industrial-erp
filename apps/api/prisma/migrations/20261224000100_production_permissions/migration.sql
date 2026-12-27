-- The enum changes must commit before the CHECK in the next migration uses them.
BEGIN;
ALTER TYPE "organization_permission" ADD VALUE 'PRODUCTION_READ';
ALTER TYPE "organization_permission" ADD VALUE 'PRODUCTION_MANAGE';
COMMIT;

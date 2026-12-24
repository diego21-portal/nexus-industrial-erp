-- The enum changes must commit before the CHECK in the next migration uses them.
BEGIN;
ALTER TYPE "organization_permission" ADD VALUE 'DOCUMENTS_READ';
ALTER TYPE "organization_permission" ADD VALUE 'DOCUMENTS_MANAGE';
ALTER TYPE "organization_permission" ADD VALUE 'DOCUMENTS_APPROVE';
COMMIT;

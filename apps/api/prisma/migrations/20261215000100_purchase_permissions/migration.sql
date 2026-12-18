BEGIN;

ALTER TYPE "organization_permission" ADD VALUE 'PURCHASES_READ';
ALTER TYPE "organization_permission" ADD VALUE 'PURCHASES_MANAGE';
ALTER TYPE "organization_permission" ADD VALUE 'PURCHASES_APPROVE';
ALTER TYPE "organization_permission" ADD VALUE 'PURCHASES_RECEIVE';

COMMIT;

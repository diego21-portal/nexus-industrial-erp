import type { MembershipRole, OrganizationPermission } from '../generated/prisma/client.js';

export const organizationPermissions = [
  'MEMBERS_READ', 'MEMBERS_MANAGE', 'INVENTORY_READ', 'INVENTORY_MANAGE',
  'PURCHASES_READ', 'PURCHASES_MANAGE', 'PURCHASES_APPROVE', 'PURCHASES_RECEIVE',
  'WORK_ORDERS_READ', 'WORK_ORDERS_PLAN', 'WORK_ORDERS_SUPERVISE', 'WORK_ORDERS_EXECUTE',
  'MAINTENANCE_READ', 'MAINTENANCE_MANAGE',
  'DOCUMENTS_READ', 'DOCUMENTS_MANAGE', 'DOCUMENTS_APPROVE',
  'PRODUCTION_READ', 'PRODUCTION_MANAGE',
] as const satisfies readonly OrganizationPermission[];

export function effectiveOrganizationPermissions({ role, customRole }: {
  role: MembershipRole;
  customRole: { permissions: readonly OrganizationPermission[] } | null;
}): readonly OrganizationPermission[] {
  return role === 'OWNER' ? organizationPermissions : customRole?.permissions ?? [];
}

import type { MembershipRole, OrganizationPermission } from '../generated/prisma/client.js';

export const organizationPermissions = [
  'MEMBERS_READ', 'MEMBERS_MANAGE', 'INVENTORY_READ', 'INVENTORY_MANAGE',
  'PURCHASES_READ', 'PURCHASES_MANAGE', 'PURCHASES_APPROVE', 'PURCHASES_RECEIVE',
] as const satisfies readonly OrganizationPermission[];

export function effectiveOrganizationPermissions({ role, customRole }: {
  role: MembershipRole;
  customRole: { permissions: readonly OrganizationPermission[] } | null;
}): readonly OrganizationPermission[] {
  return role === 'OWNER' ? organizationPermissions : customRole?.permissions ?? [];
}

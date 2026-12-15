import type { MembershipRole, OrganizationPermission } from '../generated/prisma/client.js';

export const organizationPermissions = [
  'MEMBERS_READ', 'MEMBERS_MANAGE', 'INVENTORY_READ', 'INVENTORY_MANAGE',
] as const satisfies readonly OrganizationPermission[];

export function effectiveOrganizationPermissions({ role, customRole }: {
  role: MembershipRole;
  customRole: { permissions: readonly OrganizationPermission[] } | null;
}): readonly OrganizationPermission[] {
  return role === 'OWNER' ? organizationPermissions : customRole?.permissions ?? [];
}

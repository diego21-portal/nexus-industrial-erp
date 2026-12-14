import type { OrganizationPermission } from '../generated/prisma/client.js';

export const organizationPermissions = ['MEMBERS_READ', 'MEMBERS_MANAGE'] as const satisfies readonly OrganizationPermission[];

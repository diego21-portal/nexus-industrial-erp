import type { Prisma } from '../generated/prisma/client.js';
import { effectiveOrganizationPermissions } from './organization-permissions.js';

// Keep membership and role grants stable for the entire business transaction.
export async function activePermissions(
  transaction: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  mode: 'read' | 'write',
) {
  if (mode === 'write') {
    const [membership] = await transaction.$queryRaw<{ customRoleId: string | null }[]>`
      SELECT custom_role_id AS "customRoleId" FROM memberships
      WHERE organization_id = ${organizationId}::uuid AND user_id = ${userId}::uuid AND revoked_at IS NULL
      FOR SHARE
    `;
    if (!membership) return null;
    if (membership.customRoleId !== null) {
      await transaction.$queryRaw`
        SELECT id FROM organization_roles
        WHERE organization_id = ${organizationId}::uuid AND id = ${membership.customRoleId}::uuid
        FOR SHARE
      `;
    }
  }
  const membership = await transaction.membership.findFirst({
    where: { organizationId, userId, revokedAt: null },
    select: { role: true, customRole: { select: { permissions: true } } },
  });
  return membership ? effectiveOrganizationPermissions(membership) : null;
}

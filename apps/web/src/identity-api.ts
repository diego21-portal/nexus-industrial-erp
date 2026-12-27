import { createApiRequest, empty, list, malformed, nonemptyText, record } from './api-client.ts';
export { hasStatus, IdentityRequestError, identityErrorMessage } from './api-client.ts';

export type OrganizationRole = 'OWNER' | 'MEMBER';
export const permissionGroups = [
  { read: 'MEMBERS_READ', actions: ['MEMBERS_MANAGE'] },
  { read: 'INVENTORY_READ', actions: ['INVENTORY_MANAGE'] },
  { read: 'PURCHASES_READ', actions: ['PURCHASES_MANAGE', 'PURCHASES_APPROVE', 'PURCHASES_RECEIVE'] },
  { read: 'WORK_ORDERS_READ', actions: ['WORK_ORDERS_PLAN', 'WORK_ORDERS_SUPERVISE'] },
  // Execution only grants visibility of the operator's own orders.
  { read: 'WORK_ORDERS_EXECUTE', actions: [] },
  { read: 'MAINTENANCE_READ', actions: ['MAINTENANCE_MANAGE'] },
  { read: 'DOCUMENTS_READ', actions: ['DOCUMENTS_MANAGE', 'DOCUMENTS_APPROVE'] },
  { read: 'PRODUCTION_READ', actions: ['PRODUCTION_MANAGE'] },
] as const;
export const organizationPermissions = permissionGroups.flatMap(({ read, actions }) => [read, ...actions]);
export type OrganizationPermission = (typeof organizationPermissions)[number];

type RoleSummary = { id: string; name: string };

export type CustomRole = RoleSummary & { permissions: OrganizationPermission[] };
export type RoleInput = Pick<CustomRole, 'name' | 'permissions'>;

export type Organization = {
  id: string;
  name: string;
  role: OrganizationRole;
  permissions: OrganizationPermission[];
  customRole: RoleSummary | null;
};

type User = {
  id: string;
  email: string;
  displayName: string;
};

export type Member = {
  userId: string;
  email: string;
  displayName: string;
  role: OrganizationRole;
  customRole: RoleSummary | null;
};

export type Session = {
  user: User;
  activeOrganizationId: string | null;
  csrfToken: string;
};

function role(value: unknown): OrganizationRole {
  return value === 'OWNER' || value === 'MEMBER' ? value : malformed();
}

function roleSummary(value: unknown): RoleSummary {
  const data = record(value);
  return { id: nonemptyText(data.id), name: nonemptyText(data.name) };
}

function permissions(value: unknown): OrganizationPermission[] {
  const result = list(value, (entry) => organizationPermissions.find((permission) => permission === entry) ?? malformed());
  if (new Set(result).size !== result.length ||
      permissionGroups.some(({ read, actions }) => actions.some((action) => result.includes(action)) && !result.includes(read))) malformed();
  return result;
}

function customRole(value: unknown): CustomRole {
  const data = record(value);
  return { ...roleSummary(data), permissions: permissions(data.permissions) };
}

function session(value: unknown): Session {
  const data = record(value);
  const user = record(data.user);
  return {
    user: { id: nonemptyText(user.id), email: nonemptyText(user.email), displayName: nonemptyText(user.displayName) },
    activeOrganizationId: data.activeOrganizationId === null ? null : nonemptyText(data.activeOrganizationId),
    csrfToken: nonemptyText(data.csrfToken),
  };
}

function organization(value: unknown): Organization {
  const data = record(value);
  return {
    id: nonemptyText(data.id),
    name: nonemptyText(data.name),
    role: role(data.role),
    permissions: permissions(data.permissions),
    customRole: data.customRole === null ? null : roleSummary(data.customRole),
  };
}

function member(value: unknown): Member {
  const data = record(value);
  return {
    userId: nonemptyText(data.userId),
    email: nonemptyText(data.email),
    displayName: nonemptyText(data.displayName),
    role: role(data.role),
    customRole: data.customRole === null ? null : roleSummary(data.customRole),
  };
}

const organizationsPath = '/api/organizations';
const organizationPath = (id: string) => `${organizationsPath}/${encodeURIComponent(id)}`;
const membersPath = (id: string) => `${organizationPath(id)}/members`;
const memberPath = (id: string, userId: string) => `${membersPath(id)}/${encodeURIComponent(userId)}`;
const rolesPath = (id: string) => `${organizationPath(id)}/roles`;
const rolePath = (id: string, roleId: string) => `${rolesPath(id)}/${encodeURIComponent(roleId)}`;

export function createIdentityApi(fetchRequest: typeof fetch = fetch) {
  const { request, change } = createApiRequest(fetchRequest);

  return {
    getSession: (signal?: AbortSignal) => request('/api/auth/session', session, { signal }),
    async login(email: string, password: string) {
      const token = await request('/api/auth/csrf', (value) => nonemptyText(record(value).csrfToken));
      return change('/api/auth/login', 'POST', { email, password }, token, session);
    },
    logout: (token: string) => change('/api/auth/logout', 'POST', undefined, token, empty),
    selectOrganization: (organizationId: string, token: string) =>
      change('/api/auth/organization', 'POST', { organizationId }, token, session),
    getOrganizations: (signal?: AbortSignal) =>
      request(organizationsPath, (value) => list(value, organization), { signal }),
    createOrganization: (name: string, token: string) =>
      change(organizationsPath, 'POST', { name }, token, organization),
    getOrganization: (id: string, signal?: AbortSignal) =>
      request(organizationPath(id), organization, { signal }),
    getMembers: (id: string, signal?: AbortSignal) =>
      request(membersPath(id), (value) => list(value, member), { signal }),
    addMember: (id: string, email: string, token: string, signal?: AbortSignal) =>
      change(membersPath(id), 'POST', { email }, token, member, signal),
    revokeMember: (id: string, userId: string, token: string, signal?: AbortSignal) =>
      change(memberPath(id, userId), 'DELETE', undefined, token, empty, signal),
    setMemberRole: (id: string, userId: string, roleId: string | null, token: string, signal?: AbortSignal) =>
      change(`${memberPath(id, userId)}/role`, 'PUT', { roleId }, token, member, signal),
    getRoles: (id: string, signal?: AbortSignal) =>
      request(rolesPath(id), (value) => list(value, customRole), { signal }),
    createRole: (id: string, input: RoleInput, token: string, signal?: AbortSignal) =>
      change(rolesPath(id), 'POST', input, token, customRole, signal),
    updateRole: (id: string, roleId: string, input: RoleInput, token: string, signal?: AbortSignal) =>
      change(rolePath(id, roleId), 'PUT', input, token, customRole, signal),
    deleteRole: (id: string, roleId: string, token: string, signal?: AbortSignal) =>
      change(rolePath(id, roleId), 'DELETE', undefined, token, empty, signal),
  };
}

export const identityApi = createIdentityApi();

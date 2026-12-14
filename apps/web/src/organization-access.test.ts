import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canRevokeMember, loadOrganizationAccess } from './organization-access.ts';
import { IdentityRequestError } from './identity-api.ts';
import type { Member, Organization } from './identity-api.ts';

const a: Organization = {
  id: 'a', name: 'Taller Norte', role: 'OWNER',
  permissions: ['MEMBERS_READ', 'MEMBERS_MANAGE'], customRole: null,
};
const b: Organization = { id: 'b', name: 'Taller Sur', role: 'MEMBER', permissions: [], customRole: null };
const member: Member = {
  userId: 'user', displayName: 'Operario', email: 'operario@example.test', role: 'MEMBER', customRole: null,
};

test('una vista de miembro básico consulta solo el detalle de la empresa solicitada', async () => {
  const access = await loadOrganizationAccess({
    getOrganization: async (id) => { assert.equal(id, b.id); return b; },
    getMembers: async () => assert.fail('Consultó miembros sin permiso'),
    getRoles: async () => assert.fail('Consultó roles sin permiso'),
  }, b.id, new AbortController().signal);
  assert.deepEqual(access, { organization: b, members: [], roles: [] });
});

test('una denegación al listar miembros revalida permisos y devuelve una vista sin datos restringidos', async () => {
  const formerlyReadable: Organization = { ...b, permissions: ['MEMBERS_READ'], customRole: { id: 'read', name: 'Lectura' } };
  const observed: string[] = [];
  const details = [formerlyReadable, b];
  const access = await loadOrganizationAccess({
    getOrganization: async (id) => {
      observed.push(`detail:${id}`);
      const detail = details.shift();
      assert.ok(detail);
      return detail;
    },
    getMembers: async (id) => { observed.push(`members:${id}`); throw new IdentityRequestError(403); },
    getRoles: async () => assert.fail('Consultó roles sin ser propietario'),
  }, b.id, new AbortController().signal);
  assert.deepEqual(observed, ['detail:b', 'members:b', 'detail:b']);
  assert.deepEqual(access, { organization: b, members: [], roles: [] });
});

test('cancelar la empresa anterior descarta respuestas tardías antes de cargar su lista', async () => {
  const cancelled = new AbortController();
  let release!: (value: Organization) => void;
  const delayed = new Promise<Organization>((resolve) => { release = resolve; });
  const memberRequests: string[] = [];
  const current: Organization = { ...b, permissions: ['MEMBERS_READ'], customRole: { id: 'read', name: 'Lectura' } };
  const client = {
    getOrganization: (id: string) => id === a.id ? delayed : Promise.resolve(current),
    getMembers: async (id: string) => {
      memberRequests.push(id);
      return [{ ...member, displayName: `Miembro ${id}` }];
    },
    getRoles: async () => assert.fail('La vista actual carece de permiso para consultar roles'),
  };
  const oldAccess = loadOrganizationAccess(client, a.id, cancelled.signal);
  cancelled.abort();
  release(a);
  await assert.rejects(oldAccess, { name: 'AbortError' });
  const newAccess = await loadOrganizationAccess(client, b.id, new AbortController().signal);
  assert.deepEqual(memberRequests, [b.id]);
  assert.deepEqual(newAccess.members.map(({ displayName }) => displayName), ['Miembro b']);
});

test('solo el propietario puede revocar miembros con rol personalizado', () => {
  const delegate: Organization = { ...b, permissions: ['MEMBERS_READ', 'MEMBERS_MANAGE'] };
  const customMember: Member = { ...member, customRole: { id: 'read', name: 'Lectura' } };
  const owner: Member = { ...member, role: 'OWNER' };
  assert.equal(canRevokeMember({ ...b, permissions: ['MEMBERS_READ'] }, member), false);
  assert.equal(canRevokeMember(delegate, member), true);
  assert.equal(canRevokeMember(delegate, customMember), false);
  assert.equal(canRevokeMember(a, customMember), true);
  assert.equal(canRevokeMember(a, owner), false);
});

test('una respuesta con otra organización se descarta antes de consultar sus recursos', async () => {
  await assert.rejects(loadOrganizationAccess({
    getOrganization: async () => a,
    getMembers: async () => assert.fail('Consultó los miembros de otra empresa'),
    getRoles: async () => assert.fail('Consultó los roles de otra empresa'),
  }, b.id, new AbortController().signal), { status: 'protocol' });
});

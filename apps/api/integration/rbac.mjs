import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { hashPassword } from '../dist/auth/password.js';
import { browser, identityDatabase, localOrigin, login, startApi, status } from './identity-fixture.mjs';

const readerPermissions = ['MEMBERS_READ'];
const managerPermissions = ['MEMBERS_READ', 'MEMBERS_MANAGE'];

test('RBAC por membresía y aislamiento entre organizaciones en PostgreSQL', { timeout: 120_000 }, async (context) => {
  const { migration, appRole } = identityDatabase(context);
  const namespace = randomUUID();
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);
  const [accountA, accountB, operator, trainee] = await Promise.all(
    ['owner-a', 'owner-b', 'operator', 'trainee'].map((name) => migration.user.create({
      data: { email: name + '-' + namespace + '@example.invalid', displayName: name, passwordHash },
    })),
  );
  process.env.AUTH_ALLOW_INSECURE_LOCAL_HTTP = 'true';
  const base = await startApi(context, localOrigin);
  const a = browser(base);
  const b = browser(base);
  const member = browser(base);
  const credentials = (user) => ({ email: user.email, password });
  await login(a, credentials(accountA));
  await login(b, credentials(accountB));
  await login(member, credentials(operator));

  const organizations = '/api/organizations';
  const write = async (client, method, path, body, expected, label) =>
    status(await client.request(path, { method, body }), expected, label);
  const read = async (client, path, expected, label) =>
    status(await client.request(path), expected, label);
  const north = await write(a, 'POST', organizations, { name: 'Taller Norte' }, 201, 'crear empresa A');
  const south = await write(b, 'POST', organizations, { name: 'Taller Sur' }, 201, 'crear empresa B');
  const pathA = organizations + '/' + north.id;
  const pathB = organizations + '/' + south.id;
  const memberA = pathA + '/members/' + operator.id;
  const memberB = pathB + '/members/' + operator.id;
  const traineeA = pathA + '/members/' + trainee.id;

  assert.deepEqual(north.permissions, [
    ...managerPermissions, 'INVENTORY_READ', 'INVENTORY_MANAGE',
    'PURCHASES_READ', 'PURCHASES_MANAGE', 'PURCHASES_APPROVE', 'PURCHASES_RECEIVE',
    'WORK_ORDERS_READ', 'WORK_ORDERS_PLAN', 'WORK_ORDERS_SUPERVISE', 'WORK_ORDERS_EXECUTE',
    'MAINTENANCE_READ', 'MAINTENANCE_MANAGE',
    'DOCUMENTS_READ', 'DOCUMENTS_MANAGE', 'DOCUMENTS_APPROVE',
    'PRODUCTION_READ', 'PRODUCTION_MANAGE',
  ]);
  assert.equal(north.customRole, null);
  await write(a, 'POST', pathA + '/members', { email: operator.email }, 201, 'incorporar miembro en A');
  await write(b, 'POST', pathB + '/members', { email: operator.email }, 201, 'incorporar miembro en B');

  await context.test('el permiso efectivo se acota al recurso y a la membresía', async () => {
    const own = await read(a, organizations, 200, 'listar solo empresa propia');
    assert.deepEqual(own.map(({ id }) => id), [north.id]);
    assert.deepEqual((await read(member, pathA, 200, 'miembro puede ver detalle')).permissions, []);
    await read(a, pathB, 404, 'el propietario de A no puede ver B');
    await read(a, pathB + '/roles', 404, 'el propietario de A no puede listar roles de B');
    await write(a, 'POST', pathB + '/roles', { name: 'No permitido', permissions: readerPermissions }, 404, 'el propietario de A no puede crear roles en B');
    await read(member, pathA + '/members', 403, 'miembro básico no puede ver el equipo');
    await read(member, pathA + '/roles', 403, 'miembro básico no puede administrar roles');
  });

  const coordinator = await write(a, 'POST', pathA + '/roles', {
    name: 'Coordinación', permissions: ['MEMBERS_MANAGE'],
  }, 201, 'crear rol de gestión');
  const observer = await write(b, 'POST', pathB + '/roles', {
    name: 'Observador', permissions: readerPermissions,
  }, 201, 'crear rol de lectura independiente');
  assert.deepEqual(coordinator.permissions, managerPermissions);
  const coordinatorPath = pathA + '/roles/' + coordinator.id;
  const [privileges] = await appRole.$queryRaw`
    SELECT pg_catalog.has_column_privilege(
      current_user, 'public.organization_roles', 'created_at', 'INSERT'
    ) AS "canInsertTimestamp"
  `;
  assert.equal(privileges.canInsertTimestamp, false, 'PostgreSQL asigna la fecha y la API no puede suministrarla');

  await context.test('roles y asignaciones son propios de una empresa', async () => {
    const rolesA = await read(a, pathA + '/roles', 200, 'el propietario lista los roles de A');
    assert.deepEqual(rolesA.map(({ id }) => id), [coordinator.id]);
    const rolesB = await read(b, pathB + '/roles', 200, 'el propietario lista los roles de B');
    assert.deepEqual(rolesB.map(({ id }) => id), [observer.id]);
    await write(a, 'POST', pathA + '/roles', {
      name: ' coordinación ', permissions: readerPermissions,
    }, 409, 'nombre de rol duplicado solo en esta empresa');
    await write(a, 'POST', pathA + '/roles', {
      name: 'Inválido', permissions: ['ROLES_MANAGE'],
    }, 400, 'permiso fuera del catálogo');
    await write(a, 'PUT', pathA + '/roles/' + observer.id, {
      name: 'Cambio cruzado', permissions: readerPermissions,
    }, 404, 'no editar el rol de B desde A');
    await write(a, 'DELETE', pathA + '/roles/' + observer.id, undefined, 404, 'no borrar el rol de B desde A');
    await write(a, 'PUT', pathA + '/members/' + accountB.id + '/role', {
      roleId: coordinator.id,
    }, 404, 'no asignar un rol a un usuario ajeno a A');
    await write(a, 'PUT', memberA + '/role', { roleId: observer.id }, 404, 'no asignar rol de B en A');
    await assert.rejects(migration.membership.update({
      where: { userId_organizationId: { userId: operator.id, organizationId: north.id } },
      data: { customRoleId: observer.id },
    }), { code: 'P2003' }, 'la FK compuesta también rechaza la relación cruzada');
    await write(a, 'PUT', pathA + '/members/' + accountA.id + '/role', {
      roleId: coordinator.id,
    }, 403, 'el rol propietario es fijo');
    const assigned = await write(a, 'PUT', memberA + '/role', { roleId: coordinator.id }, 200, 'asignar rol de A');
    assert.deepEqual(assigned.customRole, { id: coordinator.id, name: coordinator.name });
    await write(b, 'PUT', memberB + '/role', { roleId: observer.id }, 200, 'asignar rol de B');
    await write(a, 'DELETE', coordinatorPath, undefined, 409, 'un rol asignado no se puede borrar');
  });

  await context.test('QA-03 · permisos de OT y repeticiones conservan auditoría y alcance', async () => {
    const workRole = await write(a, 'POST', pathA + '/roles', {
      name: 'Operación', permissions: ['WORK_ORDERS_EXECUTE'],
    }, 201, 'crear rol restringido a asignaciones propias');
    assert.deepEqual(workRole.permissions, ['WORK_ORDERS_EXECUTE']);
    const workRolePath = pathA + '/roles/' + workRole.id;
    const teamRole = await write(a, 'PUT', workRolePath, {
      name: 'Oficina', permissions: ['WORK_ORDERS_SUPERVISE', 'WORK_ORDERS_PLAN'],
    }, 200, 'normalizar permisos de oficina y supervisión');
    assert.deepEqual(teamRole.permissions, ['WORK_ORDERS_READ', 'WORK_ORDERS_PLAN', 'WORK_ORDERS_SUPERVISE']);
    assert.deepEqual(await write(a, 'PUT', workRolePath, {
      name: ' Oficina ', permissions: ['WORK_ORDERS_PLAN', 'WORK_ORDERS_SUPERVISE'],
    }, 200, 'repetir la edición normalizada'), teamRole);
    await write(a, 'PUT', workRolePath, {
      name: ' coordinación ', permissions: ['WORK_ORDERS_EXECUTE'],
    }, 409, 'rechazar colisión de nombre en edición');
    const countChanges = (kind, match) => migration.auditEvent.count({
      where: { kind, organizationId: north.id, ...match },
    });
    assert.equal(await countChanges('ROLE_UPDATED', { targetRoleId: workRole.id }), 1);
    const granted = await write(a, 'POST', pathA + '/members', { email: operator.email }, 201,
      'repetir el alta de un miembro vigente conserva el rol');
    assert.deepEqual(granted.customRole, { id: coordinator.id, name: coordinator.name });
    const reassigned = await write(a, 'PUT', memberA + '/role', { roleId: coordinator.id }, 200,
      'repetir la asignación del rol vigente');
    assert.deepEqual(reassigned, granted);
    assert.equal(await countChanges('MEMBERSHIP_GRANTED', { subjectUserId: operator.id }), 1);
    assert.equal(await countChanges('MEMBERSHIP_ROLE_SET', {
      subjectUserId: operator.id, targetRoleId: coordinator.id,
    }), 1);
    await write(a, 'DELETE', workRolePath, undefined, 204, 'eliminar rol de prueba sin asignaciones');
  });

  await context.test('cambiar de empresa conserva reglas distintas y delegación acotada', async () => {
    const activate = async (organizationId) => {
      const session = await write(member, 'POST', '/api/auth/organization', { organizationId }, 200, 'cambiar empresa');
      member.csrf = session.csrfToken;
      assert.equal(session.activeOrganizationId, organizationId);
    };
    await activate(north.id);
    const rosterA = await read(member, pathA + '/members', 200, 'gestión muestra el equipo A');
    assert.deepEqual(new Set(rosterA.map(({ userId }) => userId)), new Set([accountA.id, operator.id]));
    await activate(south.id);
    const rosterB = await read(member, pathB + '/members', 200, 'lectura muestra únicamente el equipo B');
    assert.deepEqual(new Set(rosterB.map(({ userId }) => userId)), new Set([accountB.id, operator.id]));
    assert.deepEqual((await read(member, pathB, 200, 'permisos de B')).permissions, readerPermissions);
    await write(member, 'POST', pathB + '/members', { email: trainee.email }, 403, 'solo lectura en B');
    await activate(north.id);
    await write(member, 'POST', pathA + '/members', {
      email: 'inexistente-' + namespace + '@example.invalid',
    }, 404, 'la membresía requiere una cuenta provisionada');
    await write(member, 'PUT', memberA + '/role', { roleId: null }, 403, 'un delegado no asigna roles');
    await write(member, 'DELETE', pathA + '/members/' + accountA.id, undefined, 403, 'el delegado no revoca al propietario');
    const joined = await write(member, 'POST', pathA + '/members', { email: trainee.email }, 201, 'el delegado incorpora un miembro básico');
    assert.equal(joined.customRole, null);
    await write(a, 'PUT', traineeA + '/role', { roleId: coordinator.id }, 200, 'asignar rol al nuevo miembro');
    await write(member, 'DELETE', traineeA, undefined, 403, 'el delegado no revoca miembros con rol personalizado');
    await write(a, 'PUT', traineeA + '/role', { roleId: null }, 200, 'quitar rol personalizado');
    await write(member, 'DELETE', traineeA, undefined, 204, 'el delegado puede revocar al miembro básico');
    await write(member, 'DELETE', traineeA, undefined, 404, 'una segunda revocación no cambia la membresía');
  });

  await context.test('los cambios se reflejan en la siguiente petición sin volver a iniciar sesión', async () => {
    const existingCookie = member.cookie;
    await write(a, 'PUT', coordinatorPath, { name: 'Lectura A', permissions: readerPermissions }, 200, 'reducir permisos del rol en uso');
    assert.deepEqual((await read(member, pathA, 200, 'detalle relee permisos')).permissions, readerPermissions);
    await write(member, 'POST', pathA + '/members', { email: trainee.email }, 403, 'pierde gestión con la misma sesión');
    await read(member, pathA + '/members', 200, 'conserva lectura del rol actualizado');
    await write(a, 'PUT', memberA + '/role', { roleId: null }, 200, 'volver a miembro básico');
    await read(member, pathA + '/members', 403, 'pierde lectura delegada en A');
    await read(member, pathB + '/members', 200, 'conserva lectura en B');
    assert(member.cookie === existingCookie, 'el cambio de permisos se aplicó con la misma sesión');
    await read(a, pathB + '/members', 404, 'la consulta cruzada sigue denegada');
    await write(a, 'DELETE', coordinatorPath, undefined, 204, 'borrar rol sin miembros asignados');

    const audits = await migration.auditEvent.findMany({ where: { organizationId: north.id } });
    const actions = new Set(audits.filter(({ targetRoleId }) => targetRoleId === coordinator.id).map(({ kind }) => kind));
    for (const kind of ['ROLE_CREATED', 'ROLE_UPDATED', 'ROLE_DELETED', 'MEMBERSHIP_ROLE_SET']) {
      assert(actions.has(kind), 'auditoría persistida: ' + kind);
    }
    assert(!audits.some(({ kind, userId }) => kind === 'ROLE_CREATED' && userId === operator.id));
  });
});

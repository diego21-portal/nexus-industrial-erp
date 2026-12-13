import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createIdentityApi, hasStatus, IdentityRequestError, identityErrorMessage } from './identity-api.ts';

const account = { id: 'account', email: 'demo@example.test', displayName: 'Cuenta de prueba' };
const session = { user: account, activeOrganizationId: null, csrfToken: 'authenticated-challenge' };
const company = { id: 'company', name: 'Planta de prueba', role: 'OWNER' };

function fixture(...responses: Response[]) {
  const calls: { path: string; init: RequestInit }[] = [];
  const client = createIdentityApi(async (input, init = {}) => {
    calls.push({ path: String(input), init });
    const response = responses.shift();
    assert.ok(response, 'La solicitud no estaba prevista');
    return response;
  });
  return { client, calls };
}

test('solicita un CSRF fresco antes de cada login y adopta el snapshot autenticado', async () => {
  const { client, calls } = fixture(
    Response.json({ csrfToken: 'first-login-token' }),
    new Response(null, { status: 401 }),
    Response.json({ csrfToken: 'second-login-token' }),
    Response.json(session),
  );

  await assert.rejects(client.login(account.email, 'contraseña sintética'), (error) => hasStatus(error, 401));
  assert.deepEqual(await client.login(account.email, 'contraseña sintética'), session);
  assert.deepEqual(calls.map(({ path, init }) => [path, init.method, init.credentials]), [
    ['/api/auth/csrf', 'GET', 'same-origin'],
    ['/api/auth/login', 'POST', 'same-origin'],
    ['/api/auth/csrf', 'GET', 'same-origin'],
    ['/api/auth/login', 'POST', 'same-origin'],
  ]);
  assert.equal(new Headers(calls[1]?.init.headers).get('x-csrf-token'), 'first-login-token');
  assert.equal(new Headers(calls[3]?.init.headers).get('x-csrf-token'), 'second-login-token');
  assert.deepEqual(JSON.parse(String(calls[3]?.init.body)), { email: account.email, password: 'contraseña sintética' });
});

test('restaura la sesión sin cachear respuestas ni seguir redirecciones', async () => {
  const { client, calls } = fixture(Response.json(session));
  assert.deepEqual(await client.getSession(), session);
  const call = calls[0];
  assert.equal(call?.path, '/api/auth/session');
  assert.equal(call.init.cache, 'no-store');
  assert.equal(call.init.redirect, 'error');
  assert.equal(new Headers(call.init.headers).get('x-csrf-token'), null);
});

test('selecciona la organización y usa el CSRF rotado en el próximo cambio', async () => {
  const changedSession = { ...session, activeOrganizationId: company.id, csrfToken: 'rotated-token' };
  const { client, calls } = fixture(Response.json(changedSession), new Response(null, { status: 204 }));
  const selected = await client.selectOrganization(company.id, session.csrfToken);
  assert.deepEqual(selected, changedSession);
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), { organizationId: company.id });

  await client.logout(selected.csrfToken);
  assert.equal(calls[1]?.path, '/api/auth/logout');
  assert.equal(new Headers(calls[1]?.init.headers).get('x-csrf-token'), 'rotated-token');
  assert.equal(calls[1]?.init.body, undefined);
});

test('consulta organizaciones y emite revocaciones contra la organización elegida', async () => {
  const { client, calls } = fixture(Response.json([company]), new Response(null, { status: 204 }));

  assert.deepEqual(await client.getOrganizations(), [company]);
  await client.revokeMember(company.id, 'member/id', 'member-challenge');

  assert.equal(calls[0]?.path, '/api/organizations');
  assert.equal(calls[1]?.path, '/api/organizations/company/members/member%2Fid');
  assert.equal(calls[1]?.init.method, 'DELETE');
  assert.equal(new Headers(calls[1]?.init.headers).get('x-csrf-token'), 'member-challenge');
});

test('rechaza HTML inesperado, membresías inválidas y un logout con cuerpo', async () => {
  const { client } = fixture(
    new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }),
    Response.json([{ ...company, role: 'ADMIN' }]),
    Response.json({ status: 'ok' }),
  );
  const isMalformed = (error: unknown) => error instanceof IdentityRequestError && error.status === 'protocol';

  await assert.rejects(client.getSession(), isMalformed);
  await assert.rejects(client.getOrganizations(), isMalformed);
  await assert.rejects(client.logout('token'), isMalformed);
});

test('conserva el código HTTP para tratar sesión expirada sin mostrar detalles internos', async () => {
  const { client } = fixture(Response.json({ message: 'detalle interno de PostgreSQL' }, { status: 401 }));
  await assert.rejects(client.getSession(), (error) => {
    assert.ok(hasStatus(error, 401));
    assert.doesNotMatch(identityErrorMessage(error), /PostgreSQL/);
    return true;
  });
});

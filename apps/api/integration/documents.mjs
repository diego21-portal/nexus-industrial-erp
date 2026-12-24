import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { hashPassword } from '../dist/auth/password.js';
import { InventoryService } from '../dist/inventory/inventory.service.js';
import { WorkOrdersService } from '../dist/work-orders/work-orders.service.js';
import { drawingPdf } from './drawing-fixture.mjs';
import { browser, identityDatabase, localOrigin, login, startApi } from './identity-fixture.mjs';

const root = '/api/organizations';
const documentsAt = (organizationId) => root + '/' + organizationId + '/documents';
const orderAt = (organizationId) => root + '/' + organizationId + '/work-orders';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('planos y revisiones de OT con PostgreSQL real', { timeout: 120_000 }, async (context) => {
  const { migration, appRole } = identityDatabase(context);
  process.env.AUTH_ALLOW_INSECURE_LOCAL_HTTP = 'true';
  const base = await startApi(context, localOrigin);
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);
  const actors = [];
  for (const name of ['Dueño Norte', 'Técnica', 'Operario asignado', 'Operario suplente', 'Lectura técnica', 'Dueño Sur']) {
    const user = await migration.user.create({
      data: { displayName: name, email: randomUUID() + '@example.invalid', passwordHash },
    });
    const client = browser(base);
    await login(client, { email: user.email, password });
    actors.push({ ...user, client });
  }
  const [owner, planner, operator, backup, reader, outsider] = actors;
  const anonymous = { client: browser(base) };

  const call = async (actor, method, path, body, expected) => {
    const result = await actor.client.request(path, { method, body });
    assert.equal(result.status, expected, method + ' ' + path + ' · ' + JSON.stringify(result.body));
    if (path.includes('/documents')) {
      assert.match(result.cache ?? '', /\bno-store\b/);
      if (expected >= 400) {
        assert.equal(typeof result.body.code, 'string');
        assert.match(result.body.correlationId, /^[a-f0-9-]{36}$/i);
      }
    }
    return result.body;
  };
  const get = (actor, path, expected = 200) => call(actor, 'GET', path, undefined, expected);
  const post = (actor, path, body, expected = 201) => call(actor, 'POST', path, body, expected);
  const put = (actor, path, body, expected = 200) => call(actor, 'PUT', path, body, expected);

  const { id: organizationId } = await post(owner, root, { name: 'Taller de planos Norte' });
  const { id: southId } = await post(outsider, root, { name: 'Taller de planos Sur' });
  const orgPath = root + '/' + organizationId;
  const north = documentsAt(organizationId);
  const south = documentsAt(southId);
  const roles = [
    [planner, ['WORK_ORDERS_PLAN', 'DOCUMENTS_MANAGE', 'DOCUMENTS_APPROVE']],
    [operator, ['WORK_ORDERS_EXECUTE']],
    [backup, ['WORK_ORDERS_EXECUTE']],
    [reader, ['DOCUMENTS_READ']],
  ];
  for (const [actor, permissions] of roles) {
    await post(owner, orgPath + '/members', { email: actor.email });
    const role = await post(owner, orgPath + '/roles', { name: actor.displayName, permissions });
    if (permissions.includes('DOCUMENTS_MANAGE')) assert(role.permissions.includes('DOCUMENTS_READ'));
    await put(owner, orgPath + '/members/' + actor.id + '/role', { roleId: role.id });
  }

  async function upload(actor, path, bytes, requestId, expected = 201, { type = 'application/pdf', csrf = true } = {}) {
    const headers = { 'content-type': type, cookie: actor.client.cookie, origin: localOrigin };
    if (csrf) headers['x-csrf-token'] = actor.client.csrf;
    const response = await fetch(base + path + '/revisions?requestId=' + encodeURIComponent(requestId), {
      method: 'POST', headers, body: bytes, signal: AbortSignal.timeout(8_000),
    });
    const body = await response.json();
    assert.equal(response.status, expected, 'Carga PDF · ' + JSON.stringify(body));
    assert.match(response.headers.get('cache-control') ?? '', /\bno-store\b/);
    return body;
  }

  async function download(actor, path, expected, bytes, number) {
    const response = await fetch(base + path, {
      headers: { cookie: actor.client.cookie },
      redirect: 'error', signal: AbortSignal.timeout(8_000),
    });
    assert.equal(response.status, expected, 'Descarga ' + path);
    assert.match(response.headers.get('cache-control') ?? '', /\bno-store\b/);
    if (expected !== 200) {
      const error = await response.json();
      assert.equal(typeof error.code, 'string');
      return;
    }
    assert.equal(response.headers.get('content-type'), 'application/pdf');
    assert.equal(response.headers.get('content-disposition'), 'attachment; filename="plano-revision-' + number + '.pdf"');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.match(response.headers.get('content-security-policy') ?? '', /\bsandbox\b/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }

  const payload = { code: 'ROD-01', name: 'Plano de rodamientos' };
  const drawing = await post(planner, north, { ...payload, code: '  rod-01  ' });
  const foreignDrawing = await post(outsider, south, payload);
  const doc = north + '/' + drawing.id;
  const foreignDoc = south + '/' + foreignDrawing.id;
  const rev = (id) => doc + '/revisions/' + id;
  const firstPdf = drawingPdf(1);
  const secondPdf = drawingPdf(2);
  const key = randomUUID();
  const approvalBody = {};

  let firstRevision;
  await context.test('QA-19 · carga acotada, permisos y aprobación por otra persona', async () => {
    assert.deepEqual(drawing, { id: drawing.id, ...payload });
    assert.notEqual(drawing.id, foreignDrawing.id);
    await post(planner, north, payload, 409);
    await post(reader, north, { ...payload, code: 'ROD-02' }, 403);
    await get(anonymous, north, 401);
    await get(operator, north, 403);
    assert.deepEqual((await get(reader, north + '?search=rod-01')).documents, [drawing]);
    assert.deepEqual((await get(reader, north + '?page=2')).documents, []);
    await get(reader, north + '?page=0', 400);
    assert.deepEqual((await get(outsider, south)).documents, [foreignDrawing]);
    await get(outsider, doc, 404);
    await get(outsider, south + '/' + drawing.id, 404);
    assert.equal((await upload(planner, doc, firstPdf, key, 415, { type: 'text/plain' })).code, 'INVALID_FILE_TYPE');
    assert.equal((await upload(planner, doc, Buffer.from('documento de prueba'), key, 400)).code, 'INVALID_INPUT');
    assert.equal((await upload(planner, doc, Buffer.alloc(2 * 1024 * 1024 + 1), key, 413)).code, 'FILE_TOO_LARGE');
    await upload(planner, doc, firstPdf, 'sin-uuid', 400);
    await upload(planner, doc, firstPdf, key, 403, { csrf: false });
    await upload(reader, doc, firstPdf, key, 403);

    // Los reintentos simultáneos conservan la revisión y producen un solo efecto.
    const [first, retry] = await Promise.all([
      upload(planner, doc, firstPdf, key),
      upload(planner, doc, firstPdf, key),
    ]);
    assert.deepEqual(retry, first);
    assert.deepEqual(first, {
      id: first.id, number: 1, byteLength: firstPdf.byteLength, sha256: sha256(firstPdf), uploadedByUserId: planner.id,
      createdAt: first.createdAt, approvedAt: null,
    });
    assert.equal((await upload(planner, doc, secondPdf, key, 409)).code, 'REQUEST_REUSED');
    assert.deepEqual((await get(reader, doc)).revisions.items, []);
    await download(reader, rev(first.id) + '/file', 404);
    await download(planner, rev(first.id) + '/file', 200, firstPdf, 1);
    await download(outsider, rev(first.id) + '/file', 404);
    await download(outsider, foreignDoc + '/revisions/' + first.id + '/file', 404);
    await post(planner, rev(first.id) + '/approve', approvalBody, 403);
    await post(reader, rev(first.id) + '/approve', approvalBody, 403);
    assert.deepEqual((await get(planner, doc)).revisions.items, [first]);
    firstRevision = first;
  });

  await context.test('QA-20/21 · una OT cerrada conserva los bytes de la revisión aprobada original', async () => {
    const orders = orderAt(organizationId);
    const order = await post(planner, orders, {
      requestId: randomUUID(), title: 'Inspeccionar rodamiento según plano',
      requester: 'Oficina Técnica', priority: 'MEDIA',
    });
    const path = orders + '/' + order.id;
    const orderFile = (revisionId) => path + '/documents/' + revisionId + '/file';
    const options = path + '/documents/options';
    const attach = (actor, command, expected = 201) => post(actor, path + '/attach-document', command, expected);
    const act = (actor, current, action, fields = {}) =>
      post(actor, path + '/' + action, { expectedVersion: current.version, requestId: randomUUID(), ...fields });
    assert.deepEqual((await get(planner, path)).documents, []);
    assert.deepEqual(await get(planner, options), { page: 1, hasMore: false, documents: [] });
    await get(operator, options, 403);
    await get(outsider, options, 404);
    await get(outsider, orderAt(southId) + '/' + order.id + '/documents/options', 404);
    await get(planner, options + '?page=0', 400);
    await get(planner, options + '?organization=foreign', 400);
    const binding = { requestId: randomUUID(), expectedVersion: order.version, revisionId: firstRevision.id };
    assert.equal((await attach(planner, binding, 409)).code, 'DOCUMENT_NOT_APPROVED');
    const externalRevision = await upload(outsider, foreignDoc, firstPdf, randomUUID());
    await attach(planner, { ...binding, revisionId: externalRevision.id }, 404);
    await download(planner, orderFile(firstRevision.id), 404);

    const first = await post(owner, rev(firstRevision.id) + '/approve', approvalBody);
    assert(first.approvedAt);
    assert.deepEqual(await post(owner, rev(first.id) + '/approve', approvalBody), first);
    assert.deepEqual((await get(reader, doc)).revisions.items, [first]);
    await download(reader, rev(first.id) + '/file', 200, firstPdf, 1);
    const firstLink = { documentId: drawing.id, revisionId: first.id, code: payload.code, name: payload.name, number: 1 };
    assert.deepEqual(await get(planner, options + '?search=rod-01'), {
      page: 1, hasMore: false, documents: [firstLink],
    });
    assert.deepEqual((await get(planner, options + '?search=%25')).documents, []);
    assert.deepEqual(await get(planner, options + '?page=2'), { page: 2, hasMore: false, documents: [] });

    // Fallar después de escribir dentro de la transacción debe revertir la OT, el vínculo y la auditoría.
    const interrupted = new Error('Fallo de prueba antes de confirmar el adjunto.');
    const failingDatabase = { getClient: () => ({
      $transaction: (operation, options) => appRole.$transaction(async (transaction) => {
        await operation(transaction);
        throw interrupted;
      }, options),
    }) };
    const failing = new WorkOrdersService(failingDatabase, new InventoryService(failingDatabase));
    await assert.rejects(failing.act(planner.id, organizationId, order.id, 'attach-document', binding),
      (error) => error === interrupted);
    const before = await get(planner, path);
    assert.equal(before.version, order.version);
    assert.deepEqual(before.documents, []);
    assert.equal(before.events.filter(({ action }) => action === 'attach-document').length, 0);

    const [bound, replay] = await Promise.all([attach(planner, binding), attach(planner, binding)]);
    assert.deepEqual(replay, bound);
    assert.equal(bound.version, order.version + 1);
    assert.equal(bound.status, order.status);
    const secondDraft = await upload(planner, doc, secondPdf, randomUUID());
    const second = await post(owner, rev(secondDraft.id) + '/approve', approvalBody);
    assert.equal(second.number, 2);
    assert.deepEqual((await get(reader, doc)).revisions.items.map(({ id }) => id), [second.id, first.id]);
    await download(reader, rev(second.id) + '/file', 200, secondPdf, 2);
    await attach(planner, { ...binding, revisionId: second.id }, 409);
    const later = { requestId: randomUUID(), expectedVersion: bound.version, revisionId: second.id };
    assert.equal((await attach(planner, later, 409)).code, 'DOCUMENT_ALREADY_ATTACHED');
    assert.deepEqual((await get(planner, path)).documents, [firstLink]);
    assert.deepEqual((await get(planner, options)).documents, [], 'las dos revisiones del plano fijado quedan excluidas');
    await download(planner, orderFile(second.id), 404);
    await download(operator, orderFile(first.id), 404);
    await download(reader, orderFile(first.id), 403);
    await download(outsider, orderFile(first.id), 404);
    await download(outsider, orderAt(southId) + '/' + order.id + '/documents/' + first.id + '/file', 404);

    const evaluated = await act(planner, bound, 'evaluate', {
      scope: 'Confirmar cotas de montaje del plano vinculado.', materialNeeds: 'Inspección sin recambio.',
    });
    const approved = await act(owner, evaluated, 'approve');
    const today = new Date().toISOString().slice(0, 10);
    const planned = await act(planner, approved, 'plan', { plannedStart: today, plannedEnd: today, lines: [] });
    const assigned = await act(planner, planned, 'assign', { assigneeId: operator.id });
    await download(operator, rev(first.id) + '/file', 403);
    await download(operator, orderFile(first.id), 200, firstPdf, 1);
    await download(backup, orderFile(first.id), 404);
    const started = await act(operator, assigned, 'start');
    const inspected = await act(operator, started, 'submit', { result: 'Cotas verificadas con la revisión 1.' });
    const closed = await act(owner, inspected, 'close', { conformity: 'Conforme con la revisión vinculada.' });
    const detail = await get(planner, path);
    assert.equal(closed.status, 'CERRADA');
    assert.equal(detail.documents[0].revisionId, first.id);
    const links = detail.events.filter(({ action }) => action === 'attach-document');
    assert.equal(links.length, 1);
    assert(links[0].note.includes(payload.code));
    await download(operator, orderFile(first.id), 200, firstPdf, 1);
    await download(operator, orderFile(second.id), 404);
    await attach(planner, { ...later, expectedVersion: closed.version }, 409);
    assert.deepEqual(await attach(planner, binding), bound);

    const stored = await migration.workOrderDocument.findMany({ where: { organizationId, orderId: order.id } });
    assert.equal(stored.length, 1);
    assert.equal(stored[0].revisionId, first.id);
    const audit = await migration.auditEvent.findMany({ where: { organizationId } });
    assert.equal(audit.filter(({ kind, documentId }) => kind === 'DOCUMENT_REVISION_UPLOADED' && documentId === drawing.id).length, 2);
    assert.equal(audit.filter(({ kind, documentId }) => kind === 'DOCUMENT_REVISION_APPROVED' && documentId === drawing.id).length, 2);
    const attached = audit.filter(({ kind, workOrderEventId }) =>
      kind === 'WORK_ORDER_ATTACH_DOCUMENT' && workOrderEventId === stored[0].workOrderEventId);
    assert.equal(attached.length, 1);
    const [grants] = await appRole.$queryRaw`
      SELECT has_column_privilege(current_user, 'document_revisions', 'content', 'UPDATE') AS mutable_pdf,
             has_table_privilege(current_user, 'document_revisions', 'DELETE') AS can_delete_revision,
             has_column_privilege(current_user, 'work_order_documents', 'revision_id', 'UPDATE') AS can_retarget
    `;
    assert.deepEqual(grants, { mutable_pdf: false, can_delete_revision: false, can_retarget: false });
  });
});

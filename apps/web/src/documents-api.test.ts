import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDocumentsApi, maxPdfBytes, revisionFilePath } from './documents-api.ts';

const revision = {
  id: 'rev-2', number: 2, byteLength: 40, sha256: 'a'.repeat(64), uploadedByUserId: 'oficina',
  createdAt: '2026-12-20T09:30:00.000Z', approvedAt: null,
};
const signal = new AbortController().signal;

test('plano · conserva los bytes, CSRF y la clave al repetir la carga', async () => {
  const file = new Blob(['%PDF-1.7\nPlano sintético\n%%EOF\n'], { type: 'application/pdf' });
  const intent = { documentId: 'doc/1', requestId: '95c12112-7f75-4ca8-aeac-f3ede59277be', file };
  const bodies: Blob[] = [];
  const api = createDocumentsApi(async (url, options) => {
    assert.equal(String(url), '/api/organizations/empresa%201/documents/doc%2F1/revisions?requestId=' + intent.requestId);
    assert.equal(options?.method, 'POST');
    assert.equal(options?.credentials, 'same-origin');
    assert.equal(options?.cache, 'no-store');
    assert.equal(options?.redirect, 'error');
    const headers = new Headers(options?.headers);
    assert.equal(headers.get('content-type'), 'application/pdf');
    assert.equal(headers.get('x-csrf-token'), 'csrf-de-prueba');
    assert(options?.body instanceof Blob);
    bodies.push(options.body);
    if (bodies.length === 1) throw new TypeError('Respuesta perdida');
    return Response.json({ ...revision, byteLength: file.size }, { status: 201 });
  });
  const send = () => api.upload('empresa 1', intent, 'csrf-de-prueba', signal);
  await assert.rejects(send(), { status: 'network' });
  assert.deepEqual(await send(), { ...revision, byteLength: file.size });
  assert.equal(bodies[0], file);
  assert.equal(bodies[1], file);
});

test('plano · exige la página y el documento pedidos y valida metadatos de revisión', async () => {
  const result = { document: { id: 'doc/1', code: 'PRENSA', name: 'Prensa' },
    revisions: { page: 2, hasMore: false, items: [{ ...revision }] } };
  const api = createDocumentsApi(async (url) => {
    assert.equal(String(url), '/api/organizations/empresa/documents/doc%2F1?page=2');
    return Response.json(result);
  });
  const load = () => api.detail('empresa', 'doc/1', 2, signal);
  assert.deepEqual(await load(), result);
  result.document.id = 'ajeno';
  await assert.rejects(load(), { status: 'protocol' });
  result.document.id = 'doc/1';
  result.revisions.page = 1;
  await assert.rejects(load(), { status: 'protocol' });
  result.revisions.page = 2;
  result.revisions.items[0].byteLength = maxPdfBytes + 1;
  await assert.rejects(load(), { status: 'protocol' });
  result.revisions.items[0].byteLength = 40;
  result.revisions.items[0].sha256 = 'invalida';
  await assert.rejects(load(), { status: 'protocol' });
  assert.equal(revisionFilePath('empresa 1', 'doc/1', 'rev/2'),
    '/api/organizations/empresa%201/documents/doc%2F1/revisions/rev%2F2/file');
});

test('plano · exige confirmación aprobada para la revisión seleccionada', async () => {
  const approved = { ...revision, approvedAt: '2026-12-20T10:00:00.000Z' };
  let response = approved;
  const api = createDocumentsApi(async (url, options) => {
    assert.equal(String(url), '/api/organizations/empresa/documents/doc/revisions/rev-2/approve');
    assert.equal(options?.method, 'POST');
    assert.deepEqual(JSON.parse(String(options?.body)), {});
    assert.equal(new Headers(options?.headers).get('x-csrf-token'), 'csrf-de-prueba');
    return Response.json(response, { status: 201 });
  });
  const approve = () => api.approve('empresa', 'doc', 'rev-2', 'csrf-de-prueba', signal);
  assert.deepEqual(await approve(), approved);
  response = { ...approved, id: 'ajena' };
  await assert.rejects(approve(), { status: 'protocol' });
  response = { ...approved, approvedAt: 'invalida' };
  await assert.rejects(approve(), { status: 'protocol' });
});

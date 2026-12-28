import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { seedDemo } from '../apps/api/integration/demo-data.mjs';
import { drawingPdf } from '../apps/api/integration/drawing-fixture.mjs';

const desktop = { width: 1366, height: 900 };
const mobile = { width: 375, height: 812 };
const day = (instant) => new Date(instant).toISOString().slice(0, 10);

test('QA-25/26/28 · una compra abastece la intervención que llega al indicador', async ({ browser }, info) => {
  const password = randomBytes(24).toString('base64url');
  const demo = await seedDemo('web1-' + randomBytes(4).toString('hex'), password);
  const api = '/api/organizations/' + demo.north.id;
  const contexts = [];

  async function signIn(role, viewport = desktop, captureLogin = false) {
    const context = await browser.newContext({ viewport, locale: 'es-AR' });
    contexts.push(context);
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Iniciar sesión', exact: true })).toBeVisible();
    if (captureLogin) await page.screenshot({ path: info.outputPath('acceso-v1.png'), fullPage: true });
    await page.getByLabel('Correo electrónico').fill(demo.users[role].email);
    await page.getByLabel('Contraseña').fill(password);
    await page.getByLabel('Contraseña').press('Enter');
    await page.getByRole('combobox', { name: 'Organización activa' }).selectOption(demo.north.id);
    await expect(page.getByRole('heading', { name: demo.north.name, exact: true })).toBeVisible();
    return page;
  }

  async function request(page, path, { method = 'GET', data, contentType, expected = 200 } = {}) {
    const headers = {};
    if (method !== 'GET') {
      const session = await page.request.get('/api/auth/session');
      expect(session.status()).toBe(200);
      headers['X-CSRF-Token'] = (await session.json()).csrfToken;
      headers.Origin = new URL(page.url()).origin;
    }
    if (contentType) headers['Content-Type'] = contentType;
    const response = await page.request.fetch(path, { method, data, headers });
    expect(response.status(), method + ' ' + path).toBe(expected);
    return response;
  }

  const get = async (page, path) => (await request(page, api + path)).json();
  const post = async (page, path, data) => (await request(page, api + path, { method: 'POST', data, expected: 201 })).json();
  const action = (page, order, verb, body = {}) => post(page, '/work-orders/' + order.id + '/' + verb, {
    ...body, expectedVersion: order.version, requestId: randomUUID(),
  });

  try {
    const buyer = await signIn('compras', desktop, true);
    const lead = await signIn('control');
    const store = await signIn('deposito');
    const office = await signIn('oficina');
    const operator = await signIn('operario', mobile);
    const owner = await signIn('admin');
    const now = Date.now();
    const today = day(now);

    const suppliers = await get(buyer, '/purchases/suppliers');
    const purchase = await post(buyer, '/purchases/orders', {
      supplierId: suppliers[0].id, lines: [{ materialId: demo.material.id, quantity: '2', unitPrice: '100' }],
    });
    const purchasePath = '/purchases/orders/' + purchase.id;
    await post(buyer, purchasePath + '/submit', {});
    await post(lead, purchasePath + '/approve', {});
    await post(store, purchasePath + '/receive', {
      requestId: randomUUID(), warehouseId: demo.warehouse.id, reference: 'Remito sintético v1',
      lines: [{ orderLineId: purchase.lines[0].id, quantity: '2' }],
    });

    const asset = await post(office, '/maintenance/assets', { code: 'P-10', name: 'Prensa de rodamientos', location: 'Taller Norte' });
    const title = 'Cambiar rodamiento de prensa';
    const plan = await post(office, '/maintenance/assets/' + asset.id + '/plans', {
      title, instructions: 'Revisar el juego y sustituir el rodamiento.', intervalDays: 30,
      firstDueDate: today, priority: 'MEDIA',
    });
    const occurrence = await post(office, '/maintenance/plans/' + plan.id + '/generate', { dueDate: today });
    const orderPath = '/work-orders/' + occurrence.orderId;
    const created = await get(office, orderPath);
    const checked = await action(office, created, 'evaluate', { scope: 'Reemplazo de un rodamiento', materialNeeds: 'Dos unidades en reserva' });
    const approved = await action(lead, checked, 'approve');
    const planned = await action(office, approved, 'plan', {
      plannedStart: today, plannedEnd: today, lines: [{ materialId: demo.material.id, warehouseId: demo.warehouse.id, quantity: '2' }],
    });
    const document = await post(office, '/documents', { code: 'D-10', name: 'Plano sintético de prensa' });
    const file = drawingPdf(1);
    const upload = await request(office, api + '/documents/' + document.id + '/revisions?requestId=' + randomUUID(), {
      method: 'POST', data: file, contentType: 'application/pdf', expected: 201,
    });
    const revision = await upload.json();
    await post(lead, '/documents/' + document.id + '/revisions/' + revision.id + '/approve', {});
    const attached = await action(office, planned, 'attach-document', { revisionId: revision.id });
    const assigned = await action(office, attached, 'assign', { assigneeId: demo.users.operario.id });
    const booked = await action(office, assigned, 'schedule', {
      assetId: asset.id,
      startsAt: new Date(now - 60 * 60_000).toISOString(),
      endsAt: new Date(now + 60 * 60_000).toISOString(),
    });
    const stocked = await action(office, booked, 'reserve');
    const noticePath = '/operations/inbox';
    const inbox = await get(operator, noticePath);
    expect(inbox.notices.map(({ action }) => action).sort()).toEqual(['assign', 'schedule']);
    const downloaded = await request(operator, api + orderPath + '/documents/' + revision.id + '/file');
    expect(await downloaded.body()).toEqual(file);
    const started = await action(operator, stocked, 'start');
    const detail = await get(operator, orderPath);
    const reservationId = detail.lines[0].reservations[0].id;
    const consumed = await action(operator, started, 'consume', { reservationId, quantity: '1' });
    const released = await action(operator, consumed, 'release', { reservationId, quantity: '1' });
    const review = await action(operator, released, 'submit', { result: 'Rodamiento instalado y eje probado.' });
    const closed = await action(lead, review, 'close', { conformity: 'Intervención conforme.' });
    expect(closed.status).toBe('CERRADA');
    const balances = await get(store, '/inventory/balances');
    expect(balances.map(({ physical, reserved, available }) => [physical, reserved, available]))
      .toEqual([['1.000', '0.000', '1.000']]);

    await operator.reload();
    const inboxView = operator.getByRole('region', { name: 'Avisos', exact: true });
    await expect(inboxView.getByText(title, { exact: false }).first()).toBeVisible();
    const markRead = inboxView.getByRole('button', { name: /^Marcar como leído/ });
    await expect(markRead).toHaveCount(2);
    await markRead.first().click();
    await expect(markRead).toHaveCount(1);
    await operator.reload();
    await expect(markRead).toHaveCount(1);
    const marked = await get(operator, noticePath);
    expect(marked.notices.filter(({ readAt }) => readAt !== null)).toHaveLength(1);
    await expect.poll(() => operator.locator('html').evaluate((html) => html.scrollWidth)).toBeLessThanOrEqual(mobile.width);
    const axe = await new AxeBuilder({ page: operator })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(axe.violations.map(({ id }) => id)).toEqual([]);
    await inboxView.screenshot({ path: info.outputPath('avisos-movil.png') });

    await owner.reload();
    const metrics = owner.getByRole('region', { name: 'Indicadores', exact: true });
    await expect(metrics.getByText('Prensa de rodamientos', { exact: false }).first()).toBeVisible();
    const result = await get(owner, '/operations/metrics?from=' + day(now - 86_400_000) + '&to=' + day(now + 2 * 86_400_000));
    expect(result.completion.assets).toContainEqual({
      assetId: asset.id, assetCode: asset.code, assetName: asset.name, closed: 1, onTime: 1,
    });
    expect(result.consumption.items).toContainEqual(expect.objectContaining({
      assetId: asset.id, sku: 'ROD-001', unit: 'unidad', quantity: '1.000',
    }));
    await metrics.screenshot({ path: info.outputPath('indicadores-v1.png') });

    const manifestPath = await owner.locator('link[rel="manifest"]').getAttribute('href');
    expect(manifestPath).toBeTruthy();
    const manifest = await owner.request.get(manifestPath);
    expect(manifest.status()).toBe(200);
    const install = await manifest.json();
    expect(install.display).toBe('standalone');
    expect(install.icons.map(({ sizes }) => sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    for (const { src } of install.icons) {
      const icon = await owner.request.get(new URL(src, manifest.url()).href);
      expect(icon.status()).toBe(200);
      expect(icon.headers()['content-type']).toContain('image/png');
    }

    await office.getByRole('combobox', { name: 'Organización activa' }).selectOption(demo.south.id);
    await expect(office.getByRole('heading', { name: demo.south.name, exact: true })).toBeVisible();
    await expect(office.getByRole('region', { name: 'Indicadores', exact: true })).not.toContainText('Prensa de rodamientos');
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

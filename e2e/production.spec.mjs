import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { localDatabase, seedDemo } from '../apps/api/integration/demo-data.mjs';

const button = (section, name) => section.getByRole('button', { name, exact: true });
const production = (page) => page.getByRole('region', { name: 'Agenda de producción', exact: true });

test('NEX-17 · rechazar solapamientos y ciclos al planificar órdenes en el navegador', async ({ browser }, info) => {
  const password = randomBytes(24).toString('base64url');
  const demo = await seedDemo('agenda-' + randomBytes(4).toString('hex'), password);
  const db = localDatabase();
  let asset;
  try {
    asset = await db.asset.create({
      data: { organizationId: demo.north.id, code: 'P-01', name: 'Prensa 01', location: 'Taller Norte' },
    });
  } finally {
    await db.$disconnect();
  }
  const contexts = [];
  async function login(role) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'es-AR' });
    contexts.push(context);
    const page = await context.newPage();
    await page.goto('/');
    await page.getByLabel('Correo electrónico').fill(demo.users[role].email);
    await page.getByLabel('Contraseña').fill(password);
    await page.getByLabel('Contraseña').press('Enter');
    await page.getByRole('combobox', { name: 'Organización activa' }).selectOption(demo.north.id);
    await expect(page.getByRole('heading', { name: demo.north.name })).toBeVisible();
    return page;
  }
  const orgPath = '/api/organizations/' + demo.north.id;
  const day = new Date().toISOString().slice(0, 10);
  async function post(page, path, body) {
    const session = await page.request.get('/api/auth/session');
    expect(session.status()).toBe(200);
    const { csrfToken } = await session.json();
    const response = await page.request.post(orgPath + path, {
      data: body, headers: { Origin: new URL(page.url()).origin, 'X-CSRF-Token': csrfToken },
    });
    expect(response.status(), await response.text()).toBe(201);
    return response.json();
  }
  const create = (page, title) => post(page, '/work-orders', {
    requestId: randomUUID(), title, requester: 'Producción', priority: 'MEDIA',
  });
  const act = (page, order, action, data = {}) => post(page, '/work-orders/' + order.id + '/' + action, {
    ...data, expectedVersion: order.version, requestId: randomUUID(),
  });
  try {
    const office = await login('oficina');
    const lead = await login('control');
    const before = 'Preparar la prensa';
    const after = 'Cambiar el rodamiento';
    const planned = [];
    for (const title of [before, after]) {
      const created = await create(office, title);
      const evaluated = await act(office, created, 'evaluate', { scope: 'Preparar intervención', materialNeeds: 'Sin insumos' });
      const approved = await act(lead, evaluated, 'approve');
      planned.push(await act(office, approved, 'plan', { plannedStart: day, plannedEnd: day, lines: [] }));
    }
    const [first, second] = planned;
    const section = production(office);
    await expect(section).toBeVisible();

    async function open(title) {
      await button(section, 'Órdenes para planificar').click();
      await button(section, 'Planificar ' + title).click();
      await expect(section.getByRole('heading', { name: title, exact: true })).toBeVisible();
    }
    async function enterWindow(start, end, label) {
      await section.getByRole('combobox', { name: 'Máquina', exact: true }).selectOption(asset.id);
      await section.getByLabel('Inicio (UTC)', { exact: true }).fill(day + 'T' + start);
      await section.getByLabel('Fin (UTC)', { exact: true }).fill(day + 'T' + end);
      await button(section, label).click();
    }
    await open(before);
    const requests = [];
    const firstSchedule = '**/work-orders/' + first.id + '/schedule';
    await office.route(firstSchedule, async (route) => {
      requests.push(route.request().postDataJSON());
      if (requests.length > 1) {
        await route.continue();
        return;
      }
      const confirmed = await route.fetch();
      expect(confirmed.status()).toBe(201);
      await route.abort('failed');
    });
    await enterWindow('08:00', '09:00', 'Reservar franja');
    await expect(section.getByRole('alert')).toContainText('No se pudo confirmar la operación.');
    await button(section, 'Reintentar cambio').click();
    await expect(button(section, 'Reprogramar franja')).toBeVisible();
    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual(requests[1]);
    await office.unroute(firstSchedule);
    await open(after);
    await enterWindow('09:00', '10:00', 'Reservar franja');
    await expect(button(section, 'Reprogramar franja')).toBeVisible();

    await enterWindow('08:30', '09:30', 'Reprogramar franja');
    await expect(section.getByRole('alert')).toContainText('La máquina ya tiene una franja reservada en ese horario.');
    const details = await office.request.get(orgPath + '/production/orders/' + second.id);
    expect(details.status()).toBe(200);
    expect((await details.json()).order.booking.startsAt).toBe(day + 'T09:00:00.000Z');

    await section.getByRole('combobox', { name: 'OT predecesora', exact: true }).selectOption(first.id);
    await button(section, 'Agregar dependencia').click();
    await expect(button(section, 'Quitar dependencia de ' + before)).toBeVisible();
    await open(before);
    await section.getByRole('combobox', { name: 'OT predecesora', exact: true }).selectOption(second.id);
    await button(section, 'Agregar dependencia').click();
    await expect(section.getByRole('alert')).toContainText('La dependencia formaría un ciclo entre órdenes.');

    await office.reload();
    await open(after);
    await expect(button(section, 'Quitar dependencia de ' + before)).toBeVisible();
    for (const viewport of [{ width: 375, height: 812 }, { width: 1366, height: 900 }]) {
      await office.setViewportSize(viewport);
      await expect.poll(() => office.locator('html').evaluate((html) => html.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      const audit = await new AxeBuilder({ page: office }).include('.production-panel')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
      expect(audit.violations.map(({ id }) => id)).toEqual([]);
      await section.screenshot({ path: info.outputPath('agenda-produccion-' + viewport.width + '.png') });
    }

    await button(section, 'Ver agenda').click();
    await expect(button(section, 'Planificar ' + before)).toBeVisible();
    await expect(button(section, 'Planificar ' + after)).toBeVisible();

    await office.getByRole('combobox', { name: 'Organización activa' }).selectOption(demo.south.id);
    await expect(office.getByRole('heading', { name: demo.south.name })).toBeVisible();
    await button(section, 'Órdenes para planificar').click();
    await expect(button(section, 'Planificar ' + after)).toHaveCount(0);
    const outside = await office.request.get('/api/organizations/' + demo.south.id + '/production/orders/' + second.id);
    expect(outside.status()).toBe(404);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

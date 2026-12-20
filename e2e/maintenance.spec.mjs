import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { localDatabase, seedDemo } from '../apps/api/integration/demo-data.mjs';

const desktop = { width: 1366, height: 900 };
const mobile = { width: 375, height: 812 };
const region = (page, name) => page.getByRole('region', { name, exact: true });
const button = (section, name) => section.getByRole('button', { name, exact: true });
const select = (section, name) => section.getByRole('combobox', { name, exact: true });
const sectionForWork = (page) => region(page, 'Órdenes de trabajo');
const sectionForMaintenance = (page) => region(page, 'Mantenimiento');

async function openOrder(page, title) {
  const section = sectionForWork(page);
  const back = button(section, 'Volver a órdenes');
  if (await back.isVisible()) await back.click();
  else await button(section, 'Actualizar órdenes').click();
  const order = section.getByRole('button').filter({ hasText: title });
  await expect(order).toHaveCount(1);
  await order.click();
  await expect(section.getByRole('heading', { name: title })).toBeVisible();
  return section;
}

async function workAction(section, action, message) {
  const actions = section.getByRole('group', { name: 'Elegir acción' });
  if (await actions.isVisible()) await button(actions, action).click();
  const submit = button(section.locator('form'), action);
  await submit.focus();
  await submit.press('Enter');
  await expect(section.getByRole('status').filter({ hasText: message })).toBeVisible();
  await expect(section.getByRole('article')).toBeVisible();
}

async function assetDetail(page, name) {
  const section = sectionForMaintenance(page);
  await section.getByRole('button').filter({ hasText: name }).click();
  await expect(section.getByRole('heading', { name, exact: true })).toBeVisible();
  return section;
}

async function depositBearing(page, demo) {
  const inventory = region(page, 'Inventario');
  await inventory.getByText('Registrar movimiento', { exact: true }).click();
  const form = inventory.locator('form').filter({ has: button(page, 'Guardar movimiento') });
  await select(form, 'Material').selectOption(demo.material.id);
  await select(form, 'Depósito').selectOption(demo.warehouse.id);
  await form.getByLabel('Cantidad', { exact: true }).fill('2');
  await form.getByLabel('Motivo', { exact: true }).fill('Stock sintético para mantenimiento');
  await button(form, 'Guardar movimiento').click();
  await expect(page.getByRole('table', { name: 'Saldos' }).locator('tbody td.quantity-cell'))
    .toHaveText(['2,000', '0,000', '2,000']);
}

test('NEX-15 · generar una OT por vencimiento y consultar la intervención del activo', async ({ browser }, info) => {
  const password = randomBytes(24).toString('base64url');
  const demo = await seedDemo('cmms-' + randomBytes(4).toString('hex'), password);
  const firstDueDate = new Date(Date.now() - 86_400_000);
  const dueDate = firstDueDate.toISOString().slice(0, 10);
  const nextDueDate = new Date(firstDueDate.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
  const assetName = 'Prensa hidráulica';
  const assetCode = 'PRENSA-01';
  const planName = 'Cambio preventivo de rodamiento';
  const instructions = 'Inspeccionar el eje y cambiar el rodamiento según el plan.';
  const workResult = 'Se cambió el rodamiento de la prensa y se probó su giro.';
  const conformity = 'Inspección conforme. Prensa liberada para producción.';

  async function signIn(role, viewport = desktop) {
    const context = await browser.newContext({ viewport, locale: 'es-AR' });
    const page = await context.newPage();
    await page.goto('/');
    await page.getByLabel('Correo electrónico').fill(demo.users[role].email);
    await page.getByLabel('Contraseña').fill(password);
    await page.getByLabel('Contraseña').press('Enter');
    const organization = role === 'sur' ? demo.south : demo.north;
    await page.getByRole('combobox', { name: 'Organización activa', exact: true }).selectOption(organization.id);
    await expect(page.getByRole('heading', { name: organization.name })).toBeVisible();
    return page;
  }

  const planner = await signIn('oficina');
  const maintenance = sectionForMaintenance(planner);
  await button(maintenance, 'Registrar activo').click();
  await maintenance.getByLabel('Código', { exact: true }).fill(assetCode);
  await maintenance.getByLabel('Nombre del activo', { exact: true }).fill(assetName);
  await maintenance.getByLabel('Ubicación', { exact: true }).fill('Planta Norte · Línea 1');
  const assetResponse = planner.waitForResponse((response) =>
    response.request().method() === 'POST' && response.url().endsWith('/maintenance/assets'));
  await button(maintenance, 'Crear activo').click();
  const created = await assetResponse;
  expect(created.status()).toBe(201);
  const { id: assetId } = await created.json();
  expect(assetId).toBeTruthy();
  await expect(maintenance.getByRole('heading', { name: assetName, exact: true })).toBeVisible();

  await button(maintenance, 'Volver a activos').click();
  await button(maintenance, 'Registrar activo').click();
  await maintenance.getByLabel('Código', { exact: true }).fill(assetCode.toLowerCase());
  await maintenance.getByLabel('Nombre del activo', { exact: true }).fill('Duplicado');
  await maintenance.getByLabel('Ubicación', { exact: true }).fill('Planta Norte');
  await button(maintenance, 'Crear activo').click();
  await expect(maintenance.getByRole('alert')).toContainText('Ya existe un activo con ese código');
  await button(maintenance, 'Cancelar').click();
  await assetDetail(planner, assetName);

  await button(maintenance, 'Nuevo plan preventivo').click();
  await maintenance.getByLabel('Nombre del plan', { exact: true }).fill(planName);
  await maintenance.getByLabel('Instrucciones', { exact: true }).fill(instructions);
  await select(maintenance, 'Prioridad').selectOption('ALTA');
  await maintenance.getByLabel('Intervalo (días)', { exact: true }).fill('30');
  await maintenance.getByLabel('Primer vencimiento', { exact: true }).fill(dueDate);
  await button(maintenance, 'Crear plan preventivo').click();
  const plan = maintenance.getByRole('article', { name: planName });
  await expect(plan).toBeVisible();
  await expect(plan).toContainText(dueDate.split('-').reverse().join('/'));
  await button(plan, 'Pausar plan').click();
  await expect(button(plan, 'Reanudar plan')).toBeEnabled();
  await expect(button(plan, 'Generar orden preventiva')).toHaveCount(0);
  await button(plan, 'Reanudar plan').click();
  await expect(button(plan, 'Generar orden preventiva')).toBeEnabled();

  // Drop the response after PostgreSQL commits. The new attempt must keep the occurrence date.
  const generationPath = '**/maintenance/plans/*/generate';
  const attempts = [];
  let first;
  await planner.route(generationPath, async (route) => {
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1) {
      const response = await route.fetch();
      first = { status: response.status(), body: await response.json() };
      await route.abort('failed');
    } else {
      await route.continue();
    }
  });
  await button(plan, 'Generar orden preventiva').click();
  await expect(maintenance.getByRole('alert')).toContainText('No se pudo confirmar la generación');
  expect(first.status).toBe(201);
  expect(first.body).toEqual({ orderId: expect.any(String), dueDate, generated: true });
  const replayResponse = planner.waitForResponse((response) =>
    response.request().method() === 'POST' && response.url().endsWith('/generate'));
  await button(maintenance, 'Reintentar generación').click();
  const replay = await replayResponse;
  expect(replay.status()).toBe(201);
  expect(await replay.json()).toEqual({ ...first.body, generated: false });
  expect(attempts).toEqual([{ dueDate }, { dueDate }]);
  await expect(maintenance.getByRole('status').filter({ hasText: 'La orden preventiva ya estaba registrada' })).toBeVisible();
  await expect(plan).toContainText(nextDueDate.split('-').reverse().join('/'));
  await expect(button(plan, 'Generar orden preventiva')).toHaveCount(0);
  await planner.unroute(generationPath);

  const store = await signIn('deposito');
  await depositBearing(store, demo);
  const officeWork = await openOrder(planner, planName);
  await expect(officeWork.getByRole('article')).toContainText(assetCode);
  await expect(officeWork.getByRole('article')).toContainText(instructions);
  await officeWork.getByLabel('Alcance del trabajo', { exact: true }).fill(instructions);
  await officeWork.getByLabel('Necesidades de material', { exact: true }).fill('Un rodamiento.');
  await workAction(officeWork, 'Evaluar trabajo', 'Evaluación registrada');

  const supervisor = await signIn('control');
  const review = await openOrder(supervisor, planName);
  await workAction(review, 'Aprobar trabajo', 'Trabajo aprobado');
  await button(officeWork, 'Actualizar órdenes').click();
  await officeWork.getByLabel('Inicio previsto', { exact: true }).fill(dueDate);
  await officeWork.getByLabel('Fin previsto', { exact: true }).fill(dueDate);
  await button(officeWork, 'Agregar material').click();
  await select(officeWork, 'Material').selectOption(demo.material.id);
  await select(officeWork, 'Depósito').selectOption(demo.warehouse.id);
  await officeWork.getByLabel('Cantidad requerida', { exact: true }).fill('1');
  await workAction(officeWork, 'Guardar plan', 'Plan guardado');
  await select(officeWork, 'Operario responsable').selectOption(demo.users.operario.id);
  await workAction(officeWork, 'Asignar trabajo', 'Trabajo asignado');
  await workAction(officeWork, 'Reservar materiales', 'Materiales reservados');

  const worker = await signIn('operario', mobile);
  const operation = await openOrder(worker, planName);
  await expect(sectionForMaintenance(worker)).toHaveCount(0);
  await workAction(operation, 'Iniciar trabajo', 'Trabajo iniciado');
  await operation.getByLabel('Cantidad', { exact: true }).fill('1');
  await workAction(operation, 'Registrar consumo', 'Consumo registrado');
  await operation.getByLabel('Resultado del trabajo', { exact: true }).fill(workResult);
  await workAction(operation, 'Enviar a control', 'Resultado enviado a control');

  await openOrder(supervisor, planName);
  const actions = review.getByRole('group', { name: 'Elegir acción' });
  await button(actions, 'Cerrar orden').click();
  await review.getByLabel('Conformidad de supervisión', { exact: true }).fill(conformity);
  await workAction(review, 'Cerrar orden', 'Cierre conforme');

  await supervisor.reload();
  const historyPage = await assetDetail(supervisor, assetName);
  const history = region(historyPage, 'Historial del activo');
  await expect(history).toContainText(planName);
  await expect(history).toContainText('Cerrada');
  await expect(history).toContainText(conformity);
  const reference = first.body.orderId.slice(0, 8).toUpperCase();
  await expect(history).toContainText(reference);
  await expect(button(historyPage, 'Nuevo plan preventivo')).toHaveCount(0);
  for (const viewport of [mobile, desktop]) {
    await supervisor.setViewportSize(viewport);
    await expect.poll(() => supervisor.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(viewport.width);
    const results = await new AxeBuilder({ page: supervisor })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect.soft(results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }))).toEqual([]);
    await historyPage.screenshot({ path: info.outputPath('historial-activo-' + viewport.width + '.png') });
  }
  await button(history, 'Ver OT ' + reference).click();
  await expect(review.getByRole('heading', { name: planName, exact: true })).toBeVisible();
  await expect(review.getByRole('article')).toContainText(workResult);

  const other = await signIn('sur');
  const foreignMaintenance = sectionForMaintenance(other);
  await expect(foreignMaintenance.getByRole('heading', { name: 'Mantenimiento', exact: true })).toBeVisible();
  await expect(foreignMaintenance.getByText(assetCode, { exact: true })).toHaveCount(0);
  await expect(sectionForWork(other)).toContainText('Todavía no hay órdenes visibles');
  const foreignOrigin = '/api/organizations/' + demo.south.id;
  const ownAssets = await other.request.get(foreignOrigin + '/maintenance/assets');
  expect(ownAssets.status()).toBe(200);
  expect((await ownAssets.json()).assets).toEqual([]);
  expect((await other.request.get(foreignOrigin + '/maintenance/assets/' + assetId)).status()).toBe(404);
  expect((await other.request.get(foreignOrigin + '/work-orders/' + first.body.orderId)).status()).toBe(404);

  const db = localDatabase();
  try {
    const organizationId = demo.north.id;
    const orders = await db.workOrder.findMany({
      where: { organizationId }, select: {
        id: true, status: true, maintenanceDueDate: true,
        maintenancePlan: { select: { assetId: true } },
      },
    });
    expect(orders).toEqual([{
      id: first.body.orderId, status: 'CERRADA', maintenanceDueDate: new Date(dueDate),
      maintenancePlan: { assetId },
    }]);
    const balance = await db.stockBalance.findFirstOrThrow({ where: { organizationId } });
    expect([balance.physical.toString(), balance.reserved.toString()]).toEqual(['1', '0']);
    const movements = await db.stockMovement.findMany({
      where: { organizationId }, select: { kind: true }, orderBy: { createdAt: 'asc' },
    });
    expect(movements.map(({ kind }) => kind)).toEqual(['IN', 'RESERVE', 'CONSUME']);
  } finally {
    await db.$disconnect();
  }
  for (const page of [planner, store, supervisor, worker, other]) await page.context().close();
});

import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { localDatabase, seedDemo } from '../apps/api/integration/demo-data.mjs';

const desktop = { width: 1366, height: 900 };
const mobile = { width: 375, height: 812 };
const button = (section, name) => section.getByRole('button', { name, exact: true });
const work = (page) => page.getByRole('region', { name: 'Órdenes de trabajo', exact: true });
const purchases = (page) => page.getByRole('region', { name: 'Compras', exact: true });
const activeOrganization = (page) => page.getByRole('combobox', { name: 'Organización activa', exact: true });

async function audit(page, label, info) {
  for (const size of [mobile, desktop]) {
    await page.setViewportSize(size);
    await expect.poll(() => page.locator('html').evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(size.width);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    const issues = results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) }));
    expect.soft(issues, label + ' en ' + size.width + ' px').toEqual([]);
    await page.screenshot({ path: info.outputPath(label + '-' + size.width + '.png'), fullPage: true });
  }
}

async function login(browser, demo, role, password, info) {
  const context = await browser.newContext({ viewport: desktop, locale: 'es-AR' });
  const page = await context.newPage();
  await page.goto('/');
  const email = page.getByLabel('Correo electrónico');
  await expect(email).toBeVisible();
  if (role === 'compras') await audit(page, 'acceso', info);
  await email.focus();
  await page.keyboard.type(demo.users[role].email);
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Contraseña')).toBeFocused();
  await page.getByLabel('Contraseña').fill(password);
  await page.keyboard.press('Enter');
  const organization = role === 'sur' ? demo.south : demo.north;
  await activeOrganization(page).selectOption(organization.id);
  await expect(page.getByRole('heading', { name: organization.name })).toBeVisible();
  return page;
}

async function submitWork(page, label, message) {
  const section = work(page);
  const option = section.getByRole('group', { name: 'Elegir acción' });
  if (await option.isVisible()) await button(option, label).click();
  const submit = button(section.locator('form'), label);
  await submit.focus();
  await submit.press('Enter');
  await expect(section.locator('.feedback--notice')).toContainText(message);
  await expect(section.getByRole('article')).toBeVisible();
}

async function openOrder(page, title) {
  const section = work(page);
  await expect(section).toHaveAttribute('aria-busy', 'false');
  if (await button(section, 'Volver a órdenes').isVisible()) await button(section, 'Volver a órdenes').click();
  else await button(section, 'Actualizar órdenes').click();
  await section.getByRole('button').filter({ hasText: title }).click();
  await expect(section.getByRole('heading', { name: title, exact: true })).toBeVisible();
}

async function planOrder(planner, supervisor, demo, title) {
  const section = work(planner);
  if (await button(section, 'Volver a órdenes').isVisible()) await button(section, 'Volver a órdenes').click();
  await button(section, 'Nueva orden de trabajo').click();
  await section.getByLabel('Trabajo solicitado').fill(title);
  await section.getByLabel('Solicitante', { exact: true }).fill('Mantenimiento de planta');
  await section.getByRole('combobox', { name: 'Prioridad', exact: true }).selectOption('ALTA');
  await submitWork(planner, 'Crear orden', 'Orden solicitada');
  await section.getByLabel('Alcance del trabajo').fill('Revisar el eje y sustituir los rodamientos desgastados.');
  await section.getByLabel('Necesidades de material').fill('Siete rodamientos para la intervención.');
  await submitWork(planner, 'Evaluar trabajo', 'Evaluación registrada');
  await openOrder(supervisor, title);
  await submitWork(supervisor, 'Aprobar trabajo', 'Trabajo aprobado');
  await button(section, 'Actualizar órdenes').click();
  await section.getByLabel('Inicio previsto').fill('2027-01-10');
  await section.getByLabel('Fin previsto').fill('2027-01-11');
  await button(section, 'Agregar material').click();
  await section.getByRole('combobox', { name: 'Material', exact: true }).selectOption(demo.material.id);
  await section.getByRole('combobox', { name: 'Depósito', exact: true }).selectOption(demo.warehouse.id);
  await section.getByLabel('Cantidad requerida').fill('7');
  await submitWork(planner, 'Guardar plan', 'Plan guardado');
  await section.getByRole('combobox', { name: 'Operario responsable', exact: true }).selectOption(demo.users.operario.id);
  await submitWork(planner, 'Asignar trabajo', 'Trabajo asignado');
}

async function verifyStock(page, values) {
  const table = page.getByRole('table', { name: 'Saldos' });
  await expect(table.locator('tbody td.quantity-cell')).toHaveText(values.map((number) => number + ',000'));
}

async function loseFirstResponse(page, path) {
  const bodies = [];
  await page.route(path, async (route) => {
    bodies.push(route.request().postDataJSON());
    if (bodies.length === 1) {
      const result = await route.fetch();
      expect(result.status()).toBe(201);
      await route.abort('failed');
    } else await route.continue();
  });
  return bodies;
}

test('QA-11/13 · del pedido al cierre en dos empresas y perfiles independientes', async ({ browser }, info) => {
  const password = randomBytes(24).toString('base64url');
  const demo = await seedDemo('demo-' + randomBytes(4).toString('hex'), password);
  const signIn = (role) => login(browser, demo, role, password, info);
  const buyer = await signIn('compras');
  const buying = purchases(buyer);
  await button(buying, 'Nueva orden').click();
  await buying.getByRole('combobox', { name: 'Proveedor', exact: true }).selectOption({ index: 1 });
  await button(buying, 'Agregar renglón').click();
  await buying.getByRole('combobox', { name: 'Material', exact: true }).selectOption(demo.material.id);
  await buying.getByLabel('Cantidad', { exact: true }).fill('10');
  await buying.getByLabel('Precio unitario (ARS)').fill('100');
  await button(buying, 'Guardar borrador').click();
  await button(buying, 'Enviar a aprobación').click();
  await expect(buying.getByText(/Pendiente de aprobación · 1000,00 ARS/).first()).toBeVisible();
  await buyer.context().close();

  const supervisor = await signIn('control');
  await purchases(supervisor).getByRole('button', { name: /^Ver orden / }).click();
  await button(purchases(supervisor), 'Aprobar orden').click();
  await expect(purchases(supervisor).getByText(/Aprobada · 1000,00 ARS/).first()).toBeVisible();

  const store = await signIn('deposito');
  const intake = purchases(store);
  await intake.getByRole('button', { name: /^Ver orden / }).click();
  await expect(button(intake, 'Confirmar recepción')).toBeVisible();
  await audit(store, 'recepcion', info);
  async function receive(reference, quantity) {
    await intake.getByRole('combobox', { name: 'Depósito de destino', exact: true }).selectOption(demo.warehouse.id);
    await intake.getByLabel('Comprobante', { exact: true }).fill(reference);
    await intake.getByLabel(/^Cantidad recibida/).fill(quantity);
    await button(intake, 'Confirmar recepción').click();
  }
  const attempts = await loseFirstResponse(store, '**/purchases/orders/*/receive');
  await receive('Remito A', '6');
  await expect(intake.getByRole('alert')).toBeVisible();
  await button(intake, 'Confirmar recepción').click();
  await verifyStock(store, [6, 0, 6]);
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toEqual(attempts[1]);
  await receive('Remito B', '4');
  await verifyStock(store, [10, 0, 10]);
  await expect(intake.getByText(/^Remito [AB]$/)).toHaveCount(2);
  await intake.screenshot({ path: info.outputPath('compras.png') });

  const planner = await signIn('oficina');
  const first = 'Cambio de rodamiento · Prensa 01';
  const second = 'Ajuste de eje · Prensa 02';
  await planOrder(planner, supervisor, demo, first);
  await planOrder(planner, supervisor, demo, second);
  await submitWork(planner, 'Reservar materiales', 'Materiales reservados');
  await openOrder(planner, first);
  await button(work(planner).locator('form'), 'Reservar materiales').click();
  await expect(work(planner).getByRole('alert')).toContainText('No se pudo reservar');
  await expect(work(planner).getByText(/Faltante para reservar/)).toContainText('4 unidades');
  await work(planner).screenshot({ path: info.outputPath('faltante.png') });
  await button(store, 'Actualizar inventario').click();
  await verifyStock(store, [10, 7, 3]);

  const worker = await signIn('operario');
  await worker.setViewportSize(mobile);
  const operation = work(worker);
  await expect(button(operation, 'Nueva orden de trabajo')).toHaveCount(0);
  await openOrder(worker, second);
  await submitWork(worker, 'Iniciar trabajo', 'Trabajo iniciado');
  await operation.getByLabel('Cantidad', { exact: true }).fill('6');
  const uses = await loseFirstResponse(worker, '**/work-orders/*/consume');
  await button(operation.locator('form'), 'Registrar consumo').click();
  await expect(operation.getByRole('alert')).toContainText('Reintentá la misma solicitud');
  await button(operation, 'Reintentar confirmación').click();
  await expect(operation.locator('.feedback--notice')).toContainText('Consumo registrado');
  expect(uses).toHaveLength(2);
  expect(uses[0]).toEqual(uses[1]);
  await button(store, 'Actualizar inventario').click();
  await verifyStock(store, [4, 1, 3]);
  const choices = operation.getByRole('group', { name: 'Elegir acción' });
  await button(choices, 'Liberar sobrante').click();
  await operation.getByLabel('Cantidad', { exact: true }).fill('1');
  await submitWork(worker, 'Liberar sobrante', 'Material liberado');
  await operation.getByLabel('Resultado del trabajo').fill('Se cambiaron seis rodamientos y se liberó el repuesto restante.');
  await submitWork(worker, 'Enviar a control', 'Resultado enviado a control');
  await openOrder(supervisor, second);
  const review = work(supervisor);
  await button(review.getByRole('group', { name: 'Elegir acción' }), 'Cerrar orden').click();
  await audit(supervisor, 'control', info);
  await supervisor.setViewportSize(mobile);
  const conformity = review.getByLabel('Conformidad de supervisión');
  await conformity.fill('Prueba de giro satisfactoria. Equipo liberado.');
  await conformity.press('Tab');
  await expect(button(review.locator('form'), 'Cerrar orden')).toBeFocused();
  await supervisor.keyboard.press('Enter');
  await expect(review.locator('.feedback--notice')).toContainText('Cierre conforme');
  await supervisor.reload();
  await openOrder(supervisor, second);
  await expect(review.getByText('Cerrada', { exact: true })).toBeVisible();
  await expect(review.getByText('Prueba de giro satisfactoria. Equipo liberado.')).toBeVisible();
  await expect(review.locator('ol > li')).toHaveCount(11);
  const references = review.getByText(/Kardex /);
  await expect(references).toHaveCount(3);
  const movementIds = await references.evaluateAll((nodes) => nodes.map((node) => node.title));
  expect(new Set(movementIds).size).toBe(3);
  await review.screenshot({ path: info.outputPath('cierre-movil.png') });
  await supervisor.setViewportSize(desktop);
  await review.screenshot({ path: info.outputPath('cierre.png') });
  await store.reload();
  await verifyStock(store, [4, 0, 4]);
  const ledger = store.getByRole('table', { name: 'Kardex' });
  await expect(ledger.locator('tbody tr')).toHaveCount(5);
  for (const id of movementIds) {
    await expect(ledger.getByTitle(id, { exact: true })).toHaveText('Kardex ' + id.slice(0, 8).toUpperCase());
  }
  await store.getByRole('region', { name: 'Inventario', exact: true }).screenshot({ path: info.outputPath('inventario.png') });

  await activeOrganization(planner).selectOption(demo.south.id);
  await expect(planner.getByRole('heading', { name: demo.south.name })).toBeVisible();
  await expect(work(planner)).toContainText('Todavía no hay órdenes visibles');
  await expect(work(planner)).not.toContainText('Prensa');
  await expect(button(work(planner), 'Nueva orden de trabajo')).toHaveCount(0);
  const other = await signIn('sur');
  await expect(other.getByText('Todavía no hay movimientos.')).toBeVisible();
  await expect(work(other)).toContainText('Todavía no hay órdenes visibles');
  await expect(other.getByText('Todavía no hay órdenes.', { exact: true })).toBeVisible();

  const db = localDatabase();
  try {
    const organizationId = demo.north.id;
    const balance = await db.stockBalance.findFirstOrThrow({ where: { organizationId } });
    expect([balance.physical.toString(), balance.reserved.toString()]).toEqual(['4', '0']);
    expect(await db.purchaseReceipt.count({ where: { organizationId } })).toBe(2);
    expect(await db.stockMovement.count({ where: { organizationId } })).toBe(5);
    expect(await db.stockReservation.count({ where: { organizationId, remaining: { gt: 0 } } })).toBe(0);
    expect(await db.stockMovement.count({ where: { organizationId: demo.south.id } })).toBe(0);
  } finally {
    await db.$disconnect();
  }
  for (const page of [worker, supervisor, other, planner, store]) await page.context().close();
});

import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { localDatabase, seedDemo } from '../apps/api/integration/demo-data.mjs';
import { drawingPdf } from '../apps/api/integration/drawing-fixture.mjs';

const desktop = { width: 1366, height: 900 };
const mobile = { width: 375, height: 812 };
const region = (page, name) => page.getByRole('region', { name, exact: true });
const button = (section, name) => section.getByRole('button', { name, exact: true });
const library = (page) => region(page, 'Planos');
const work = (page) => region(page, 'Órdenes de trabajo');

async function openOrder(page, title) {
  const section = work(page);
  const back = button(section, 'Volver a órdenes');
  if (await back.isVisible()) await back.click();
  else await button(section, 'Actualizar órdenes').click();
  const order = section.getByRole('button').filter({ hasText: title });
  await expect(order).toHaveCount(1);
  await order.click();
  await expect(section.getByRole('heading', { name: title, exact: true })).toBeVisible();
  return section;
}

async function chooseAction(section, name) {
  const actions = section.getByRole('group', { name: 'Elegir acción' });
  if (await actions.isVisible()) await button(actions, name).click();
}

async function submitAction(section, name, message) {
  const action = button(section.locator('form'), name);
  await action.focus();
  await action.press('Enter');
  await expect(section.getByRole('status').filter({ hasText: message })).toBeVisible();
  await expect(section.getByRole('article')).toBeVisible();
}

async function openDrawing(page, name) {
  const section = library(page);
  const entry = section.getByRole('button').filter({ hasText: name });
  await expect(entry).toHaveCount(1);
  await entry.click();
  await expect(section.getByRole('heading', { name, exact: true })).toBeVisible();
  return section;
}

test('NEX-16 · publicar revisiones y conservar el PDF fijado en una OT cerrada', async ({ browser }, info) => {
  const password = randomBytes(24).toString('base64url');
  const demo = await seedDemo('pdf-' + randomBytes(4).toString('hex'), password);
  const title = 'Plano sintético del rodamiento';
  const code = 'ROD-DIB-01';
  const workTitle = 'Verificar rodamiento con plano aprobado';
  const origin = '/api/organizations/' + demo.north.id;
  const today = new Date().toISOString().slice(0, 10);

  async function signIn(role, viewport = desktop) {
    const context = await browser.newContext({ viewport, locale: 'es-AR', acceptDownloads: true });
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
  const supervisor = await signIn('control');
  const panels = [planner, supervisor];
  try {
    const docs = library(planner);
    await button(docs, 'Registrar plano').click();
    await docs.getByLabel('Código del plano', { exact: true }).fill(code);
    await docs.getByLabel('Nombre del plano', { exact: true }).fill(title);
    const createDoc = planner.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().endsWith(origin + '/documents'));
    await button(docs, 'Guardar plano').click();
    const docResponse = await createDoc;
    expect(docResponse.status()).toBe(201);
    const { id: docId } = await docResponse.json();
    await expect(docs.getByRole('heading', { name: title, exact: true })).toBeVisible();

    async function publishRevision(number) {
      const bytes = drawingPdf(number);
      await button(docs, 'Subir revisión').click();
      await docs.getByLabel('Archivo PDF', { exact: true }).setInputFiles({
        name: 'plano-sintetico-' + number + '.pdf', mimeType: 'application/pdf', buffer: bytes,
      });
      const uploaded = planner.waitForResponse((response) =>
        response.request().method() === 'POST'
        && new URL(response.url()).pathname.endsWith(origin + '/documents/' + docId + '/revisions'));
      await button(docs, 'Cargar revisión').click();
      const revision = await uploaded;
      expect(revision.status()).toBe(201);
      const metadata = await revision.json();
      expect(metadata.number).toBe(number);
      expect(metadata.approvedAt).toBeNull();

      const review = library(supervisor);
      if (number > 1) await button(review, 'Volver a planos').click();
      await button(review, 'Actualizar planos').click();
      await openDrawing(supervisor, title);
      const label = 'Aprobar revisión ' + number;
      const approved = supervisor.waitForResponse((response) => response.request().method() === 'POST'
        && response.url().endsWith(origin + '/documents/' + docId + '/revisions/' + metadata.id + '/approve'));
      await button(review, label).click();
      const confirmation = await approved;
      expect(confirmation.status()).toBe(201);
      expect((await confirmation.json()).approvedAt).toEqual(expect.any(String));
      await expect(review.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(button(review, label)).toHaveCount(0);
      await button(docs, 'Actualizar planos').click();
      await expect(docs.getByRole('link', { name: 'Descargar revisión ' + number, exact: true })).toBeVisible();
      return { ...metadata, bytes };
    }

    const first = await publishRevision(1);
    const office = work(planner);
    await button(office, 'Nueva orden de trabajo').click();
    await office.getByLabel('Trabajo solicitado', { exact: true }).fill(workTitle);
    await office.getByLabel('Solicitante', { exact: true }).fill('Taller Norte');
    await office.getByRole('combobox', { name: 'Prioridad', exact: true }).selectOption('MEDIA');
    const created = planner.waitForResponse((response) =>
      response.request().method() === 'POST' && response.url().endsWith('/work-orders'));
    await submitAction(office, 'Crear orden', 'Orden solicitada');
    const { id: orderId } = await (await created).json();

    await chooseAction(office, 'Adjuntar plano');
    await expect(office.getByText('Vincular la revisión a esta orden', { exact: true })).toBeVisible();
    await office.getByRole('combobox', { name: 'Revisión aprobada', exact: true }).selectOption(first.id);
    const attached = planner.waitForResponse((response) => response.request().method() === 'POST'
      && response.url().endsWith('/work-orders/' + orderId + '/attach-document'));
    await button(office.locator('form'), 'Adjuntar plano').click();
    expect((await attached).status()).toBe(201);
    const pinned = region(office, 'Planos vinculados');
    const firstLink = 'Descargar PDF · ' + code + ' · Revisión 1';
    await expect(pinned.getByRole('link', { name: firstLink, exact: true })).toBeVisible();

    const second = await publishRevision(2);
    await expect(pinned).toContainText('Revisión 1');
    await expect(pinned).not.toContainText('Revisión 2');

    await chooseAction(office, 'Evaluar trabajo');
    await office.getByLabel('Alcance del trabajo', { exact: true }).fill('Verificar cotas del plano aprobado.');
    await office.getByLabel('Necesidades de material', { exact: true }).fill('Inspección sin recambio.');
    await submitAction(office, 'Evaluar trabajo', 'Evaluación registrada');

    const review = await openOrder(supervisor, workTitle);
    await chooseAction(review, 'Aprobar trabajo');
    await submitAction(review, 'Aprobar trabajo', 'Trabajo aprobado');
    await button(office, 'Actualizar órdenes').click();
    await chooseAction(office, 'Guardar plan');
    await office.getByLabel('Inicio previsto', { exact: true }).fill(today);
    await office.getByLabel('Fin previsto', { exact: true }).fill(today);
    await submitAction(office, 'Guardar plan', 'Plan guardado');
    await chooseAction(office, 'Asignar trabajo');
    await office.getByRole('combobox', { name: 'Operario responsable', exact: true }).selectOption(demo.users.operario.id);
    await submitAction(office, 'Asignar trabajo', 'Trabajo asignado');

    const worker = await signIn('operario', mobile);
    panels.push(worker);
    const operation = await openOrder(worker, workTitle);
    await expect(library(worker)).toHaveCount(0);
    const downloadEvent = worker.waitForEvent('download');
    await region(operation, 'Planos vinculados').getByRole('link', { name: firstLink, exact: true }).click();
    const download = await downloadEvent;
    expect(download.suggestedFilename()).toBe('plano-revision-1.pdf');
    expect(await readFile(await download.path())).toEqual(first.bytes);
    const forbiddenFromOrder = await worker.request.get(origin + '/work-orders/' + orderId + '/documents/' + second.id + '/file');
    expect(forbiddenFromOrder.status()).toBe(404);
    await submitAction(operation, 'Iniciar trabajo', 'Trabajo iniciado');
    await operation.getByLabel('Resultado del trabajo', { exact: true }).fill('Cotas verificadas con revisión 1.');
    await submitAction(operation, 'Enviar a control', 'Resultado enviado a control');

    await openOrder(supervisor, workTitle);
    await chooseAction(review, 'Cerrar orden');
    await review.getByLabel('Conformidad de supervisión', { exact: true }).fill('Conforme con el plano original.');
    await submitAction(review, 'Cerrar orden', 'Cierre conforme');
    await supervisor.reload();
    await openOrder(supervisor, workTitle);
    await expect(review.getByText('Cerrada', { exact: true })).toBeVisible();
    await expect(region(review, 'Planos vinculados').getByRole('link', { name: firstLink, exact: true })).toBeVisible();
    await expect(region(review, 'Planos vinculados')).not.toContainText('Revisión 2');

    for (const viewport of [mobile, desktop]) {
      await supervisor.setViewportSize(viewport);
      await expect.poll(() => supervisor.locator('html').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      const results = await new AxeBuilder({ page: supervisor })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect.soft(results.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }))).toEqual([]);
      await region(review, 'Planos vinculados').screenshot({ path: info.outputPath('plano-vinculado-' + viewport.width + '.png') });
    }

    const other = await signIn('sur');
    panels.push(other);
    await expect(library(other).getByText(title, { exact: true })).toHaveCount(0);
    const foreignDocs = '/api/organizations/' + demo.south.id + '/documents';
    expect((await other.request.get(foreignDocs + '/' + docId + '/revisions/' + first.id + '/file')).status()).toBe(404);
    expect((await other.request.get(origin + '/work-orders/' + orderId + '/documents/' + first.id + '/file')).status()).toBe(404);

    const db = localDatabase();
    try {
      const stored = await db.workOrderDocument.findMany({
        where: { organizationId: demo.north.id, orderId },
        select: { revisionId: true, documentId: true },
      });
      expect(stored).toEqual([{ revisionId: first.id, documentId: docId }]);
    } finally {
      await db.$disconnect();
    }
  } finally {
    await Promise.all(panels.map((page) => page.context().close()));
  }
});

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { agendaPage, instant, scheduleInput, searchPage } from '../dist/production/production-input.js';

test('producción · UTC estricto y normalización de reintentos', () => {
  assert.equal(instant('2028-02-29T07:00:00Z', 'start'), '2028-02-29T07:00:00.000Z');
  assert.equal(instant('2028-02-29T07:00:00.051Z', 'start'), '2028-02-29T07:00:00.051Z');
  for (const value of [
    '2027-02-29T07:00:00Z', '2028-02-29T24:00:00Z', '2028-02-29T07:00:00',
    '2028-02-29T04:00:00-03:00', '2028-02-29T07:00:00.05Z', '2028-02-29',
  ]) assert.throws(() => instant(value, 'start'), { status: 400 });
});

test('producción · límite de franjas y filtros de agenda', () => {
  const assetId = randomUUID();
  const startsAt = '2028-01-01T00:00:00.000Z';
  const endsAt = '2028-01-08T00:00:00.000Z';
  assert.deepEqual(scheduleInput({ assetId: assetId.toUpperCase(), startsAt, endsAt }), {
    assetId, startsAt, endsAt,
  });
  for (const end of [startsAt, '2027-12-31T23:59:59.999Z', '2028-01-08T00:00:00.001Z']) {
    assert.throws(() => scheduleInput({ assetId, startsAt, endsAt: end }), { status: 400 });
  }
  const page = agendaPage({ from: startsAt, to: '2028-02-01T00:00:00.000Z', assetId, page: '2' });
  assert.equal(page.page, 2);
  assert.equal(page.assetId, assetId);
  assert.throws(() => agendaPage({ from: startsAt, to: '2028-02-01T00:00:00.001Z' }), { status: 400 });
  assert.throws(() => agendaPage({ from: startsAt }), { status: 400 });
  assert.throws(() => searchPage({ extra: 'no' }), { status: 400 });
  assert.equal(searchPage({ search: 'A_B%\\' }).contains.contains, 'A\\_B\\%\\\\');
});

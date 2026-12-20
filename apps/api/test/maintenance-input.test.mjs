import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calendarDay, dayString, nextOccurrence } from '../dist/maintenance/maintenance-input.js';

test('mantenimiento · la recurrencia conserva días de calendario en UTC', () => {
  const due = calendarDay('2028-02-28');
  const next = nextOccurrence(due, 1);
  assert.equal(dayString(due), '2028-02-28');
  assert.equal(dayString(next), '2028-02-29');
  assert.equal(dayString(nextOccurrence(next, 1)), '2028-03-01');
  assert.equal(dayString(nextOccurrence(calendarDay('2028-12-31'), 1)), '2029-01-01');
  assert.equal(dayString(nextOccurrence(calendarDay('2027-03-13'), 2)), '2027-03-15');
  assert.throws(() => calendarDay('2027-02-29'), { status: 400 });
  assert.throws(() => calendarDay('2027-03-13T00:00:00-03:00'), { status: 400 });
  assert.throws(() => nextOccurrence(calendarDay('9999-12-31'), 1), (error) =>
    error.getStatus() === 409 && error.getResponse().code === 'SCHEDULE_LIMIT');
});

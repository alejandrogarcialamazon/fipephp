import test from 'node:test';
import assert from 'node:assert/strict';
import {minorUnits, formatMoney, share, normalizeAmount} from '../backend/public/app/assets/money.js';
import {todayInTimezone} from '../backend/public/app/assets/dates.js';
import {validDate, monthPeriod} from '../backend/public/app/assets/dashboard.js';

test('agregados mayores que el entero seguro conservan cada centavo y el signo', () => {
  assert.equal(minorUnits('199999999999999999.98'), 19999999999999999998n);
  assert.equal(formatMoney('199999999999999999.98'), '199.999.999.999.999.999,98');
  assert.equal(formatMoney('-9007199254740993.01'), '−9.007.199.254.740.993,01');
  assert.equal(minorUnits('-0.01') + minorUnits('0.02'), 1n);
  assert.equal(formatMoney('0.00'), '0,00');
});
test('la entrada monetaria admite coma/punto sin redondear ni aceptar miles', () => {
  for (const [input, expected] of [['1', '1.00'], ['001,2', '1.20'], [' 1250.50 ', '1250.50'], ['0,01', '0.01'], ['99999999999999999,99', '99999999999999999.99']]) assert.equal(normalizeAmount(input), expected);
  for (const input of ['', '0', '0.00', '1.000', '1,000.00', '1e3', '-0.01', '+1', '100000000000000000', '1.234', '1.', 1.2]) assert.throws(() => normalizeAmount(input));
});
test('la fecha del registro respeta el día contable del usuario', () => {
  const instant = new Date('2026-12-01T01:30:00Z');
  assert.equal(todayInTimezone('America/Argentina/Buenos_Aires', instant), '2026-11-30');
  assert.equal(todayInTimezone('Asia/Tokyo', instant), '2026-12-01');
});
test('un importe fuera del contrato no se redondea ni se convierte silenciosamente', () => {
  for (const input of [1.1, null, '1', '1.001', '01.00', '1e2', 'NaN', '+1.00']) {
    assert.throws(() => minorUnits(input));
  }
});
test('proporciones exactas, redondeo entero y denominador cero', () => {
  assert.deepEqual(share('1.00', '3.00'), {value: '333', label: '33,3 %'});
  assert.deepEqual(share('0.01', '0.16'), {value: '63', label: '6,3 %'});
  assert.deepEqual(share('199999999999999999.98', '199999999999999999.98'), {value: '1000', label: '100,0 %'});
  assert.deepEqual(share('0.00', '0.00'), {value: '0', label: '0,0 %'});
  assert.throws(() => share('0.01', '0.00'));
});
test('fechas contables reales e inclusivas entre 1900 y 9999', () => {
  for (const input of ['1900-01-01', '2000-02-29', '2024-02-29', '9999-12-31']) assert.equal(validDate(input), true);
  for (const input of ['1899-12-31', '1900-02-29', '2026-02-29', '2026-04-31', '2026-00-01', '2026-13-01', '10000-01-01', '2026-1-1', '']) assert.equal(validDate(input), false);
});
test('el mes inicial usa la zona del usuario incluso al cambiar el mes UTC', () => {
  const instant = new Date('2026-12-01T01:30:00Z');
  assert.deepEqual(monthPeriod('America/Argentina/Buenos_Aires', instant), {from: '2026-11-01', to: '2026-11-30'});
  assert.deepEqual(monthPeriod('Asia/Tokyo', instant), {from: '2026-12-01', to: '2026-12-31'});
  assert.deepEqual(monthPeriod('UTC', new Date('2024-02-05T00:00:00Z')), {from: '2024-02-01', to: '2024-02-29'});
});

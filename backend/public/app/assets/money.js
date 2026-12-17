// Los importes del contrato son strings con dos decimales. Nunca pasan por Number.
export function normalizeAmount(input) {
  if (typeof input !== 'string' || !/^\d{1,17}(?:[.,]\d{1,2})?$/.test(input.trim())) throw new Error('INVALID_AMOUNT');
  const [whole, fraction = ''] = input.trim().replace(',', '.').split('.');
  const result = `${whole.replace(/^0+(?=\d)/, '')}.${fraction.padEnd(2, '0')}`;
  if (minorUnits(result) <= 0n) throw new Error('INVALID_AMOUNT');
  return result;
}

export function minorUnits(value) {
  if (typeof value !== 'string' || !/^-?(?:0|[1-9]\d*)\.\d{2}$/.test(value)) throw new Error('INVALID_MONEY');
  const negative = value.startsWith('-');
  const units = BigInt(value.replace('-', '').replace('.', ''));
  return negative ? -units : units;
}

export function formatMoney(value) {
  minorUnits(value);
  const [integer, fraction] = value.replace('-', '').split('.');
  return `${value.startsWith('-') ? '−' : ''}${integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${fraction}`;
}

// Milésimas de la unidad: 1000 equivale a 100,0 %. Redondeo entero exacto.
export function share(amount, total) {
  const part = minorUnits(amount);
  const whole = minorUnits(total);
  if (part < 0n || whole < 0n || part > whole) throw new Error('INVALID_SHARE');
  const value = whole === 0n ? 0n : (part * 1000n + whole / 2n) / whole;
  return {value: value.toString(), label: `${value / 10n},${value % 10n} %`};
}

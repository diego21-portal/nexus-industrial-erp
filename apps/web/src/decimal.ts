export function decimalInput(value: string, places: 2 | 3, allowZero = false): string | undefined {
  const pattern = places === 2 ? /^(\d{1,16})(?:[,.](\d{1,2}))?$/ : /^(\d{1,15})(?:[,.](\d{1,3}))?$/;
  const match = pattern.exec(value.trim());
  if (!match) return;
  const [, whole, fraction = ''] = match;
  if (!allowZero && !/[1-9]/.test(whole + fraction)) return;
  return `${BigInt(whole)}.${fraction.padEnd(places, '0')}`;
}

export function displayDecimal(value: string): string {
  return value.replace('.', ',');
}

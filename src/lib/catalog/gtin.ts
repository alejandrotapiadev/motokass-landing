/** Códigos de barras EAN/UPC (GTIN): el último dígito comprueba los demás. */
export function isValidGtin(code: string | null | undefined): boolean {
  if (!code || !/^(\d{8}|\d{12,14})$/.test(code)) return false;
  const digits = [...code].map(Number).reverse();
  const sum = digits.slice(1).reduce((s, d, i) => s + d * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === digits[0];
}

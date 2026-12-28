/** Orden lógico de las tallas: XXS…5XL y los números de menor a mayor. */
const LETTERS = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL", "5XL"];
const SAME: Record<string, string> = { "2XL": "XXL", XXXL: "3XL", XXXXL: "4XL" };

function rank(size: string): number {
  const first = size.trim().toUpperCase().split(/[/-]/)[0].trim();
  const letter = LETTERS.indexOf(SAME[first] ?? first);
  if (letter >= 0) return letter;
  const n = parseFloat(first.replace(",", "."));
  return Number.isNaN(n) ? 1000 : 100 + n;
}

export const compareSizes = (a: string, b: string): number => rank(a) - rank(b) || a.localeCompare(b, "es", { numeric: true });

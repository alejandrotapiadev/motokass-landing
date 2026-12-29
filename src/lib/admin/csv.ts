/** CSV para abrir en Excel en español: punto y coma, coma decimal y BOM. */
export type CsvCell = string | number | null | undefined;

function cell(value: CsvCell): string {
  if (value == null) return "";
  if (typeof value === "number") return value.toFixed(2).replace(".", ",");
  // Excel ejecuta lo que empieza por = + - @: los textos de clientes van neutralizados
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const toCsv = (rows: CsvCell[][]): string => `﻿${rows.map((r) => r.map(cell).join(";")).join("\r\n")}\r\n`;

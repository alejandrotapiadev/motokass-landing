/** Periodos para las facturas: meses y trimestres, que es como los pide la gestoría. */
import { addDays, type Day } from "../commerce/delivery";

export interface Period {
  from: Day;
  to: Day;
}

const two = (n: number) => String(n).padStart(2, "0");
/** `length` meses enteros a partir de year-month (el mes puede ser 0 o negativo). */
function months(year: number, month: number, length: number): Period {
  const start = new Date(Date.UTC(year, month - 1, 1)), next = new Date(Date.UTC(year, month - 1 + length, 1));
  const day = (d: Date) => `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-01`;
  return { from: day(start), to: addDays(day(next), -1) };
}

export function quickPeriods(today: Day): { label: string; period: Period }[] {
  const [y, m] = today.split("-").map(Number);
  const quarter = Math.floor((m - 1) / 3) * 3 + 1;
  return [
    { label: "Este mes", period: months(y, m, 1) },
    { label: "Mes pasado", period: months(y, m - 1, 1) },
    { label: "Este trimestre", period: months(y, quarter, 3) },
    { label: "Trimestre pasado", period: months(y, quarter - 3, 3) },
    { label: "Este año", period: months(y, 1, 12) },
  ];
}

const isDay = (v: string | null): v is Day => /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v ?? "");

/** Lee `?desde=&hasta=`; sin fechas válidas, el mes en curso. */
export function readPeriod(params: URLSearchParams, today: Day): Period {
  const from = params.get("desde"), to = params.get("hasta");
  return isDay(from) && isDay(to) && from <= to ? { from, to } : quickPeriods(today)[0].period;
}

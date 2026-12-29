/** Fechas y cantidades como se leen en el panel (hora de Madrid). */
import { addDays, longDay, madridClock, weekday, type Day } from "../commerce/delivery";

const SHORT = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];

const two = (n: number) => String(n).padStart(2, "0");
export const hour = (iso: string): string => {
  const { minutes } = madridClock(new Date(iso));
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
};

/** «12 ene», con el año si no es el actual. */
export function shortDay(day: Day, now: Date = new Date()): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}${String(y) === madridClock(now).day.slice(0, 4) ? "" : ` ${y}`}`;
}

/** «hoy 11:42», «ayer 18:51», «sáb 09, 13:15» o «12 dic». */
export function when(iso: string | null, now: Date = new Date()): string {
  if (!iso) return "—";
  const { day } = madridClock(new Date(iso));
  const today = madridClock(now).day;
  if (day === today) return `hoy ${hour(iso)}`;
  if (day === addDays(today, -1)) return `ayer ${hour(iso)}`;
  if (day < today && day > addDays(today, -7)) return `${SHORT[weekday(day)]} ${day.slice(8)}, ${hour(iso)}`;
  return shortDay(day, now);
}

/** «Hoy», «Mañana» o «Jueves 14 de enero». */
export function dayTitle(day: Day, now: Date = new Date()): string {
  const today = madridClock(now).day;
  if (day === today) return "Hoy";
  if (day === addDays(today, 1)) return "Mañana";
  const text = longDay(day);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Importe escrito a mano: «4,95», «4.95 €», «1.249,90»… null si no es un número. */
export function parseMoney(text: string | null | undefined): number | null {
  let s = (text ?? "").replace(/[€\s]/g, "");
  if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  return /^\d+(\.\d{1,2})?$/.test(s) ? Number(s) : null;
}

/** 284.85 → «284,85» para rellenar un campo. */
export const moneyInput = (n: number | null | undefined): string => (n == null ? "" : n.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }));

/** Teléfono móvil español o internacional listo para wa.me; null si es un fijo o no se entiende. */
export function whatsappPhone(phone: string | null): string | null {
  const raw = (phone ?? "").trim();
  let d = raw.replace(/\D/g, "").replace(/^00/, "");
  if (/^[67]\d{8}$/.test(d)) d = `34${d}`;
  if (/^34[67]\d{8}$/.test(d)) return d;
  return raw.startsWith("+") && !d.startsWith("34") && d.length >= 10 ? d : null;
}

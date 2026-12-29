/**
 * Fechas de entrega concretas: «entre el jueves 14 y el viernes 15 de enero».
 *
 * Todo se calcula con el calendario de Madrid (el servidor va en UTC) y con
 * los festivos de Ávila. Funciones puras: sirven igual en el servidor y en el
 * navegador, donde se recalculan para que una página en caché no prometa un
 * día que ya ha pasado.
 */
import { esDiaCerrado } from "../../utils/festivos";
import { SITE } from "../site";
import { STORE_CONFIG, type StoreConfig } from "./store-config";

/** Fecha de calendario "YYYY-MM-DD". */
export type Day = string;

export interface MadridClock {
  day: Day;
  /** Minutos desde medianoche. */
  minutes: number;
}

const madridFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function madridClock(now: Date = new Date()): MadridClock {
  const p = Object.fromEntries(madridFormat.formatToParts(now).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** A mediodía: ni el cambio de hora ni la zona del servidor mueven el día. */
const toDate = (day: Day) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
};
const toDay = (date: Date): Day =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

export function addDays(day: Day, n: number): Day {
  const d = toDate(day);
  d.setDate(d.getDate() + n);
  return toDay(d);
}

export const weekday = (day: Day) => toDate(day).getDay();
export const isBusinessDay = (day: Day) => !esDiaCerrado(toDate(day));

/** Suma n días laborables (n = 0 devuelve el mismo día o el siguiente laborable). */
export function addBusinessDays(day: Day, n: number): Day {
  let d = day;
  while (!isBusinessDay(d)) d = addDays(d, 1);
  for (let i = 0; i < n; i++) {
    do d = addDays(d, 1);
    while (!isBusinessDay(d));
  }
  return d;
}

/** Resta n días laborables: deshace addBusinessDays. */
export function subBusinessDays(day: Day, n: number): Day {
  let d = day;
  for (let i = 0; i < n; i++) {
    do d = addDays(d, -1);
    while (!isBusinessDay(d));
  }
  return d;
}

export const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

/** Hora de corte de ese día ("13:00"), o null si no se trabaja. */
export function cutoffFor(day: Day, config: StoreConfig = STORE_CONFIG): string | null {
  if (!isBusinessDay(day)) return null;
  return weekday(day) === 5 ? config.cutoff.fri : config.cutoff.monThu;
}

export interface ShippingPromise {
  /** Día en que el paquete sale de la tienda. */
  dispatch: Day;
  from: Day;
  to: Day;
  /** "13:00" si pidiéndolo ahora sale hoy; null si ya sale otro día. */
  cutoffToday: string | null;
}

/** Cuándo llega un envío pagado ahora. leadDays: días que tarda el proveedor si no está en stock. */
export function shippingPromise(now: Date = new Date(), config: StoreConfig = STORE_CONFIG, leadDays = 0): ShippingPromise | null {
  if (!config.shipping) return null;
  const clock = madridClock(now);
  const cutoff = cutoffFor(clock.day, config);
  const today = cutoff !== null && clock.minutes < toMinutes(cutoff);
  const start = today ? clock.day : addBusinessDays(addDays(clock.day, 1), 0);
  const dispatch = leadDays > 0 ? addBusinessDays(start, leadDays) : start;
  const { min, max } = config.shipping.businessDays;
  return { dispatch, from: addBusinessDays(dispatch, min), to: addBusinessDays(dispatch, max), cutoffToday: today && !leadDays ? cutoff : null };
}

/** Cuándo está listo para recoger un pedido pagado ahora; null si no hay recogida. */
export function pickupPromise(now: Date = new Date(), config: StoreConfig = STORE_CONFIG, leadDays = 0): Day | null {
  if (!config.pickupInStore) return null;
  const clock = madridClock(now);
  const closes = SITE.openingHours.filter((h) => (h.days as readonly number[]).includes(weekday(clock.day))).at(-1)?.closes;
  const open = isBusinessDay(clock.day) && closes !== undefined && clock.minutes < toMinutes(closes);
  const start = open ? clock.day : addBusinessDays(addDays(clock.day, 1), 0);
  return addBusinessDays(start, config.pickup.readyBusinessDays + leadDays);
}

/* ─────────────── Textos ─────────────── */

const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const num = (day: Day) => Number(day.slice(8));
const month = (day: Day) => MONTHS[Number(day.slice(5, 7)) - 1];

/** «jueves 14 de enero» */
export const longDay = (day: Day) => `${WEEKDAYS[weekday(day)]} ${num(day)} de ${month(day)}`;

/** «el jueves 14 y el viernes 15 de enero» (con «entre») */
export function betweenDays(from: Day, to: Day): string {
  if (from === to) return `el ${longDay(from)}`;
  const first = month(from) === month(to) ? `${WEEKDAYS[weekday(from)]} ${num(from)}` : longDay(from);
  return `entre el ${first} y el ${longDay(to)}`;
}

/** «el jueves 14 o el viernes 15», para titulares cortos. */
export function eitherDay(from: Day, to: Day): string {
  const short = (d: Day) => `el ${WEEKDAYS[weekday(d)]} ${num(d)}`;
  return from === to ? short(from) : `${short(from)} o ${short(to)}`;
}

/** «hoy», «mañana» o «el lunes» (dentro de una semana); si no, la fecha completa. */
export function relativeDay(day: Day, now: Date = new Date()): string {
  const today = madridClock(now).day;
  if (day === today) return "hoy";
  if (day === addDays(today, 1)) return "mañana";
  if (day > today && day <= addDays(today, 6)) return `el ${WEEKDAYS[weekday(day)]}`;
  return `el ${longDay(day)}`;
}

/** «Listo mañana, miércoles 13 de enero» → «mañana, miércoles 13 de enero» */
export function readyText(day: Day, now: Date = new Date()): string {
  const rel = relativeDay(day, now);
  return rel === "hoy" || rel === "mañana" ? `${rel}, ${longDay(day)}` : `el ${longDay(day)}`;
}

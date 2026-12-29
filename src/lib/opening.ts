/** Si la tienda está abierta ahora y cuándo abre, con los festivos de Ávila. */
import { addDays, isBusinessDay, madridClock, relativeDay, toMinutes, weekday, type Day } from "./commerce/delivery";
import { SITE } from "./site";

export interface Shift {
  opens: string;
  closes: string;
}

/** Turnos de ese día; vacío si está cerrado. */
export const shiftsOn = (day: Day): Shift[] =>
  isBusinessDay(day) ? SITE.openingHours.filter((h) => (h.days as readonly number[]).includes(weekday(day))) : [];

export function openState(now: Date = new Date()): { open: boolean; text: string } {
  const { day, minutes } = madridClock(now);
  const shifts = shiftsOn(day);
  const current = shifts.find((s) => minutes >= toMinutes(s.opens) && minutes < toMinutes(s.closes));
  if (current) return { open: true, text: `Abierto hasta las ${current.closes}` };
  const later = shifts.find((s) => minutes < toMinutes(s.opens));
  if (later) return { open: false, text: `Cerrado. Abrimos hoy a las ${later.opens}` };
  let next = addDays(day, 1);
  while (!shiftsOn(next).length) next = addDays(next, 1);
  return { open: false, text: `Cerrado. Abrimos ${relativeDay(next, now)} a las ${shiftsOn(next)[0].opens}` };
}

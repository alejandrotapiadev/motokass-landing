/** Días y horas que se ofrecen en el taller. La usan la cita previa, el checkout (montaje) y el servidor. */
import { addDays, isBusinessDay, longDay, madridClock, toMinutes, weekday, type Day } from "./commerce/delivery";
import { shiftsOn } from "./opening";

const HOURS = ["10:00", "11:00", "12:00", "13:00", "15:30", "16:00", "17:00", "18:00"];
/** Semanas que se pueden pedir por adelantado. */
export const WEEKS = 10;
/** Margen para que la tienda vea una cita pedida para hoy. */
const NOTICE_MINUTES = 60;

export const APPOINTMENT_HOURS: readonly string[] = HOURS;

/** Horas que se ofrecen ese día: dentro del horario y, si es hoy, con margen. */
export function hoursFor(day: Day, now: Date = new Date()): string[] {
  const { day: today, minutes } = madridClock(now);
  if (day < today || day > addDays(today, WEEKS * 7)) return [];
  const shifts = shiftsOn(day);
  return HOURS.filter((h) => {
    const at = toMinutes(h);
    return shifts.some((s) => at >= toMinutes(s.opens) && at < toMinutes(s.closes)) && (day > today || at >= minutes + NOTICE_MINUTES);
  });
}

export interface BookableDay {
  day: Day;
  hours: string[];
  holiday: boolean;
}

/** Semanas de lunes a viernes, desde la primera en la que queda algún hueco. */
export function bookableWeeks(now: Date = new Date()): BookableDay[][] {
  const { day: today } = madridClock(now);
  const monday = addDays(today, -((weekday(today) + 6) % 7));
  const weeks = Array.from({ length: WEEKS }, (_, w) =>
    Array.from({ length: 5 }, (_, d) => {
      const day = addDays(monday, w * 7 + d);
      return { day, hours: hoursFor(day, now), holiday: day >= today && !isBusinessDay(day) };
    }));
  return weeks.filter((w) => w.some((d) => d.hours.length));
}

/** Días para montar un pedido: desde que está listo en la tienda, con hueco. */
export const fittingDays = (ready: Day, now: Date = new Date(), limit = 20): BookableDay[] =>
  bookableWeeks(now).flat().filter((d) => d.day >= ready && d.hours.length > 0).slice(0, limit);

/** «martes 5 de enero, 10:00» */
export const whenText = (day: Day, hour: string): string => `${longDay(day)}, ${hour.slice(0, 5)}`;

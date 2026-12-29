/** Citas de taller: qué se puede pedir, qué días y horas se ofrecen, y su validación. */
import { z } from "astro/zod";
import { addDays, isBusinessDay, longDay, madridClock, toMinutes, weekday, type Day } from "./commerce/delivery";
import { emailField, optionalField, optionalPhone, textField } from "./forms";
import { shiftsOn } from "./opening";

/** Las claves son las que admite citas_motivo_check en la base de datos. */
export const SERVICES = {
  mantenimiento: { label: "Mantenimiento", hint: "Aceite, filtros, cadena", icon: "oil" },
  revision: { label: "Revisión", hint: "Puesta a punto completa", icon: "check" },
  reparacion: { label: "Reparación", hint: "Algo no va bien", icon: "wrench" },
  diagnostico: { label: "Diagnóstico electrónico", hint: "Se enciende un testigo", icon: "diagnostic" },
  prueba: { label: "Ver una moto", hint: "Conocerla o probarla", icon: "moto" },
  otro: { label: "Montaje u otra cosa", hint: "Neumáticos, intercomunicador, protecciones", icon: "bolt" },
} as const;
export type Service = keyof typeof SERVICES;
export const isService = (v: string | null): v is Service => v !== null && v in SERVICES;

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

export const appointmentSchema = z
  .object({
    motivo: z.enum(Object.keys(SERVICES) as [Service, ...Service[]], { errorMap: () => ({ message: "Elige qué necesitas." }) }),
    fecha: z.string({ required_error: "Elige un día." }).regex(/^\d{4}-\d{2}-\d{2}$/, "Elige un día."),
    hora: z.string({ required_error: "Elige una hora." }).min(1, "Elige una hora."),
    nombre: textField(2, 120, "Escribe tu nombre."),
    email: emailField,
    telefono: optionalPhone,
    vehiculo: textField(2, 120, "Dinos qué moto es."),
    resumen: optionalField(1000),
  })
  .superRefine((v, ctx) => {
    if (!hoursFor(v.fecha).includes(v.hora)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["hora"], message: "Ese día a esa hora no podemos. Elige otro hueco." });
    }
  });
export type AppointmentInput = z.output<typeof appointmentSchema>;

/** «martes 5 de enero, 10:00» */
export const appointmentWhen = (a: { fecha: Day; hora: string }): string => `${longDay(a.fecha)}, ${a.hora.slice(0, 5)}`;

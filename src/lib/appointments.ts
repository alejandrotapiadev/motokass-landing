/** Citas de taller: qué se puede pedir y su validación. Los días y las horas están en agenda.ts. */
import { z } from "astro/zod";
import { hoursFor, whenText } from "./agenda";
import type { Day } from "./commerce/delivery";
import { emailField, optionalField, optionalPhone, textField } from "./forms";

export * from "./agenda";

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
    /** Quiere un email cuando le toque la próxima revisión. */
    avisar: z.literal("on").optional().transform((v) => v === "on"),
  })
  .superRefine((v, ctx) => {
    if (!hoursFor(v.fecha).includes(v.hora)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["hora"], message: "Ese día a esa hora no podemos. Elige otro hueco." });
    }
  });
export type AppointmentInput = z.output<typeof appointmentSchema>;

/** «martes 5 de enero, 10:00» */
export const appointmentWhen = (a: { fecha: Day; hora: string }): string => whenText(a.fecha, a.hora);

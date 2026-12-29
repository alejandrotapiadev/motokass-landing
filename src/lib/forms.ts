/**
 * Formularios públicos (contacto, cita previa y suscripción). Todas las rutas
 * hacen las mismas comprobaciones: origen, intentos, tamaño y datos.
 */
import type { APIRoute } from "astro";
import { z } from "astro/zod";
import { customerSchema, phoneSchema } from "./commerce/checkout-schema";
import { json, readJson } from "./http";
import { isSameOrigin } from "./origin";
import { getClientIp, isRateLimited } from "./rateLimit";
import { SITE } from "./site";

export const MINUTE = 60_000;

export const textField = (min: number, max: number, message: string) =>
  z.string({ required_error: message, invalid_type_error: message }).trim().min(min, message).max(max, `Es demasiado largo: caben ${max} caracteres.`);

/** Vacío = null. */
export const optionalField = (max: number) =>
  z.string().trim().max(max, `Es demasiado largo: caben ${max} caracteres.`).optional().transform((v) => v || null);

export const emailField = customerSchema.shape.email;

export const optionalPhone = z
  .string().trim().optional()
  .refine((v) => !v || phoneSchema.safeParse(v).success, "Revisa el teléfono: faltan o sobran números.")
  .transform((v) => v || null);

interface FormRoute<T extends z.ZodTypeAny> {
  /** Nombre del contador de intentos. Cada formulario lleva el suyo: usar uno no bloquea los demás. */
  name: string;
  max: number;
  windowMs: number;
  schema: T;
  handle: (data: z.output<T>, request: Request) => Promise<Response>;
}

export function formRoute<T extends z.ZodTypeAny>({ name, max, windowMs, schema, handle }: FormRoute<T>): APIRoute {
  return async ({ request }) => {
    if (!isSameOrigin(request)) return json({ error: "Petición no válida." }, 403);
    if (isRateLimited(`${name}:${getClientIp(request)}`, { max, windowMs })) {
      return json({ error: "Has enviado varias seguidas. Espera unos minutos y vuelve a probar." }, 429);
    }
    const body = await readJson(request, 10_000).catch(() => null);
    const parsed = schema.safeParse(body ?? {});
    if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);
    try {
      return await handle(parsed.data, request);
    } catch (e) {
      console.error(`[${name}]`, (e as Error).message);
      return json({ error: `No hemos podido enviarlo. Llámanos al ${SITE.phoneDisplay} o escríbenos por WhatsApp.` }, 502);
    }
  };
}

/* ─────────────── Contacto ─────────────── */

export const CONTACT_TOPICS = {
  producto: "Un producto o una talla",
  pedido: "Mi pedido",
  moto: "Una moto",
  taller: "El taller",
  otro: "Otra cosa",
} as const;
export type ContactTopic = keyof typeof CONTACT_TOPICS;
export const isContactTopic = (v: string | null): v is ContactTopic => v !== null && v in CONTACT_TOPICS;

export const contactSchema = z
  .object({
    name: textField(2, 120, "Escribe tu nombre."),
    email: emailField,
    phone: optionalPhone,
    topic: z.enum(Object.keys(CONTACT_TOPICS) as [ContactTopic, ...ContactTopic[]]).catch("otro"),
    /** Modelo de la ficha desde la que escribe: entonces el mensaje es opcional. */
    moto: optionalField(120),
    message: optionalField(4000),
  })
  .superRefine((v, ctx) => {
    if (!v.moto && (v.message?.length ?? 0) < 10) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["message"], message: "Cuéntanos un poco más: el mensaje es muy corto." });
    }
  });
export type ContactInput = z.output<typeof contactSchema>;

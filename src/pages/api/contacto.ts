export const prerender = false;
import { inboxEmail, sendWithResend } from "@/lib/commerce/server";
import { contactEmail } from "@/lib/email/form-emails";
import { contactSchema, formRoute, MINUTE } from "@/lib/forms";
import { json } from "@/lib/http";

/** Contacto y «Me interesa esta moto»: llega al buzón de la tienda y no se guarda en la web. */
export const POST = formRoute({
  name: "contacto", max: 6, windowMs: 10 * MINUTE, schema: contactSchema,
  handle: async (data) => {
    await sendWithResend({ to: inboxEmail(), ...contactEmail(data) });
    return json({ ok: true });
  },
});

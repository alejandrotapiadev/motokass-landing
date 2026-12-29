export const prerender = false;
import { z } from "astro/zod";
import { getSiteUrl, sendWithResend } from "@/lib/commerce/server";
import { confirmSubscription } from "@/lib/email/form-emails";
import { emailField, formRoute, MINUTE } from "@/lib/forms";
import { json } from "@/lib/http";

/**
 * Suscripción a novedades con doble confirmación. Responde lo mismo esté o no
 * suscrito: así nadie puede comprobar si un email ajeno está en la lista.
 */
export const POST = formRoute({
  name: "suscripcion", max: 3, windowMs: 60 * MINUTE,
  schema: z.object({ email: emailField, consent: z.literal("on", { errorMap: () => ({ message: "Marca la casilla para recibir las novedades." }) }) }),
  handle: async ({ email }, request) => {
    const { default: supabase } = await import("@/lib/supabase");
    const { data: known } = await supabase.from("subscribers").select("confirmado").eq("email", email).maybeSingle();
    if (known?.confirmado) return json({ ok: true });

    const token = crypto.randomUUID();
    const { error } = known
      ? await supabase.from("subscribers").update({ token }).eq("email", email)
      : await supabase.from("subscribers").insert([{ email, token, confirmado: false }]);
    if (error) throw new Error(error.message);
    await sendWithResend({ to: email, ...confirmSubscription(`${getSiteUrl(request)}/api/confirmar-suscripcion?token=${token}`) });
    return json({ ok: true });
  },
});

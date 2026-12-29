export const prerender = false;
import { appointmentSchema } from "@/lib/appointments";
import { getSiteUrl, inboxEmail, sendWithResend } from "@/lib/commerce/server";
import { appointmentForStore, appointmentReceived } from "@/lib/email/form-emails";
import { formRoute, MINUTE } from "@/lib/forms";
import { json } from "@/lib/http";

/** Petición de cita: queda pendiente en el panel hasta que la tienda la confirma. */
export const POST = formRoute({
  name: "cita", max: 5, windowMs: 10 * MINUTE, schema: appointmentSchema,
  handle: async (data, request) => {
    const saved = await import("@/lib/supabase")
      .then(({ default: supabase }) => supabase.from("citas").insert([data]))
      .then(({ error }) => { if (error) throw new Error(error.message); return true; })
      .catch((e: Error) => { console.error("[cita] sin guardar", e.message); return false; });

    const [store] = await Promise.allSettled([
      sendWithResend({ to: inboxEmail(), ...appointmentForStore(data, saved, getSiteUrl(request)) }),
      sendWithResend({ to: data.email, ...appointmentReceived(data) }),
    ]);
    // Basta con que la tienda la reciba por una de las dos vías
    if (!saved && store.status === "rejected") throw new Error("ni guardada ni enviada");
    return json({ ok: true });
  },
});

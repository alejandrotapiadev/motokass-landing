export const prerender = false;
import { appointmentSchema } from "@/lib/appointments";
import { getSiteUrl, inboxEmail, sendWithResend } from "@/lib/commerce/server";
import { appointmentForStore, appointmentReceived } from "@/lib/email/form-emails";
import { formRoute, MINUTE } from "@/lib/forms";
import { json } from "@/lib/http";

/** Petición de cita: queda pendiente en el panel hasta que la tienda la confirma. */
export const POST = formRoute({
  name: "cita", max: 5, windowMs: 10 * MINUTE, schema: appointmentSchema,
  handle: async ({ avisar, ...data }, request) => {
    const save = async (row: object) => {
      const { default: supabase } = await import("@/lib/supabase");
      const { error } = await supabase.from("citas").insert([row]);
      if (error) throw new Error(error.message);
      return true;
    };
    const saved = await save({ ...data, ...(avisar && { avisar_revision: true }) })
      // Sin la migración 20261230 no existe esa columna: la cita importa más que el aviso
      .catch((e: Error) => (avisar ? save(data) : Promise.reject(e)))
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

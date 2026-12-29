export const prerender = false;
import type { APIRoute } from "astro";
import { getSiteUrl, sendWithResend } from "@/lib/commerce/server";
import { launchEmail } from "@/lib/email/form-emails";
import { json } from "@/lib/http";
import supabase from "@/lib/supabase";
import { unsubscribeUrl } from "@/lib/unsubscribe";

/** Desde este día la lista pide confirmar el email: sin confirmar no se escribe a nadie. */
const DOUBLE_OPT_IN = "2026-05-16";

/** Avisa de la apertura a la lista de novedades, una vez a cada persona. */
export const POST: APIRoute = async ({ request }) => {
  // Escribe a todos los suscriptores: solo se puede lanzar con CRON_SECRET.
  const secret = import.meta.env.CRON_SECRET ?? "";
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });

  const { data, error } = await supabase.from("subscribers").select("id, email, confirmado, created_at").eq("notified", false);
  if (error) return json({ error: "No se puede leer la lista." }, 502);

  const siteUrl = getSiteUrl(request);
  const count = { sent: 0, failed: 0 };
  for (const sub of (data ?? []).filter((s) => s.confirmado || s.created_at < DOUBLE_OPT_IN)) {
    try {
      await sendWithResend({ to: sub.email, ...launchEmail(siteUrl, unsubscribeUrl(sub.email, siteUrl)) });
      await supabase.from("subscribers").update({ notified: true }).eq("id", sub.id);
      count.sent++;
    } catch (e) {
      console.error("[apertura]", (e as Error).message);
      count.failed++;
    }
  }
  return json(count);
};

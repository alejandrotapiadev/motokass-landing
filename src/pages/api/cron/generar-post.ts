/**
 * GET /api/cron/generar-post (lunes por la mañana, vercel.json)
 * La IA escribe un borrador para el blog con las noticias de la semana y la
 * tienda recibe un email para leerlo. Aquí no se publica nada: eso se decide
 * en /admin/blog. Con el blog oculto no hace nada ni gasta.
 */
export const prerender = false;

import type { APIRoute } from "astro";
import { writeDraft } from "@/lib/ai/blog-draft";
import { aiReady } from "@/lib/ai/model";
import { button, h1, layout, para, strong } from "@/lib/email/layout";
import { getSiteUrl, inboxEmail, isCron, json, sendWithResend } from "@/lib/commerce/server";
import { fetchMotorcycleNews } from "@/lib/rss";
import { BLOG_ENABLED } from "@/lib/site";
import { hasRecentPost, insertDraft } from "@/lib/supabaseBlog";

export const GET: APIRoute = async ({ request }) => {
  if (!isCron(request)) return json({ error: "No autorizado" }, 401);
  if (!BLOG_ENABLED) return json({ omitido: "El blog está oculto" });
  if (!aiReady()) return json({ error: "Falta GROQ_API_KEY" }, 503);
  try {
    if (await hasRecentPost()) return json({ omitido: "Ya hay artículo de esta semana" });
    const post = await writeDraft(await fetchMotorcycleNews());
    await insertDraft(post);
    await sendWithResend({
      to: inboxEmail(),
      subject: `Borrador para el blog: ${post.title}`,
      html: layout({
        internal: true,
        preview: "Léelo y decide si se publica.",
        body: h1("Borrador para el blog") + para(`${strong(post.title)}. Lo ha escrito una inteligencia artificial: comprueba los datos antes de publicarlo.`) + button(`${getSiteUrl(request)}/admin/blog`, "Leer el borrador"),
      }),
    }).catch((e: Error) => console.error("[blog] email:", e.message));
    return json({ borrador: post.slug });
  } catch (e) {
    console.error("[blog]", (e as Error).message);
    return json({ error: "No se ha podido escribir el borrador" }, 500);
  }
};

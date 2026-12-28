/** POST /api/mi-pedido/cambio → solicitud de cambio, devolución o problema del pedido abierto. */
import type { APIRoute } from "astro";
import { loadMyOrder } from "@/lib/commerce/my-order";
import { returnInstructions } from "@/lib/commerce/returns";
import { requestReturn, returnRequestSchema } from "@/lib/commerce/returns-service";
import { emailLinks, getAftersalesRepo, getOrdersRepo, getSiteUrl, isSameOrigin, json, readJson, sendWithResend, storeEmail } from "@/lib/commerce/server";
import { getClientIp, isRateLimited } from "@/lib/rateLimit";

export const POST: APIRoute = async ({ request, cookies }) => {
  if (!isSameOrigin(request)) return json({ error: "Origen no permitido." }, 403);
  if (isRateLimited(`cambio:${getClientIp(request)}`, { max: 20, windowMs: 3_600_000 })) return json({ error: "Demasiadas solicitudes seguidas. Prueba dentro de un rato." }, 429);

  const parsed = returnRequestSchema.safeParse(await readJson(request, 16_000).catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? "Revisa los datos." }, 400);
  try {
    const mine = await loadMyOrder(cookies);
    if (!mine) return json({ error: "La sesión ha caducado. Vuelve a abrir tu pedido." }, 401);
    const r = await requestReturn(mine.order, parsed.data, {
      orders: await getOrdersRepo(), aftersales: await getAftersalesRepo(), send: sendWithResend, storeEmail: storeEmail(), links: emailLinks(getSiteUrl(request)),
    });
    return r.ok ? json({ number: r.data.number, steps: returnInstructions(r.data) }) : json({ error: r.error }, r.status);
  } catch (e) {
    console.error("[mi-pedido/cambio]", (e as Error).message);
    return json({ error: "No hemos podido guardar la solicitud. Prueba otra vez o escríbenos." }, 500);
  }
};

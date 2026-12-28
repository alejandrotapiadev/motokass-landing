export const prerender = false;
import type { APIRoute } from "astro";
import { isRateLimited, getClientIp } from "@/lib/rateLimit";
import { isSameOrigin, json, readJson } from "@/lib/commerce/server";
import { isMissingInDb } from "@/lib/commerce/orders-repo";
import { getRpc } from "@/lib/db";
import { getProductsByIds } from "@/lib/catalog/equipment";
import { findVariant } from "@/lib/catalog/equipment-mapper";
import { isValidEmail } from "@/lib/validacion";

const DONE = "Apuntado. Te mandamos un email en cuanto vuelva.";
const FAIL = { error: "Ahora mismo no podemos guardar el aviso. Escríbenos por WhatsApp y te avisamos nosotros." };

/** «Avísame cuando vuelva»: guarda el email para un único aviso. */
export const POST: APIRoute = async ({ request }) => {
  if (!isSameOrigin(request)) return json({ error: "Petición no válida." }, 403);
  if (isRateLimited(`aviso-stock:${getClientIp(request)}`, { max: 10, windowMs: 10 * 60_000 })) {
    return json({ error: "Has pedido varios avisos seguidos. Espera unos minutos." }, 429);
  }
  let body: { productId?: unknown; color?: unknown; size?: unknown; email?: unknown };
  try {
    body = (await readJson(request, 2000)) as typeof body;
  } catch {
    return json({ error: "Petición no válida." }, 400);
  }
  const text = (v: unknown) => (typeof v === "string" && v ? v : null);
  const email = text(body.email)?.trim() ?? "";
  if (!isValidEmail(email) || email.length > 160) return json({ error: "Revisa el email: parece incompleto." }, 400);

  const [product] = await getProductsByIds([String(body.productId ?? "")]);
  if (!product) return json({ error: "Este producto ya no está en la web." }, 404);
  const size = text(body.size);
  const variant = findVariant(product, text(body.color), size);
  if (size && !variant) return json({ error: "Esa talla no existe en este producto." }, 400);

  try {
    const rpc = await getRpc();
    if (!rpc || product.isMock) return json(FAIL, 503);
    const r = (await rpc("create_stock_alert", { p_product_id: product.id, p_variant_id: size ? variant!.id ?? null : null, p_email: email })) as string;
    if (r === "in_stock") return json({ message: "¡Buena noticia! Ya vuelve a estar en stock: recarga la página." });
    if (r === "not_found") return json({ error: "Este producto ya no está en la web." }, 404);
    if (r === "too_many") return json({ error: "Ya tienes muchos avisos pendientes con este email." }, 429);
    return json({ message: DONE });
  } catch (e) {
    if (!isMissingInDb(e)) console.error("[aviso-stock]", (e as Error).message);
    return json(FAIL, 503);
  }
};

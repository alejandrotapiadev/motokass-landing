export const prerender = false;
import { z } from "astro/zod";
import { emailField, formRoute, MINUTE } from "@/lib/forms";
import { json } from "@/lib/http";
import { isMissingInDb } from "@/lib/commerce/orders-repo";
import { getRpc } from "@/lib/db";
import { getProductsByIds } from "@/lib/catalog/equipment";
import { findVariant } from "@/lib/catalog/equipment-mapper";

const DONE = "Apuntado. Te mandamos un email en cuanto vuelva.";
const FAIL = { error: "Ahora mismo no podemos guardar el aviso. Escríbenos por WhatsApp y te avisamos nosotros." };

const optional = z.string().max(80).nullish().transform((v) => v || null);

/** «Avísame cuando vuelva»: guarda el email para un único aviso. */
export const POST = formRoute({
  name: "aviso-stock", max: 10, windowMs: 10 * MINUTE,
  schema: z.object({ productId: z.string().catch(""), color: optional, size: optional, email: emailField }),
  handle: async ({ productId, color, size, email }) => {
    const [product] = await getProductsByIds([productId]);
    if (!product) return json({ error: "Este producto ya no está en la web." }, 404);
    const variant = findVariant(product, color, size);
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
  },
});

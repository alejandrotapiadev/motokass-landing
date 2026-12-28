/** POST /api/mi-pedido/direccion { address, phone } → cambia la dirección del pedido abierto. */
import type { APIRoute } from "astro";
import { z } from "astro/zod";
import { addressSchema, fieldErrors, phoneSchema } from "@/lib/commerce/checkout-schema";
import { currentOrder } from "@/lib/commerce/order-access";
import { getOrdersRepo, isSameOrigin, json, readJson } from "@/lib/commerce/server";
import { isPostalCodeServed, STORE_CONFIG } from "@/lib/commerce/store-config";

const schema = z.object({ address: addressSchema, phone: phoneSchema }).superRefine(({ address: a }, ctx) => {
  if (STORE_CONFIG.shipping && !isPostalCodeServed(STORE_CONFIG.shipping, a.country, a.postalCode)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["address", "postalCode"], message: "No enviamos a ese código postal." });
  }
});

export const POST: APIRoute = async ({ request, cookies }) => {
  if (!isSameOrigin(request)) return json({ error: "Origen no permitido." }, 403);
  const id = currentOrder(cookies);
  if (!id) return json({ error: "La sesión ha caducado. Vuelve a abrir tu pedido." }, 401);

  const parsed = schema.safeParse(await readJson(request, 4_000).catch(() => null));
  if (!parsed.success) return json({ error: "Revisa los datos.", fields: fieldErrors(parsed.error) }, 400);
  try {
    const { address, phone } = parsed.data;
    const ok = await (await getOrdersRepo()).updateAddress(id, address, phone);
    return ok ? json({ ok: true }) : json({ error: "El pedido ya se está preparando. Llámanos y miramos si llegamos a tiempo." }, 409);
  } catch (e) {
    console.error("[mi-pedido/direccion]", (e as Error).message);
    return json({ error: "No hemos podido guardar la dirección. Prueba otra vez." }, 500);
  }
};

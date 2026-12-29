export const prerender = false;
import { linesOf, savedCartUrl, saveCartSchema } from "@/lib/commerce/saved-cart";
import { getSiteUrl, sendWithResend } from "@/lib/commerce/server";
import { getRpc } from "@/lib/db";
import { savedCart } from "@/lib/email/reminder-emails";
import { formRoute, MINUTE } from "@/lib/forms";
import { json } from "@/lib/http";

/** Manda el carrito por email para abrirlo en otro dispositivo. `remind`: un recordatorio, solo si lo pide. */
export const POST = formRoute({
  name: "guardar-carrito", max: 4, windowMs: 30 * MINUTE, schema: saveCartSchema,
  handle: async ({ email, items, remind }, request) => {
    const [rpc, lines] = await Promise.all([getRpc(), linesOf(items)]);
    if (!lines.length) return json({ error: "Lo que hay en tu carrito ya no está a la venta." }, 409);
    if (!rpc) throw new Error("sin base de datos");
    const id = (await rpc("save_cart", { p_email: email, p_items: items, p_remind: remind })) as string;
    const siteUrl = getSiteUrl(request);
    await sendWithResend({ to: email, ...savedCart(lines, savedCartUrl(id, siteUrl), siteUrl) });
    return json({ ok: true });
  },
});

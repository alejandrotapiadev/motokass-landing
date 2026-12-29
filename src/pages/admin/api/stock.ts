/**
 * Stock desde el panel.
 *   GET  ?codigo=  → artículos con ese código de barras o referencia
 *   GET  ?q=       → tallas de los productos que encajan con el nombre
 *   POST { productId, variantId, delta, reason, note } → mueve unidades
 */
import type { APIRoute } from "astro";
import { z } from "astro/zod";
import { compareSizes } from "@/lib/catalog/sizes";
import { clearEquipmentCache } from "@/lib/catalog/equipment";
import { isAdmin } from "@/lib/adminSession";
import { findByCode, findByName } from "@/lib/admin/stock";
import { alertWaiting } from "@/lib/commerce/admin-actions";
import { DbError, isMissingInDb } from "@/lib/commerce/orders-repo";
import { getTaskDeps, json, readJson } from "@/lib/commerce/server";
import { getRpc } from "@/lib/db";

const closed = () => json({ error: "La sesión ha caducado. Vuelve a entrar en el panel." }, 401);
const failed = (e: unknown) => {
  console.error("[panel/stock]", (e as Error).message);
  return json({ error: isMissingInDb(e) ? "Falta aplicar una migración en la base de datos." : "No se ha podido hacer. Prueba otra vez." }, 500);
};

export const GET: APIRoute = async ({ url, cookies }) => {
  if (!isAdmin(cookies)) return closed();
  const code = url.searchParams.get("codigo")?.trim().slice(0, 60);
  const text = url.searchParams.get("q")?.trim().slice(0, 60);
  try {
    const rpc = await getRpc();
    if (!rpc) return json({ error: "Sin base de datos configurada." }, 503);
    const matches = code ? await findByCode(rpc, code) : text ? await findByName(rpc, text) : [];
    matches.sort((a, b) => a.name.localeCompare(b.name) || compareSizes(a.size ?? "", b.size ?? ""));
    return json({ matches });
  } catch (e) {
    return failed(e);
  }
};

const moveSchema = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid().nullable(),
  delta: z.number().int().min(-500).max(500).refine((n) => n !== 0),
  reason: z.enum(["venta_tienda", "entrada", "recuento", "merma", "ajuste"]),
  note: z.string().trim().max(200).optional(),
});

export const POST: APIRoute = async ({ request, cookies }) => {
  if (!isAdmin(cookies)) return closed();
  let input: z.infer<typeof moveSchema>;
  try {
    input = moveSchema.parse(await readJson(request));
  } catch {
    return json({ error: "Revisa las unidades." }, 400);
  }
  try {
    const deps = await getTaskDeps(request);
    if (!deps) return json({ error: "Sin base de datos configurada." }, 503);
    const r = (await deps.rpc("admin_adjust_stock", { p_product_id: input.productId, p_variant_id: input.variantId, p_delta: input.delta, p_reason: input.reason, p_note: input.note || null })) as { stock: number; reserved: number };
    clearEquipmentCache();
    if (input.delta > 0) await alertWaiting(deps);
    return json({ stock: r.stock, reserved: r.reserved });
  } catch (e) {
    if (e instanceof DbError && e.message === "stock_negative") return json({ error: "No quedan tantas unidades a la venta. Si una está apartada para un pedido, míralo antes de venderla." }, 409);
    return failed(e);
  }
};

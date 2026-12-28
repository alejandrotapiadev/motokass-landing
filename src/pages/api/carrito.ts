/**
 * GET /api/carrito?ids=a,b&n=4
 * Precio, stock y tallas al día de lo que hay en el carrito y `n` productos
 * para completar el equipo (nunca de una categoría que ya lleva).
 */
export const prerender = false;
import type { APIRoute } from "astro";
import { getComplements, getProductsByIds } from "@/lib/catalog/equipment";
import { toListItem } from "@/lib/catalog/equipment-mapper";
import type { EquipmentProduct } from "@/lib/catalog/types";
import { json } from "@/lib/commerce/server";

export const GET: APIRoute = async ({ url }) => {
  const ids = [...new Set((url.searchParams.get("ids") ?? "").split(",").filter((s) => s && s.length <= 64))].slice(0, 50);
  const n = Math.min(4, Math.max(0, Math.trunc(Number(url.searchParams.get("n"))) || 0));
  const products = await getProductsByIds(ids);

  const suggestions: EquipmentProduct[] = [];
  if (n) {
    const seen = new Set(products.map((p) => p.category));
    // El primero de la lista es el que acaba de añadir: sus complementos van antes
    for (const p of products) {
      for (const c of await getComplements(p, 6)) {
        if (suggestions.length < n && !seen.has(c.category)) {
          seen.add(c.category);
          suggestions.push(c);
        }
      }
    }
  }
  return json({ products: products.map(toListItem), suggestions: suggestions.map(toListItem) }, 200, { "Cache-Control": "public, max-age=15" });
};

/** Productos para Google Shopping. Vacío hasta que la web cobre: Google exige poder comprar en ella. */
export const prerender = false;

import type { APIRoute } from "astro";
import { getAllProducts } from "@/lib/catalog/equipment";
import { shoppingFeed } from "@/lib/catalog/shopping-feed";
import { isOnlineCheckoutReady } from "@/lib/commerce/readiness";

export const GET: APIRoute = async () => {
  const { products, source } = await getAllProducts();
  const ready = source === "supabase" && isOnlineCheckoutReady();
  return new Response(shoppingFeed(ready ? products : []), {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=0, s-maxage=3600", "X-Robots-Tag": "noindex" },
  });
};

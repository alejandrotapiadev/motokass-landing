/** Páginas públicas iguales para todos: un minuto en la CDN y se renuevan por detrás. */
export const LISTING_CACHE = "public, max-age=0, s-maxage=60, stale-while-revalidate=300";
/** La ficha enseña unidades: aguanta menos. El pago vuelve a comprobar precio y stock. */
export const PRODUCT_CACHE = "public, max-age=0, s-maxage=30, stale-while-revalidate=120";
/** Páginas con datos de un pedido o del panel. */
export const PRIVATE_CACHE = "private, no-store";

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

export async function readJson(request: Request, maxBytes = 32_000): Promise<unknown> {
  const text = await request.text();
  if (text.length > maxBytes) throw new Error("payload_too_large");
  return JSON.parse(text);
}

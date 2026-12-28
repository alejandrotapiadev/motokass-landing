/**
 * Opiniones de producto (solo servidor).
 *
 * Solo existen las de quien compró en la web: se piden por email tras la
 * entrega, las publica la tienda desde el panel (buenas y malas) y la nota
 * media la calcula la base de datos. Sin opiniones, el hueco no se enseña.
 */
import type { EquipmentProduct, ProductReview } from "./types";
import { optionalRpc } from "../db";

interface Row {
  id: string;
  rating: number;
  title: string | null;
  body: string;
  fit: ProductReview["fit"];
  size: string | null;
  author_name: string;
  reply: string | null;
  published_at: string;
}

export async function getProductReviews(product: EquipmentProduct): Promise<ProductReview[]> {
  if (product.isMock) {
    const { MOCK_REVIEWS } = await import("./equipment.mock");
    return MOCK_REVIEWS[product.id] ?? [];
  }
  const rows = (await optionalRpc<Row[]>("get_product_reviews", { p_product_id: product.id, p_limit: 50 })) ?? [];
  return rows.map((r) => ({
    id: r.id, author: r.author_name, rating: r.rating, title: r.title, body: r.body, date: r.published_at,
    size: r.size, fit: r.fit, reply: r.reply, verified: true,
  }));
}

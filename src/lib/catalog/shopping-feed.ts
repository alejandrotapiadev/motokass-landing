/**
 * Listado para la sección gratuita de Google Shopping. Google lo lee cada día
 * de /feeds/google-shopping.xml (se da de alta en Merchant Center).
 *
 * Una entrada por talla y color, agrupadas por producto. El envío y las
 * devoluciones no van aquí: se ponen en Merchant Center, donde se puede decir
 * que solo enviamos a la Península.
 *
 * Campos: https://support.google.com/merchants/answer/7052112
 */
import { esc } from "../sanitize";
import { SITE, absoluteUrl } from "../site";
import { getCategory } from "./equipment-categories";
import { isValidGtin } from "./gtin";
import { photoSrc } from "./images";
import { discountPercent, type EquipmentProduct, type ProductVariant } from "./types";

/** Categorías de Google (taxonomy-with-ids). Sin número, Google la elige sola. */
const GOOGLE_CATEGORY: Record<string, number> = { cascos: 2110, guantes: 5908, gafas: 5106, chaquetas: 6006, pantalones: 7003, protecciones: 5547, recambios: 899 };
const GENDER: Record<string, string> = { hombre: "male", mujer: "female", unisex: "unisex", infantil: "unisex" };

const eur = (n: number) => `${n.toFixed(2)} EUR`;

function entry(p: EquipmentProduct, v: ProductVariant | null): string {
  const category = getCategory(p.category);
  const price = v?.price ?? p.price!;
  const onSale = discountPercent({ price, compareAtPrice: p.compareAtPrice }) != null;
  const color = v?.color ?? (p.colors.length === 1 ? p.colors[0].name : null), size = v?.size ?? null;
  const name = p.name.toLowerCase().startsWith(p.brand.toLowerCase()) ? p.name : `${p.brand} ${p.name}`;
  const photos = (p.colors.find((c) => c.name === color)?.images?.length ? p.colors.find((c) => c.name === color)!.images! : p.images).map((s) => absoluteUrl(photoSrc(s, 1600)));
  const gtin = v?.ean ?? (v ? null : p.ean);
  const query = new URLSearchParams({ ...(v?.color && p.colors.length > 1 && { color: v.color }), ...(size && { talla: size }) }).toString();
  const fields: [string, string | number | null | undefined][] = [
    ["id", (v?.sku ?? p.sku ?? p.id).slice(0, 50)],
    ["item_group_id", v ? p.id.slice(0, 50) : null],
    ["title", [name, p.colors.length > 1 && color, size && `talla ${size}`].filter(Boolean).join(", ").slice(0, 150)],
    ["description", [p.description, ...p.features].filter(Boolean).join("\n").slice(0, 5000) || name],
    ["link", absoluteUrl(p.url) + (query && `?${query}`)],
    ["image_link", photos[0]],
    ...photos.slice(1, 11).map((src): [string, string] => ["additional_image_link", src]),
    ["availability", (v ? v.stock : p.stock) > 0 ? "in_stock" : "out_of_stock"],
    ["price", eur(onSale ? p.compareAtPrice! : price)],
    ["sale_price", onSale ? eur(price) : null],
    ["condition", "new"],
    ["brand", p.brand],
    ["gtin", isValidGtin(gtin) ? gtin : null],
    ["mpn", p.model],
    ["google_product_category", GOOGLE_CATEGORY[p.category]],
    ["product_type", category && `Equipamiento > ${category.name}`],
    ["color", color],
    ["size", size],
    ["gender", p.gender && GENDER[p.gender]],
    ["age_group", category?.measure ? (p.gender === "infantil" ? "kids" : "adult") : null],
  ];
  return `<item>\n${fields.filter(([, value]) => value != null && value !== "").map(([k, value]) => `<g:${k}>${esc(value)}</g:${k}>`).join("\n")}\n</item>`;
}

/** Google rechaza fichas sin foto o sin precio; los productos de demostración nunca salen. */
export const isListable = (p: EquipmentProduct): boolean => !p.isMock && p.price != null && p.images.length > 0;

export function shoppingFeed(products: EquipmentProduct[]): string {
  const items = products.filter(isListable).flatMap((p) => (p.variants.length ? p.variants.map((v) => entry(p, v)) : [entry(p, null)]));
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:g="http://base.google.com/ns/1.0" version="2.0">
<channel>
<title>${esc(SITE.name)}</title>
<link>${SITE.url}</link>
<description>Equipamiento y recambio de moto</description>
${items.join("\n")}
</channel>
</rss>`;
}

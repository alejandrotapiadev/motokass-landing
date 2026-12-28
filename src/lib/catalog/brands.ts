/** Marcas de equipamiento: se deducen de los productos, no hay que darlas de alta. */
import { toSlug } from "../slug";
import type { EquipmentProduct } from "./types";

export interface Brand {
  slug: string;
  name: string;
  count: number;
}

export const brandSlug = (name: string) => toSlug(name);
export const brandUrl = (name: string) => `/marcas/${brandSlug(name)}`;

export function listBrands(products: Pick<EquipmentProduct, "brand">[]): Brand[] {
  const map = new Map<string, Brand>();
  for (const { brand } of products) {
    const slug = brandSlug(brand);
    const b = map.get(slug);
    if (b) b.count++;
    else map.set(slug, { slug, name: brand, count: 1 });
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
}

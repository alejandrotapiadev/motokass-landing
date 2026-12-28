import ProductCard from "./ProductCard";
import type { EquipmentProduct } from "../../lib/catalog/types";
import { EQUIPMENT_CATEGORIES } from "../../lib/catalog/equipment-categories";

const ICONS = Object.fromEntries(EQUIPMENT_CATEGORIES.map((c) => [c.slug, c.icon]));

interface Props {
  products: EquipmentProduct[];
  priorityCount?: number;
  /** Tallas filtradas de cada producto. */
  sizesFor?: (p: EquipmentProduct) => string[];
  className?: string;
}

/** Sin estado: en las páginas Astro se usa sin `client:*` y no manda JavaScript. */
export default function ProductGrid({ products, priorityCount = 0, sizesFor, className = "" }: Props) {
  return (
    <div className={`product-grid ${className}`}>
      {products.map((p, i) => (
        <ProductCard key={p.id} product={p} categoryIcon={ICONS[p.category]} priority={i < priorityCount} sizes={sizesFor?.(p)} />
      ))}
    </div>
  );
}

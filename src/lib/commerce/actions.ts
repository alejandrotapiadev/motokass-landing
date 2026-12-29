/**
 * Acciones de carrito de alto nivel (cliente): actualizan el store,
 * disparan analytics y muestran la confirmación.
 */
import { cart, lineIdFor, type CartLine } from "./cart";
import { track } from "../analytics";
import type { EquipmentProduct } from "../catalog/types";
import { lineFor } from "./cart-sync";

export interface CartAdded {
  lineId: string;
  productId: string;
}

export function addToCart(product: EquipmentProduct, opts: { color: string | null; size: string | null; quantity?: number }) {
  const { color, size, quantity = 1 } = opts;
  const line = lineFor(product, opts);
  cart.add(line);

  track("add_to_cart", {
    item_id: line.sku ?? product.id,
    item_name: product.name,
    item_brand: product.brand,
    item_category: product.category,
    item_variant: [color, size].filter(Boolean).join(" / ") || null,
    price: line.unitPrice,
    quantity,
    currency: "EUR",
  });

  // Lo escucha el mini-carrito
  window.dispatchEvent(new CustomEvent<CartAdded>("mk:cart-added", { detail: { lineId: lineIdFor(product.id, color, size), productId: product.id } }));
}

export function removeFromCart(line: CartLine) {
  cart.remove(line.lineId);
  track("remove_from_cart", {
    item_id: line.sku ?? line.productId,
    item_name: line.name,
    price: line.unitPrice,
    quantity: line.quantity,
    currency: "EUR",
  });
}

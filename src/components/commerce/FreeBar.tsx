import type { CartTotals } from "../../lib/commerce/cart";
import { STORE_CONFIG } from "../../lib/commerce/store-config";
import { formatPrice } from "../../lib/catalog/types";

/** Cuánto falta para el envío gratis. */
export default function FreeBar({ totals, className = "" }: { totals: CartTotals; className?: string }) {
  const from = STORE_CONFIG.shipping?.freeFrom;
  if (from == null) return null;
  const left = totals.remainingForFreeShipping ?? 0;
  const pct = left > 0 ? Math.min(99, Math.round((1 - left / from) * 100)) : 100;
  return (
    <div className={`freebar${left > 0 ? "" : " freebar--done"} ${className}`} role="status">
      {left > 0 ? <span>Te faltan {formatPrice(left)} para el envío gratis</span> : <span className="is-ok">✓ Tienes el envío gratis</span>}
      <span className="freebar__track" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
    </div>
  );
}

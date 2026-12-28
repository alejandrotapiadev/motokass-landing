/**
 * Compra medida desde el servidor (GA4 Measurement Protocol). Así cuenta
 * aunque el cliente cierre la pestaña antes de volver de Stripe.
 *
 * Solo con permiso: el identificador anónimo se guarda en el pedido únicamente
 * si el cliente aceptó las cookies de medición (ver lib/ga4.ts).
 */
import { isValidMeasurementId } from "../ga4";
import type { OrderRecord } from "./orders-repo";

type Env = { PUBLIC_GA4_ID?: string; GA4_API_SECRET?: string };

export const serverMeasurementReady = (env = import.meta.env as Env): boolean => isValidMeasurementId(env.PUBLIC_GA4_ID) && Boolean(env.GA4_API_SECRET);

export async function measurePurchase(o: OrderRecord, env = import.meta.env as Env, send: typeof fetch = fetch): Promise<void> {
  if (!serverMeasurementReady(env) || !o.analyticsClientId) return;
  const [client_id, session_id] = o.analyticsClientId.split("|");
  const res = await send(`https://www.google-analytics.com/mp/collect?measurement_id=${env.PUBLIC_GA4_ID}&api_secret=${env.GA4_API_SECRET}`, {
    method: "POST",
    body: JSON.stringify({
      client_id,
      events: [{
        name: "purchase",
        params: {
          transaction_id: o.orderNumber, value: o.total, currency: o.currency.toUpperCase(), shipping: o.shippingAmount, tax: o.taxAmount ?? 0,
          ...(session_id && { session_id }),
          items: o.items.map((i) => ({ item_id: i.sku ?? i.productId, item_name: i.name, item_brand: i.brand, item_variant: i.variantName, price: i.unitPrice, quantity: i.quantity })),
        },
      }],
    }),
  });
  if (!res.ok) throw new Error(`ga4 ${res.status}`);
}

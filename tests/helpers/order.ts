/** Pedido completo de ejemplo para los tests; cada uno cambia solo lo que prueba. */
import type { OrderItemRecord, OrderRecord } from "../../src/lib/commerce/orders-repo";

export function makeItem(over: Partial<OrderItemRecord> = {}): OrderItemRecord {
  return {
    id: "oi-1", productId: null, variantId: null, sku: "V-M", name: "Casco", brand: "Marca", variantName: "Negro / Talla M",
    color: "Negro", size: "M", imageUrl: null, quantity: 1, unitPrice: 100, subtotal: 100, ...over,
  };
}

export function makeOrder(over: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: "o1", orderNumber: "MK-2026-000001", status: "paid", paymentStatus: "paid", fulfillmentStatus: "unfulfilled",
    accessTokenHash: "x", customerEmail: "ana@example.com", customerName: "Ana Pérez", customerPhone: "600000000",
    deliveryMethod: "shipping", shippingAddress: { line1: "Calle Mayor 1", city: "Ávila", postalCode: "05001", province: "Ávila", country: "ES" },
    notes: null, currency: "eur", subtotal: 100, shippingAmount: 4.95, discountAmount: 0, taxAmount: null,
    pricesIncludeTax: true, total: 104.95, amountRefunded: 0, stripeCheckoutSessionId: "cs", stripePaymentIntentId: "pi", stockReserved: true,
    reservedUntil: null, requiresAttention: false, attentionReason: null, paidAt: "2027-01-11T09:00:00Z", createdAt: "2027-01-11T08:58:00Z",
    carrier: null, trackingNumber: null, trackingUrl: null, shippedAt: null, deliveredAt: null,
    billing: null, promisedFrom: null, promisedTo: null, fitting: null, termsVersion: null, analyticsClientId: null, checkedAt: null, packedAt: null,
    packageType: null, internalNote: null, openReturn: null,
    items: [makeItem()],
    ...over,
  };
}

/**
 * Orquestación del checkout online (solo servidor). Dependencias inyectadas
 * para poder probarlo sin red: repositorio de pedidos + pasarela de pago.
 *
 *   quoteCheckout   → valora el carrito con datos reales (sin escribir nada)
 *   startCheckout   → crea pedido pendiente + reserva stock + sesión Stripe
 *   cancelCheckout  → el cliente vuelve de Stripe sin pagar: libera stock
 *   getPublicOrder  → estado del pedido para la página de éxito (con token)
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { CheckoutRequest, CheckoutItemInput } from "./checkout-schema";
import { hoursFor } from "../agenda";
import { SPARES_CATEGORY } from "../catalog/equipment-categories";
import { pickupPromise, shippingPromise } from "./delivery";
import { DbError, type OrderRecord, type OrdersRepo } from "./orders-repo";
import {
  type LineIssue,
  computeCheckoutTotals,
  fromCents,
  isUuid,
  mergeItems,
  priceItems,
  shippingCentsFor,
  toCents,
} from "./pricing";
import { type DeliveryMethod, type StoreConfig, getDeliveryOptions, isOnlineCheckoutConfigured, isPostalCodeServed, needsFullInvoice } from "./store-config";
import { type PaymentGateway, buildCheckoutSessionParams } from "./stripe-checkout";

export interface CheckoutDeps {
  repo: OrdersRepo;
  gateway: PaymentGateway;
  config: StoreConfig;
  siteUrl: string;
  now?: () => number;
}

export type ServiceResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string; issues?: LineIssue[]; fields?: Record<string, string> };

export const MESSAGES = {
  unavailable: "El pago online no está disponible en este momento. Puedes hacer tu pedido por WhatsApp.",
  cartChanged: "Revisa tu carrito: algunos productos han cambiado.",
  outOfStock: "La cantidad solicitada supera el stock disponible.",
  productUnavailable: "Este producto ya no está disponible.",
  priceChanged: "El precio de algún producto ha cambiado. Revisa tu carrito.",
  paymentStart: "No hemos podido iniciar el pago. Inténtalo de nuevo.",
  notFound: "No encontramos este pedido.",
  country: "Por ahora no enviamos a este país.",
  zone: "Por ahora solo enviamos a la Península. Puedes elegir recogida en tienda o escribirnos por WhatsApp.",
  delivery: "Elige un método de entrega disponible.",
  fitting: "Ese día u hora ya no se puede. Elige otro para el montaje.",
  billing: "Este pedido necesita factura con tus datos: indica tu NIF y tu dirección fiscal.",
} as const;

const fail = (status: number, error: string, extra: Partial<Extract<ServiceResult<never>, { ok: false }>> = {}) =>
  ({ ok: false, status, error, ...extra }) as const;

/* ─────────────── Token de acceso al pedido ─────────────── */

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function tokenMatches(token: string, hash: string): boolean {
  const a = Buffer.from(hashToken(token), "hex");
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/* ─────────────── Valoración ─────────────── */

async function loadPricing(items: CheckoutItemInput[], deps: Pick<CheckoutDeps, "repo" | "config">) {
  const ids = [...new Set(mergeItems(items).map((i) => i.productId).filter(isUuid))];
  const rows = await deps.repo.getCatalog(ids);
  return priceItems(items, rows, deps.config);
}

export interface QuoteLine {
  productId: string;
  sku: string | null;
  name: string;
  brand: string;
  color: string | null;
  size: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  available: number;
  image: string | null;
}

export interface Quote {
  lines: QuoteLine[];
  issues: LineIssue[];
  subtotal: number;
  shipping: number | null;
  taxAmount: number | null;
  total: number;
  /** Días laborables del artículo que más tarda en llegar de la marca (0 = todo en tienda). */
  leadDays: number;
  /** Lleva recambio: se puede montar en el taller si lo recoge en la tienda. */
  canFit: boolean;
}

const hasSpares = (lines: { category: string | null }[]) => lines.some((l) => l.category === SPARES_CATEGORY);
const leadDaysOf = (lines: { leadDays: number }[]) => Math.max(0, ...lines.map((l) => l.leadDays));

export async function quoteCheckout(
  input: { items: CheckoutItemInput[]; deliveryMethod?: DeliveryMethod | null },
  deps: Pick<CheckoutDeps, "repo" | "config">,
): Promise<Quote> {
  const { lines, issues } = await loadPricing(input.items, deps);
  const subtotalCents = lines.reduce((s, l) => s + l.lineTotalCents, 0);
  const shippingCents = input.deliveryMethod ? shippingCentsFor(input.deliveryMethod, subtotalCents, deps.config) : null;
  const totals = computeCheckoutTotals(lines, shippingCents ?? 0, deps.config);
  return {
    lines: lines.map((l) => ({
      productId: l.productId,
      sku: l.sku,
      name: l.name,
      brand: l.brand,
      color: l.color,
      size: l.size,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      lineTotal: fromCents(l.lineTotalCents),
      available: l.available,
      image: l.image,
    })),
    issues,
    subtotal: fromCents(totals.subtotalCents),
    shipping: shippingCents == null ? null : fromCents(shippingCents),
    taxAmount: totals.taxCents == null ? null : fromCents(totals.taxCents),
    total: fromCents(totals.totalCents),
    leadDays: leadDaysOf(lines),
    canFit: deps.config.pickupInStore && hasSpares(lines),
  };
}

/** Días que se le prometen al cliente: se guardan con el pedido para poder cumplirlos (y medirlos). */
function promisedDays(method: DeliveryMethod, now: Date, leadDays: number, config: StoreConfig) {
  if (method === "pickup") {
    const day = pickupPromise(now, config, leadDays);
    return { promisedFrom: day, promisedTo: day };
  }
  const p = shippingPromise(now, config, leadDays);
  return { promisedFrom: p?.from ?? null, promisedTo: p?.to ?? null };
}

/* ─────────────── Inicio del pago ─────────────── */

function mapDbError(err: unknown) {
  if (!(err instanceof DbError)) return null;
  switch (err.message) {
    case "out_of_stock":
      return fail(409, MESSAGES.outOfStock);
    case "product_unavailable":
    case "variant_required":
    case "variant_mismatch":
      return fail(409, MESSAGES.productUnavailable);
    case "price_changed":
      return fail(409, MESSAGES.priceChanged);
    default:
      return null;
  }
}

export interface StartedCheckout {
  url: string;
  orderNumber: string;
  orderId: string;
  /** Token de acceso a success/cancel; null si es un reintento idempotente. */
  accessToken: string | null;
  total: number;
}

export async function startCheckout(
  req: CheckoutRequest,
  deps: CheckoutDeps,
): Promise<ServiceResult<StartedCheckout>> {
  const { repo, gateway, config } = deps;
  if (!isOnlineCheckoutConfigured(config)) return fail(503, MESSAGES.unavailable);

  const option = getDeliveryOptions(config).find((o) => o.id === req.deliveryMethod);
  if (!option) return fail(400, MESSAGES.delivery, { fields: { deliveryMethod: MESSAGES.delivery } });
  const address = req.deliveryMethod === "shipping" ? req.address ?? null : null;
  if (address && !option.countries.includes(address.country)) {
    return fail(400, MESSAGES.country, { fields: { "address.country": MESSAGES.country } });
  }
  if (address && config.shipping && !isPostalCodeServed(config.shipping, address.country, address.postalCode)) {
    return fail(400, MESSAGES.zone, { fields: { "address.postalCode": MESSAGES.zone } });
  }

  // Limpieza oportunista de reservas vencidas (no bloquea el checkout).
  await repo.releaseExpiredReservations().catch(() => 0);

  const { lines, issues } = await loadPricing(req.items, deps);
  if (issues.length) return fail(409, MESSAGES.cartChanged, { issues });
  if (!lines.length) return fail(400, MESSAGES.cartChanged);

  const subtotalCents = lines.reduce((s, l) => s + l.lineTotalCents, 0);
  const shippingCents = shippingCentsFor(req.deliveryMethod, subtotalCents, config);
  if (shippingCents == null) return fail(400, MESSAGES.delivery);
  const totals = computeCheckoutTotals(lines, shippingCents, config);

  if (!req.billing && needsFullInvoice(fromCents(totals.totalCents), config)) {
    return fail(400, MESSAGES.billing, { fields: { "billing.taxId": MESSAGES.billing } });
  }

  const now = deps.now?.() ?? Date.now();
  if (req.fitting) {
    const { day, hour } = req.fitting;
    const ready = pickupPromise(new Date(now), config, leadDaysOf(lines));
    if (req.deliveryMethod !== "pickup" || !hasSpares(lines) || !ready || day < ready || !hoursFor(day, new Date(now)).includes(hour)) {
      return fail(409, MESSAGES.fitting, { fields: { "fitting.day": MESSAGES.fitting } });
    }
  }
  const token = randomBytes(32).toString("hex");
  const currency = config.currency.toLowerCase();

  let created;
  try {
    created = await repo.createOrder(
      {
        idempotencyKey: req.idempotencyKey,
        accessTokenHash: hashToken(token),
        customerEmail: req.customer.email,
        customerName: req.customer.name,
        customerPhone: req.customer.phone,
        deliveryMethod: req.deliveryMethod,
        shippingAddress: address,
        notes: req.notes ?? null,
        currency,
        shippingAmount: fromCents(shippingCents),
        discountAmount: fromCents(totals.discountCents),
        taxRate: config.tax.rate,
        pricesIncludeTax: config.tax.pricesIncludeTax,
        reservationMinutes: config.checkoutReservationMinutes,
        billing: req.billing ?? null,
        fitting: req.fitting ?? null,
        ...promisedDays(req.deliveryMethod, new Date(now), leadDaysOf(lines), config),
        termsVersion: config.termsVersion,
        analyticsClientId: req.gaClientId ?? null,
      },
      lines.map((l) => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity, expectedUnitPrice: l.unitPrice })),
    );
  } catch (err) {
    const mapped = mapDbError(err);
    if (mapped) return mapped;
    throw err;
  }

  // Reintento de la misma petición (doble envío): se reutiliza la sesión.
  if (created.existing) {
    return created.status === "pending" && created.stripeCheckoutUrl
      ? { ok: true, data: { url: created.stripeCheckoutUrl, orderNumber: created.orderNumber, orderId: created.orderId, accessToken: null, total: created.total } }
      : fail(409, MESSAGES.paymentStart);
  }

  if (toCents(created.total) !== totals.totalCents) {
    await repo.cancelPendingOrder(created.orderId, "total_mismatch");
    throw new Error(`checkout_total_mismatch ${created.orderNumber}`);
  }

  const base = deps.siteUrl.replace(/\/$/, "");
  const access = `order=${created.orderId}&t=${token}`;

  let session;
  try {
    const params = buildCheckoutSessionParams({
      orderId: created.orderId,
      orderNumber: created.orderNumber,
      customerEmail: req.customer.email,
      currency,
      lines,
      totals,
      pricesIncludeTax: config.tax.pricesIncludeTax,
      deliveryLabel: option.label,
      successUrl: `${base}/checkout/success?${access}`,
      cancelUrl: `${base}/checkout/cancel?${access}`,
      // 1 min de margen sobre la reserva: Stripe exige ≥ 30 min
      expiresAt: Math.floor(now / 1000) + config.checkoutReservationMinutes * 60 + 60,
      siteUrl: base,
    });
    session = await gateway.createCheckoutSession(params, `checkout_${created.orderId}`);
  } catch (err) {
    await repo.cancelPendingOrder(created.orderId, "stripe_session_error").catch(() => false);
    console.error("[checkout] no se pudo crear la sesión de Stripe", created.orderNumber, (err as Error)?.message);
    return fail(502, MESSAGES.paymentStart);
  }

  if (!session.url) {
    await gateway.expireCheckoutSession(session.id).catch(() => "not_open");
    await repo.cancelPendingOrder(created.orderId, "stripe_session_without_url");
    return fail(502, MESSAGES.paymentStart);
  }

  await repo.attachSession(created.orderId, session.id, session.url);
  return { ok: true, data: { url: session.url, orderNumber: created.orderNumber, orderId: created.orderId, accessToken: token, total: fromCents(totals.totalCents) } };
}

/* ─────────────── Estado del pedido para el cliente ─────────────── */

export type PublicOrderState = "pending" | "processing" | "paid" | "failed" | "cancelled" | "refunded";

export interface PublicOrder {
  orderNumber: string;
  state: PublicOrderState;
  deliveryMethod: DeliveryMethod;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  shippingAddress: OrderRecord["shippingAddress"];
  promisedFrom: string | null;
  promisedTo: string | null;
  fitting: OrderRecord["fitting"];
  items: { name: string; brand: string; variantName: string | null; quantity: number; unitPrice: number; subtotal: number; imageUrl: string | null }[];
  subtotal: number;
  shippingAmount: number;
  discountAmount: number;
  taxAmount: number | null;
  total: number;
  currency: string;
  createdAt: string;
}

export function publicState(o: OrderRecord): PublicOrderState {
  if (o.paymentStatus === "refunded") return "refunded";
  if (o.paymentStatus === "paid" || o.paymentStatus === "partially_refunded") return "paid";
  if (o.status === "cancelled") return o.paymentStatus === "failed" ? "failed" : "cancelled";
  // Pago asíncrono iniciado (reserva mantenida sin caducidad)
  if (o.stripePaymentIntentId && o.reservedUntil == null) return "processing";
  return "pending";
}

export function toPublicOrder(o: OrderRecord): PublicOrder {
  return {
    orderNumber: o.orderNumber,
    state: publicState(o),
    deliveryMethod: o.deliveryMethod,
    customerName: o.customerName,
    customerEmail: o.customerEmail,
    customerPhone: o.customerPhone,
    shippingAddress: o.shippingAddress,
    promisedFrom: o.promisedFrom,
    promisedTo: o.promisedTo,
    fitting: o.fitting,
    items: o.items.map((i) => ({
      name: i.name,
      brand: i.brand,
      variantName: i.variantName,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      subtotal: i.subtotal,
      imageUrl: i.imageUrl,
    })),
    subtotal: o.subtotal,
    shippingAmount: o.shippingAmount,
    discountAmount: o.discountAmount,
    taxAmount: o.taxAmount,
    total: o.total,
    currency: o.currency,
    createdAt: o.createdAt,
  };
}

async function loadAuthorized(orderId: string, token: string, repo: OrdersRepo): Promise<OrderRecord | null> {
  const order = await repo.getOrder(orderId);
  return order && tokenMatches(token, order.accessTokenHash) ? order : null;
}

export async function getPublicOrder(orderId: string, token: string, repo: OrdersRepo): Promise<ServiceResult<PublicOrder>> {
  const order = await loadAuthorized(orderId, token, repo);
  return order ? { ok: true, data: toPublicOrder(order) } : fail(404, MESSAGES.notFound);
}

export async function cancelCheckout(
  orderId: string,
  token: string,
  deps: Pick<CheckoutDeps, "repo" | "gateway">,
): Promise<ServiceResult<PublicOrder>> {
  const order = await loadAuthorized(orderId, token, deps.repo);
  if (!order) return fail(404, MESSAGES.notFound);

  if (order.status === "pending") {
    // Solo se cancela si Stripe confirma que la sesión ya no se puede pagar.
    const result = order.stripeCheckoutSessionId
      ? await deps.gateway.expireCheckoutSession(order.stripeCheckoutSessionId)
      : "expired";
    if (result === "expired") await deps.repo.cancelPendingOrder(order.id, "customer_cancelled");
  }
  const fresh = await deps.repo.getOrder(order.id);
  return { ok: true, data: toPublicOrder(fresh ?? order) };
}

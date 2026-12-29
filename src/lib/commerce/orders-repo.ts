/**
 * Acceso a pedidos (solo servidor).
 *
 * Todo pasa por funciones SQL (supabase/migrations/20260929_orders.sql):
 * así las reglas críticas (reserva de stock, transiciones, idempotencia) se
 * ejecutan dentro de PostgreSQL de forma atómica, y este módulo se puede
 * probar contra un Postgres real (PGlite) inyectando otro RpcCaller.
 */
import type { CatalogProductRow } from "./pricing";
import type { DeliveryMethod } from "./store-config";

export class DbError extends Error {
  constructor(message: string, readonly details: string | null = null) {
    super(message);
    this.name = "DbError";
  }
}

/**
 * true si la función o tabla todavía no existe en la base de datos: la
 * migración no se ha aplicado y la web tiene que seguir funcionando sin ella.
 */
export function isMissingInDb(e: unknown): boolean {
  return e instanceof Error && /could not find the (function|table)|does not exist|schema cache/i.test(e.message);
}

/** Llama a una función SQL con argumentos por nombre. Lanza DbError si falla. */
export type RpcCaller = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

interface SupabaseLike {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string; details?: string | null } | null }>;
}

export function supabaseRpc(client: SupabaseLike): RpcCaller {
  return async (fn, args) => {
    const { data, error } = await client.rpc(fn, args);
    if (error) throw new DbError(error.message, error.details ?? null);
    return data;
  };
}

/* ─────────────── Tipos ─────────────── */

export type OrderStatus = "pending" | "paid" | "completed" | "cancelled" | "refunded";
export type PaymentStatus = "pending" | "paid" | "failed" | "refunded" | "partially_refunded";
export type FulfillmentStatus = "unfulfilled" | "preparing" | "shipped" | "ready_for_pickup" | "delivered";

export interface ShippingAddress {
  line1: string;
  line2?: string;
  city: string;
  postalCode: string;
  province: string;
  country: string;
}

/** Datos para la factura completa, solo si el cliente la pide. */
export interface BillingDetails {
  name: string;
  taxId: string;
  line1: string;
  city: string;
  postalCode: string;
  province: string;
  country: string;
}

/** «Te lo montamos»: cita de taller pedida al comprar el recambio (migración 20261230). */
export interface Fitting {
  /** AAAA-MM-DD */
  day: string;
  hour: string;
  vehicle: string;
}

export type PackageType = "sobre" | "caja-m" | "caja-l" | "otra";

export interface OrderItemRecord {
  id: string;
  productId: string | null;
  variantId: string | null;
  sku: string | null;
  name: string;
  brand: string;
  variantName: string | null;
  color: string | null;
  size: string | null;
  imageUrl: string | null;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  accessTokenHash: string;
  customerEmail: string;
  customerName: string;
  customerPhone: string | null;
  deliveryMethod: DeliveryMethod;
  shippingAddress: ShippingAddress | null;
  notes: string | null;
  currency: string;
  subtotal: number;
  shippingAmount: number;
  discountAmount: number;
  taxAmount: number | null;
  pricesIncludeTax: boolean;
  total: number;
  amountRefunded: number;
  stripeCheckoutSessionId: string | null;
  stripePaymentIntentId: string | null;
  stockReserved: boolean;
  reservedUntil: string | null;
  requiresAttention: boolean;
  attentionReason: string | null;
  paidAt: string | null;
  createdAt: string;
  /** Envío (migración 20261210_venta_online). */
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  shippedAt: string | null;
  deliveredAt: string | null;
  /** Posventa (migración 20261229_posventa_2027). */
  billing: BillingDetails | null;
  /** Ventana de entrega prometida al comprar (YYYY-MM-DD). */
  promisedFrom: string | null;
  promisedTo: string | null;
  fitting: Fitting | null;
  termsVersion: string | null;
  analyticsClientId: string | null;
  checkedAt: string | null;
  packedAt: string | null;
  packageType: PackageType | null;
  internalNote: string | null;
  /** Tipo de solicitud abierta (solo en el listado del panel). */
  openReturn: string | null;
  items: OrderItemRecord[];
}

export type AdminOrderFilter = "to_ship" | "attention" | "transit" | "pickup" | "shipped" | "done" | "pending" | "all";

export const ADMIN_ORDER_FILTERS: AdminOrderFilter[] = ["to_ship", "attention", "transit", "pickup", "shipped", "done", "pending", "all"];

export interface FulfillmentUpdate {
  status: FulfillmentStatus;
  carrier?: string | null;
  trackingNumber?: string | null;
  trackingUrl?: string | null;
}

export type FulfillmentResult =
  | { ok: true; changed: boolean; fulfillmentStatus: FulfillmentStatus; orderNumber: string }
  | { ok: false; error: "not_found" | "invalid_status" | "not_paid" | "pickup_order" | "shipping_order" | "invalid_tracking_url" | "invalid_transition" };

export interface NewOrderInput {
  idempotencyKey: string;
  accessTokenHash: string;
  customerEmail: string;
  customerName: string;
  customerPhone: string | null;
  deliveryMethod: DeliveryMethod;
  shippingAddress: ShippingAddress | null;
  notes: string | null;
  currency: string;
  shippingAmount: number;
  discountAmount: number;
  taxRate: number | null;
  pricesIncludeTax: boolean;
  reservationMinutes: number;
  billing?: BillingDetails | null;
  promisedFrom?: string | null;
  promisedTo?: string | null;
  fitting?: Fitting | null;
  termsVersion?: string | null;
  analyticsClientId?: string | null;
}

export interface NewOrderItem {
  productId: string;
  variantId: string | null;
  quantity: number;
  expectedUnitPrice: number;
}

export interface CreatedOrder {
  orderId: string;
  orderNumber: string;
  existing: boolean;
  status: OrderStatus;
  total: number;
  stripeCheckoutUrl: string | null;
}

export type EmailKind = "customer" | "store";

export interface OrderEvent {
  type: string;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface SalesFigure {
  orders: number;
  total: number;
}

/** Contadores de la portada del panel. */
export interface Dashboard {
  to_prepare: number;
  in_transit: number;
  shipped_today: number;
  ready_pickup: number;
  pickup_overdue: number;
  attention: number;
  pending_payment: number;
  returns_open: number;
  withdrawals_open: number;
  reviews_pending: number;
  products_live: number;
  products_draft: number;
  low_stock: number;
  alerts_waiting: number;
  sales_today: SalesFigure;
  sales_7d: SalesFigure;
  sales_30d: SalesFigure;
}

/* ─────────────── Mapeo ─────────────── */

type Json = Record<string, any>;
const num = (v: unknown) => (v == null ? 0 : Number(v));
const numOrNull = (v: unknown) => (v == null ? null : Number(v));

function mapAddress(a: Json | null): ShippingAddress | null {
  if (!a) return null;
  return {
    line1: a.line1,
    line2: a.line2 ?? undefined,
    city: a.city,
    postalCode: a.postal_code,
    province: a.province,
    country: a.country,
  };
}

function mapBilling(b: Json | null): BillingDetails | null {
  if (!b?.name || !b?.tax_id) return null;
  return { name: b.name, taxId: b.tax_id, line1: b.line1 ?? "", city: b.city ?? "", postalCode: b.postal_code ?? "", province: b.province ?? "", country: b.country ?? "ES" };
}

export function mapOrder(o: Json): OrderRecord {
  return {
    id: o.id,
    orderNumber: o.order_number,
    status: o.status,
    paymentStatus: o.payment_status,
    fulfillmentStatus: o.fulfillment_status,
    accessTokenHash: o.access_token_hash ?? "",
    customerEmail: o.customer_email,
    customerName: o.customer_name,
    customerPhone: o.customer_phone ?? null,
    deliveryMethod: o.delivery_method,
    shippingAddress: mapAddress(o.shipping_address),
    notes: o.notes ?? null,
    currency: o.currency,
    subtotal: num(o.subtotal),
    shippingAmount: num(o.shipping_amount),
    discountAmount: num(o.discount_amount),
    taxAmount: numOrNull(o.tax_amount),
    pricesIncludeTax: Boolean(o.prices_include_tax),
    total: num(o.total),
    amountRefunded: num(o.amount_refunded),
    stripeCheckoutSessionId: o.stripe_checkout_session_id ?? null,
    stripePaymentIntentId: o.stripe_payment_intent_id ?? null,
    stockReserved: Boolean(o.stock_reserved),
    reservedUntil: o.reserved_until ?? null,
    requiresAttention: Boolean(o.requires_attention),
    attentionReason: o.attention_reason ?? null,
    paidAt: o.paid_at ?? null,
    createdAt: o.created_at,
    carrier: o.carrier ?? null,
    trackingNumber: o.tracking_number ?? null,
    trackingUrl: o.tracking_url ?? null,
    shippedAt: o.shipped_at ?? null,
    deliveredAt: o.delivered_at ?? null,
    billing: mapBilling(o.billing_address),
    promisedFrom: o.promised_from ?? null,
    promisedTo: o.promised_to ?? null,
    fitting: o.fitting?.day && o.fitting.hour ? { day: o.fitting.day, hour: o.fitting.hour, vehicle: o.fitting.vehicle ?? "" } : null,
    termsVersion: o.terms_version ?? null,
    analyticsClientId: o.analytics_client_id ?? null,
    checkedAt: o.checked_at ?? null,
    packedAt: o.packed_at ?? null,
    packageType: o.package_type ?? null,
    internalNote: o.internal_note ?? null,
    openReturn: o.open_return ?? null,
    items: ((o.items ?? []) as Json[]).map((i) => ({
      id: i.id,
      productId: i.product_id ?? null,
      variantId: i.variant_id ?? null,
      sku: i.sku ?? null,
      name: i.product_name_snapshot,
      brand: i.brand_snapshot,
      variantName: i.variant_name_snapshot ?? null,
      color: i.color ?? null,
      size: i.size ?? null,
      imageUrl: i.image_url ?? null,
      quantity: Number(i.quantity),
      unitPrice: num(i.unit_price),
      subtotal: num(i.subtotal),
    })),
  };
}

function toDbAddress(a: ShippingAddress | null) {
  if (!a) return null;
  return { line1: a.line1, line2: a.line2 ?? null, city: a.city, postal_code: a.postalCode, province: a.province, country: a.country };
}

function toDbBilling(b: BillingDetails | null | undefined) {
  if (!b) return null;
  return { name: b.name, tax_id: b.taxId, line1: b.line1, city: b.city, postal_code: b.postalCode, province: b.province, country: b.country };
}

/* ─────────────── Repositorio ─────────────── */

export function createOrdersRepo(rpc: RpcCaller) {
  return {
    async getCatalog(productIds: string[]): Promise<CatalogProductRow[]> {
      if (!productIds.length) return [];
      const data = (await rpc("get_checkout_catalog", { p_product_ids: productIds })) as Json[] | null;
      return (data ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        brand: p.brand,
        category: p.category ?? null,
        sku: p.sku ?? null,
        price: p.price,
        stock: Number(p.stock ?? 0),
        active: Boolean(p.active),
        images: p.images ?? [],
        leadDays: p.lead_days ?? null,
        variants: ((p.variants ?? []) as Json[]).map((v) => ({
          id: v.id,
          sku: v.sku,
          color: v.color ?? null,
          size: v.size ?? null,
          stock: Number(v.stock ?? 0),
          price: v.price ?? null,
        })),
      }));
    },

    async createOrder(order: NewOrderInput, items: NewOrderItem[]): Promise<CreatedOrder> {
      const r = (await rpc("create_checkout_order", {
        p_order: {
          idempotency_key: order.idempotencyKey,
          access_token_hash: order.accessTokenHash,
          customer_email: order.customerEmail,
          customer_name: order.customerName,
          customer_phone: order.customerPhone,
          delivery_method: order.deliveryMethod,
          shipping_address: toDbAddress(order.shippingAddress),
          notes: order.notes,
          currency: order.currency,
          shipping_amount: order.shippingAmount,
          discount_amount: order.discountAmount,
          tax_rate: order.taxRate,
          prices_include_tax: order.pricesIncludeTax,
          reservation_minutes: order.reservationMinutes,
          billing_address: toDbBilling(order.billing),
          promised_from: order.promisedFrom ?? null,
          promised_to: order.promisedTo ?? null,
          fitting: order.fitting ?? null,
          terms_version: order.termsVersion ?? null,
          analytics_client_id: order.analyticsClientId ?? null,
        },
        p_items: items.map((i) => ({
          product_id: i.productId,
          variant_id: i.variantId,
          quantity: i.quantity,
          expected_unit_price: i.expectedUnitPrice,
        })),
      })) as Json;
      return {
        orderId: r.order_id,
        orderNumber: r.order_number,
        existing: Boolean(r.existing),
        status: r.status,
        total: num(r.total),
        stripeCheckoutUrl: r.stripe_checkout_url ?? null,
      };
    },

    async attachSession(orderId: string, sessionId: string, url: string | null): Promise<boolean> {
      return Boolean(await rpc("attach_checkout_session", { p_order_id: orderId, p_session_id: sessionId, p_url: url }));
    },

    async confirmPayment(p: {
      orderId: string;
      sessionId: string | null;
      paymentIntentId: string | null;
      amountTotalCents: number | null;
      currency: string | null;
    }): Promise<{ changed: boolean; requiresAttention: boolean }> {
      const r = (await rpc("confirm_order_payment", {
        p_order_id: p.orderId,
        p_session_id: p.sessionId,
        p_payment_intent_id: p.paymentIntentId,
        p_amount_total_cents: p.amountTotalCents,
        p_currency: p.currency,
      })) as Json;
      return { changed: Boolean(r.changed), requiresAttention: Boolean(r.requires_attention) };
    },

    async markAwaitingPayment(orderId: string, sessionId: string | null, paymentIntentId: string | null): Promise<boolean> {
      return Boolean(
        await rpc("mark_order_awaiting_payment", { p_order_id: orderId, p_session_id: sessionId, p_payment_intent_id: paymentIntentId }),
      );
    },

    async cancelPendingOrder(orderId: string, reason: string, paymentFailed = false): Promise<boolean> {
      return Boolean(await rpc("cancel_pending_order", { p_order_id: orderId, p_reason: reason, p_payment_failed: paymentFailed }));
    },

    async releaseExpiredReservations(graceMinutes = 10): Promise<number> {
      return Number(await rpc("release_expired_reservations", { p_grace_minutes: graceMinutes }));
    },

    async recordRefund(paymentIntentId: string, amountRefundedCents: number): Promise<{ found: boolean; changed: boolean; orderId: string | null; full: boolean }> {
      const r = (await rpc("record_order_refund", { p_payment_intent_id: paymentIntentId, p_amount_refunded_cents: amountRefundedCents })) as Json;
      return { found: Boolean(r.found), changed: Boolean(r.changed), orderId: r.order_id ?? null, full: Boolean(r.full) };
    },

    async claimEmail(orderId: string, kind: EmailKind): Promise<boolean> {
      return Boolean(await rpc("claim_order_email", { p_order_id: orderId, p_kind: kind }));
    },

    async releaseEmailClaim(orderId: string, kind: EmailKind): Promise<void> {
      await rpc("release_order_email_claim", { p_order_id: orderId, p_kind: kind });
    },

    async registerStripeEvent(id: string, type: string, livemode: boolean): Promise<"process" | "duplicate"> {
      return (await rpc("register_stripe_event", { p_id: id, p_type: type, p_livemode: livemode })) === "duplicate" ? "duplicate" : "process";
    },

    async completeStripeEvent(id: string, error: string | null = null): Promise<void> {
      await rpc("complete_stripe_event", { p_id: id, p_error: error });
    },

    /** Lleva el montaje de un pedido pagado a la agenda del taller, una sola vez. */
    async bookFitting(orderId: string): Promise<boolean> {
      return Boolean(await rpc("book_order_fitting", { p_order_id: orderId }));
    },

    async getOrder(orderId: string): Promise<OrderRecord | null> {
      const data = (await rpc("get_order_details", { p_order_id: orderId })) as Json | null;
      return data ? mapOrder(data) : null;
    },

    /* ── Panel /admin/pedidos ── */

    async listOrdersForAdmin(filter: AdminOrderFilter, limit = 25, offset = 0, query = ""): Promise<{ total: number; orders: OrderRecord[] }> {
      const r = (await rpc("admin_list_orders", {
        p_filter: filter, p_limit: limit, p_offset: offset, ...(query.trim() ? { p_query: query.trim() } : {}),
      })) as Json | null;
      return { total: Number(r?.total ?? 0), orders: ((r?.orders ?? []) as Json[]).map(mapOrder) };
    },

    async updateFulfillment(orderId: string, u: FulfillmentUpdate): Promise<FulfillmentResult> {
      const r = (await rpc("admin_update_order_fulfillment", {
        p_order_id: orderId,
        p_status: u.status,
        p_carrier: u.carrier ?? null,
        p_tracking_number: u.trackingNumber ?? null,
        p_tracking_url: u.trackingUrl ?? null,
      })) as Json;
      if (!r?.ok) return { ok: false, error: r?.error ?? "not_found" };
      return { ok: true, changed: Boolean(r.changed), fulfillmentStatus: r.fulfillment_status, orderNumber: r.order_number };
    },

    async dashboard(holdDays: number): Promise<Dashboard> {
      return (await rpc("admin_dashboard", { p_hold_days: holdDays })) as Dashboard;
    },

    async prepare(orderId: string, step: "checked" | "packed", pack: PackageType | null = null): Promise<boolean> {
      return Boolean(await rpc("admin_prepare_order", { p_order_id: orderId, p_step: step, p_package: pack }));
    },

    async setNote(orderId: string, note: string): Promise<boolean> {
      return Boolean(await rpc("admin_set_order_note", { p_order_id: orderId, p_note: note }));
    },

    async resolveAttention(orderId: string): Promise<boolean> {
      return Boolean(await rpc("admin_resolve_attention", { p_order_id: orderId }));
    },

    /** Marca un pedido para que alguien lo revise en el panel. */
    async flag(orderId: string, reason: string): Promise<boolean> {
      return Boolean(await rpc("flag_order", { p_order_id: orderId, p_reason: reason }));
    },

    async getEvents(orderId: string): Promise<OrderEvent[]> {
      const data = (await rpc("get_order_events", { p_order_id: orderId })) as Json[] | null;
      return (data ?? []).map((e) => ({ type: e.type, data: e.data ?? {}, createdAt: e.created_at }));
    },

    /* ── Cliente: «Mi pedido» ── */

    /** Id del pedido si el número y el email coinciden. */
    async findForCustomer(orderNumber: string, email: string): Promise<string | null> {
      return ((await rpc("find_customer_order", { p_number: orderNumber, p_email: email })) as string | null) ?? null;
    },

    /** false si ya es tarde: el cliente, hasta que se empieza a preparar; la tienda, hasta que sale. */
    async updateAddress(orderId: string, address: ShippingAddress, phone: string | null, fromPanel = false): Promise<boolean> {
      return Boolean(await rpc("update_order_address", { p_order_id: orderId, p_address: toDbAddress(address), p_phone: phone, ...(fromPanel && { p_from_panel: true }) }));
    },

    /* ── Avisos y tareas diarias ── */

    /** true solo para quien reclama el aviso primero: ese lo envía. */
    async claimNotice(orderId: string, kind: string): Promise<boolean> {
      return Boolean(await rpc("claim_order_notice", { p_order_id: orderId, p_kind: kind }));
    },

    async releaseNotice(orderId: string, kind: string): Promise<void> {
      await rpc("release_order_notice", { p_order_id: orderId, p_kind: kind });
    },

    async dueForReview(days: number, limit = 40): Promise<string[]> {
      return ((await rpc("orders_due_review", { p_days: days, p_limit: limit })) as string[] | null) ?? [];
    },

    async overduePickups(holdDays: number): Promise<{ id: string; orderNumber: string; customerName: string; customerPhone: string | null; since: string }[]> {
      const data = (await rpc("orders_overdue_pickup", { p_hold_days: holdDays })) as Json[] | null;
      return (data ?? []).map((o) => ({ id: o.id, orderNumber: o.order_number, customerName: o.customer_name, customerPhone: o.customer_phone ?? null, since: o.since }));
    },

    async logEvent(orderId: string, type: string, data: Record<string, unknown> = {}): Promise<void> {
      await rpc("log_order_event", { p_order_id: orderId, p_type: type, p_data: data });
    },
  };
}

export type OrdersRepo = ReturnType<typeof createOrdersRepo>;

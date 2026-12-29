/**
 * Posventa en base de datos: cambios, devoluciones, desistimientos, opiniones
 * y facturas (solo servidor). Las reglas viven en las funciones SQL de
 * supabase/migrations/20261229_posventa_2027.sql; aquí solo se llaman.
 */
import type { RpcCaller } from "./orders-repo";
import type { DeliveryMethod, VatRegime } from "./store-config";

export type ReturnKind = "exchange" | "refund" | "problem" | "withdrawal";
export type ReturnStatus = "requested" | "label_sent" | "received" | "completed" | "rejected" | "cancelled";
export type ReturnReason = "small" | "large" | "unexpected" | "damaged" | "wrong_item" | "defective" | "other";
export type ReturnMethod = "label" | "own" | "store" | "before_shipping";
export type Inspection = "ok" | "used" | "damaged";
export type ReturnAction = "label_sent" | "received" | "completed" | "rejected" | "cancelled";

export interface ReturnItem {
  id: string;
  orderItemId: string;
  quantity: number;
  newVariantId: string | null;
  newSize: string | null;
  reserved: boolean;
  restocked: boolean;
  name: string;
  brand: string;
  variantName: string | null;
  size: string | null;
  imageUrl: string | null;
  unitPrice: number;
}

export interface ReturnRequest {
  id: string;
  number: string;
  kind: ReturnKind;
  status: ReturnStatus;
  typedOrder: string | null;
  emailMatches: boolean;
  customerName: string;
  customerEmail: string;
  reason: ReturnReason | null;
  details: string | null;
  method: ReturnMethod | null;
  labelCost: number;
  inspection: Inspection | null;
  inspectionNote: string | null;
  refundAmount: number | null;
  stripeRefundId: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  adminNote: string | null;
  receiptSentAt: string | null;
  receivedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  items: ReturnItem[];
  order: {
    id: string;
    orderNumber: string;
    customerName: string;
    customerEmail: string;
    customerPhone: string | null;
    deliveryMethod: DeliveryMethod;
    fulfillmentStatus: string;
    subtotal: number;
    shippingAmount: number;
    total: number;
    amountRefunded: number;
    paidAt: string | null;
    shippedAt: string | null;
    deliveredAt: string | null;
  } | null;
}

export interface NewReturn {
  orderId: string;
  kind: "exchange" | "refund" | "problem";
  reason: ReturnReason | null;
  details: string | null;
  method: Exclude<ReturnMethod, "before_shipping"> | null;
  labelCost: number;
  maxDays: number;
  freeFirstExchange: boolean;
  items: { orderItemId: string; quantity: number; newVariantId: string | null }[];
}

export interface Withdrawal {
  id: string;
  number: string;
  createdAt: string;
  orderId: string | null;
  emailMatches: boolean;
  /** true si es un reenvío del mismo desistimiento (mismo justificante). */
  existing: boolean;
}

export interface Invoice {
  id: string;
  number: string;
  kind: "simplified" | "full" | "rectifying";
  orderId: string;
  orderNumber: string | null;
  /** Factura que corrige o sustituye. */
  refersNumber: string | null;
  seller: InvoiceParty;
  buyer: InvoiceParty | null;
  lines: { description: string; quantity: number; unitPrice: number; total: number }[];
  vatRate: number;
  base: number;
  vatAmount: number;
  total: number;
  regime: VatRegime;
  reason: string | null;
  operationDate: string;
  issuedOn: string;
}

export interface InvoiceParty {
  name: string;
  tax_id?: string | null;
  address: string;
}

export interface AdminReview {
  id: string;
  rating: number;
  title: string | null;
  body: string | null;
  fit: "small" | "exact" | "large" | null;
  size: string | null;
  authorName: string;
  status: "pending" | "published" | "rejected";
  rejectReason: string | null;
  reply: string | null;
  createdAt: string;
  productName: string;
  productBrand: string;
  productSlug: string;
  productCategory: string;
  orderNumber: string;
}

type Json = Record<string, any>;
const num = (v: unknown) => (v == null ? 0 : Number(v));

function mapReturn(r: Json): ReturnRequest {
  const o = r.order as Json | null;
  return {
    id: r.id,
    number: r.request_number,
    kind: r.kind,
    status: r.status,
    typedOrder: r.typed_order ?? null,
    emailMatches: Boolean(r.email_matches),
    customerName: r.customer_name,
    customerEmail: r.customer_email,
    reason: r.reason ?? null,
    details: r.details ?? null,
    method: r.method ?? null,
    labelCost: num(r.label_cost),
    inspection: r.inspection ?? null,
    inspectionNote: r.inspection_note ?? null,
    refundAmount: r.refund_amount == null ? null : Number(r.refund_amount),
    stripeRefundId: r.stripe_refund_id ?? null,
    carrier: r.carrier ?? null,
    trackingNumber: r.tracking_number ?? null,
    trackingUrl: r.tracking_url ?? null,
    adminNote: r.admin_note ?? null,
    receiptSentAt: r.receipt_sent_at ?? null,
    receivedAt: r.received_at ?? null,
    completedAt: r.completed_at ?? null,
    createdAt: r.created_at,
    items: ((r.items ?? []) as Json[]).map((i) => ({
      id: i.id,
      orderItemId: i.order_item_id,
      quantity: Number(i.quantity),
      newVariantId: i.new_variant_id ?? null,
      newSize: i.new_size ?? null,
      reserved: Boolean(i.reserved),
      restocked: Boolean(i.restocked),
      name: i.name,
      brand: i.brand,
      variantName: i.variant_name ?? null,
      size: i.size ?? null,
      imageUrl: i.image_url ?? null,
      unitPrice: num(i.unit_price),
    })),
    order: o && {
      id: o.id,
      orderNumber: o.order_number,
      customerName: o.customer_name,
      customerEmail: o.customer_email,
      customerPhone: o.customer_phone ?? null,
      deliveryMethod: o.delivery_method,
      fulfillmentStatus: o.fulfillment_status,
      subtotal: num(o.subtotal),
      shippingAmount: num(o.shipping_amount),
      total: num(o.total),
      amountRefunded: num(o.amount_refunded),
      paidAt: o.paid_at ?? null,
      shippedAt: o.shipped_at ?? null,
      deliveredAt: o.delivered_at ?? null,
    },
  };
}

function mapInvoice(f: Json): Invoice {
  return {
    id: f.id,
    number: f.number,
    kind: f.kind,
    orderId: f.order_id,
    orderNumber: f.order_number ?? null,
    refersNumber: f.refers_number ?? null,
    seller: f.seller,
    buyer: f.buyer ?? null,
    lines: ((f.lines ?? []) as Json[]).map((l) => ({ description: l.description, quantity: Number(l.quantity), unitPrice: num(l.unit_price), total: num(l.total) })),
    vatRate: num(f.vat_rate),
    base: num(f.base),
    vatAmount: num(f.vat_amount),
    total: num(f.total),
    regime: f.regime,
    reason: f.reason ?? null,
    operationDate: f.operation_date,
    issuedOn: f.issued_on,
  };
}

const mapReview = (r: Json): AdminReview => ({
  id: r.id, rating: Number(r.rating), title: r.title ?? null, body: r.body ?? null, fit: r.fit ?? null, size: r.size ?? null,
  authorName: r.author_name, status: r.status, rejectReason: r.reject_reason ?? null, reply: r.reply ?? null, createdAt: r.created_at,
  productName: r.product_name, productBrand: r.product_brand, productSlug: r.product_slug, productCategory: r.product_category, orderNumber: r.order_number,
});

export function createAftersalesRepo(rpc: RpcCaller) {
  return {
    /* ── Cambios y devoluciones ── */
    async createReturn(r: NewReturn): Promise<{ id: string; number: string }> {
      const data = (await rpc("create_return_request", {
        p: {
          order_id: r.orderId, kind: r.kind, reason: r.reason, details: r.details, method: r.method, label_cost: r.labelCost,
          max_days: r.maxDays, free_first_exchange: r.freeFirstExchange,
          items: r.items.map((i) => ({ order_item_id: i.orderItemId, quantity: i.quantity, new_variant_id: i.newVariantId })),
        },
      })) as Json;
      return { id: data.id, number: data.request_number };
    },

    async getReturn(id: string): Promise<ReturnRequest | null> {
      const data = (await rpc("get_return_request", { p_id: id })) as Json | null;
      return data ? mapReturn(data) : null;
    },

    async listByOrder(orderId: string): Promise<ReturnRequest[]> {
      return (((await rpc("list_order_returns", { p_order_id: orderId })) as Json[] | null) ?? []).map(mapReturn);
    },

    async listForAdmin(filter: "open" | "done" | "all", query = "", limit = 30, offset = 0): Promise<{ total: number; returns: ReturnRequest[] }> {
      const r = (await rpc("admin_list_returns", { p_filter: filter, p_query: query.trim() || null, p_limit: limit, p_offset: offset })) as Json | null;
      return { total: Number(r?.total ?? 0), returns: ((r?.returns ?? []) as Json[]).map(mapReturn) };
    },

    async updateReturn(id: string, action: ReturnAction, data: Record<string, unknown> = {}): Promise<ReturnRequest> {
      return mapReturn((await rpc("admin_update_return", { p_id: id, p_action: action, p: data })) as Json);
    },

    /* ── Desistimiento ── */
    async createWithdrawal(w: { name: string; orderNumber: string; email: string; details: string | null }): Promise<Withdrawal> {
      const r = (await rpc("create_withdrawal", { p: { name: w.name, order_number: w.orderNumber, email: w.email, details: w.details } })) as Json;
      return { id: r.id, number: r.request_number, createdAt: r.created_at, orderId: r.order_id ?? null, emailMatches: Boolean(r.email_matches), existing: Boolean(r.existing) };
    },

    async markReceiptSent(id: string): Promise<void> {
      await rpc("mark_withdrawal_receipt", { p_id: id });
    },

    /** Desistimientos cuyo justificante no llegó a salir (los reintenta la tarea diaria). */
    async withoutReceipt(): Promise<string[]> {
      return ((await rpc("withdrawals_without_receipt", {})) as string[] | null) ?? [];
    },

    /* ── Opiniones ── */
    async submitReview(r: { orderId: string; orderItemId: string; rating: number; title: string | null; body: string | null; fit: string | null; authorName: string }): Promise<"created" | "exists" | "not_allowed" | "not_found"> {
      return (await rpc("submit_review", {
        p: { order_id: r.orderId, order_item_id: r.orderItemId, rating: r.rating, title: r.title, body: r.body, fit: r.fit, author_name: r.authorName },
      })) as "created" | "exists" | "not_allowed" | "not_found";
    },

    async reviewedItems(orderId: string): Promise<string[]> {
      return ((await rpc("list_reviewed_items", { p_order_id: orderId })) as string[] | null) ?? [];
    },

    async listReviews(status: AdminReview["status"] | "all", limit = 30, offset = 0): Promise<{ total: number; reviews: AdminReview[] }> {
      const r = (await rpc("admin_list_reviews", { p_status: status, p_limit: limit, p_offset: offset })) as Json | null;
      return { total: Number(r?.total ?? 0), reviews: ((r?.reviews ?? []) as Json[]).map(mapReview) };
    },

    async moderateReview(id: string, action: "publish" | "reject" | "reply", reason: string | null = null, reply: string | null = null): Promise<boolean> {
      return Boolean(await rpc("admin_moderate_review", { p_id: id, p_action: action, p_reason: reason, p_reply: reply }));
    },

    /* ── Facturas ── */
    async issueInvoice(f: { orderId: string; kind: "simplified" | "full"; series: string; seller: InvoiceParty; buyer: InvoiceParty | null; vatRate: number; regime: VatRegime }): Promise<Invoice> {
      return mapInvoice((await rpc("issue_invoice", {
        p: { order_id: f.orderId, kind: f.kind, series: f.series, seller: f.seller, buyer: f.buyer, vat_rate: f.vatRate, regime: f.regime },
      })) as Json);
    },

    async issueRectifying(orderId: string, series: string, refundedTotal: number, reason: string): Promise<Invoice | null> {
      const r = (await rpc("issue_rectifying_invoice", { p_order_id: orderId, p_series: series, p_refunded_total: refundedTotal, p_reason: reason })) as Json | null;
      return r ? mapInvoice(r) : null;
    },

    async listInvoices(orderId: string): Promise<Invoice[]> {
      return (((await rpc("get_order_invoices", { p_order_id: orderId })) as Json[] | null) ?? []).map(mapInvoice);
    },

    /** Pedidos pagados que todavía no tienen ticket ni factura. */
    async ordersWithoutInvoice(limit = 50): Promise<{ total: number; ids: string[] }> {
      return (await rpc("orders_without_invoice", { p_limit: limit })) as { total: number; ids: string[] };
    },

    async invoicesForAdmin(from: string, to: string, limit = 100, offset = 0): Promise<{ count: number; base: number; vat: number; total: number; invoices: Invoice[] }> {
      const r = (await rpc("admin_list_invoices", { p_from: from, p_to: to, p_limit: limit, p_offset: offset })) as Json;
      return { count: Number(r.count), base: num(r.base), vat: num(r.vat), total: num(r.total), invoices: ((r.invoices ?? []) as Json[]).map(mapInvoice) };
    },
  };
}

export type AftersalesRepo = ReturnType<typeof createAftersalesRepo>;

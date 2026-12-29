/**
 * Reglas del panel de pedidos (sin dependencias de servidor, testeable).
 * Las transiciones reflejan orders_guard() y admin_update_order_fulfillment()
 * en supabase/migrations; la base de datos tiene la última palabra.
 */
import type { ReturnRequest } from "./aftersales-repo";
import { madridClock, relativeDay, subBusinessDays, type Day } from "./delivery";
import {
  ADMIN_ORDER_FILTERS, type AdminOrderFilter, type FulfillmentResult, type FulfillmentStatus, type OrderEvent, type OrderItemRecord, type OrderRecord, type PackageType,
} from "./orders-repo";
import { KIND_LABEL, isFromCustomer } from "./returns";
import { STORE_CONFIG, type StoreConfig } from "./store-config";

export const FILTER_LABELS: Record<AdminOrderFilter, string> = {
  to_ship: "Por preparar",
  attention: "Revisar",
  transit: "En camino",
  pickup: "Para recoger",
  shipped: "Enviados / para recoger",
  done: "Entregados",
  pending: "Sin pagar",
  all: "Todos",
};

export const FULFILLMENT_LABELS: Record<FulfillmentStatus, string> = {
  unfulfilled: "Sin preparar",
  preparing: "Preparando",
  shipped: "Enviado",
  ready_for_pickup: "Listo para recoger",
  delivered: "Entregado",
};

export const FULFILLMENT_ERRORS: Record<Extract<FulfillmentResult, { ok: false }>["error"], string> = {
  not_found: "No se encontró el pedido.",
  invalid_status: "Estado no válido.",
  not_paid: "Solo se pueden preparar pedidos pagados.",
  pickup_order: "Es un pedido de recogida en tienda: usa «Listo para recoger».",
  shipping_order: "Es un pedido con envío: usa «Enviado».",
  invalid_tracking_url: "El enlace de seguimiento debe empezar por https://",
  invalid_transition: "Ese cambio de estado no está permitido.",
};

const isPaid = (o: Pick<OrderRecord, "status" | "paymentStatus">) => ["paid", "completed"].includes(o.status) && ["paid", "partially_refunded"].includes(o.paymentStatus);

/** Siguientes estados posibles de un pedido. */
export function nextFulfillmentSteps(o: Pick<OrderRecord, "status" | "paymentStatus" | "fulfillmentStatus" | "deliveryMethod">): FulfillmentStatus[] {
  if (!isPaid(o)) return [];
  const out: FulfillmentStatus = o.deliveryMethod === "pickup" ? "ready_for_pickup" : "shipped";
  switch (o.fulfillmentStatus) {
    case "unfulfilled":
      return ["preparing", out];
    case "preparing":
      return [out];
    case "shipped":
    case "ready_for_pickup":
      return ["delivered"];
    default:
      return [];
  }
}

export function parseFilter(value: string | null): AdminOrderFilter {
  return ADMIN_ORDER_FILTERS.includes(value as AdminOrderFilter) ? (value as AdminOrderFilter) : "to_ship";
}

/* ─────────────── Qué toca hacer ─────────────── */

/** Día en que tiene que salir de la tienda, o estar listo si lo recogen. */
export function dueDay(o: Pick<OrderRecord, "promisedFrom" | "deliveryMethod" | "paidAt" | "createdAt">, config: StoreConfig = STORE_CONFIG): Day {
  if (!o.promisedFrom) return madridClock(new Date(o.paidAt ?? o.createdAt)).day;
  return o.deliveryMethod === "pickup" ? o.promisedFrom : subBusinessDays(o.promisedFrom, config.shipping?.businessDays.min ?? 0);
}

export const toPrepare = (o: Pick<OrderRecord, "status" | "fulfillmentStatus">): boolean => o.status === "paid" && ["unfulfilled", "preparing"].includes(o.fulfillmentStatus);

/** r = hoy sin falta · a = pendiente · v = bien · z = en marcha · g = nada que hacer */
export type Tone = "r" | "a" | "v" | "z" | "g";

export interface RowState {
  label: string;
  tone: Tone;
  /** Línea pequeña bajo el estado («sale hoy»). */
  note: string | null;
  action: string;
  /** Rojo: solo lo que tiene que salir hoy. */
  urgent: boolean;
}

export function rowState(o: OrderRecord, now: Date = new Date(), config: StoreConfig = STORE_CONFIG): RowState {
  const state = (label: string, tone: Tone, action = "Ver", note: string | null = null, urgent = false): RowState => ({ label, tone, note, action, urgent });
  if (o.status === "pending") return state("Sin pagar", "g");
  if (o.status === "cancelled") return state("Cancelado", "g");
  if (o.requiresAttention) return state("Revisar", "r", "Revisar");
  if (o.openReturn) return state(KIND_LABEL[o.openReturn as keyof typeof KIND_LABEL] ?? "Solicitud abierta", "a", "Revisar");
  if (o.status === "refunded") return state("Devuelto", "g");
  const pickup = o.deliveryMethod === "pickup";
  switch (o.fulfillmentStatus) {
    case "unfulfilled":
    case "preparing": {
      const due = dueDay(o, config);
      const today = madridClock(now).day;
      const urgent = due <= today;
      const day = relativeDay(due, now);
      const note = due < today ? "va con retraso" : pickup ? `para ${day}` : `sale ${day}`;
      return state(o.fulfillmentStatus === "preparing" ? "Preparando" : "Por preparar", urgent ? "r" : "a", "Preparar", note, urgent);
    }
    case "shipped":
      return state("En camino", "z", "Seguir", o.carrier);
    case "ready_for_pickup": {
      const late = o.shippedAt ? now.getTime() - Date.parse(o.shippedAt) > config.pickup.holdDays * 86_400_000 : false;
      return state("Listo para recoger", late ? "a" : "v", "Entregar", late ? `más de ${config.pickup.holdDays} días esperando` : null);
    }
    default:
      return state("Entregado", "g");
  }
}

/** «Casco off-road talla M, 2 × Guantes talla L» */
export function itemsText(items: Pick<OrderItemRecord, "name" | "size" | "quantity">[], max = 3): string {
  const list = items.slice(0, max).map((i) => `${i.quantity > 1 ? `${i.quantity} × ` : ""}${i.name}${i.size ? ` talla ${i.size}` : ""}`);
  return list.join(", ") + (items.length > max ? ` y ${items.length - max} más` : "");
}

/* ─────────────── Qué va en la caja ─────────────── */

export interface PackLine {
  item: OrderItemRecord;
  quantity: number;
  size: string | null;
  variantId: string | null;
  /** Talla que pidió al principio, si la cambió antes de que saliera. */
  insteadOf: string | null;
}

export interface PackingList {
  lines: PackLine[];
  /** Solicitud que hay que resolver antes de enviar nada. */
  blocked: ReturnRequest | null;
}

const LIVE = ["requested", "label_sent", "received", "completed"];

/** Lo que hay que meter, con lo que el cliente cambió o anuló antes de que saliera. */
export function packingList(o: OrderRecord, returns: ReturnRequest[]): PackingList {
  const early = returns.filter((r) => LIVE.includes(r.status) && isFromCustomer(r) && (r.method === "before_shipping" || (r.kind === "withdrawal" && !o.shippedAt)));
  const blocked = early.find((r) => r.status !== "completed" && (r.kind === "refund" || r.kind === "withdrawal")) ?? null;
  const lines: PackLine[] = [];
  for (const item of o.items) {
    let left = item.quantity;
    for (const r of early) {
      const back = r.items.find((i) => i.orderItemId === item.id);
      if (!back) continue;
      const units = Math.min(left, back.quantity);
      if (r.kind === "exchange") {
        lines.push({ item, quantity: units, size: back.newSize, variantId: back.newVariantId, insteadOf: item.size });
        left -= units;
      } else if (r.status === "completed" && r.kind !== "problem") {
        left -= units;
      }
    }
    if (left > 0) lines.push({ item, quantity: left, size: item.size, variantId: item.variantId, insteadOf: null });
  }
  return { lines, blocked };
}

/* ─────────────── Cajas ─────────────── */

export interface PackageInfo {
  id: PackageType;
  label: string;
  /** Largo, ancho y alto en cm; null si no hay medida fija. */
  cm: [number, number, number] | null;
  text: string;
  hint: string;
}

export const PACKAGES: PackageInfo[] = [
  { id: "sobre", label: "Sobre", cm: null, text: "35 × 45 cm", hint: "Guantes, gafas o camiseta" },
  { id: "caja-m", label: "Caja M", cm: [40, 30, 30], text: "40 × 30 × 30 cm", hint: "Un casco, con o sin guantes" },
  { id: "caja-l", label: "Caja L", cm: [60, 40, 40], text: "60 × 40 × 40 cm", hint: "Botas, o casco y chaqueta" },
  { id: "otra", label: "Otra", cm: null, text: "Más de un bulto o medida especial", hint: "Pesa y mide antes de pedir la etiqueta" },
];

export const packageInfo = (id: PackageType | null): PackageInfo | null => PACKAGES.find((p) => p.id === id) ?? null;
/** «Embalado en caja M». */
export const packedText = (id: PackageType | null): string => {
  const label = packageInfo(id)?.label;
  return !label ? "Embalado" : id === "otra" ? "Embalado en otra caja" : `Embalado en ${label[0].toLowerCase()}${label.slice(1)}`;
};

/** Los transportistas cobran el mayor: peso real o volumen (largo × ancho × alto ÷ 6.000). */
export function billedKg(pack: PackageType, realKg: number | null): number | null {
  const info = packageInfo(pack);
  if (pack === "sobre") return Math.max(1, Math.ceil(realKg ?? 0));
  if (!info?.cm) return null;
  const [l, w, h] = info.cm;
  return Math.ceil(Math.max((l * w * h) / 6000, realKg ?? 0));
}

export interface PackItem {
  category: string;
  quantity: number;
  /** Medidas de su caja en cm, si están en la ficha. */
  cm: [number, number, number] | null;
}

type Bulk = "small" | "medium" | "large";
const BULK_BY_CATEGORY: Record<string, Bulk> = { guantes: "small", camisetas: "small", gafas: "small", accesorios: "small", botas: "large" };
const POINTS: Record<Bulk, number> = { small: 1, medium: 4, large: 8 };

function bulkOf(i: PackItem): Bulk {
  if (!i.cm) return BULK_BY_CATEGORY[i.category] ?? "medium";
  const [a, b, c] = [...i.cm].sort((x, y) => y - x);
  if (a <= 45 && b <= 35 && c <= 8) return "small";
  return a <= 40 && b <= 30 && c <= 30 ? "medium" : "large";
}

/** Caja que se propone para un pedido. Quien embala puede elegir otra. */
export function recommendPackage(items: PackItem[]): PackageType {
  const sizes = items.map((i) => ({ bulk: bulkOf(i), points: POINTS[bulkOf(i)] * i.quantity }));
  const total = sizes.reduce((s, i) => s + i.points, 0);
  if (total <= 2 && sizes.every((i) => i.bulk === "small")) return "sobre";
  if (total <= 6 && sizes.every((i) => i.bulk !== "large")) return "caja-m";
  return total <= 10 ? "caja-l" : "otra";
}

/* ─────────────── Historial ─────────────── */

const NOTIFIED: Record<string, string> = { shipped: "Email «va de camino» enviado", ready_for_pickup: "Email «listo para recoger» enviado" };

/** Una línea del historial en palabras; null si no aporta nada a quien prepara. */
export function eventText(e: OrderEvent): string | null {
  const d = e.data as Record<string, string | undefined>;
  switch (e.type) {
    case "created": return "Pedido hecho en la web";
    case "paid": return "Pago recibido y unidades apartadas";
    case "awaiting_async_payment": return "Pago en proceso: lo confirma el banco";
    case "payment_attempt_failed": return "Un intento de pago falló";
    case "cancelled": return "Pedido cancelado: no llegó a pagarse";
    case "stock_released": return null;
    case "refunded": return "Devuelto todo el dinero";
    case "partially_refunded": return `Devueltos ${Number(d.amount_refunded).toLocaleString("es-ES", { minimumFractionDigits: 2 })} € en total`;
    case "prepared_checked": return "Artículos comprobados";
    case "prepared_packed": return packedText((d.package as PackageType) ?? null);
    case "fulfillment_updated": return d.from === d.to ? "Datos de envío corregidos" : FULFILLMENT_LABELS[d.to as FulfillmentStatus] ?? null;
    case "fulfillment_email_sent": return NOTIFIED[d.status ?? ""] ?? "Email enviado al cliente";
    case "refund_email_sent": return "Email del reembolso enviado";
    case "invoice_email_sent": return `Factura ${d.number ?? ""} enviada por email`;
    case "restocked": return "Artículos de vuelta a la venta";
    case "address_updated": return "Dirección cambiada";
    case "attention_resolved": return `Revisado: ${d.reason ?? ""}`;
    case "invoice_issued": return `Factura ${d.number ?? ""} emitida`;
    case "withdrawal": return `El cliente desiste (${d.number ?? ""})`;
    case "return_requested": return `${KIND_LABEL[d.kind as keyof typeof KIND_LABEL] ?? "Solicitud"} ${d.number ?? ""}`;
    case "return_label_sent": return `Etiqueta de devolución enviada (${d.number ?? ""})`;
    case "return_received": return `Paquete devuelto recibido (${d.number ?? ""})`;
    case "return_completed": return `Solicitud ${d.number ?? ""} resuelta`;
    case "return_rejected": return `Solicitud ${d.number ?? ""} no aceptada`;
    case "return_cancelled": return `Solicitud ${d.number ?? ""} anulada`;
    default: return null;
  }
}

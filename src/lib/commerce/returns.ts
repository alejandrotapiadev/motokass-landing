/**
 * Reglas de cambios y devoluciones que ven el cliente y el panel (funciones
 * puras). La base de datos vuelve a comprobar plazo, unidades y stock.
 */
import type { ReturnKind, ReturnMethod, ReturnReason, ReturnRequest, ReturnStatus } from "./aftersales-repo";
import { addDays, madridClock, type Day } from "./delivery";
import type { OrderRecord } from "./orders-repo";
import type { CatalogProductRow } from "./pricing";
import { STORE_CONFIG, type StoreConfig } from "./store-config";
import { compareSizes } from "../catalog/sizes";
import { SITE } from "../site";

/** Si nadie marca la entrega, se cuentan estos días de viaje (igual que en SQL). */
const TRAVEL_DAYS = 3;

/** Los que son culpa nuestra: el envío de vuelta lo paga la tienda. */
export const OUR_FAULT: ReturnReason[] = ["damaged", "wrong_item", "defective"];

export const REASONS: { id: ReturnReason; label: string; sizeOnly?: boolean }[] = [
  { id: "small", label: "Me queda pequeño", sizeOnly: true },
  { id: "large", label: "Me queda grande", sizeOnly: true },
  { id: "unexpected", label: "No es lo que esperaba" },
  { id: "damaged", label: "Llegó dañado" },
  { id: "wrong_item", label: "No es lo que pedí" },
  { id: "defective", label: "Tiene un fallo" },
  { id: "other", label: "Otro motivo" },
];

export const reasonLabel = (r: ReturnReason | null) => REASONS.find((x) => x.id === r)?.label ?? null;

const day = (iso: string): Day => madridClock(new Date(iso)).day;

/** Día en que lo recibió; con envío sin confirmar, el estimado. null = todavía no ha salido. */
export function receivedDay(o: Pick<OrderRecord, "deliveredAt" | "shippedAt" | "deliveryMethod">): Day | null {
  if (o.deliveredAt) return day(o.deliveredAt);
  return o.deliveryMethod === "shipping" && o.shippedAt ? addDays(day(o.shippedAt), TRAVEL_DAYS) : null;
}

export interface ReturnWindow {
  /** El pedido no ha salido: se puede anular o cambiar sin coste. */
  beforeShipping: boolean;
  received: Day | null;
  /** Último día para cambiar o devolver (null = sin límite todavía). */
  until: Day | null;
  /** Último día para desistir (14 días por ley). */
  withdrawUntil: Day | null;
  /** Todavía dentro del plazo legal: con el pedido entero se devuelve también el envío. */
  legal: boolean;
  open: boolean;
}

export function returnWindow(o: OrderRecord, now: Date = new Date(), config: StoreConfig = STORE_CONFIG): ReturnWindow {
  const received = receivedDay(o);
  const paid = ["paid", "completed"].includes(o.status) && ["paid", "partially_refunded"].includes(o.paymentStatus);
  const until = received && addDays(received, config.returns?.days ?? 14);
  const withdrawUntil = received && addDays(received, config.returns?.withdrawalDays ?? 14);
  const today = madridClock(now).day;
  return {
    beforeShipping: !o.shippedAt && !o.deliveredAt,
    received,
    until,
    withdrawUntil,
    legal: !withdrawUntil || today <= withdrawUntil,
    open: paid && (!until || today <= until),
  };
}

const LIVE: ReturnStatus[] = ["requested", "label_sent", "received", "completed"];

/** Un desistimiento hecho con otro email no cuenta hasta que la tienda lo comprueba. */
export const isFromCustomer = (r: Pick<ReturnRequest, "kind" | "emailMatches" | "status">) => r.kind !== "withdrawal" || r.emailMatches || r.status !== "requested";

/** Unidades de cada línea que no están ya en otra solicitud. */
export function returnableUnits(o: OrderRecord, returns: ReturnRequest[]): Record<string, number> {
  const out = Object.fromEntries(o.items.map((i) => [i.id, i.quantity]));
  for (const r of returns) {
    if (r.kind === "problem" || !LIVE.includes(r.status) || !isFromCustomer(r)) continue;
    for (const i of r.items) if (i.orderItemId in out) out[i.orderItemId] = Math.max(0, out[i.orderItemId] - i.quantity);
  }
  return out;
}

export interface ReturnableItem {
  id: string;
  name: string;
  brand: string;
  variant: string | null;
  size: string | null;
  image: string | null;
  unitPrice: number;
  /** Unidades que todavía se pueden cambiar o devolver. */
  units: number;
  /** Otras tallas del mismo color con stock. */
  sizes: { variantId: string; size: string; stock: number }[];
}

/** Artículos del pedido con las tallas por las que se pueden cambiar. */
export function returnableItems(o: OrderRecord, returns: ReturnRequest[], catalog: CatalogProductRow[]): ReturnableItem[] {
  const units = returnableUnits(o, returns);
  return o.items.map((i) => {
    const product = catalog.find((p) => p.id === i.productId);
    const own = product?.variants.find((v) => v.id === i.variantId);
    return {
      id: i.id, name: i.name, brand: i.brand, variant: i.variantName, size: i.size, image: i.imageUrl, unitPrice: i.unitPrice, units: units[i.id],
      sizes: own
        ? product!.variants
            .filter((v) => v.id !== own.id && v.size && (v.color ?? null) === (own.color ?? null) && v.stock > 0)
            .map((v) => ({ variantId: v.id, size: v.size!, stock: v.stock }))
            .sort((a, b) => compareSizes(a.size, b.size))
        : [],
    };
  });
}

/** Lo que cuesta nuestra etiqueta en este caso. */
export function labelCostFor(
  r: { kind: ReturnKind; reason: ReturnReason | null; method: ReturnMethod | null },
  hasPreviousExchange: boolean,
  config: StoreConfig = STORE_CONFIG,
): number {
  if (r.method !== "label" || !config.returns || config.returns.free || r.kind === "problem") return 0;
  if (r.reason && OUR_FAULT.includes(r.reason)) return 0;
  if (r.kind === "exchange" && config.returns.firstSizeChangeFree && !hasPreviousExchange) return 0;
  return config.returns.labelCost;
}

export interface RefundBreakdown {
  items: number;
  /** Envío que se devuelve: solo si vuelve el pedido entero dentro del plazo legal, o si no llegó a salir. */
  shipping: number;
  label: number;
  total: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Dinero que le corresponde al cliente. Con el pedido entero se devuelve
 * también el envío normal (art. 107): siempre en un desistimiento, si es culpa
 * nuestra o si aún no ha salido, y en los demás casos dentro de los 14 días.
 */
export function refundBreakdown(
  o: Pick<OrderRecord, "shippingAmount" | "discountAmount" | "subtotal" | "total" | "amountRefunded"> & { items: Pick<OrderRecord["items"][number], "id" | "quantity" | "unitPrice">[] },
  r: { kind: ReturnKind; reason: ReturnReason | null; labelCost: number; items: { orderItemId: string; quantity: number }[]; withinLegalPeriod: boolean; beforeShipping: boolean },
): RefundBreakdown {
  let items = 0;
  let whole = r.items.length > 0;
  for (const i of o.items) {
    const back = r.items.find((x) => x.orderItemId === i.id)?.quantity ?? 0;
    items += back * i.unitPrice;
    if (back < i.quantity) whole = false;
  }
  if (o.discountAmount > 0 && o.subtotal > 0) items -= o.discountAmount * (items / o.subtotal);
  const fullShipping = whole && (r.kind === "withdrawal" || r.beforeShipping || r.withinLegalPeriod || Boolean(r.reason && OUR_FAULT.includes(r.reason)));
  const shipping = fullShipping ? o.shippingAmount : 0;
  const left = Math.max(0, o.total - o.amountRefunded);
  return { items: round(items), shipping, label: r.labelCost, total: round(Math.min(left, Math.max(0, items + shipping - r.labelCost))) };
}

/* ─────────────── Textos ─────────────── */

export const KIND_LABEL: Record<ReturnKind, string> = {
  exchange: "Cambio de talla",
  refund: "Devolución",
  problem: "Problema con el pedido",
  withdrawal: "Desistimiento",
};

export const METHOD_LABEL: Record<ReturnMethod, string> = {
  label: "Con nuestra etiqueta",
  own: "Lo envía por su cuenta",
  store: "Lo trae a la tienda",
  before_shipping: "El pedido aún no había salido",
};

/** Estado de la solicitud tal como lo lee el cliente. */
export function returnStatusText(r: Pick<ReturnRequest, "kind" | "status" | "method" | "refundAmount">): string {
  switch (r.status) {
    case "requested":
      if (r.method === "label") return "Recibido. Te mandamos la etiqueta por email.";
      if (r.method === "store") return "Te esperamos en la tienda de Ávila.";
      if (r.method === "own") return "Esperamos tu paquete en la tienda.";
      return r.kind === "problem" ? "Lo estamos mirando. Te escribimos pronto." : "Recibido. Te escribimos con el siguiente paso.";
    case "label_sent":
      return "Tienes la etiqueta en tu email. Esperamos tu paquete.";
    case "received":
      return "Tu paquete ha llegado. Lo estamos revisando.";
    case "completed":
      if (r.refundAmount) return `Devuelto: ${r.refundAmount.toLocaleString("es-ES", { minimumFractionDigits: 2 })} €. Tu banco puede tardar unos días en reflejarlo.`;
      return r.kind === "exchange" ? "Cambio hecho." : "Resuelto.";
    case "rejected":
      return "No hemos podido aceptarlo. Te lo explicamos por email.";
    case "cancelled":
      return "Anulado.";
  }
}

/** Pasos para el cliente según cómo lo devuelve (con **negritas**). */
export function returnInstructions(r: Pick<ReturnRequest, "kind" | "method" | "number">): string[] {
  const address = `${SITE.address.street}, ${SITE.address.postalCode} ${SITE.address.city}`;
  if (r.kind === "problem") {
    return ["**Mándanos una foto** del producto y de la caja, por WhatsApp o contestando al email.", "**Te decimos cómo lo arreglamos** en horario de tienda. No pagas ningún envío."];
  }
  if (r.method === "before_shipping") {
    return [r.kind === "exchange" ? "**Cambiamos la talla antes de enviarlo.** No tienes que hacer nada." : "**Paramos el envío y te devolvemos todo lo que pagaste.** No tienes que hacer nada."];
  }
  const packing = "**Prepáralo** sin usar, con sus etiquetas y en su caja, dentro de otra caja o bolsa.";
  const end = r.kind === "exchange" ? "**Lo revisamos y te enviamos la talla nueva.** Ya la tienes apartada." : "**Lo revisamos y te devolvemos el dinero** por el mismo medio de pago.";
  if (r.method === "store") return [packing, `**Tráelo a la tienda**: ${address}. ${SITE.scheduleShort}.`, r.kind === "exchange" ? "**Te vas con la talla nueva.** Ya la tienes apartada." : end];
  if (r.method === "own") return [packing, `**Envíalo** a ${SITE.name}, ${address}, con un papel que ponga ${r.number}. Guarda el resguardo.`, end];
  return [packing, "**Te mandamos la etiqueta por email** en horario de tienda y el transportista pasa a recogerlo.", end];
}

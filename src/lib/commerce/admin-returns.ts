/** Reglas del panel de cambios y devoluciones (funciones puras). */
import type { Tone } from "./admin-orders";
import type { ReturnRequest } from "./aftersales-repo";
import { addDays, longDay, madridClock, type Day } from "./delivery";
import type { OrderRecord } from "./orders-repo";
import { refundBreakdown, returnWindow, type RefundBreakdown } from "./returns";
import { STORE_CONFIG, type StoreConfig } from "./store-config";

export const isOpen = (r: Pick<ReturnRequest, "status">): boolean => ["requested", "label_sent", "received"].includes(r.status);

/** Si hay que devolver dinero (los problemas se resuelven de varias maneras). */
export const wantsMoney = (r: Pick<ReturnRequest, "kind">): boolean => r.kind === "refund" || r.kind === "withdrawal";

/** Último día para devolver el dinero de un desistimiento: 14 días desde que lo comunica. */
export const refundDeadline = (r: Pick<ReturnRequest, "kind" | "createdAt">): Day | null => (r.kind === "withdrawal" ? addDays(madridClock(new Date(r.createdAt)).day, 14) : null);

export interface ReturnState {
  label: string;
  tone: Tone;
  note: string | null;
  action: string;
  urgent: boolean;
}

export function returnState(r: ReturnRequest): ReturnState {
  const deadline = refundDeadline(r);
  const note = deadline && isOpen(r) ? `antes del ${longDay(deadline).replace(/^\S+ /, "")}` : null;
  const state = (label: string, tone: Tone, action = "Ver", urgent = false): ReturnState => ({ label, tone, note, action, urgent });
  switch (r.status) {
    case "completed": return state("Resuelta", "v");
    case "rejected": return state("No aceptada", "g");
    case "cancelled": return state("Anulada", "g");
    case "received": return state("Ha llegado", "a", r.kind === "exchange" ? "Mandar la talla" : wantsMoney(r) ? "Devolver dinero" : "Resolver", true);
    case "label_sent": return state("Etiqueta mandada", "z");
  }
  if (r.method === "before_shipping") return r.kind === "exchange" ? state("Sale con el pedido", "z") : state("Antes de salir", "r", "Devolver dinero", true);
  if (r.kind === "withdrawal" && !r.emailMatches) return state("Comprobar quién es", "r", "Comprobar", true);
  if (r.kind === "problem") return state("Por contestar", "r", "Contestar", true);
  if (r.method === "label") return state("Falta la etiqueta", "r", "Mandar etiqueta", true);
  return state(r.method === "store" ? "Lo trae a la tienda" : "Esperando el paquete", "a");
}

/** Lo que le corresponde al cliente, contando el plazo desde que lo pidió y no desde que se resuelve. */
export function suggestedRefund(order: OrderRecord, r: ReturnRequest, config: StoreConfig = STORE_CONFIG): RefundBreakdown {
  const window = returnWindow(order, new Date(r.createdAt), config);
  return refundBreakdown(order, { kind: r.kind, reason: r.reason, labelCost: r.labelCost, items: r.items, withinLegalPeriod: window.legal, beforeShipping: r.method === "before_shipping" || !order.shippedAt });
}

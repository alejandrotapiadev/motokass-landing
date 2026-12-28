/** Lo que el cliente ve en «Mi pedido»: titular, pasos y movimientos (funciones puras). */
import type { ReturnKind, ReturnRequest } from "./aftersales-repo";
import { publicState } from "./checkout-service";
import { addBusinessDays, addDays, eitherDay, longDay, madridClock, weekday, type Day } from "./delivery";
import type { OrderEvent, OrderRecord } from "./orders-repo";
import { isFromCustomer, returnableUnits, returnWindow, type ReturnWindow } from "./returns";
import { STORE_CONFIG, type StoreConfig } from "./store-config";

export interface TrackStep {
  icon: string;
  title: string;
  text: string;
  state: "done" | "now" | "todo";
}

export interface Movement {
  at: string;
  title: string;
  text: string;
}

export interface OrderView {
  title: string;
  /** Frase bajo el titular, cuando hace falta explicar algo. */
  note: string | null;
  tone: "ok" | "warn" | null;
  steps: TrackStep[];
  movements: Movement[];
  window: ReturnWindow;
  canChangeAddress: boolean;
  canReturn: boolean;
  /** Puede opinar siempre que haya recibido algo, también si lo devolvió: no se filtran las malas opiniones. */
  canReview: boolean;
  /** Si es buen momento para pedírsela. */
  askReview: boolean;
  /** Recogida: último día que se lo guardamos. */
  holdUntil: Day | null;
}

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const WEEKDAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const parts = (iso: string) => {
  const c = madridClock(new Date(iso));
  return { ...c, time: `${String(Math.floor(c.minutes / 60)).padStart(2, "0")}:${String(c.minutes % 60).padStart(2, "0")}` };
};
const shortDay = (d: Day) => `${WEEKDAYS[weekday(d)]} ${Number(d.slice(8))}`;

/** «Mar 12, 11:42» */
export const stepTime = (iso: string) => {
  const p = parts(iso);
  return `${shortDay(p.day)}, ${p.time}`;
};
/** «Mar 12 ene · 17:30» */
export const moveTime = (iso: string) => {
  const p = parts(iso);
  return `${shortDay(p.day)} ${MONTHS[Number(p.day.slice(5, 7)) - 1]} · ${p.time}`;
};

/** Días en que puede llegar: los reales desde que salió o, si no, los prometidos. */
export function arrival(o: OrderRecord, config: StoreConfig = STORE_CONFIG): { from: Day; to: Day } | null {
  if (o.deliveryMethod !== "shipping") return null;
  if (o.shippedAt && config.shipping) {
    const out = parts(o.shippedAt).day;
    const { min, max } = config.shipping.businessDays;
    return { from: addBusinessDays(out, min), to: addBusinessDays(out, max) };
  }
  return o.promisedFrom && o.promisedTo ? { from: o.promisedFrom, to: o.promisedTo } : null;
}

const REQUESTED: Record<ReturnKind, string> = {
  exchange: "Has pedido un cambio de talla",
  refund: "Has pedido una devolución",
  problem: "Nos has avisado de un problema",
  withdrawal: "Has desistido del contrato",
};

const eur = (n: number) => `${n.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

export function orderView(o: OrderRecord, events: OrderEvent[], returns: ReturnRequest[], now: Date = new Date(), config: StoreConfig = STORE_CONFIG): OrderView {
  const today = madridClock(now).day;
  const pickup = o.deliveryMethod === "pickup";
  const state = publicState(o);
  const window = returnWindow(o, now, config);
  const eta = arrival(o, config);
  const holdUntil = pickup && o.fulfillmentStatus === "ready_for_pickup" && o.shippedAt ? addDays(parts(o.shippedAt).day, config.pickup.holdDays) : null;
  const units = o.items.reduce((n, i) => n + i.quantity, 0);

  let title: string;
  let note: string | null = null;
  let tone: OrderView["tone"] = null;
  if (state === "cancelled" || state === "failed") {
    title = "Pedido cancelado";
    note = "No te hemos cobrado nada.";
  } else if (state === "refunded") {
    title = "Pedido devuelto";
    note = `Te hemos devuelto ${eur(o.amountRefunded)}. Tu banco puede tardar unos días en reflejarlo.`;
  } else if (state === "pending" || state === "processing") {
    title = "Estamos confirmando tu pago";
    note = "En cuanto el banco lo confirme te escribimos.";
  } else if (o.deliveredAt || o.fulfillmentStatus === "delivered") {
    title = pickup ? "Pedido recogido" : "Pedido entregado";
    note = o.deliveredAt ? `El ${longDay(parts(o.deliveredAt).day)}.` : null;
    tone = "ok";
  } else if (o.fulfillmentStatus === "ready_for_pickup") {
    title = "Ya puedes recogerlo en Ávila";
    note = holdUntil && `Te lo guardamos hasta el ${longDay(holdUntil)}. Trae el número de pedido y tu DNI.`;
    tone = "ok";
  } else if (pickup) {
    const late = o.promisedFrom && o.promisedFrom < today;
    title = o.promisedFrom && !late ? `Listo ${o.promisedFrom === today ? "hoy" : `el ${longDay(o.promisedFrom)}`}` : "Estamos preparando tu pedido";
    note = "Te avisamos por email en cuanto puedas venir.";
  } else if (eta && eta.to >= today) {
    title = `Llega ${eitherDay(eta.from, eta.to)}`;
  } else {
    title = o.shippedAt ? "Tu pedido va de camino" : "Estamos preparando tu pedido";
    note = "Va con más retraso del previsto. Si necesitas saber algo, escríbenos.";
    tone = "warn";
  }

  const packed = o.packedAt ?? o.shippedAt;
  const raw: Omit<TrackStep, "state">[] = [
    { icon: "check", title: "Confirmado", text: o.paidAt ? stepTime(o.paidAt) : "" },
    { icon: "bag", title: "Preparado", text: packed ? stepTime(packed) : "" },
    pickup
      ? { icon: "store", title: "Listo", text: o.shippedAt ? stepTime(o.shippedAt) : o.promisedFrom ? shortDay(o.promisedFrom) : "" }
      : { icon: "truck", title: "En camino", text: o.shippedAt ? stepTime(o.shippedAt) : packed ? "Sale pronto" : "" },
    pickup
      ? { icon: "check", title: "Recogido", text: o.deliveredAt ? stepTime(o.deliveredAt) : "" }
      : { icon: "pin", title: "Entregado", text: o.deliveredAt ? stepTime(o.deliveredAt) : eta ? (eta.from === eta.to ? shortDay(eta.from) : `${shortDay(eta.from)} – ${shortDay(eta.to)}`) : "" },
  ];
  const done = [Boolean(o.paidAt), Boolean(packed), Boolean(o.deliveredAt), Boolean(o.deliveredAt)];
  // «En camino» y «Listo» son el paso actual hasta que se entrega
  const nowAt = o.deliveredAt ? -1 : done[1] && !o.shippedAt ? 2 : done.findIndex((d) => !d);
  const steps = raw.map((s, i) => ({ ...s, state: done[i] ? ("done" as const) : i === nowAt ? ("now" as const) : ("todo" as const) }));

  const movements: Movement[] = [];
  const add = (at: string | null | undefined, text: string, detail: string) => at && movements.push({ at, title: text, text: detail });
  add(o.paidAt, "Pago recibido", eur(o.total));
  add(o.packedAt, "Preparado y embalado", `${units} ${units === 1 ? "artículo revisado" : "artículos revisados"}`);
  add(o.shippedAt, pickup ? "Listo para recoger" : "Ha salido de la tienda de Ávila", pickup ? "Apartado a tu nombre" : o.carrier ? `Lo lleva ${o.carrier}` : "El transportista tiene tu paquete");
  add(o.deliveredAt, pickup ? "Recogido en la tienda" : "Entregado", "");
  for (const e of events) if (e.type === "address_updated") add(e.createdAt, "Dirección cambiada", "Con los datos que nos diste");
  for (const r of returns.filter(isFromCustomer)) {
    add(r.createdAt, REQUESTED[r.kind], r.number);
    add(r.receivedAt, "Hemos recibido tu paquete", r.number);
    add(r.completedAt, r.refundAmount ? `Te hemos devuelto ${eur(r.refundAmount)}` : r.kind === "exchange" ? "Cambio hecho" : "Resuelto", r.number);
  }
  // Al revés antes de ordenar: con la misma hora, el paso posterior queda arriba
  movements.reverse().sort((a, b) => b.at.localeCompare(a.at));

  const paid = state === "paid";
  const got = o.fulfillmentStatus === "delivered" || Boolean(o.shippedAt && !pickup && now.getTime() - Date.parse(o.shippedAt) > 86_400_000);
  const canReview = Boolean(o.paidAt) && got;
  return {
    title, note, tone, steps, movements, window, holdUntil,
    canChangeAddress: paid && !pickup && o.status === "paid" && o.fulfillmentStatus === "unfulfilled" && !o.checkedAt,
    canReturn: paid && window.open && Object.values(returnableUnits(o, returns)).some((n) => n > 0),
    canReview,
    askReview: canReview && paid && !returns.some((r) => ["requested", "label_sent", "received"].includes(r.status)),
  };
}

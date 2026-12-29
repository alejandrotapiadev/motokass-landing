import { describe, expect, it } from "vitest";
import { billedKg, dueDay, eventText, itemsText, packedText, packingList, recommendPackage, rowState } from "@/lib/commerce/admin-orders";
import { refundDeadline, returnState, suggestedRefund } from "@/lib/commerce/admin-returns";
import type { ReturnRequest } from "@/lib/commerce/aftersales-repo";
import { makeItem, makeOrder } from "../helpers/order";

const now = new Date("2027-01-11T09:00:00Z"); // lunes
const sent = { fulfillmentStatus: "shipped" as const, shippedAt: "2027-01-11T15:00:00Z" };

function makeReturn(over: Partial<ReturnRequest> = {}): ReturnRequest {
  return {
    id: "r1", number: "CD-2027-00001", kind: "exchange", reason: "small", details: null, method: "label", status: "requested", labelCost: 0, refundAmount: null, stripeRefundId: null,
    customerName: "Ana Pérez", customerEmail: "ana@example.com", emailMatches: true, carrier: null, trackingNumber: null, trackingUrl: null, inspection: null, inspectionNote: null, adminNote: null,
    createdAt: "2027-01-11T09:00:00Z", labelSentAt: null, receivedAt: null, completedAt: null, order: null, items: [], ...over,
  } as ReturnRequest;
}
const back = (over = {}) => ({ orderItemId: "oi-1", quantity: 1, newVariantId: "v-l", newSize: "L", reserved: true, restocked: false, name: "Casco", brand: "Marca", size: "M", unitPrice: 100, imageUrl: null, ...over }) as unknown as ReturnRequest["items"][number];

describe("qué toca con cada pedido", () => {
  it("sale con tiempo para llegar el primer día prometido", () => {
    // Llega el miércoles 13 con 48 h: sale el lunes 11
    expect(dueDay(makeOrder({ promisedFrom: "2027-01-13" }))).toBe("2027-01-11");
    expect(dueDay(makeOrder({ promisedFrom: "2027-01-13", deliveryMethod: "pickup" }))).toBe("2027-01-13");
    expect(dueDay(makeOrder({ promisedFrom: null, paidAt: "2027-01-08T12:00:00Z" }))).toBe("2027-01-08");
  });

  it("en rojo solo lo que tiene que salir hoy", () => {
    expect(rowState(makeOrder({ promisedFrom: "2027-01-13" }), now)).toMatchObject({ label: "Por preparar", note: "sale hoy", action: "Preparar", urgent: true });
    expect(rowState(makeOrder({ promisedFrom: "2027-01-14" }), now)).toMatchObject({ note: "sale mañana", tone: "a", urgent: false });
    expect(rowState(makeOrder({ promisedFrom: "2027-01-12" }), now)).toMatchObject({ note: "va con retraso", urgent: true });
    expect(rowState(makeOrder({ promisedFrom: "2027-01-12", deliveryMethod: "pickup" }), now).note).toBe("para mañana");
  });

  it("un pedido con algo abierto no invita a enviarlo", () => {
    expect(rowState(makeOrder({ requiresAttention: true }), now)).toMatchObject({ label: "Revisar", action: "Revisar" });
    expect(rowState(makeOrder({ openReturn: "withdrawal" }), now).action).toBe("Revisar");
    expect(rowState(makeOrder({ status: "refunded", paymentStatus: "refunded" }), now)).toMatchObject({ label: "Devuelto", action: "Ver" });
    expect(rowState(makeOrder({ status: "pending", paymentStatus: "pending" }), now).label).toBe("Sin pagar");
  });

  it("avisa de lo que lleva demasiados días sin recoger", () => {
    const ready = (shippedAt: string) => rowState(makeOrder({ deliveryMethod: "pickup", fulfillmentStatus: "ready_for_pickup", shippedAt }), now);
    expect(ready("2027-01-08T10:00:00Z")).toMatchObject({ tone: "v", note: null });
    expect(ready("2026-12-30T10:00:00Z")).toMatchObject({ tone: "a", note: "más de 10 días esperando" });
  });

  it("resume los artículos en una línea", () => {
    const items = [makeItem(), makeItem({ name: "Guantes", size: "L", quantity: 2 }), makeItem({ name: "Gafas", size: null }), makeItem()];
    expect(itemsText(items)).toBe("Casco talla M, 2 × Guantes talla L, Gafas y 1 más");
  });
});

describe("qué va en la caja", () => {
  it("si cambió la talla antes de salir, se mete la nueva", () => {
    const list = packingList(makeOrder(), [makeReturn({ method: "before_shipping", items: [back()] })]);
    expect(list.blocked).toBeNull();
    expect(list.lines).toMatchObject([{ size: "L", variantId: "v-l", insteadOf: "M", quantity: 1 }]);
  });

  it("si solo cambia una de dos unidades, van las dos tallas", () => {
    const list = packingList(makeOrder({ items: [makeItem({ quantity: 2 })] }), [makeReturn({ method: "before_shipping", items: [back()] })]);
    expect(list.lines.map((l) => `${l.quantity} ${l.size}`)).toEqual(["1 L", "1 M"]);
  });

  it("si lo ha anulado o desiste, no se envía", () => {
    expect(packingList(makeOrder(), [makeReturn({ kind: "refund", method: "before_shipping", items: [back({ newVariantId: null })] })]).blocked?.id).toBe("r1");
    expect(packingList(makeOrder(), [makeReturn({ kind: "withdrawal", method: "own", items: [back({ newVariantId: null })] })]).blocked?.id).toBe("r1");
    expect(packingList(makeOrder(), [makeReturn({ kind: "withdrawal", status: "cancelled", items: [back()] })]).blocked).toBeNull();
  });

  it("un desistimiento con el email de otra persona no para el envío", () => {
    expect(packingList(makeOrder(), [makeReturn({ kind: "withdrawal", emailMatches: false, items: [back()] })]).blocked).toBeNull();
  });

  it("cobran el mayor: peso real o volumen", () => {
    expect([billedKg("caja-m", 1.8), billedKg("caja-l", 5), billedKg("caja-m", 9.2), billedKg("sobre", 0.3), billedKg("otra", 3)]).toEqual([6, 16, 10, 1, null]);
  });

  it("propone la caja por lo que ocupa", () => {
    const pack = (...items: [string, number, [number, number, number]?][]) => recommendPackage(items.map(([category, quantity, cm]) => ({ category, quantity, cm: cm ?? null })));
    expect(pack(["guantes", 1])).toBe("sobre");
    expect(pack(["cascos", 1], ["guantes", 1])).toBe("caja-m");
    expect(pack(["botas", 1])).toBe("caja-l");
    expect(pack(["cascos", 1], ["chaquetas", 1])).toBe("caja-l");
    expect(pack(["cascos", 3])).toBe("otra");
    expect(pack(["accesorios", 1, [60, 20, 20]])).toBe("caja-l");
  });

  it("el historial habla claro", () => {
    expect(packedText("caja-m")).toBe("Embalado en caja M");
    expect(packedText("otra")).toBe("Embalado en otra caja");
    const text = (type: string, data = {}) => eventText({ type, data, createdAt: "" } as unknown as Parameters<typeof eventText>[0]);
    expect(text("prepared_packed", { package: "sobre" })).toBe("Embalado en sobre");
    expect(text("partially_refunded", { amount_refunded: 20 })).toBe("Devueltos 20,00 € en total");
    expect(text("fulfillment_updated", { from: "shipped", to: "shipped" })).toBe("Datos de envío corregidos");
    expect(text("algo_nuevo")).toBeNull();
  });
});

describe("cambios y devoluciones", () => {
  it("un solo paso siguiente, según lo que pidió y cómo va", () => {
    const action = (over: Partial<ReturnRequest>) => returnState(makeReturn(over)).action;
    expect(action({})).toBe("Mandar etiqueta");
    expect(action({ status: "received" })).toBe("Mandar la talla");
    expect(action({ kind: "refund", status: "received" })).toBe("Devolver dinero");
    expect(action({ kind: "problem", method: "store" })).toBe("Contestar");
    expect(action({ kind: "withdrawal", emailMatches: false })).toBe("Comprobar");
    expect(returnState(makeReturn({ method: "store" })).label).toBe("Lo trae a la tienda");
  });

  it("al desistir hay 14 días para devolver el dinero", () => {
    const r = makeReturn({ kind: "withdrawal" });
    expect(refundDeadline(r)).toBe("2027-01-25");
    expect(returnState(r).note).toBe("antes del 25 de enero");
    expect(returnState({ ...r, status: "completed" }).note).toBeNull();
    expect(refundDeadline(makeReturn())).toBeNull();
  });

  it("propone lo que toca devolver, con el envío si es dentro del plazo legal", () => {
    const order = makeOrder({ ...sent, fulfillmentStatus: "delivered", deliveredAt: "2027-01-13T10:00:00Z" });
    const r = makeReturn({ kind: "refund", reason: "unexpected", labelCost: 5.95, items: [back({ newVariantId: null })] });
    expect(suggestedRefund(order, { ...r, createdAt: "2027-01-20T10:00:00Z" }).total).toBe(99); // 100 + 4,95 − 5,95
    expect(suggestedRefund(order, { ...r, createdAt: "2027-02-05T10:00:00Z" }).total).toBe(94.05); // pasados 14 días, sin el envío
  });
});

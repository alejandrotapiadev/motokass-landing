import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import type { ReturnRequest } from "../../src/lib/commerce/aftersales-repo";
import { exactTime, renderReturnReceived, renderReturnUpdate, renderWithdrawalForStore, renderWithdrawalReceipt } from "../../src/lib/commerce/aftersales-emails";
import { orderView } from "../../src/lib/commerce/customer-order";
import { measurePurchase } from "../../src/lib/commerce/measure";
import { renderCustomerOrderEmail, renderFulfillmentEmail, renderReviewEmail, type EmailLinks } from "../../src/lib/commerce/order-emails";
import { labelCostFor, refundBreakdown, returnableItems, returnableUnits, returnInstructions, returnWindow } from "../../src/lib/commerce/returns";
import { STORE_CONFIG } from "../../src/lib/commerce/store-config";
import { compareSizes } from "../../src/lib/catalog/sizes";
import { termsDocument } from "../../src/lib/legal/terms";
import { parseInline } from "../../src/lib/legal/text";
import { contractPdf } from "../../src/lib/pdf/contract-pdf";
import { pdfSafe } from "../../src/lib/pdf/document";
import { makeItem, makeOrder } from "../helpers/order";

const NOW = new Date("2027-01-12T17:00:00Z"); // martes
const shipped = { fulfillmentStatus: "shipped" as const, packedAt: "2027-01-12T15:10:00Z", shippedAt: "2027-01-12T16:30:00Z", carrier: "Correos Express" };
const delivered = { ...shipped, fulfillmentStatus: "delivered" as const, status: "completed" as const, deliveredAt: "2027-01-14T11:00:00Z" };

export const makeReturn = (over: Partial<ReturnRequest> = {}): ReturnRequest => ({
  id: "r1", number: "CD-2027-00001", kind: "exchange", status: "requested", typedOrder: "MK-2026-000001", emailMatches: false, customerName: "Ana Pérez", customerEmail: "ana@example.com",
  reason: "small", details: null, method: "label", labelCost: 0, inspection: null, inspectionNote: null, refundAmount: null, stripeRefundId: null, carrier: null, trackingNumber: null,
  trackingUrl: null, adminNote: null, receiptSentAt: null, receivedAt: null, completedAt: null, createdAt: "2027-01-15T10:00:00Z", order: null,
  items: [{ id: "ri", orderItemId: "oi-1", quantity: 1, newVariantId: "v-l", newSize: "L", reserved: true, restocked: false, name: "Casco", brand: "Marca", variantName: null, size: "M", imageUrl: null, unitPrice: 100 }],
  ...over,
});

describe("plazo de cambio y devolución", () => {
  it("cuenta 30 días desde la entrega y 14 para desistir", () => {
    const w = returnWindow(makeOrder(delivered), new Date("2027-02-13T20:00:00Z"));
    expect(w).toMatchObject({ received: "2027-01-14", until: "2027-02-13", withdrawUntil: "2027-01-28", open: true, legal: false, beforeShipping: false });
    expect(returnWindow(makeOrder(delivered), new Date("2027-02-14T08:00:00Z")).open).toBe(false);
  });

  it("sin entrega confirmada cuenta tres días de viaje; sin enviar no hay límite", () => {
    expect(returnWindow(makeOrder(shipped), NOW).received).toBe("2027-01-15");
    expect(returnWindow(makeOrder(), NOW)).toMatchObject({ beforeShipping: true, until: null, open: true });
  });

  it("un pedido devuelto o cancelado no se puede cambiar", () => {
    expect(returnWindow(makeOrder({ status: "refunded", paymentStatus: "refunded" }), NOW).open).toBe(false);
  });
});

describe("dinero que se devuelve", () => {
  const order = makeOrder({ items: [makeItem({ id: "a", unitPrice: 60, quantity: 2, subtotal: 120 }), makeItem({ id: "b", unitPrice: 30, subtotal: 30 })], subtotal: 150, shippingAmount: 4.95, total: 154.95 });
  const all = [{ orderItemId: "a", quantity: 2 }, { orderItemId: "b", quantity: 1 }];
  const base = { kind: "refund" as const, reason: "unexpected" as const, labelCost: 5.95, withinLegalPeriod: true, beforeShipping: false };

  it("pedido entero dentro de 14 días: también el envío, menos la etiqueta", () => {
    expect(refundBreakdown(order, { ...base, items: all })).toEqual({ items: 150, shipping: 4.95, label: 5.95, total: 149 });
  });

  it("una parte, o el pedido entero pasados los 14 días, sin envío", () => {
    expect(refundBreakdown(order, { ...base, items: [{ orderItemId: "a", quantity: 1 }] }).total).toBe(54.05);
    expect(refundBreakdown(order, { ...base, items: all, withinLegalPeriod: false }).shipping).toBe(0);
  });

  it("si es culpa nuestra se devuelve el envío aunque hayan pasado los 14 días", () => {
    expect(refundBreakdown(order, { ...base, reason: "damaged", labelCost: 0, items: all, withinLegalPeriod: false }).total).toBe(154.95);
  });

  it("reparte el descuento y nunca devuelve más de lo que queda por devolver", () => {
    const discounted = { ...order, discountAmount: 15, total: 139.95 };
    expect(refundBreakdown(discounted, { ...base, labelCost: 0, items: [{ orderItemId: "a", quantity: 1 }] }).total).toBe(54);
    expect(refundBreakdown({ ...order, amountRefunded: 150 }, { ...base, items: all }).total).toBe(4.95);
  });

  it("la etiqueta: gratis en el primer cambio y en los fallos nuestros", () => {
    expect(labelCostFor({ kind: "exchange", reason: "small", method: "label" }, false)).toBe(0);
    expect(labelCostFor({ kind: "exchange", reason: "small", method: "label" }, true)).toBe(5.95);
    expect(labelCostFor({ kind: "refund", reason: "defective", method: "label" }, false)).toBe(0);
    expect(labelCostFor({ kind: "refund", reason: "unexpected", method: "store" }, false)).toBe(0);
  });
});

describe("artículos que se pueden cambiar", () => {
  const order = makeOrder({ items: [makeItem({ productId: "p", variantId: "v-m", quantity: 2 })] });
  const v = (id: string, size: string, stock: number, color = "Negro") => ({ id, sku: id, color, size, stock, price: null });
  const catalog = [{ id: "p", name: "Casco", brand: "Marca", sku: null, price: 100, stock: 0, active: true, images: [], leadDays: null, variants: [v("v-xl", "XL", 1), v("v-m", "M", 3), v("v-s", "S", 2), v("v-l", "L", 0), v("v-b", "S", 5, "Blanco")] }];

  it("solo otras tallas del mismo color con stock, en orden", () => {
    expect(returnableItems(order, [], catalog as never)[0].sizes.map((s) => s.size)).toEqual(["S", "XL"]);
  });

  it("descuenta lo que ya está en otra solicitud, pero no un desistimiento con otro email", () => {
    expect(returnableUnits(order, [makeReturn()])).toEqual({ "oi-1": 1 });
    expect(returnableUnits(order, [makeReturn({ status: "rejected" })])).toEqual({ "oi-1": 2 });
    expect(returnableUnits(order, [makeReturn({ kind: "withdrawal" })])).toEqual({ "oi-1": 2 });
    expect(returnableUnits(order, [makeReturn({ kind: "withdrawal", emailMatches: true })])).toEqual({ "oi-1": 1 });
  });
});

describe("Mi pedido", () => {
  const promised = { promisedFrom: "2027-01-14", promisedTo: "2027-01-15" };

  it("recién pagado: día prometido y se puede corregir la dirección", () => {
    const v = orderView(makeOrder(promised), [], [], new Date("2027-01-11T10:00:00Z"));
    expect(v.title).toBe("Llega el jueves 14 o el viernes 15");
    expect(v.steps.map((s) => s.state)).toEqual(["done", "now", "todo", "todo"]);
    expect(v).toMatchObject({ canChangeAddress: true, canReturn: true, canReview: false });
  });

  it("en camino: cuenta desde el día en que salió y enseña el transportista", () => {
    const v = orderView(makeOrder({ ...promised, ...shipped }), [], [], NOW);
    expect(v.title).toMatch(/^Llega /);
    expect(v.steps.map((s) => s.state)).toEqual(["done", "done", "now", "todo"]);
    expect(v.steps[2].text).toBe("Mar 12, 17:30");
    expect(v.movements.map((m) => m.title)).toEqual(["Ha salido de la tienda de Ávila", "Preparado y embalado", "Pago recibido"]);
    expect(v.canChangeAddress).toBe(false);
  });

  it("si se retrasa lo dice, no sigue prometiendo un día pasado", () => {
    const v = orderView(makeOrder(promised), [], [], new Date("2027-01-18T10:00:00Z"));
    expect(v.title).toBe("Estamos preparando tu pedido");
    expect(v.tone).toBe("warn");
  });

  it("recogida: listo, con el día hasta el que se guarda", () => {
    const v = orderView(makeOrder({ deliveryMethod: "pickup", shippingAddress: null, fulfillmentStatus: "ready_for_pickup", packedAt: shipped.packedAt, shippedAt: shipped.shippedAt }), [], [], NOW);
    expect(v.title).toBe("Ya puedes recogerlo en Ávila");
    expect(v.holdUntil).toBe("2027-01-22");
    expect(v.note).toContain("22 de enero");
  });

  it("entregado: pide la opinión salvo con un cambio a medias, pero siempre deja darla", () => {
    expect(orderView(makeOrder(delivered), [], [], new Date("2027-01-20T10:00:00Z")).askReview).toBe(true);
    const v = orderView(makeOrder(delivered), [], [makeReturn()], new Date("2027-01-20T10:00:00Z"));
    expect(v).toMatchObject({ askReview: false, canReview: true });
    expect(v.canReturn).toBe(false);
    expect(v.movements[0].title).toBe("Has pedido un cambio de talla");
    const refunded = makeOrder({ ...delivered, status: "refunded", paymentStatus: "refunded" });
    expect(orderView(refunded, [], [], new Date("2027-02-20T10:00:00Z"))).toMatchObject({ askReview: false, canReview: true });
  });

  it("no enseña al cliente un desistimiento hecho por otra persona", () => {
    const v = orderView(makeOrder(delivered), [], [makeReturn({ kind: "withdrawal" })], new Date("2027-01-20T10:00:00Z"));
    expect(v.movements.some((m) => m.title.includes("desistido"))).toBe(false);
  });

  it("pendiente y cancelado", () => {
    expect(orderView(makeOrder({ status: "pending", paymentStatus: "pending", paidAt: null }), [], [], NOW).title).toBe("Estamos confirmando tu pago");
    expect(orderView(makeOrder({ status: "cancelled", paymentStatus: "failed", paidAt: null }), [], [], NOW).note).toBe("No te hemos cobrado nada.");
  });
});

describe("emails", () => {
  const links: EmailLinks = { siteUrl: "https://www.motokass.com", order: (id, page) => `https://www.motokass.com/mi-pedido?pedido=${id}&clave=abc${page ? `&ir=${page}` : ""}` };

  it("confirmación: fecha, enlace firmado, contrato y sin HTML del cliente", () => {
    const e = renderCustomerOrderEmail(makeOrder({ customerName: "<b>Ana</b> Pérez", promisedFrom: "2027-01-14", promisedTo: "2027-01-15" }), links, { contract: true, invoice: true });
    expect(e.html).toContain("mi-pedido?pedido=o1&amp;clave=abc");
    expect(e.html).toContain("entre el jueves 14 y el viernes 15 de enero");
    expect(e.html).toContain("Guarda este email: es tu contrato.");
    expect(e.html).toContain("Desistir del contrato aquí");
    expect(e.html).not.toContain("<b>Ana</b>");
  });

  it("no promete adjuntos que no van", () => {
    expect(renderCustomerOrderEmail(makeOrder(), links).html).not.toContain("Te adjuntamos");
  });

  it("va de camino con el día en el asunto; un pedido sin salir no avisa", () => {
    const e = renderFulfillmentEmail(makeOrder({ ...shipped, trackingNumber: "PQ1", trackingUrl: "https://seguimiento.test/PQ1" }), links)!;
    expect(e.subject).toMatch(/^Tu pedido va de camino: llega el/);
    expect(e.html).toContain('href="https://seguimiento.test/PQ1"');
    expect(renderFulfillmentEmail(makeOrder(), links)).toBeNull();
  });

  it("opinión: cada estrella abre el formulario con la nota puesta", () => {
    const e = renderReviewEmail(makeOrder(delivered), links);
    expect(e.html).toContain("ir=opinion&amp;nota=4");
    expect(e.html).toContain("30 días");
  });

  it("justificante: contenido, fecha y hora con segundos, y aviso a la tienda si el email no cuadra", () => {
    const w = { number: "CD-2027-00002", at: "2027-01-16T17:24:07Z", name: "Laura", orderNumber: "MK-2027-000042", email: "laura@example.com", details: null };
    expect(exactTime(w.at)).toMatch(/16 de enero de 2027.*18:24:07/);
    const e = renderWithdrawalReceipt(w);
    for (const text of ["CD-2027-00002", "MK-2027-000042", "Todo el pedido", "18:24:07", "sábado 30 de enero"]) expect(e.html).toContain(text);
    expect(renderWithdrawalForStore(w, { orderFound: true, emailMatches: false, saved: true }).subject).toContain("[REVISAR]");
    expect(renderWithdrawalForStore(w, { orderFound: true, emailMatches: true, saved: true }).subject).not.toContain("[REVISAR]");
  });

  it("cambio: pasos según cómo se devuelve y avisos de cada paso", () => {
    expect(renderReturnReceived(makeReturn(), links).html).toContain("Recibes talla L");
    expect(returnInstructions({ kind: "refund", method: "before_shipping", number: "x" })[0]).toContain("Paramos el envío");
    expect(renderReturnUpdate(makeReturn({ kind: "refund", status: "completed", refundAmount: 94.05, labelCost: 5.95 }), links)!.html).toContain("Hemos descontado");
    expect(renderReturnUpdate(makeReturn({ status: "received" }), links)).toBeNull();
  });
});

describe("contrato en PDF", () => {
  it("resumen, condiciones y modelo de desistimiento", async () => {
    const pdf = await PDFDocument.load(await contractPdf(makeOrder({ termsVersion: "2026-12-28" })));
    expect(pdf.getTitle()).toContain("MK-2026-000001");
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(3);
  });

  it("aguanta nombres con caracteres que la fuente no tiene", async () => {
    expect(pdfSafe("Łukasz → 25 € «ñ» 🏍")).toBe("?ukasz › 25 € «ñ» ?");
    await expect(contractPdf(makeOrder({ customerName: "Łukasz Żółć 🏍", items: [makeItem({ name: "Casco ".repeat(40) })] }))).resolves.toBeInstanceOf(Uint8Array);
  });

  it("las condiciones cumplen lo que ofrece la tienda", () => {
    const text = JSON.stringify(termsDocument());
    expect(text).toContain(`${STORE_CONFIG.returns!.days} días naturales`);
    expect(text).toContain("3 años");
    expect(text).toContain("/desistir");
    expect(text).not.toMatch(/juzgados de Ávila/);
  });

  it("negritas y enlaces de los textos", () => {
    expect(parseInline("Hola **tú**, [pulsa](/x) ya")).toEqual([{ text: "Hola " }, { text: "tú", bold: true }, { text: ", " }, { text: "pulsa", href: "/x" }, { text: " ya" }]);
  });
});

describe("medición de la compra desde el servidor", () => {
  const env = { PUBLIC_GA4_ID: "G-ABC1234", GA4_API_SECRET: "s" };

  it("solo con permiso (id guardado) y con la clave configurada", async () => {
    const send = vi.fn();
    await measurePurchase(makeOrder(), env, send);
    await measurePurchase(makeOrder({ analyticsClientId: "1.2" }), { PUBLIC_GA4_ID: "G-ABC1234" }, send);
    expect(send).not.toHaveBeenCalled();
  });

  it("manda importe, artículos y sesión, sin datos personales", async () => {
    const send = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    await measurePurchase(makeOrder({ analyticsClientId: "11.22|33" }), env, send as never);
    const body = String(send.mock.calls[0][1].body);
    expect(JSON.parse(body)).toMatchObject({ client_id: "11.22", events: [{ name: "purchase", params: { transaction_id: "MK-2026-000001", value: 104.95, currency: "EUR", session_id: "33" } }] });
    expect(body).not.toMatch(/ana@|Pérez|600000000/);
  });
});

describe("orden de tallas", () => {
  it("letras, números y mezclas", () => {
    expect(["XXL", "M", "S", "3XL", "XS", "L", "XL"].sort(compareSizes)).toEqual(["XS", "S", "M", "L", "XL", "XXL", "3XL"]);
    expect(["46", "9", "44,5", "44", "10"].sort(compareSizes)).toEqual(["9", "10", "44", "44,5", "46"]);
    expect(["L/XL", "S/M", "Única"].sort(compareSizes)).toEqual(["S/M", "L/XL", "Única"]);
  });
});

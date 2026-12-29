// @vitest-environment node
/** Los botones del panel contra PostgreSQL real (PGlite), con el correo y Stripe simulados. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { getProductForm, saveProduct } from "../../src/lib/admin/products";
import { emptyForm, newVariant, type ProductForm } from "../../src/lib/catalog/product-form";
import { issuePendingInvoices, orderAction, returnAction, type AdminDeps } from "../../src/lib/commerce/admin-actions";
import { createAftersalesRepo, type AftersalesRepo } from "../../src/lib/commerce/aftersales-repo";
import type { EmailMessage } from "../../src/lib/commerce/order-emails";
import { createOrdersRepo, type NewOrderInput, type OrdersRepo, type RpcCaller } from "../../src/lib/commerce/orders-repo";
import { requestReturn } from "../../src/lib/commerce/returns-service";
import { STORE_CONFIG } from "../../src/lib/commerce/store-config";
import type { PaymentGateway } from "../../src/lib/commerce/stripe-checkout";
import { createTestDb, pgliteRpc, seedProduct } from "./pglite";

const config = { ...STORE_CONFIG, invoices: { ...STORE_CONFIG.invoices, vatRegime: "general" as const } };
const links = { siteUrl: "https://web.test", order: (id: string, page?: string) => `https://web.test/mi-pedido?pedido=${id}&ir=${page ?? ""}` };
let db: PGlite, rpc: RpcCaller, orders: OrdersRepo, aftersales: AftersalesRepo;
let sent: EmailMessage[], mailDown: boolean, stripeDown: boolean;
let refunds: Map<string, { pi: string; amount: number }>;
let deps: AdminDeps;
let seq = 0;

beforeEach(async () => {
  db = await createTestDb();
  rpc = pgliteRpc(db);
  orders = createOrdersRepo(rpc);
  aftersales = createAftersalesRepo(rpc);
  sent = [];
  mailDown = stripeDown = false;
  refunds = new Map();
  const gateway = {
    // Como Stripe: la misma clave nunca devuelve dos veces
    refund: async (pi: string, amount: number, key: string) => {
      if (stripeDown) throw Object.assign(new Error("sin saldo"), { code: "balance_insufficient" });
      const before = refunds.get(key);
      if (before && before.amount !== amount) throw new Error("Keys for idempotent requests can only be used with the same parameters");
      refunds.set(key, { pi, amount });
      return { id: `re_${key}`, refundedCents: [...refunds.values()].filter((r) => r.pi === pi).reduce((s, r) => s + r.amount, 0) };
    },
  } as unknown as PaymentGateway;
  deps = {
    orders, aftersales, rpc, gateway, config, legalName: "Titular de prueba", storeEmail: "tienda@test.es", links, wait: async () => undefined,
    send: async (m) => { if (mailDown) throw new Error("resend caído"); sent.push(m); },
  };
  vi.spyOn(console, "error").mockImplementation(() => undefined);
}, 60_000);

const form = (accion: string, fields: Record<string, string | File> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ accion, ...fields })) f.set(k, v);
  return f;
};

async function paid({ pickup = false, delivered = false, quantity = 1 } = {}) {
  const n = ++seq;
  const { productId, variantIds } = await seedProduct(db, { slug: `p${n}`, price: 80, variants: [{ sku: `M${n}`, size: "M", stock: 5 }, { sku: `L${n}`, size: "L", stock: 2 }] });
  const input: NewOrderInput = {
    idempotencyKey: `panel-${String(n).padStart(12, "0")}`, accessTokenHash: "c".repeat(64), customerEmail: "ana@example.com", customerName: "Ana Pérez", customerPhone: "600111222",
    deliveryMethod: pickup ? "pickup" : "shipping", shippingAddress: pickup ? null : { line1: "Calle Mayor 1", city: "Ávila", postalCode: "05001", province: "Ávila", country: "ES" },
    notes: null, currency: "eur", shippingAmount: pickup ? 0 : 4.95, discountAmount: 0, taxRate: 0.21, pricesIncludeTax: true, reservationMinutes: 30, analyticsClientId: null,
  };
  const o = await orders.createOrder(input, [{ productId, variantId: variantIds[`M${n}`], quantity, expectedUnitPrice: 80 }]);
  await orders.attachSession(o.orderId, `cs_${n}`, "https://checkout.stripe.com/x");
  await orders.confirmPayment({ orderId: o.orderId, sessionId: `cs_${n}`, paymentIntentId: `pi_${n}`, amountTotalCents: Math.round(o.total * 100), currency: "eur" });
  if (delivered) {
    await orders.updateFulfillment(o.orderId, { status: "shipped" });
    await orders.updateFulfillment(o.orderId, { status: "delivered" });
  }
  const id = o.orderId;
  return { id, get: async () => (await orders.getOrder(id))!, act: (accion: string, f = {}) => orderAction(id, form(accion, f), deps), M: variantIds[`M${n}`], L: variantIds[`L${n}`], productId };
}
const stock = async (id: string) => (await db.query<{ stock: number }>("SELECT stock FROM equipment_variants WHERE id = $1", [id])).rows[0].stock;
const events = async (id: string) => (await orders.getEvents(id)).map((e) => e.type);

describe("preparar y enviar", () => {
  it("comprobar, embalar, enviar y entregar, con un solo aviso", async () => {
    const o = await paid();
    expect(await o.act("enviar", { transportista: "Correos" })).toMatchObject({ ok: false, text: expect.stringContaining("Comprueba antes") });
    expect(await o.act("comprobado")).toMatchObject({ ok: true });
    expect(await o.act("embalado", { caja: "maleta" })).toMatchObject({ ok: false });
    expect(await o.act("embalado", { caja: "caja-m" })).toEqual({ ok: true, text: "Embalado en caja M." });
    expect(await o.act("enviar")).toMatchObject({ ok: false, text: expect.stringContaining("transportista") });
    expect(await o.act("enviar", { transportista: "Correos", seguimiento: "123", enlace: "https://correos.test/123" })).toMatchObject({ ok: true, text: "Pedido enviado. Hemos avisado a Ana por email." });
    expect(sent.map((m) => m.to)).toEqual(["ana@example.com"]);
    expect(await o.act("entregado")).toMatchObject({ ok: true });
    expect(await o.get()).toMatchObject({ fulfillmentStatus: "delivered", carrier: "Correos", trackingNumber: "123", packageType: "caja-m" });
    expect(await o.act("comprobado")).toMatchObject({ ok: false });
  });

  it("si el correo falla, el envío queda guardado y se puede volver a avisar", async () => {
    const o = await paid();
    await o.act("comprobado");
    mailDown = true;
    expect(await o.act("enviar", { transportista: "Correos" })).toMatchObject({ ok: false, text: expect.stringContaining("Volver a mandar el email") });
    expect((await o.get()).fulfillmentStatus).toBe("shipped");
    mailDown = false;
    expect(await o.act("reenviar")).toMatchObject({ ok: true });
    expect(sent).toHaveLength(1);
  });

  it("corregir el seguimiento no avisa otra vez salvo que se pida", async () => {
    const o = await paid();
    await o.act("comprobado");
    await o.act("enviar", { transportista: "Correos", seguimiento: "1" });
    expect(await o.act("enviar", { transportista: "Correos", seguimiento: "2" })).toEqual({ ok: true, text: "Datos de envío guardados." });
    expect(sent).toHaveLength(1);
    await o.act("enviar", { transportista: "Correos", seguimiento: "3", avisar: "on" });
    expect(sent).toHaveLength(2);
    expect(await o.act("enviar", { transportista: "Correos", seguimiento: "3", enlace: "http://sin-cifrar.test" })).toMatchObject({ ok: false });
  });

  it("la dirección se puede corregir hasta que sale, aunque ya esté embalado", async () => {
    const o = await paid();
    await o.act("comprobado");
    await o.act("embalado", { caja: "caja-m" });
    const address = { line1: "Calle Nueva 2", city: "Madrid", postalCode: "28045", province: "Madrid", phone: "600333444" };
    expect(await o.act("direccion", { ...address, postalCode: "9" })).toMatchObject({ ok: false });
    expect(await o.act("direccion", address)).toMatchObject({ ok: true });
    expect(await o.get()).toMatchObject({ customerPhone: "600333444", shippingAddress: { line1: "Calle Nueva 2", postalCode: "28045" } });
    await o.act("enviar", { transportista: "Correos" });
    expect(await o.act("direccion", address)).toMatchObject({ ok: false, text: expect.stringContaining("ha salido") });
  });

  it("un cambio de talla pedido antes de salir se cierra al enviar", async () => {
    const o = await paid();
    const order = await o.get();
    const r = await requestReturn(order, { kind: "exchange", reason: "small", method: "label", details: null, items: [{ orderItemId: order.items[0].id, quantity: 1, newVariantId: o.L }] }, deps);
    expect(r.ok).toBe(true);
    expect([await stock(o.M), await stock(o.L)]).toEqual([4, 1]);
    await o.act("comprobado");
    await o.act("enviar", { transportista: "Correos" });
    expect([await stock(o.M), await stock(o.L)]).toEqual([5, 1]);
    expect((await aftersales.listByOrder(o.id))[0].status).toBe("completed");
    expect((await o.get()).requiresAttention).toBe(false);
  });
});

describe("devolver dinero", () => {
  it("todo antes de salir: anula el pedido, repone y manda la rectificativa", async () => {
    const o = await paid({ quantity: 2 });
    await o.act("factura");
    expect(await stock(o.M)).toBe(3);
    expect(await o.act("reembolsar", { importe: "164,95", devuelto: "0", reponer: "on", motivo: "Sin stock" })).toMatchObject({ ok: true, text: expect.stringContaining("vuelven a estar a la venta") });
    expect(await o.get()).toMatchObject({ status: "refunded", amountRefunded: 164.95 });
    expect(await stock(o.M)).toBe(5);
    expect(sent.at(-1)).toMatchObject({ to: "ana@example.com", attachments: [{ filename: expect.stringMatching(/^factura-R\d{4}-00001\.pdf$/) }] });
    expect(await events(o.id)).toContain("restocked");
  });

  it("un doble clic no devuelve dos veces ni repone dos veces", async () => {
    const o = await paid();
    const again = { importe: "84,95", devuelto: "0", reponer: "on" };
    const results = [await o.act("reembolsar", again), await o.act("reembolsar", again)];
    expect(results.map((r) => r.ok)).toEqual([true, false]);
    expect(refunds.size).toBe(1);
    expect(await stock(o.M)).toBe(5);
  });

  it("con la página abierta de antes pide repasar el importe", async () => {
    const o = await paid();
    expect(await o.act("reembolsar", { importe: "10", devuelto: "0" })).toMatchObject({ ok: true });
    expect(await o.act("reembolsar", { importe: "10", devuelto: "0" })).toMatchObject({ ok: false, text: expect.stringContaining("Repasa el importe") });
    expect(await o.act("reembolsar", { importe: "10", devuelto: "1000" })).toMatchObject({ ok: true });
    expect(await o.act("reembolsar", { importe: "80", devuelto: "2000" })).toMatchObject({ ok: false, text: expect.stringContaining("64,95") });
    expect(await o.get()).toMatchObject({ amountRefunded: 20, status: "paid", paymentStatus: "partially_refunded" });
  });

  it("si Stripe dice que no, no cambia nada", async () => {
    const o = await paid();
    stripeDown = true;
    expect(await o.act("reembolsar", { importe: "10", devuelto: "0" })).toMatchObject({ ok: false, text: expect.stringContaining("No se ha cambiado nada") });
    expect((await o.get()).amountRefunded).toBe(0);
    expect(sent).toEqual([]);
  });

  it("si se cortó después de cobrar Stripe, repetir lo termina sin devolver más", async () => {
    const o = await paid();
    const record = vi.spyOn(orders, "recordRefund").mockRejectedValueOnce(new Error("base de datos caída"));
    await expect(o.act("reembolsar", { importe: "10", devuelto: "0" })).rejects.toThrow();
    expect(await o.act("reembolsar", { importe: "10", devuelto: "0" })).toMatchObject({ ok: true });
    record.mockRestore();
    expect([...refunds.values()].map((r) => r.amount)).toEqual([1000]);
    expect((await o.get()).amountRefunded).toBe(10);
  });

  it("si el cliente ya lo ha pedido, se devuelve desde su solicitud", async () => {
    const o = await paid();
    const order = await o.get();
    await requestReturn(order, { kind: "refund", reason: "unexpected", method: "label", details: null, items: [{ orderItemId: order.items[0].id, quantity: 1, newVariantId: null }] }, deps);
    expect(await o.act("reembolsar", { importe: "84,95", devuelto: "0" })).toMatchObject({ ok: false, text: expect.stringContaining("desde ahí") });
    expect(await o.act("enviar", { transportista: "Correos" })).toMatchObject({ ok: false, text: expect.stringContaining("No lo mandes") });
    const [r] = await aftersales.listByOrder(o.id);
    expect(await returnAction(r.id, form("devolver", { importe: "84,95", devuelto: "0", reponer: "on" }), deps)).toMatchObject({ ok: true });
    expect(await o.get()).toMatchObject({ status: "refunded", requiresAttention: false });
    expect(await stock(o.M)).toBe(5);
  });
});

describe("facturas", () => {
  const fiscal = { completa: "on", name: "Taller Ana SL", taxId: "B58378431", line1: "Calle Mayor 1", city: "Ávila", postalCode: "05001", province: "Ávila" };

  it("ticket primero y completa si la piden, con el NIF comprobado", async () => {
    const o = await paid();
    expect(await o.act("factura", { enviar: "on" })).toMatchObject({ ok: true, text: expect.stringMatching(/T\d{4}-00001/) });
    expect(await o.act("factura", { ...fiscal, taxId: "B58378432" })).toMatchObject({ ok: false });
    expect(await o.act("factura", { ...fiscal, enviar: "on" })).toMatchObject({ ok: true, text: expect.stringMatching(/F\d{4}-00001/) });
    expect((await aftersales.listInvoices(o.id)).map((i) => i.kind).sort()).toEqual(["full", "simplified"]);
    expect(sent).toHaveLength(2);
  });

  it("sin titular o sin régimen de IVA no se emite ninguna", async () => {
    const o = await paid();
    expect(await orderAction(o.id, form("factura"), { ...deps, legalName: null })).toMatchObject({ ok: false });
    expect(await orderAction(o.id, form("factura"), { ...deps, config: STORE_CONFIG })).toMatchObject({ ok: false });
    expect(await aftersales.listInvoices(o.id)).toEqual([]);
  });

  it("emite de una vez las que faltan, por orden y sin repetir", async () => {
    const list = [await paid(), await paid(), await paid()];
    expect(await issuePendingInvoices(deps, 2)).toEqual({ ok: true, text: "2 facturas emitidas. Quedan 1." });
    expect(await issuePendingInvoices(deps)).toEqual({ ok: true, text: "1 factura emitida." });
    expect(await issuePendingInvoices(deps)).toEqual({ ok: true, text: "0 facturas emitidas." });
    const numbers = await Promise.all(list.map(async (o) => (await aftersales.listInvoices(o.id))[0].number.slice(-5)));
    expect(numbers).toEqual(["00001", "00002", "00003"]);
  });
});

describe("cambios y devoluciones", () => {
  async function withReturn(kind: "exchange" | "refund" = "exchange") {
    const o = await paid({ delivered: true });
    const order = await o.get();
    const r = await requestReturn(order, { kind, reason: "small", method: "label", details: null, items: [{ orderItemId: order.items[0].id, quantity: 1, newVariantId: kind === "exchange" ? o.L : null }] }, deps);
    if (!r.ok) throw new Error(r.error);
    sent.length = 0;
    return { ...o, id: r.data.id, order: o.id, act: (accion: string, f = {}) => returnAction(r.data.id, form(accion, f), deps) };
  }

  it("cambio de talla de principio a fin", async () => {
    const r = await withReturn();
    expect(await r.act("etiqueta")).toMatchObject({ ok: false });
    expect(await r.act("etiqueta", { etiqueta: new File(["hola"], "a.pdf") })).toMatchObject({ ok: false, text: "La etiqueta tiene que ser un PDF." });
    expect(await r.act("etiqueta", { etiqueta: new File(["%PDF-1.4"], "a.pdf") })).toMatchObject({ ok: true });
    expect(sent[0].attachments?.[0].filename).toMatch(/^etiqueta-CD-/);
    expect(await r.act("recibido")).toMatchObject({ ok: false });
    await r.act("recibido", { estado: "ok", reponer: "on" });
    expect([await stock(r.M), await stock(r.L)]).toEqual([5, 1]);
    expect(await r.act("cerrar", { transportista: "Correos" })).toMatchObject({ ok: true, text: "Cambio terminado. Hemos avisado a Ana." });
    expect([await stock(r.M), await stock(r.L)]).toEqual([5, 1]);
    expect(await r.act("anular")).toMatchObject({ ok: false, text: expect.stringContaining("ya ha cambiado") });
  });

  it("devolver el dinero una vez, aunque se repita", async () => {
    const r = await withReturn("refund");
    await r.act("recibido", { estado: "used" });
    expect(await stock(r.M)).toBe(4); // usado: no vuelve a la venta
    expect(await r.act("devolver", { importe: "70", devuelto: "0" })).toMatchObject({ ok: true });
    expect(await r.act("devolver", { importe: "70", devuelto: "7000" })).toMatchObject({ ok: false });
    expect(refunds.size).toBe(1);
    expect((await orders.getOrder(r.order))!.amountRefunded).toBe(70);
  });

  it("no aceptarlo exige una explicación y suelta la talla apartada", async () => {
    const r = await withReturn();
    expect(await r.act("rechazar")).toMatchObject({ ok: false, text: expect.stringContaining("Explica") });
    expect(await r.act("rechazar", { nota: "Está usado en barro." })).toMatchObject({ ok: true });
    expect(await stock(r.L)).toBe(2);
    expect(sent[0].html).toContain("Está usado en barro.");
  });
});

describe("fichas de producto", () => {
  const draft = (over: Partial<ProductForm> = {}) => emptyForm({ name: "Casco Aero", brand: "Marca", category: "cascos", price: "249,90", variants: [{ ...newVariant("M"), inStore: "3" }, { ...newVariant("L"), inStore: "1" }], ...over });
  const full = (over: Partial<ProductForm> = {}) => draft({
    images: ["1", "2", "3", "4"], homologation: "ECE 22.06", description: "Casco ligero para enduro. Ventila mucho y pesa poco. No es para carretera: hace ruido a partir de 90.",
    manufacturerName: "Fábrica", manufacturerAddress: "Calle 1", manufacturerContact: "hola@fabrica.test", weightKg: "1,8", length: "40", width: "30", height: "30", ...over,
  });
  const save = async (f: ProductForm, active = false) => {
    const r = await saveProduct(rpc, f, active);
    if (!r.ok) throw new Error(r.message);
    return r.form;
  };

  it("se guarda, se vuelve a leer igual y la dirección se queda fija al publicarla", async () => {
    const a = await save(full({ cost: "120,50", sizeGuideId: "", uses: ["enduro"], supplierLeadDays: "7" }), true);
    expect(a).toMatchObject({ slug: "marca-casco-aero", active: true, price: "249,90", cost: "120,50", supplierLeadDays: "7", weightKg: "1,8", variants: [{ size: "M", inStore: "3", before: 3 }, { size: "L", inStore: "1" }] });
    const b = await save({ ...a, name: "Casco Aero Pro" }, false);
    expect(b).toMatchObject({ slug: "marca-casco-aero", active: false, wasPublished: true, name: "Casco Aero Pro" });
    expect((await save(full())).slug).toBe("marca-casco-aero-2");
  });

  it("lo que se vende mientras se edita no se pierde al guardar", async () => {
    const open = await save(draft());
    await rpc("admin_adjust_stock", { p_product_id: open.id, p_variant_id: open.variants[0].id, p_delta: -1, p_reason: "venta_tienda", p_note: null });
    // En la ficha abierta ponía 3 y se han sumado 2 que acaban de llegar
    const after = await save({ ...open, variants: open.variants.map((v, i) => (i ? v : { ...v, inStore: "5" })) });
    expect(after.variants[0]).toMatchObject({ inStore: "4", before: 4 });
  });

  it("no deja quitar una talla vendida que aún no ha salido", async () => {
    const o = await paid();
    const f = (await getProductForm(rpc, o.productId))!;
    expect(f.variants.map((v) => [v.size, v.inStore, v.reserved])).toEqual([["M", "5", 1], ["L", "2", 0]]);
    expect(await saveProduct(rpc, { ...f, variants: f.variants.slice(1) }, false)).toMatchObject({ ok: false, errors: { variants: expect.stringContaining("la talla M") } });
  });

  it("un precio anterior por encima del más bajo de 30 días no se guarda", async () => {
    const a = await save(full(), true);
    // Un precio corregido a los pocos minutos no cuenta: este lleva dos días
    await db.exec("UPDATE equipment_price_history SET valid_from = NOW() - INTERVAL '2 days'");
    const b = await save({ ...a, price: "199,90" }, true);
    expect(b.referencePrice).toBe(249.9);
    // Saltándose el editor: la base de datos también lo comprueba
    expect(await saveProduct(rpc, { ...b, referencePrice: null, priorConfirmed: true, compareAt: "300" }, true)).toMatchObject({ ok: false, errors: { compareAt: expect.stringContaining("249,90") } });
    expect(await save({ ...b, compareAt: "249,90" }, true)).toMatchObject({ compareAt: "249,90" });
  });
});

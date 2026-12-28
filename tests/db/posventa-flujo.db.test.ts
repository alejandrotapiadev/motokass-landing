// @vitest-environment node
/** Servicios de posventa y tareas diarias contra PostgreSQL real (PGlite), con el correo y Stripe simulados. */
import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { afterPayment, afterRefund } from "../../src/lib/commerce/after-payment";
import { createAftersalesRepo, type AftersalesRepo } from "../../src/lib/commerce/aftersales-repo";
import { askForReviews, reconcile, retryWithdrawalReceipts, runTasks, sendStockAlerts, warnOverduePickups, type TaskDeps } from "../../src/lib/commerce/daily-tasks";
import type { EmailMessage } from "../../src/lib/commerce/order-emails";
import { createOrdersRepo, DbError, type NewOrderInput, type OrdersRepo, type RpcCaller } from "../../src/lib/commerce/orders-repo";
import { requestReturn } from "../../src/lib/commerce/returns-service";
import { STORE_CONFIG } from "../../src/lib/commerce/store-config";
import { registerWithdrawal, withdrawalSchema } from "../../src/lib/commerce/withdrawal-service";
import { createTestDb, pgliteRpc, seedProduct } from "./pglite";

const config = { ...STORE_CONFIG, invoices: { ...STORE_CONFIG.invoices, vatRegime: "general" as const } };
const links = { siteUrl: "https://web.test", order: (id: string, page?: string) => `https://web.test/mi-pedido?pedido=${id}&ir=${page ?? ""}` };
let db: PGlite;
let rpc: RpcCaller;
let orders: OrdersRepo;
let aftersales: AftersalesRepo;
let sent: EmailMessage[];
let failFor: string | null;
let seq = 0;

const send = async (m: EmailMessage) => {
  if (failFor && m.to === failFor) throw new Error("resend caído");
  sent.push(m);
};
const base = () => ({ orders, aftersales, send, storeEmail: "tienda@test.es", links });
const tasks = (): TaskDeps => ({ ...base(), rpc, wait: async () => undefined });

beforeEach(async () => {
  db = await createTestDb();
  rpc = pgliteRpc(db);
  orders = createOrdersRepo(rpc);
  aftersales = createAftersalesRepo(rpc);
  sent = [];
  failFor = null;
}, 60_000);

const newOrder = (n: number, over: Partial<NewOrderInput> = {}): NewOrderInput => ({
  idempotencyKey: `flujo-${String(n).padStart(12, "0")}`, accessTokenHash: "c".repeat(64), customerEmail: "ana@example.com", customerName: "Ana Pérez", customerPhone: "600111222",
  deliveryMethod: "shipping", shippingAddress: { line1: "Calle Mayor 1", city: "Ávila", postalCode: "05001", province: "Ávila", country: "ES" },
  notes: null, currency: "eur", shippingAmount: 4.95, discountAmount: 0, taxRate: 0.21, pricesIncludeTax: true, reservationMinutes: 30, analyticsClientId: "1.2", ...over,
});

async function paid(over: { pickup?: boolean; delivered?: number } = {}) {
  const n = ++seq;
  const { productId, variantIds } = await seedProduct(db, { slug: `p${n}`, price: 80, variants: [{ sku: `M${n}`, size: "M", stock: 3 }, { sku: `L${n}`, size: "L", stock: 1 }] });
  const o = await orders.createOrder(
    newOrder(n, over.pickup ? { deliveryMethod: "pickup", shippingAddress: null, shippingAmount: 0 } : {}),
    [{ productId, variantId: variantIds[`M${n}`], quantity: 1, expectedUnitPrice: 80 }],
  );
  await orders.attachSession(o.orderId, `cs_${n}`, "https://checkout.stripe.com/x");
  await orders.confirmPayment({ orderId: o.orderId, sessionId: `cs_${n}`, paymentIntentId: `pi_${n}`, amountTotalCents: Math.round(o.total * 100), currency: "eur" });
  if (over.delivered != null) {
    await orders.updateFulfillment(o.orderId, { status: over.pickup ? "ready_for_pickup" : "shipped" });
    await orders.updateFulfillment(o.orderId, { status: "delivered" });
    await db.query(`UPDATE orders SET delivered_at = NOW() - make_interval(days => $2) WHERE id = $1`, [o.orderId, over.delivered]);
  }
  return { order: (await orders.getOrder(o.orderId))!, total: o.total, productId, M: variantIds[`M${n}`], L: variantIds[`L${n}`], n };
}
const to = (address: string) => sent.filter((m) => m.to === address);

describe("después de pagar", () => {
  it("contrato y factura adjuntos, una sola vez, y la compra medida una vez", async () => {
    const { order } = await paid();
    let measured = 0;
    const deps = { ...base(), repo: orders, config, legalName: "Titular", measure: async () => void measured++ };
    await afterPayment(order.id, deps);
    await afterPayment(order.id, deps);
    expect(to("ana@example.com")).toHaveLength(1);
    expect(to("ana@example.com")[0].attachments?.map((a) => a.filename)).toEqual([`contrato-${order.orderNumber}.pdf`, expect.stringMatching(/^factura-T\d{4}-00001\.pdf$/)]);
    expect(measured).toBe(1);
  });

  it("sin régimen de IVA confirmado no hay factura, pero el contrato sale igual", async () => {
    const { order } = await paid();
    await afterPayment(order.id, { ...base(), repo: orders, config: STORE_CONFIG, legalName: "Titular" });
    expect(to("ana@example.com")[0].attachments).toHaveLength(1);
    expect(await aftersales.listInvoices(order.id)).toEqual([]);
  });

  it("al devolver dinero sale una rectificativa por lo que falta", async () => {
    const { order } = await paid();
    await afterPayment(order.id, { ...base(), repo: orders, config, legalName: "Titular" });
    const r = await afterRefund(order.id, 2000, aftersales);
    expect(r).toMatchObject({ kind: "rectifying", total: -20 });
    expect(await afterRefund(order.id, 2000, aftersales)).toBeNull();
  });
});

describe("cambios y devoluciones desde la web", () => {
  const input = (itemId: string, over = {}) => ({ kind: "exchange" as const, reason: "small" as const, method: "label" as const, details: null, items: [{ orderItemId: itemId, quantity: 1, newVariantId: null as string | null }], ...over });

  it("aparta la talla y avisa a los dos", async () => {
    const { order, L } = await paid({ delivered: 2 });
    const r = await requestReturn(order, input(order.items[0].id, { items: [{ orderItemId: order.items[0].id, quantity: 1, newVariantId: L }] }), base());
    expect(r.ok && r.data).toMatchObject({ kind: "exchange", labelCost: 0, items: [{ newSize: "L", reserved: true }] });
    expect(sent.map((m) => m.to).sort()).toEqual(["ana@example.com", "tienda@test.es"]);
  });

  it("traduce los errores: talla agotada, plazo pasado, ya pedido", async () => {
    const { order, L } = await paid({ delivered: 2 });
    const exchange = input(order.items[0].id, { items: [{ orderItemId: order.items[0].id, quantity: 1, newVariantId: L }] });
    await db.query("UPDATE equipment_variants SET stock = 0 WHERE id = $1", [L]);
    expect(await requestReturn(order, exchange, base())).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("agotar") });
    await requestReturn(order, input(order.items[0].id, { kind: "refund" }), base());
    expect(await requestReturn(order, input(order.items[0].id, { kind: "refund" }), base())).toMatchObject({ ok: false, error: expect.stringContaining("otra solicitud") });
    const old = await paid({ delivered: 31 });
    expect(await requestReturn(old.order, input(old.order.items[0].id, { kind: "refund" }), base())).toMatchObject({ ok: false, error: expect.stringContaining("30 días") });
  });

  it("antes de salir marca el pedido para que nadie lo mande, y un fallo de correo no la pierde", async () => {
    const { order } = await paid();
    failFor = "ana@example.com";
    const r = await requestReturn(order, input(order.items[0].id, { kind: "refund", reason: "unexpected" }), base());
    expect(r.ok && r.data.method).toBe("before_shipping");
    expect(await orders.getOrder(order.id)).toMatchObject({ requiresAttention: true, attentionReason: expect.stringContaining("anularlo") });
  });
});

describe("desistimiento desde la web", () => {
  const form = (order: string, over = {}) => withdrawalSchema.parse({ name: "Ana Pérez", orderNumber: order, email: "Ana@Example.com", ...over });

  it("guarda, manda justificante y avisa a la tienda; repetirlo no duplica el aviso", async () => {
    const { order } = await paid({ delivered: 3 });
    const r = await registerWithdrawal(form(order.orderNumber), base());
    expect(r).toMatchObject({ emailed: true, orderId: order.id, receipt: { number: expect.stringMatching(/^CD-/) } });
    await registerWithdrawal(form(order.orderNumber), base());
    expect(to("tienda@test.es")).toHaveLength(1);
    expect(await aftersales.withoutReceipt()).toEqual([]);
  });

  it("con otro email se acepta igual, sin revelar datos del pedido ni bloquear al cliente de verdad", async () => {
    const { order } = await paid({ delivered: 3 });
    const r = await registerWithdrawal(form(order.orderNumber, { email: "otra@example.com" }), base());
    expect(r).toMatchObject({ orderId: null, emailed: true });
    expect(to("tienda@test.es")[0].subject).toContain("[REVISAR]");
    const refund = await requestReturn(order, { kind: "refund", reason: "unexpected", method: "store", details: null, items: [{ orderItemId: order.items[0].id, quantity: 1, newVariantId: null }] }, base());
    expect(refund.ok).toBe(true);
  });

  it("sin base de datos basta con que salga el correo; sin nada, se ofrece otra vía", async () => {
    const broken = { ...aftersales, createWithdrawal: async () => { throw new DbError("caída"); } };
    expect(await registerWithdrawal(form("MK-1234"), { ...base(), aftersales: broken })).toMatchObject({ receipt: { number: null }, emailed: true });
    expect(await registerWithdrawal(form("MK-1234"), { ...base(), aftersales: broken, send: async () => { throw new Error("resend caído"); } })).toBeNull();
  });

  it("el justificante que no salió lo manda la tarea diaria", async () => {
    const { order } = await paid({ delivered: 3 });
    failFor = "ana@example.com";
    expect(await registerWithdrawal(form(order.orderNumber), base())).toMatchObject({ emailed: false });
    failFor = null;
    expect(await retryWithdrawalReceipts(tasks())).toEqual({ enviados: 1 });
    expect(await retryWithdrawalReceipts(tasks())).toEqual({ enviados: 0 });
    expect(to("ana@example.com")[0].subject).toContain("Justificante");
  });
});

describe("tareas diarias", () => {
  it("pide la opinión una vez, a la semana", async () => {
    await paid({ delivered: 3 });
    const { order } = await paid({ delivered: 8 });
    failFor = "ana@example.com";
    expect(await askForReviews(tasks())).toEqual({ enviados: 0, fallidos: 1 });
    failFor = null;
    expect(await askForReviews(tasks())).toEqual({ enviados: 1 });
    expect(await askForReviews(tasks())).toEqual({ enviados: 0 });
    expect(sent[0].html).toContain(`pedido=${order.id}`);
  });

  it("con un cambio abierto espera; cerrado, la pide igual", async () => {
    const { order } = await paid({ delivered: 8 });
    const r = await requestReturn(order, { kind: "problem", reason: "defective", method: "label", details: "Se ha roto el cierre", items: [{ orderItemId: order.items[0].id, quantity: 1, newVariantId: null }] }, base());
    expect(await askForReviews(tasks())).toEqual({ enviados: 0 });
    await aftersales.updateReturn(r.ok ? r.data.id : "", "completed", {});
    expect(await askForReviews(tasks())).toEqual({ enviados: 1 });
  });

  it("avisa de la talla que vuelve y, si el correo falla, lo intenta otro día", async () => {
    const { productId, L, n } = await paid();
    await db.query("UPDATE equipment_variants SET stock = 0 WHERE id = $1", [L]);
    await rpc("create_stock_alert", { p_product_id: productId, p_variant_id: L, p_email: "eva@example.com" });
    expect(await sendStockAlerts(tasks())).toEqual({ enviados: 0 });
    await db.query("UPDATE equipment_variants SET stock = 2 WHERE id = $1", [L]);
    failFor = "eva@example.com";
    expect(await sendStockAlerts(tasks())).toMatchObject({ fallidos: 1 });
    failFor = null;
    expect(await sendStockAlerts(tasks())).toEqual({ enviados: 1 });
    expect(sent[0].html).toContain(`/p${n}?`);
    expect(sent[0].html).toContain("talla=L");
  });

  it("un solo aviso a la tienda por pedido sin recoger", async () => {
    const { order } = await paid({ pickup: true });
    await orders.updateFulfillment(order.id, { status: "ready_for_pickup" });
    expect(await warnOverduePickups(tasks())).toEqual({ avisados: 0 });
    await db.query("UPDATE orders SET shipped_at = NOW() - INTERVAL '11 days' WHERE id = $1", [order.id]);
    expect(await warnOverduePickups(tasks())).toEqual({ avisados: 1 });
    expect(await warnOverduePickups(tasks())).toEqual({ avisados: 0 });
    expect(sent[0].subject).toContain(order.orderNumber);
  });

  it("la conciliación recupera un cobro y una devolución cuyo aviso se perdió", async () => {
    const a = await paid();
    const { productId, variantIds } = await seedProduct(db, { slug: "perdido", price: 50, variants: [{ sku: "X-M", size: "M", stock: 1 }] });
    const lost = await orders.createOrder(newOrder(++seq), [{ productId, variantId: variantIds["X-M"], quantity: 1, expectedUnitPrice: 50 }]);
    await orders.attachSession(lost.orderId, "cs_perdida", "https://checkout.stripe.com/x");
    const notified: string[] = [];
    const refunded: number[] = [];
    const r = await reconcile(
      { recentActivity: async () => ({
        sessions: [{ id: "cs_perdida", metadata: { order_id: lost.orderId }, payment_intent: "pi_perdida", amount_total: 5495, currency: "eur" }, { id: "cs_ajena", metadata: {}, client_reference_id: null }],
        refunds: [{ paymentIntentId: `pi_${a.n}`, refundedCents: 1000 }, { paymentIntentId: "pi_ajeno", refundedCents: 500 }],
      }) } as never,
      { repo: orders, verify: async () => { throw new Error("no se usa"); }, notifyPaid: async (id) => void notified.push(id), notifyRefunded: async (_id, cents) => void refunded.push(cents) },
    );
    expect(r).toEqual({ cobros: { paid: 1, ignored: 1 }, devoluciones: 2 });
    expect(notified).toEqual([lost.orderId]);
    expect(refunded).toEqual([1000]);
    expect((await orders.getOrder(lost.orderId))!.paymentStatus).toBe("paid");
    expect((await orders.getOrder(a.order.id))!.amountRefunded).toBe(10);
  });

  it("si una tarea falla las demás siguen", async () => {
    const r = await runTasks({ a: async () => { throw new Error("rota"); }, b: async () => 3, c: async () => { throw new DbError("function x does not exist"); } });
    expect(r.ok).toBe(false);
    expect(r.results.b).toBe(3);
  });
});

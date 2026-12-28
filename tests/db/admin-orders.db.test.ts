// @vitest-environment node
/**
 * Migración 20261210_venta_online.sql contra PostgreSQL real (PGlite):
 * panel de pedidos (listado y estado de envío), peso de productos y permisos.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { asRole, createTestDb, pgliteRpc, seedProduct } from "./pglite";
import { createOrdersRepo, type NewOrderInput, type OrdersRepo } from "../../src/lib/commerce/orders-repo";
import { nextFulfillmentSteps } from "../../src/lib/commerce/admin-orders";
import { renderFulfillmentEmail } from "../../src/lib/commerce/order-emails";

let db: PGlite;
let repo: OrdersRepo;
let seq = 0;

const ADDRESS = { line1: "Calle Mayor 1", city: "Ávila", postalCode: "05001", province: "Ávila", country: "ES" };

const baseOrder = (over: Partial<NewOrderInput> = {}): NewOrderInput => ({
  idempotencyKey: `admin-key-${String(++seq).padStart(8, "0")}`,
  accessTokenHash: "b".repeat(64),
  customerEmail: "cliente@example.com",
  customerName: "Cliente Prueba",
  customerPhone: null,
  deliveryMethod: "shipping",
  shippingAddress: ADDRESS,
  notes: null,
  currency: "eur",
  shippingAmount: 4.95,
  discountAmount: 0,
  taxRate: 0.21,
  pricesIncludeTax: true,
  reservationMinutes: 30,
  ...over,
});

async function order(opts: { paid?: boolean; pickup?: boolean } = {}) {
  const { productId } = await seedProduct(db, { slug: `a${++seq}`, price: 50, stock: 5 });
  const created = await repo.createOrder(
    baseOrder(opts.pickup ? { deliveryMethod: "pickup", shippingAddress: null, shippingAmount: 0 } : {}),
    [{ productId, variantId: null, quantity: 1, expectedUnitPrice: 50 }],
  );
  const sessionId = `cs_admin_${seq}`;
  await repo.attachSession(created.orderId, sessionId, "https://checkout.stripe.com/x");
  if (opts.paid !== false) {
    const total = Math.round(created.total * 100);
    await repo.confirmPayment({ orderId: created.orderId, sessionId, paymentIntentId: `pi_admin_${seq}`, amountTotalCents: total, currency: "eur" });
  }
  return created.orderId;
}

beforeEach(async () => {
  db = await createTestDb();
  repo = createOrdersRepo(pgliteRpc(db));
}, 60_000);

describe("admin_list_orders", () => {
  it("filtra por preparar / pendientes y no expone el token ni la clave de idempotencia", async () => {
    const paid = await order();
    const pending = await order({ paid: false });

    const toShip = await repo.listOrdersForAdmin("to_ship");
    expect(toShip.total).toBe(1);
    expect(toShip.orders[0].id).toBe(paid);
    expect(toShip.orders[0].items).toHaveLength(1);
    expect(toShip.orders[0].accessTokenHash).toBe("");

    const raw = (await pgliteRpc(db)("admin_list_orders", { p_filter: "all", p_limit: 10, p_offset: 0 })) as { orders: Record<string, unknown>[] };
    expect(raw.orders).toHaveLength(2);
    for (const o of raw.orders) {
      expect(o).not.toHaveProperty("access_token_hash");
      expect(o).not.toHaveProperty("idempotency_key");
    }

    expect((await repo.listOrdersForAdmin("pending")).orders.map((o) => o.id)).toEqual([pending]);
    expect((await repo.listOrdersForAdmin("all", 1, 0)).orders).toHaveLength(1);
    expect((await repo.listOrdersForAdmin("all", 1, 0)).total).toBe(2);
  });
});

describe("admin_update_order_fulfillment", () => {
  it("envío: preparando → enviado con seguimiento → entregado (pedido completado)", async () => {
    const id = await order();
    expect(await repo.updateFulfillment(id, { status: "preparing" })).toMatchObject({ ok: true, changed: true, fulfillmentStatus: "preparing" });

    const shipped = await repo.updateFulfillment(id, { status: "shipped", carrier: " Correos ", trackingNumber: "PQ123ES", trackingUrl: "https://example.com/t/PQ123ES" });
    expect(shipped).toMatchObject({ ok: true, changed: true });
    let o = await repo.getOrder(id);
    expect(o).toMatchObject({ fulfillmentStatus: "shipped", carrier: "Correos", trackingNumber: "PQ123ES", status: "paid" });
    expect(o?.shippedAt).toBeTruthy();

    // Repetir la misma acción no cambia nada
    expect(await repo.updateFulfillment(id, { status: "shipped" })).toMatchObject({ ok: true, changed: false });

    expect(await repo.updateFulfillment(id, { status: "delivered" })).toMatchObject({ ok: true, changed: true });
    o = await repo.getOrder(id);
    expect(o).toMatchObject({ fulfillmentStatus: "delivered", status: "completed", trackingNumber: "PQ123ES" });
    expect(o?.deliveredAt).toBeTruthy();

    const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM order_events WHERE order_id = $1 AND type = 'fulfillment_updated'", [id]);
    expect(rows[0].n).toBe(3);
  });

  it("rechaza pedidos sin pagar, métodos de entrega cruzados, saltos hacia atrás y URLs no https", async () => {
    const pending = await order({ paid: false });
    expect(await repo.updateFulfillment(pending, { status: "preparing" })).toEqual({ ok: false, error: "not_paid" });

    const ship = await order();
    expect(await repo.updateFulfillment(ship, { status: "ready_for_pickup" })).toEqual({ ok: false, error: "shipping_order" });
    expect(await repo.updateFulfillment(ship, { status: "shipped", trackingUrl: "javascript:alert(1)" })).toEqual({ ok: false, error: "invalid_tracking_url" });
    await repo.updateFulfillment(ship, { status: "shipped" });
    expect(await repo.updateFulfillment(ship, { status: "preparing" })).toEqual({ ok: false, error: "invalid_transition" });

    const pickup = await order({ pickup: true });
    expect(await repo.updateFulfillment(pickup, { status: "shipped" })).toEqual({ ok: false, error: "pickup_order" });
    expect(await repo.updateFulfillment(pickup, { status: "ready_for_pickup" })).toMatchObject({ ok: true, changed: true });

    expect(await repo.updateFulfillment("00000000-0000-4000-8000-000000000000", { status: "preparing" })).toEqual({ ok: false, error: "not_found" });
  });

  it("solo service_role puede ejecutar las funciones del panel", async () => {
    await order();
    for (const role of ["anon", "authenticated"]) {
      await expect(pgliteRpc(db, role)("admin_list_orders", { p_filter: "all", p_limit: 10, p_offset: 0 })).rejects.toThrow(/permission denied/);
    }
  });
});

describe("panel y email de envío", () => {
  it("los botones siguen las transiciones permitidas", () => {
    const base = { status: "paid", paymentStatus: "paid", deliveryMethod: "shipping" } as const;
    expect(nextFulfillmentSteps({ ...base, fulfillmentStatus: "unfulfilled" })).toEqual(["preparing", "shipped"]);
    expect(nextFulfillmentSteps({ ...base, deliveryMethod: "pickup", fulfillmentStatus: "preparing" })).toEqual(["ready_for_pickup"]);
    expect(nextFulfillmentSteps({ ...base, fulfillmentStatus: "shipped" })).toEqual(["delivered"]);
    expect(nextFulfillmentSteps({ ...base, status: "completed", fulfillmentStatus: "delivered" })).toEqual([]);
    expect(nextFulfillmentSteps({ ...base, status: "pending", paymentStatus: "pending", fulfillmentStatus: "unfulfilled" })).toEqual([]);
  });

  it("email al cliente con seguimiento al enviar y aviso de recogida; nada en otros estados", async () => {
    const id = await order();
    expect(renderFulfillmentEmail((await repo.getOrder(id))!)).toBeNull();
    await repo.updateFulfillment(id, { status: "shipped", carrier: "InPost", trackingNumber: "<b>X1</b>", trackingUrl: "https://example.com/x" });
    const mail = renderFulfillmentEmail((await repo.getOrder(id))!);
    expect(mail?.subject).toContain("va de camino");
    expect(mail?.html).toContain("&lt;b&gt;X1&lt;/b&gt;");
    expect(mail?.html).toContain("https://example.com/x");

    const pickup = await order({ pickup: true });
    await repo.updateFulfillment(pickup, { status: "ready_for_pickup" });
    expect(renderFulfillmentEmail((await repo.getOrder(pickup))!)?.subject).toContain("Ya puedes recoger");
  });
});

describe("productos: peso y medidas de envío", () => {
  it("admite peso y medidas y rechaza valores no positivos", async () => {
    const { productId } = await seedProduct(db, { slug: "peso", price: 10, stock: 1 });
    await db.query("UPDATE equipment_products SET weight_grams = 1800, package_length_cm = 40, package_width_cm = 35, package_height_cm = 35 WHERE id = $1", [productId]);
    await expect(db.query("UPDATE equipment_products SET weight_grams = 0 WHERE id = $1", [productId])).rejects.toThrow();
  });

  it("las tablas siguen cerradas a anon", async () => {
    await expect(asRole(db, "anon", () => db.query("SELECT carrier FROM orders"))).rejects.toThrow(/permission denied/);
  });
});

describe("citas: motivo «prueba»", () => {
  it("sustituye un CHECK antiguo de motivo por uno que admite «prueba» (y es idempotente)", async () => {
    // Réplica de la tabla creada a mano en el proyecto real, antes de existir la migración base.
    await db.exec("DROP TABLE citas");
    await db.exec(`CREATE TABLE citas (id SERIAL PRIMARY KEY, motivo TEXT NOT NULL CHECK (motivo IN ('mantenimiento','revision')))`);
    await db.exec("INSERT INTO citas (motivo) VALUES ('revision')");
    const sql = readFileSync(path.resolve(__dirname, "../../supabase/migrations/20261210_venta_online.sql"), "utf8");
    await db.exec(sql);
    await db.exec(sql);
    await db.exec("INSERT INTO citas (motivo) VALUES ('prueba')");
    await expect(db.exec("INSERT INTO citas (motivo) VALUES ('inventado')")).rejects.toThrow(/citas_motivo_check/);
  });
});

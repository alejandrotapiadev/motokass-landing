// @vitest-environment node
/**
 * Migración 20261229_posventa_2027.sql contra PostgreSQL real (PGlite):
 * cambios, devoluciones, desistimiento, opiniones, facturas y panel.
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asRole, createTestDb, pgliteRpc, seedProduct } from "./pglite";
import { createOrdersRepo, type NewOrderInput, type OrdersRepo, type RpcCaller } from "../../src/lib/commerce/orders-repo";

let db: PGlite;
let rpc: RpcCaller;
let repo: OrdersRepo;
let seq = 0;

beforeEach(async () => {
  db = await createTestDb();
  rpc = pgliteRpc(db);
  repo = createOrdersRepo(rpc);
}, 60_000);

const input = (over: Partial<NewOrderInput> = {}): NewOrderInput => ({
  idempotencyKey: `posventa-${String(++seq).padStart(10, "0")}`,
  accessTokenHash: "c".repeat(64),
  customerEmail: "Cliente@Example.com",
  customerName: "Cliente Peña",
  customerPhone: "+34 600 111 222",
  deliveryMethod: "shipping",
  shippingAddress: { line1: "Calle Mayor 1", city: "Ávila", postalCode: "05001", province: "Ávila", country: "ES" },
  notes: null,
  currency: "eur",
  shippingAmount: 4.95,
  discountAmount: 0,
  taxRate: 0.21,
  pricesIncludeTax: true,
  reservationMinutes: 30,
  ...over,
});

/** Pedido pagado de un casco talla M (hay 3 M y 1 L). */
async function paidOrder(opts: { ship?: boolean; deliver?: boolean; quantity?: number } = {}) {
  const { productId, variantIds } = await seedProduct(db, {
    slug: `casco-${++seq}`, price: 80, variants: [{ sku: `M-${seq}`, size: "M", stock: 3 }, { sku: `L-${seq}`, size: "L", stock: 1 }],
  });
  const M = variantIds[`M-${seq}`], L = variantIds[`L-${seq}`];
  const created = await repo.createOrder(input(), [{ productId, variantId: M, quantity: opts.quantity ?? 1, expectedUnitPrice: 80 }]);
  await repo.attachSession(created.orderId, `cs_${seq}`, "https://checkout.stripe.com/x");
  await repo.confirmPayment({ orderId: created.orderId, sessionId: `cs_${seq}`, paymentIntentId: `pi_${seq}`, amountTotalCents: Math.round(created.total * 100), currency: "eur" });
  if (opts.ship || opts.deliver) await repo.updateFulfillment(created.orderId, { status: "shipped", carrier: "Correos", trackingNumber: "PQ1" });
  if (opts.deliver) await repo.updateFulfillment(created.orderId, { status: "delivered" });
  const order = (await repo.getOrder(created.orderId))!;
  return { id: created.orderId, number: created.orderNumber, itemId: order.items[0].id, productId, M, L };
}
const stock = async (id: string) => (await db.query<{ stock: number }>("SELECT stock FROM equipment_variants WHERE id = $1", [id])).rows[0].stock;
const request = (p: Record<string, unknown>) =>
  rpc("create_return_request", { p: JSON.stringify({ max_days: 30, label_cost: 5.95, free_first_exchange: true, method: "label", ...p }) }) as Promise<{ id: string; request_number: string }>;
const ret = (id: string) => rpc("get_return_request", { p_id: id }) as Promise<{ status: string; label_cost: number; method: string; items: { reserved: boolean; restocked: boolean; new_size: string }[]; order: { order_number: string } | null }>;
const act = (id: string, action: string, p: Record<string, unknown> = {}) => rpc("admin_update_return", { p_id: id, p_action: action, p: JSON.stringify(p) });

describe("cambio de talla", () => {
  it("aparta la talla nueva; el primero es gratis y el segundo paga etiqueta", async () => {
    const o = await paidOrder({ deliver: true, quantity: 2 });
    const r = await request({ order_id: o.id, kind: "exchange", reason: "small", items: [{ order_item_id: o.itemId, quantity: 1, new_variant_id: o.L }] });
    expect(r.request_number).toMatch(/^CD-\d{4}-00001$/);
    expect(await stock(o.L)).toBe(0);
    expect(await ret(r.id)).toMatchObject({ label_cost: 0, items: [{ reserved: true, new_size: "L" }] });
    // La talla apartada sigue estando físicamente en la tienda
    expect(((await rpc("admin_get_product", { p_id: o.productId })) as { variants: { id: string; reserved: number }[] }).variants.find((v) => v.id === o.L)?.reserved).toBe(1);

    await expect(request({ order_id: o.id, kind: "exchange", items: [{ order_item_id: o.itemId, quantity: 1, new_variant_id: o.L }] })).rejects.toThrow("size_unavailable");
    await db.query("UPDATE equipment_variants SET stock = 5 WHERE id = $1", [o.L]);
    const second = await request({ order_id: o.id, kind: "exchange", items: [{ order_item_id: o.itemId, quantity: 1, new_variant_id: o.L }] });
    expect((await ret(second.id)).label_cost).toBe(5.95);
    await expect(request({ order_id: o.id, kind: "refund", items: [{ order_item_id: o.itemId, quantity: 1 }] })).rejects.toThrow("already_requested");
  });

  it("al recibirlo vuelve a la venta la talla devuelta; al cancelar se libera la nueva", async () => {
    const o = await paidOrder({ deliver: true });
    expect(await stock(o.M)).toBe(2);
    const a = await request({ order_id: o.id, kind: "exchange", items: [{ order_item_id: o.itemId, quantity: 1, new_variant_id: o.L }] });
    await act(a.id, "cancelled");
    expect(await stock(o.L)).toBe(1);

    const b = await request({ order_id: o.id, kind: "exchange", items: [{ order_item_id: o.itemId, quantity: 1, new_variant_id: o.L }] });
    await act(b.id, "received", { inspection: "ok", restock: true });
    expect(await stock(o.M)).toBe(3);
    await act(b.id, "completed", { carrier: "Correos", tracking_number: "PQ2", restock: true });
    expect(await stock(o.M)).toBe(3); // no se suma dos veces
    expect(await stock(o.L)).toBe(0); // la L ya va de camino
    expect(await ret(b.id)).toMatchObject({ status: "completed", items: [{ reserved: false, restocked: true }] });
    await expect(act(b.id, "cancelled")).rejects.toThrow("invalid_transition");
  });

  it("respeta el plazo de 30 días, pero no para un producto defectuoso", async () => {
    const o = await paidOrder({ deliver: true });
    await db.query("UPDATE orders SET delivered_at = NOW() - INTERVAL '30 days' WHERE id = $1", [o.id]);
    const last = await request({ order_id: o.id, kind: "refund", reason: "unexpected", items: [{ order_item_id: o.itemId, quantity: 1 }] });
    await act(last.id, "cancelled");
    await db.query("UPDATE orders SET delivered_at = NOW() - INTERVAL '32 days' WHERE id = $1", [o.id]);
    await expect(request({ order_id: o.id, kind: "refund", items: [{ order_item_id: o.itemId, quantity: 1 }] })).rejects.toThrow("too_late");
    const p = await request({ order_id: o.id, kind: "problem", reason: "defective", details: "Se ha roto", items: [{ order_item_id: o.itemId, quantity: 1 }] });
    expect((await ret(p.id)).label_cost).toBe(0);
  });

  it("si aún no ha salido se cambia antes de enviarlo, sin etiqueta", async () => {
    const o = await paidOrder();
    const r = await request({ order_id: o.id, kind: "exchange", items: [{ order_item_id: o.itemId, quantity: 1, new_variant_id: o.L }] });
    expect(await ret(r.id)).toMatchObject({ method: "before_shipping", label_cost: 0 });
  });

  it("no acepta líneas de otro pedido, cantidades de más ni la misma talla", async () => {
    const o = await paidOrder({ deliver: true });
    const other = await paidOrder({ deliver: true });
    const bad = (item: Record<string, unknown>, kind = "refund") => request({ order_id: o.id, kind, items: [item] });
    await expect(bad({ order_item_id: other.itemId, quantity: 1 })).rejects.toThrow("invalid_items");
    await expect(bad({ order_item_id: o.itemId, quantity: 2 })).rejects.toThrow("invalid_items");
    await expect(bad({ order_item_id: o.itemId, quantity: 1, new_variant_id: o.M }, "exchange")).rejects.toThrow("same_size");
    await expect(bad({ order_item_id: o.itemId, quantity: 1, new_variant_id: other.L }, "exchange")).rejects.toThrow("size_unavailable");
    expect(await rpc("list_order_returns", { p_order_id: o.id })).toEqual([]); // nada a medias
  });
});

describe("desistimiento", () => {
  const withdraw = (p: Record<string, unknown>) => rpc("create_withdrawal", { p: JSON.stringify({ name: "Cliente Peña", ...p }) }) as Promise<{ id: string; request_number: string; order_id: string | null; email_matches: boolean; existing: boolean; created_at: string }>;

  it("se registra y frena el envío si el pedido no ha salido", async () => {
    const o = await paidOrder();
    const w = await withdraw({ order_number: o.number.toLowerCase().replace(/-/g, " "), email: " CLIENTE@example.com " });
    expect(w).toMatchObject({ order_id: o.id, email_matches: true, existing: false });
    const order = (await repo.getOrder(o.id))!;
    expect(order.requiresAttention).toBe(true);
    // Doble clic: mismo justificante y misma hora
    const again = await withdraw({ order_number: o.number.toLowerCase().replace(/-/g, " "), email: "cliente@example.com" });
    expect(again).toMatchObject({ id: w.id, existing: true, created_at: w.created_at });
  });

  it("se registra aunque el pedido no aparezca o el email sea otro", async () => {
    const o = await paidOrder();
    expect(await withdraw({ order_number: "MK-1999-1", email: "x@example.com" })).toMatchObject({ order_id: null, email_matches: false });
    expect(await withdraw({ order_number: o.number, email: "otra@example.com" })).toMatchObject({ order_id: o.id, email_matches: false });
    expect((await repo.getOrder(o.id))!.requiresAttention).toBe(false); // un tercero no puede frenar un envío
    const list = (await rpc("admin_list_returns", { p_query: "1999" })) as { total: number };
    expect(list.total).toBe(1);
  });

  it("no se puede rechazar desde el panel", async () => {
    const w = await withdraw({ order_number: "MK-1999-1", email: "x@example.com" });
    await expect(act(w.id, "rejected", { admin_note: "no" })).rejects.toThrow("invalid_transition");
  });
});

describe("acceso del cliente a su pedido", () => {
  it("hacen falta número y email; admite el número escrito de varias formas", async () => {
    const o = await paidOrder();
    const find = (n: string, e: string) => rpc("find_customer_order", { p_number: n, p_email: e });
    for (const n of [o.number, o.number.toLowerCase(), o.number.replace(/-/g, ""), o.number.replace("MK-", "")]) expect(await find(n, "cliente@example.com"), n).toBe(o.id);
    expect(await find(o.number, "otro@example.com")).toBeNull();
    expect(await find("", "cliente@example.com")).toBeNull();
  });

  it("corrige la dirección solo mientras no se prepara", async () => {
    const o = await paidOrder();
    const addr = { line1: "Calle Nueva 2", city: "Madrid", postal_code: "28045", province: "Madrid", country: "ES" };
    expect(await rpc("update_order_address", { p_order_id: o.id, p_address: JSON.stringify(addr) })).toBe(true);
    await rpc("admin_prepare_order", { p_order_id: o.id, p_step: "checked" });
    expect(await rpc("update_order_address", { p_order_id: o.id, p_address: JSON.stringify(addr) })).toBe(false);
  });
});

describe("opiniones", () => {
  const review = (o: { id: string; itemId: string }, over: Record<string, unknown> = {}) =>
    rpc("submit_review", { p: JSON.stringify({ order_id: o.id, order_item_id: o.itemId, rating: 2, body: "Pequeño", fit: "small", author_name: "Peña", ...over }) });

  it("solo de quien lo ha recibido, una por artículo, y la mala nota también cuenta", async () => {
    const o = await paidOrder();
    expect(await review(o)).toBe("not_allowed");
    await repo.updateFulfillment(o.id, { status: "shipped" });
    await repo.updateFulfillment(o.id, { status: "delivered" });
    expect(await review(o)).toBe("created");
    expect(await review(o, { rating: 5 })).toBe("exists");
    expect(await rpc("get_product_reviews", { p_product_id: o.productId })).toEqual([]);

    const { reviews } = (await rpc("admin_list_reviews", {})) as { reviews: { id: string }[] };
    await expect(rpc("admin_moderate_review", { p_id: reviews[0].id, p_action: "reject" })).rejects.toThrow(); // hace falta motivo
    await rpc("admin_moderate_review", { p_id: reviews[0].id, p_action: "publish" });
    await rpc("admin_moderate_review", { p_id: reviews[0].id, p_action: "reply", p_reply: "Gracias" });
    expect(await rpc("get_product_reviews", { p_product_id: o.productId })).toMatchObject([{ rating: 2, size: "M", fit: "small", reply: "Gracias" }]);
    const { rows } = await db.query("SELECT rating::float AS rating, review_count, fit_small FROM equipment_products WHERE id = $1", [o.productId]);
    expect(rows[0]).toEqual({ rating: 2, review_count: 1, fit_small: 1 });
  });

  it("pide la opinión a los 7 días, una vez, y no si hay una devolución", async () => {
    const o = await paidOrder({ deliver: true });
    const due = () => rpc("orders_due_review", { p_days: 7 });
    expect(await due()).toEqual([]);
    await db.query("UPDATE orders SET delivered_at = NOW() - INTERVAL '8 days' WHERE id = $1", [o.id]);
    expect(await due()).toEqual([o.id]);
    expect(await rpc("claim_order_notice", { p_order_id: o.id, p_kind: "review" })).toBe(true);
    expect(await rpc("claim_order_notice", { p_order_id: o.id, p_kind: "review" })).toBe(false);
    expect(await due()).toEqual([]);
    await rpc("release_order_notice", { p_order_id: o.id, p_kind: "review" });
    await request({ order_id: o.id, kind: "refund", items: [{ order_item_id: o.itemId, quantity: 1 }] });
    expect(await due()).toEqual([]);
  });
});

describe("facturas", () => {
  const seller = { name: "Titular de prueba", tax_id: "00000000T" };
  const issue = (id: string, kind = "simplified", buyer: unknown = null) =>
    rpc("issue_invoice", { p: JSON.stringify({ order_id: id, kind, series: kind === "full" ? "F" : "T", seller, buyer, vat_rate: 0.21, regime: "general" }) }) as Promise<{ id: string; number: string; base: number; vat_amount: number; total: number; refers_to: string | null; lines: { total: number }[] }>;

  it("numera sin huecos, no duplica y cuadra base más IVA", async () => {
    const a = await paidOrder(), b = await paidOrder();
    const fa = await issue(a.id);
    expect(fa).toMatchObject({ total: 84.95, base: 70.21, vat_amount: 14.74 });
    expect(fa.lines.reduce((s, l) => s + l.total, 0)).toBeCloseTo(84.95);
    expect((await issue(a.id)).number).toBe(fa.number);
    const year = new Date().getFullYear();
    expect([fa.number, (await issue(b.id)).number]).toEqual([`T${year}-00001`, `T${year}-00002`]);
    await expect(db.query("UPDATE invoices SET total = 1")).rejects.toThrow("invoice_immutable");
    await expect(db.query("DELETE FROM invoices")).rejects.toThrow("invoice_immutable");
  });

  it("una factura completa sustituye al ticket y necesita datos del comprador", async () => {
    const o = await paidOrder();
    const t = await issue(o.id);
    await expect(issue(o.id, "full")).rejects.toThrow("buyer_required");
    const f = await issue(o.id, "full", { name: "Empresa", tax_id: "B00000000" });
    expect(f.refers_to).toBe(t.id);
    const today = new Date().toISOString().slice(0, 10);
    const list = (await rpc("admin_list_invoices", { p_from: `${today.slice(0, 4)}-01-01`, p_to: "2100-01-01" })) as { count: number; total: number };
    expect(list).toMatchObject({ count: 2, total: 84.95 });
  });

  it("la rectificativa solo factura lo que falta por devolver", async () => {
    const o = await paidOrder();
    expect(await rpc("issue_rectifying_invoice", { p_order_id: o.id, p_series: "R", p_refunded_total: 10, p_reason: "x" })).toBeNull();
    await issue(o.id);
    const rect = (n: number) => rpc("issue_rectifying_invoice", { p_order_id: o.id, p_series: "R", p_refunded_total: n, p_reason: "Devolución" }) as Promise<{ total: number } | null>;
    expect((await rect(80))?.total).toBe(-80);
    expect(await rect(80)).toBeNull();
    expect((await rect(500))?.total).toBe(-4.95); // nunca más que la original
  });
});

describe("panel", () => {
  it("busca por nombre sin tildes, email, teléfono y número; el token no sale", async () => {
    const o = await paidOrder();
    await paidOrder();
    for (const q of ["pena", "CLIENTE@EXAMPLE.COM", "600111"]) expect((await repo.listOrdersForAdmin("all", 25, 0, q)).total, q).toBe(2);
    expect((await repo.listOrdersForAdmin("all", 25, 0, o.number)).orders.map((x) => x.id)).toEqual([o.id]);
    expect((await repo.listOrdersForAdmin("all", 25, 0, "%")).total).toBe(0);
    const raw = (await rpc("admin_list_orders", { p_filter: "all", p_limit: 5, p_offset: 0 })) as { orders: Record<string, unknown>[] };
    expect(raw.orders[0]).not.toHaveProperty("access_token_hash");
  });

  it("los tres pasos de preparación y los contadores", async () => {
    const o = await paidOrder();
    expect(await rpc("admin_prepare_order", { p_order_id: o.id, p_step: "packed", p_package: "caja-m" })).toBe(true);
    const row = (await repo.getOrder(o.id))!;
    expect(row).toMatchObject({ fulfillmentStatus: "preparing", packageType: "caja-m" });
    expect(await rpc("admin_dashboard", {})).toMatchObject({ to_prepare: 1, sales_today: { orders: 1, total: 84.95 }, low_stock: 1 });
    await repo.updateFulfillment(o.id, { status: "shipped" });
    expect(await rpc("admin_prepare_order", { p_order_id: o.id, p_step: "packed", p_package: "sobre" })).toBe(false);
    expect(await rpc("admin_dashboard", {})).toMatchObject({ to_prepare: 0, in_transit: 1, shipped_today: 1 });
  });

  it("guarda la fecha prometida, la factura pedida y la versión de las condiciones", async () => {
    const { productId } = await seedProduct(db, { slug: "p", price: 50, stock: 5 });
    const c = await repo.createOrder(
      input({ billing: { name: "Empresa", taxId: "B00000000", line1: "C/ 1", city: "Ávila", postalCode: "05001", province: "Ávila", country: "ES" }, promisedFrom: "2027-01-14", promisedTo: "2027-01-15", termsVersion: "2027-01-02" }),
      [{ productId, variantId: null, quantity: 1, expectedUnitPrice: 50 }],
    );
    expect(await repo.getOrder(c.orderId)).toMatchObject({ promisedFrom: "2027-01-14", promisedTo: "2027-01-15", billing: { name: "Empresa", taxId: "B00000000" } });
  });

  it("el público no puede leer ni ejecutar nada de posventa", async () => {
    for (const t of ["order_notices", "product_reviews", "return_requests", "return_items", "invoices", "invoice_counters"]) {
      await expect(asRole(db, "anon", () => db.query(`SELECT * FROM ${t}`)), t).rejects.toThrow(/permission denied/);
    }
    for (const [fn, args] of [["create_withdrawal", { p: "{}" }], ["admin_dashboard", {}], ["find_customer_order", { p_number: "1", p_email: "a" }], ["create_checkout_order", { p_order: "{}", p_items: "[]" }]] as const) {
      await expect(pgliteRpc(db, "anon")(fn, args), fn).rejects.toThrow(/permission denied/);
    }
  });
});

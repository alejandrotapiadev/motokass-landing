/**
 * Segunda etapa: motos en la tienda, reservas con señal, montaje al comprar,
 * carritos guardados, aviso de revisión y bajas (migración 20261230).
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createOrdersRepo, type RpcCaller } from "../../src/lib/commerce/orders-repo";
import { asRole, createTestDb, pgliteRpc, seedProduct } from "./pglite";

const SLUG = "rieju-mr-pro-300i-2026";
const CUSTOMER = { slug: SLUG, motorcycle: "Rieju MR Pro 300i 2026", price: 9149, deposit: 300, hold_days: 15, customer_name: "Marta Ruiz", customer_email: "marta@example.com", customer_phone: "600111222", terms_version: "v1" };

let db: PGlite, rpc: RpcCaller;
beforeEach(async () => {
  db = await createTestDb();
  rpc = pgliteRpc(db);
});

const rows = async <T>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;
const listing = async () => ((await rpc("list_motorcycle_listings", {})) as { slug: string; in_store: number; free: number; price: number | null }[])[0];
const reserve = async (over: object = {}) => (await rpc("create_motorcycle_reservation", { p: { ...CUSTOMER, ...over } })) as { id: string; number: string; status: string };
const pay = (id: string, pi = `pi_${id}`, cents = 30000) =>
  rpc("confirm_motorcycle_reservation", { p_id: id, p_payment_intent_id: pi, p_amount_cents: cents, p_currency: "eur" }) as Promise<{ status: string; attention: string | null; hold_until: string }>;

describe("motos en la tienda", () => {
  it("guarda unidades y precio, y los cambia sin duplicar", async () => {
    await rpc("admin_save_motorcycle", { p_slug: SLUG, p_in_store: 2, p_price: 8990 });
    await rpc("admin_save_motorcycle", { p_slug: SLUG, p_in_store: 1, p_price: null });
    expect(await listing()).toEqual({ slug: SLUG, in_store: 1, free: 1, price: null });
  });

  it("no admite unidades negativas ni precio cero", async () => {
    await expect(rpc("admin_save_motorcycle", { p_slug: SLUG, p_in_store: -1, p_price: null })).rejects.toThrow();
    await expect(rpc("admin_save_motorcycle", { p_slug: SLUG, p_in_store: 1, p_price: 0 })).rejects.toThrow();
  });
});

describe("reserva con señal", () => {
  beforeEach(() => rpc("admin_save_motorcycle", { p_slug: SLUG, p_in_store: 1, p_price: null }));

  it("aparta la única unidad: la segunda persona no puede reservarla", async () => {
    const r = await reserve();
    expect(r).toMatchObject({ status: "pending", number: "RM-00001" });
    expect((await listing()).free).toBe(0);
    await expect(reserve({ customer_email: "otro@example.com" })).rejects.toThrow("moto_not_available");
  });

  it("no deja reservar una moto que no está en la tienda", async () => {
    await expect(reserve({ slug: "sherco-300-se" })).rejects.toThrow("moto_not_available");
  });

  it("al pagar guarda hasta cuándo se aparta, y repetir el aviso no cambia nada", async () => {
    const { id } = await reserve();
    const paid = await pay(id);
    expect(paid).toMatchObject({ status: "paid", attention: null });
    const [{ days }] = await rows<{ days: number }>("SELECT hold_until - (NOW() AT TIME ZONE 'Europe/Madrid')::DATE AS days FROM motorcycle_reservations");
    expect(days).toBe(15);
    expect(await pay(id, "pi_otro")).toMatchObject({ status: "paid", stripe_payment_intent_id: `pi_${id}` });
  });

  it("el email de confirmación sale una vez, y se puede repetir si falla", async () => {
    const { id } = await reserve();
    expect(await rpc("claim_reservation_email", { p_id: id })).toBe(false); // sin pagar no hay email
    await pay(id);
    expect(await rpc("claim_reservation_email", { p_id: id })).toBe(true);
    expect(await rpc("claim_reservation_email", { p_id: id })).toBe(false);
    await rpc("release_reservation_email", { p_id: id });
    expect(await rpc("claim_reservation_email", { p_id: id })).toBe(true);
  });

  it("si se deja a medias, la moto vuelve a estar libre a los 45 minutos o al cancelar", async () => {
    const first = await reserve();
    await rpc("cancel_motorcycle_reservation", { p_id: first.id });
    expect((await listing()).free).toBe(1);
    await reserve();
    await db.query("UPDATE motorcycle_reservations SET created_at = NOW() - INTERVAL '46 minutes' WHERE status = 'pending'");
    expect((await listing()).free).toBe(1);
  });

  it("un cobro tardío, cuando ya la tiene otro, queda marcado para llamar", async () => {
    const late = await reserve();
    await rpc("cancel_motorcycle_reservation", { p_id: late.id });
    await pay((await reserve({ customer_email: "otra@example.com" })).id);
    expect((await pay(late.id)).attention).toMatch(/sin ninguna unidad libre/);
  });

  it("avisa si el importe cobrado no es el de la señal", async () => {
    expect((await pay((await reserve()).id, "pi_1", 100)).attention).toMatch(/importe/);
  });

  it("devolver la señal entera libera la moto; una parte, no", async () => {
    const { id } = await reserve();
    await pay(id, "pi_1");
    expect(await rpc("refund_motorcycle_reservation", { p_payment_intent_id: "pi_1", p_refunded_cents: 10000 })).toBe(true);
    expect((await listing()).free).toBe(0);
    await rpc("refund_motorcycle_reservation", { p_payment_intent_id: "pi_1", p_refunded_cents: 30000 });
    expect((await listing()).free).toBe(1);
    expect(await rpc("get_motorcycle_reservation", { p_id: id })).toMatchObject({ status: "refunded", attention: null });
    expect(await rpc("refund_motorcycle_reservation", { p_payment_intent_id: "pi_de_un_pedido", p_refunded_cents: 100 })).toBe(false);
  });

  it("entregada: resta la unidad una sola vez", async () => {
    const { id } = await reserve();
    await pay(id);
    expect(await rpc("admin_complete_reservation", { p_id: id })).toBe(true);
    expect(await rpc("admin_complete_reservation", { p_id: id })).toBe(false);
    expect(await listing()).toMatchObject({ in_store: 0, free: 0 });
  });

  it("el panel solo lista las pagadas, primero las que siguen apartadas", async () => {
    await rpc("admin_save_motorcycle", { p_slug: SLUG, p_in_store: 3, p_price: null });
    const [done, active] = [await reserve(), await reserve()];
    await reserve();
    await pay(active.id);
    await pay(done.id);
    await rpc("admin_complete_reservation", { p_id: done.id });
    const list = (await rpc("admin_list_reservations", {})) as { id: string; stripe_checkout_session_id?: string }[];
    expect(list.map((r) => r.id)).toEqual([active.id, done.id]);
    expect(list[0]).not.toHaveProperty("stripe_checkout_session_id");
  });
});

describe("«Te lo montamos»", () => {
  const fitting = { day: "2027-01-19", hour: "11:00", vehicle: "Rieju MR Pro 300i 2022" };
  async function spare() {
    const { productId } = await seedProduct(db, { slug: "kit", price: 64.9, stock: 3 });
    await db.query("UPDATE equipment_products SET category = 'recambios', name = 'Kit de mantenimiento' WHERE id = $1", [productId]);
    return productId;
  }
  async function order(repo: ReturnType<typeof createOrdersRepo>, productId: string, over: object = {}) {
    return repo.createOrder({
      idempotencyKey: crypto.randomUUID(), accessTokenHash: "a".repeat(64), customerEmail: "marta@example.com", customerName: "Marta Ruiz", customerPhone: "600111222",
      deliveryMethod: "pickup", shippingAddress: null, notes: null, currency: "eur", shippingAmount: 0, discountAmount: 0, taxRate: 0.21, pricesIncludeTax: true, reservationMinutes: 30, fitting, ...over,
    }, [{ productId, variantId: null, quantity: 1, expectedUnitPrice: 64.9 }]);
  }

  it("la cita entra en la agenda al pagar, una vez, con lo que hay que montar", async () => {
    const id = await spare();
    const repo = createOrdersRepo(rpc);
    expect((await repo.getCatalog([id]))[0].category).toBe("recambios");
    const o = await order(repo, id);
    expect(await repo.bookFitting(o.orderId)).toBe(false); // sin pagar, no
    await repo.confirmPayment({ orderId: o.orderId, sessionId: "cs", paymentIntentId: "pi", amountTotalCents: 6490, currency: "eur" });
    expect(await repo.bookFitting(o.orderId)).toBe(true);
    expect(await repo.bookFitting(o.orderId)).toBe(false);
    const citas = await rows<Record<string, string>>("SELECT fecha::text, hora, vehiculo, email, estado, resumen FROM citas");
    expect(citas).toHaveLength(1);
    expect(citas[0]).toMatchObject({ fecha: "2027-01-19", hora: "11:00", vehiculo: fitting.vehicle, email: "marta@example.com", estado: "pendiente" });
    expect(citas[0].resumen).toMatch(new RegExp(`Montaje del pedido ${o.orderNumber}: 1 × .*Kit de mantenimiento`));
    expect((await repo.getOrder(o.orderId))?.fitting).toEqual(fitting);
  });

  it("un pedido sin montaje no crea ninguna cita", async () => {
    const id = await spare();
    const repo = createOrdersRepo(rpc);
    const o = await order(repo, id, { fitting: null });
    await repo.confirmPayment({ orderId: o.orderId, sessionId: "cs", paymentIntentId: "pi", amountTotalCents: 6490, currency: "eur" });
    expect(await repo.bookFitting(o.orderId)).toBe(false);
    expect((await repo.getOrder(o.orderId))?.fitting).toBeNull();
  });
});

describe("carrito guardado", () => {
  const items = [{ productId: "p1", color: null, size: "M", quantity: 1 }];
  const save = (remind: boolean, email = "marta@example.com") => rpc("save_cart", { p_email: email, p_items: items, p_remind: remind }) as Promise<string>;
  const older = (hours: number) => db.query(`UPDATE saved_carts SET created_at = NOW() - INTERVAL '${hours} hours'`);
  const claim = async () => ((await rpc("claim_cart_reminders", {})) as { id: string }[]).map((c) => c.id);

  it("devuelve lo guardado", async () => {
    expect(await rpc("get_saved_cart", { p_id: await save(false) })).toEqual(items);
  });

  it("recuerda una vez, al día siguiente y solo a quien lo marcó", async () => {
    await save(false, "sin@example.com");
    const id = await save(true);
    expect(await claim()).toEqual([]);
    await older(20);
    expect(await claim()).toEqual([id]);
    expect(await claim()).toEqual([]);
    await rpc("release_cart_reminder", { p_id: id });
    expect(await claim()).toEqual([id]);
  });

  it("no molesta a quien ya ha comprado ni recuerda un carrito viejo", async () => {
    await save(true);
    await older(24 * 8);
    expect(await claim()).toEqual([]);
    await older(20);
    await db.query("INSERT INTO orders (idempotency_key, access_token_hash, customer_email, customer_name, delivery_method, subtotal, total, status, payment_status, paid_at) VALUES ('clave-de-prueba-1', repeat('a', 64), 'Marta@example.com', 'Marta', 'pickup', 1, 1, 'paid', 'paid', NOW())");
    expect(await claim()).toEqual([]);
  });

  it("guardar otro carrito anula el recordatorio del anterior", async () => {
    await save(true);
    const last = await save(true);
    await older(20);
    expect(await claim()).toEqual([last]);
  });
});

describe("aviso de revisión, bajas y borrado", () => {
  const appointment = (email: string, over = "TRUE, CURRENT_DATE") =>
    db.query(`INSERT INTO citas (nombre, email, fecha, hora, vehiculo, motivo, avisar_revision, avisar_el) VALUES ('Marta', $1, CURRENT_DATE - 180, '10:00', 'Rieju MR', 'revision', ${over})`, [email]);
  const due = async () => ((await rpc("claim_service_reminders", {})) as { email: string }[]).map((c) => c.email);

  it("avisa el día elegido, una vez, y solo a quien lo pidió", async () => {
    await appointment("hoy@example.com");
    await appointment("luego@example.com", "TRUE, CURRENT_DATE + 30");
    await appointment("no@example.com", "FALSE, CURRENT_DATE");
    expect(await due()).toEqual(["hoy@example.com"]);
    expect(await due()).toEqual([]);
  });

  it("la baja corta novedades, revisiones y carritos, sin mirar mayúsculas", async () => {
    await appointment("Marta@Example.com");
    await db.query("INSERT INTO subscribers (email, confirmado) VALUES ('Marta@example.com', TRUE), ('otra@example.com', TRUE)");
    await rpc("save_cart", { p_email: "marta@example.com", p_items: [], p_remind: true });
    await rpc("unsubscribe", { p_email: "marta@example.com" });
    expect(await due()).toEqual([]);
    expect(await rows("SELECT email FROM subscribers")).toEqual([{ email: "otra@example.com" }]);
    expect(await rows("SELECT remind FROM saved_carts")).toEqual([{ remind: false }]);
    expect(await rows("SELECT count(*)::int AS n FROM citas")).toEqual([{ n: 1 }]); // la cita sigue
  });

  it("borra lo que dice la política de privacidad y nada más", async () => {
    await db.exec(`
      INSERT INTO citas (nombre, email, fecha, hora, vehiculo, motivo) VALUES ('Vieja', 'v@example.com', CURRENT_DATE - INTERVAL '4 years', '10:00', 'x', 'otro'), ('Reciente', 'r@example.com', CURRENT_DATE - INTERVAL '2 years', '10:00', 'x', 'otro');
      INSERT INTO subscribers (email, confirmado, created_at) VALUES ('antigua@example.com', FALSE, '2026-04-01'), ('confirmada@example.com', TRUE, '2026-12-31');
      INSERT INTO saved_carts (email, items, created_at) VALUES ('a@example.com', '[]', NOW() - INTERVAL '31 days'), ('b@example.com', '[]', NOW());`);
    await rpc("purge_personal_data", {});
    expect(await rows("SELECT nombre FROM citas")).toEqual([{ nombre: "Reciente" }]);
    expect(await rows("SELECT email FROM subscribers ORDER BY email")).toEqual([{ email: "antigua@example.com" }, { email: "confirmada@example.com" }]);
    expect(await rows("SELECT email FROM saved_carts")).toEqual([{ email: "b@example.com" }]);
  });
});

describe("permisos", () => {
  it.each(["anon", "authenticated"])("%s no lee las tablas ni llama a las funciones", async (role) => {
    for (const table of ["motorcycle_listings", "motorcycle_reservations", "saved_carts"]) {
      await expect(asRole(db, role, () => db.query(`SELECT * FROM ${table}`))).rejects.toThrow(/permission denied/);
    }
    for (const fn of ["list_motorcycle_listings", "admin_list_reservations", "claim_cart_reminders", "claim_service_reminders", "purge_personal_data"]) {
      await expect(pgliteRpc(db, role)(fn, {})).rejects.toThrow(/permission denied/);
    }
    await expect(pgliteRpc(db, role)("unsubscribe", { p_email: "x@example.com" })).rejects.toThrow(/permission denied/);
  });

  it("aplicar la migración dos veces no rompe nada", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    await rpc("admin_save_motorcycle", { p_slug: SLUG, p_in_store: 1, p_price: 100 });
    await db.exec(readFileSync(resolve(__dirname, "../../supabase/migrations/20261230_segunda_etapa.sql"), "utf8"));
    expect(await listing()).toMatchObject({ in_store: 1, price: 100 });
  });
});

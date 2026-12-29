/** Segunda etapa: reserva de motos, recambios por moto, montaje, recordatorios y bajas. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

const catalog = vi.hoisted(() => ({ products: [] as unknown[] }));
vi.mock("@/lib/catalog/equipment", async (original) => ({ ...(await original<object>()), getProductsByIds: async () => catalog.products }));

import { fittingDays } from "@/lib/agenda";
import { MOCK_EQUIPMENT } from "@/lib/catalog/equipment.mock";
import { bikeLabel, fitsBike, fitText, sparesUrl, yearsText } from "@/lib/catalog/my-bike";
import { emptyForm, toPayload, validate } from "@/lib/catalog/product-form";
import { buildRequest, EMPTY_FORM } from "@/lib/commerce/checkout-form";
import { remindCarts, remindServices, type TaskDeps } from "@/lib/commerce/daily-tasks";
import { cancelReservation, refundReservation, reservationPaid, reservationSchema, startReservation, type Reservation, type ReservationDeps } from "@/lib/commerce/moto-reservations";
import { DbError, type OrdersRepo } from "@/lib/commerce/orders-repo";
import { STORE_CONFIG } from "@/lib/commerce/store-config";
import { handleStripeEvent, type WebhookDeps } from "@/lib/commerce/stripe-webhook";
import type { EmailMessage } from "@/lib/email/layout";
import { readUnsubscribe, unsubscribeUrl } from "@/lib/unsubscribe";

const SLUG = "rieju-mr-pro-300i-2026";
const ID = "33333333-3333-4333-8333-333333333333";

describe("tu moto", () => {
  const part = { compatibleModels: [SLUG], compatibleFrom: 2022, compatibleTo: null };

  it("mira modelo y años; sin año, basta con el modelo", () => {
    expect([2021, 2022, 2026, null].map((year) => fitsBike(part, { slug: SLUG, year }))).toEqual([false, true, true, true]);
    expect(fitsBike(part, { slug: "otra", year: 2024 })).toBe(false);
    expect(fitsBike({ ...part, compatibleTo: 2023 }, { slug: SLUG, year: 2024 })).toBe(false);
  });

  it("si no sabe el año y la pieza depende de él, se lo dice", () => {
    expect(fitText(part, { name: "Rieju MR Pro 300i 2026", year: 2024 })).toBe("Vale para tu Rieju MR Pro 300i 2024");
    expect(fitText(part, { name: "Rieju MR Pro 300i 2026", year: null })).toBe("Vale para tu Rieju MR Pro 300i (desde 2022)");
  });

  it("textos y enlaces", () => {
    expect([[2021, 2026], [2021, 2021], [null, 2019], [null, null]].map(([compatibleFrom, compatibleTo]) => yearsText({ compatibleFrom, compatibleTo }))).toEqual(["2021–2026", "2021", "hasta 2019", ""]);
    expect(bikeLabel({ name: "Rieju MR Pro 300i 2026", year: null })).toBe("Rieju MR Pro 300i");
    expect(sparesUrl({ slug: SLUG, year: 2024 }, "frenos")).toBe(`/recambios?moto=${SLUG}&ano=2024&tipo=frenos`);
  });

  it("el editor no admite años al revés ni a medias, y los guarda como números", () => {
    const form = (compatibleFrom: string, compatibleTo: string) => emptyForm({ name: "Kit", brand: "Rieju", category: "recambios", compatibleModels: [SLUG], compatibleFrom, compatibleTo });
    expect(validate(form("2024", "2021")).compatibleTo).toContain("posterior");
    expect(validate(form("21", "")).compatibleFrom).toContain("Cuatro cifras");
    expect(validate(form("2021", ""))).toEqual({});
    expect(toPayload(form("2021", ""), "x", false)).toMatchObject({ compatible_from: 2021, compatible_to: null });
  });
});

describe("montaje al comprar", () => {
  const NOW = new Date("2027-01-12T09:00:00Z"); // martes
  it("ofrece días con hueco desde que el pedido está en la tienda", () => {
    const days = fittingDays("2027-01-14", NOW);
    expect(days.slice(0, 3).map((d) => d.day)).toEqual(["2027-01-14", "2027-01-15", "2027-01-18"]); // salta el fin de semana
    expect(days[1].hours.every((h) => h < "14:00")).toBe(true); // el viernes por la tarde está cerrado
    expect(days).toHaveLength(20);
  });

  it("solo viaja al servidor si recoge en la tienda y lleva recambio", () => {
    const f = { ...EMPTY_FORM, fit: true, fitVehicle: "Rieju MR", fitDay: "2027-01-14", fitHour: "10:00" };
    const send = (delivery: "pickup" | "shipping", canFit: boolean) => buildRequest(f, { delivery, items: [], idempotencyKey: "k", gaClientId: null, canFit }).fitting;
    expect(send("pickup", true)).toEqual({ vehicle: "Rieju MR", day: "2027-01-14", hour: "10:00" });
    expect([send("shipping", true), send("pickup", false)]).toEqual([null, null]);
  });
});

describe("reserva de una moto", () => {
  const reservation = (over: Partial<Reservation> = {}): Reservation => ({
    id: ID, number: "RM-00001", slug: SLUG, motorcycle: "Rieju MR Pro 300i 2026", price: 9149, deposit: 300, hold_days: 15, hold_until: "2027-01-27", customer_name: "Marta <b>Ruiz</b>", customer_email: "marta@example.com",
    customer_phone: "600111222", status: "paid", attention: null, stripe_payment_intent_id: "pi_1", paid_at: "2027-01-12T09:00:00Z", created_at: "2027-01-12T08:58:00Z", ...over,
  });
  const input = { slug: SLUG, name: "Marta Ruiz", email: "marta@example.com", phone: "600 111 222", acceptTerms: "on" as const };

  let sent: EmailMessage[], calls: [string, Record<string, unknown>][], answers: Record<string, unknown>;
  const gateway = { createCheckoutSession: vi.fn(), expireCheckoutSession: vi.fn(), refund: vi.fn(), paymentInfo: vi.fn(), recentActivity: vi.fn() };
  const deps = (over: Partial<ReservationDeps> = {}): ReservationDeps => ({
    rpc: async (fn, args) => {
      calls.push([fn, args]);
      const a = answers[fn];
      if (a instanceof Error) throw a;
      return a ?? null;
    },
    gateway, send: async (m) => void sent.push(m), storeEmail: "tienda@example.com", siteUrl: "https://web.test", link: (id) => `https://web.test/reserva?r=${id}&k=firma`, now: () => 1_800_000_000_000, ...over,
  });
  const called = () => calls.map(([fn]) => fn);

  beforeEach(() => {
    sent = [];
    calls = [];
    answers = { create_motorcycle_reservation: reservation({ status: "pending" }), confirm_motorcycle_reservation: reservation(), get_motorcycle_reservation: reservation(), claim_reservation_email: true };
    vi.resetAllMocks();
    gateway.createCheckoutSession.mockResolvedValue({ id: "cs_1", url: "https://stripe.test/cs_1" });
  });

  it("cobra solo la señal, y el importe lo pone el servidor", async () => {
    expect(await startReservation(input, deps())).toEqual({ ok: true, data: { url: "https://stripe.test/cs_1" } });
    const [params, key] = gateway.createCheckoutSession.mock.calls[0];
    expect(params.line_items[0].price_data.unit_amount).toBe(STORE_CONFIG.motorcycleReservation.deposit * 100);
    expect(params.metadata).toEqual({ reservation_id: ID, reservation_number: "RM-00001" });
    expect(params.expires_at).toBe(1_800_000_000 + 31 * 60);
    expect(params.cancel_url).toMatch(/&cancelar=1$/);
    expect(key).toBe(`reserva_${ID}`);
    expect(called()).toEqual(["create_motorcycle_reservation", "attach_reservation_session"]);
  });

  it("si otra persona la tiene, lo dice y no abre ningún pago", async () => {
    answers.create_motorcycle_reservation = new DbError("moto_not_available", "P0001");
    expect(await startReservation(input, deps())).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("acaba de reservar") });
    expect(gateway.createCheckoutSession).not.toHaveBeenCalled();
  });

  it("si Stripe falla, la moto vuelve a quedar libre", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    gateway.createCheckoutSession.mockRejectedValue(new Error("caído"));
    expect(await startReservation(input, deps())).toMatchObject({ ok: false, status: 502 });
    expect(called()).toContain("cancel_motorcycle_reservation");
  });

  it("sin claves de Stripe o con una moto que no existe, no se puede", async () => {
    expect(await startReservation(input, deps({ gateway: null }))).toMatchObject({ ok: false, status: 404 });
    expect(await startReservation({ ...input, slug: "no-existe" }, deps())).toMatchObject({ ok: false, status: 404 });
    expect(calls).toEqual([]);
  });

  it("pagada: un email a la tienda y otro al cliente, una sola vez y sin HTML suyo", async () => {
    const s = { metadata: { reservation_id: ID }, payment_intent: "pi_1", amount_total: 30000, currency: "eur" } as unknown as Stripe.Checkout.Session;
    expect(await reservationPaid(s, deps())).toBe("paid");
    expect(sent.map((m) => m.to)).toEqual(["tienda@example.com", "marta@example.com"]);
    expect(sent.every((m) => !m.html.includes("<b>Ruiz</b>"))).toBe(true);
    expect(sent[1].html).toContain("miércoles 27 de enero");
    answers.claim_reservation_email = false;
    await reservationPaid(s, deps());
    expect(sent).toHaveLength(2);
  });

  it("si el email falla, se repite cuando Stripe vuelve a avisar", async () => {
    const s = { metadata: { reservation_id: ID }, payment_intent: "pi_1", amount_total: 30000, currency: "eur" } as unknown as Stripe.Checkout.Session;
    await expect(reservationPaid(s, deps({ send: async () => { throw new Error("sin correo"); } }))).rejects.toThrow("sin correo");
    expect(called()).toContain("release_reservation_email");
  });

  it("volver sin pagar solo la suelta si Stripe confirma que ya no se puede cobrar", async () => {
    const pending = reservation({ status: "pending", stripe_checkout_session_id: "cs_1" });
    gateway.expireCheckoutSession.mockResolvedValue("not_open");
    await cancelReservation(pending, deps());
    expect(calls).toEqual([]);
    gateway.expireCheckoutSession.mockResolvedValue("expired");
    await cancelReservation(pending, deps());
    expect(called()).toEqual(["cancel_motorcycle_reservation"]);
  });

  it("devolver la señal: entera, una vez, y avisa si el email no sale", async () => {
    gateway.refund.mockResolvedValue({ id: "re_1", refundedCents: 30000 });
    expect(await refundReservation(ID, deps())).toEqual({ ok: true, text: "Señal devuelta. Le hemos mandado un email a Marta." });
    expect(gateway.refund).toHaveBeenCalledWith("pi_1", 30000, `reserva_${ID}`);
    expect((await refundReservation(ID, deps({ send: async () => { throw new Error("x"); } }))).text).toContain("avísale tú");
    answers.get_motorcycle_reservation = reservation({ status: "completed" });
    expect((await refundReservation(ID, deps())).ok).toBe(false);
    expect(gateway.refund).toHaveBeenCalledTimes(2);
  });

  it("pide nombre, email, teléfono y aceptar las condiciones", () => {
    expect(reservationSchema.safeParse(input).success).toBe(true);
    for (const bad of [{ name: "" }, { email: "marta" }, { phone: "" }, { acceptTerms: undefined }, { slug: "../x" }]) expect(reservationSchema.safeParse({ ...input, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
});

describe("avisos de Stripe: una señal no es un pedido", () => {
  const repo = { confirmPayment: vi.fn(), markAwaitingPayment: vi.fn(), cancelPendingOrder: vi.fn(), recordRefund: vi.fn() };
  const reservations = { paid: vi.fn(async () => "paid" as const), expired: vi.fn(), refunded: vi.fn(async () => true) };
  const deps = { repo: repo as unknown as OrdersRepo, verify: vi.fn(), notifyPaid: vi.fn(), reservations } as unknown as WebhookDeps;
  const event = (type: string, object: object) => ({ type, data: { object } }) as unknown as Stripe.Event;
  const session = (payment_status: string) => ({ id: "cs", metadata: { reservation_id: ID }, client_reference_id: null, payment_intent: "pi_1", payment_status });
  beforeEach(() => void vi.clearAllMocks());

  it("pagada, caducada y sin pagar todavía", async () => {
    expect(await handleStripeEvent(event("checkout.session.completed", session("unpaid")), deps)).toBe("ignored");
    expect(reservations.paid).not.toHaveBeenCalled();
    expect(await handleStripeEvent(event("checkout.session.completed", session("paid")), deps)).toBe("paid");
    expect(await handleStripeEvent(event("checkout.session.async_payment_succeeded", session("paid")), deps)).toBe("paid");
    expect(await handleStripeEvent(event("checkout.session.expired", session("unpaid")), deps)).toBe("expired");
    expect(reservations.paid).toHaveBeenCalledTimes(2);
    expect(reservations.expired).toHaveBeenCalledWith(ID);
    for (const fn of [repo.confirmPayment, repo.markAwaitingPayment, repo.cancelPendingOrder]) expect(fn).not.toHaveBeenCalled();
  });

  it("la devolución de un pedido no toca las reservas", async () => {
    repo.recordRefund.mockResolvedValueOnce({ found: true, full: true, orderId: "o1" });
    expect(await handleStripeEvent(event("charge.refunded", { payment_intent: "pi_1", amount_refunded: 30000 }), deps)).toBe("refunded");
    expect(reservations.refunded).not.toHaveBeenCalled();
    repo.recordRefund.mockResolvedValueOnce({ found: false, full: false, orderId: null });
    expect(await handleStripeEvent(event("charge.refunded", { payment_intent: "pi_1", amount_refunded: 30000 }), deps)).toBe("reservation_refunded");
    expect(reservations.refunded).toHaveBeenCalledWith("pi_1", 30000);
  });
});

describe("baja con un clic", () => {
  const token = (url: string) => new URL(url).searchParams.get("t");
  it("el enlace lleva el email firmado, sin mirar mayúsculas", () => {
    const t = token(unsubscribeUrl(" Marta@Example.com", "https://web.test", "clave"));
    expect(readUnsubscribe(t, "clave")).toBe("marta@example.com");
  });

  it("no vale retocado, con otra clave ni sin clave", () => {
    const t = token(unsubscribeUrl("marta@example.com", "https://web.test", "clave"))!;
    const other = `${Buffer.from("otra@example.com").toString("base64url")}.${t.split(".")[1]}`;
    for (const [bad, secret] of [[other, "clave"], [t, "otra"], [t, null], ["", "clave"], [null, "clave"], ["a.b", "clave"]] as const) expect(readUnsubscribe(bad, secret), String(bad)).toBeNull();
  });
});

describe("recordatorios", () => {
  let sent: EmailMessage[], calls: string[];
  const spare = MOCK_EQUIPMENT.find((p) => p.slug === "demo-pastillas-freno")!;
  const deps = (due: Record<string, unknown[]>, send: (m: EmailMessage) => Promise<void> = async (m) => void sent.push(m)) =>
    ({ rpc: async (fn: string) => (calls.push(fn), due[fn] ?? null), send, links: { siteUrl: "https://web.test" }, wait: async () => undefined }) as unknown as TaskDeps;
  beforeEach(() => {
    sent = [];
    calls = [];
    catalog.products = [spare];
    vi.stubEnv("ORDER_LINK_SECRET", "clave-de-prueba-larga-para-los-enlaces");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  const cart = { claim_cart_reminders: [{ id: ID, email: "marta@example.com", items: [{ productId: spare.id, color: null, size: null, quantity: 2 }] }] };

  it("el carrito: precio de hoy, enlace para abrirlo y baja", async () => {
    await remindCarts(deps(cart));
    expect(sent[0]).toMatchObject({ to: "marta@example.com", subject: "Tu carrito sigue aquí", unsubscribeUrl: expect.stringContaining("/baja?t=") });
    expect(sent[0].html).toContain("99,80");
    expect(sent[0].html).toContain(`/carrito?g=${ID}`);
    expect(sent[0].html).toContain("/baja?t=");
  });

  it("no escribe si ya no se vende nada de lo que guardó", async () => {
    catalog.products = [];
    await remindCarts(deps(cart));
    expect(sent).toEqual([]);
  });

  it("si el email no sale, se intenta otra vez al día siguiente", async () => {
    const fail = async () => { throw new Error("sin correo"); };
    await remindCarts(deps(cart, fail)).catch(() => undefined);
    await remindServices(deps({ claim_service_reminders: [{ id: "c1", email: "a@example.com", nombre: "Ana", vehiculo: "Rieju MR", fecha: "2026-07-01" }] }, fail)).catch(() => undefined);
    expect(calls).toEqual(["claim_cart_reminders", "release_cart_reminder", "claim_service_reminders", "release_service_reminder"]);
  });

  it("la revisión: dice la moto y la última visita, y escapa lo que escribió el cliente", async () => {
    await remindServices(deps({ claim_service_reminders: [{ id: "c1", email: "a@example.com", nombre: "Ana <i>x</i>", vehiculo: "Rieju <script>", fecha: "2026-07-01" }] }));
    expect(sent[0].html).toContain("miércoles 1 de julio de 2026");
    expect(sent[0].html).not.toMatch(/<script>|<i>x/);
    expect(sent[0].unsubscribeUrl).toContain("/baja?t=");
  });
});

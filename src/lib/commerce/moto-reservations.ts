/**
 * Reserva de una moto con señal (solo servidor). Apagada mientras
 * STORE_CONFIG.motorcycleReservation.enabled sea false.
 *
 *   startReservation    aparta una unidad y abre el pago de la señal en Stripe
 *   reservationPaid     la llaman el webhook y el repaso nocturno
 *   cancelReservation   el cliente vuelve de Stripe sin pagar
 *   refundReservation   desde el panel
 *
 * La venta, la matriculación y la entrega se cierran siempre en la tienda.
 */
import type Stripe from "stripe";
import { z } from "astro/zod";
import { getMotorcycleBySlug } from "../catalog/motorcycles";
import { formatPriceRound } from "../catalog/types";
import { box, button, dataTable, h1, h2, layout, link, list, para, strong, type EmailContent, type EmailSender } from "../email/layout";
import { emailField, textField } from "../forms";
import { esc } from "../sanitize";
import { SITE } from "../site";
import { phoneSchema } from "./checkout-schema";
import type { ServiceResult } from "./checkout-service";
import { longDay } from "./delivery";
import { DbError, type RpcCaller } from "./orders-repo";
import { toCents } from "./pricing";
import { STORE_CONFIG, type StoreConfig } from "./store-config";
import { idOf, type PaymentGateway } from "./stripe-checkout";

export type ReservationStatus = "pending" | "paid" | "completed" | "cancelled" | "refunded";

export interface Reservation {
  id: string;
  number: string;
  slug: string;
  motorcycle: string;
  price: number | null;
  deposit: number;
  hold_days: number;
  hold_until: string | null;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  status: ReservationStatus;
  attention: string | null;
  stripe_checkout_session_id?: string | null;
  stripe_payment_intent_id: string | null;
  paid_at: string | null;
  created_at: string;
}

export interface ReservationDeps {
  rpc: RpcCaller;
  /** null sin claves de Stripe. */
  gateway: PaymentGateway | null;
  send: EmailSender;
  storeEmail: string;
  siteUrl: string;
  /** Enlace firmado a /reserva. */
  link: (id: string) => string;
  config?: StoreConfig;
  now?: () => number;
}

export const reservationSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{1,120}$/),
  name: textField(2, 120, "Escribe tu nombre y apellidos."),
  email: emailField,
  phone: phoneSchema,
  acceptTerms: z.literal("on", { errorMap: () => ({ message: "Marca la casilla para aceptar las condiciones de la reserva." }) }),
});
export type ReservationInput = z.output<typeof reservationSchema>;

const firstName = (name: string) => name.trim().split(/\s+/)[0];

export const getReservation = async (id: string, rpc: RpcCaller): Promise<Reservation | null> =>
  (await rpc("get_motorcycle_reservation", { p_id: id })) as Reservation | null;

/* ─────────────── Pagar la señal ─────────────── */

export async function startReservation(input: ReservationInput, deps: ReservationDeps): Promise<ServiceResult<{ url: string }>> {
  const { rpc, gateway, config = STORE_CONFIG } = deps;
  const { deposit, holdDays } = config.motorcycleReservation;
  const moto = getMotorcycleBySlug(input.slug);
  if (!moto || !gateway) return { ok: false, status: 404, error: "Esta moto no se puede reservar por la web. Llámanos y lo vemos." };

  let r: Reservation;
  try {
    r = (await rpc("create_motorcycle_reservation", {
      p: {
        slug: moto.slug, motorcycle: moto.name, price: moto.price, deposit, hold_days: holdDays,
        customer_name: input.name, customer_email: input.email, customer_phone: input.phone, terms_version: config.termsVersion,
      },
    })) as Reservation;
  } catch (e) {
    if (e instanceof DbError && e.message === "moto_not_available") {
      return { ok: false, status: 409, error: "Alguien la acaba de reservar. Escríbenos y te decimos cuándo entra otra." };
    }
    throw e;
  }

  const back = deps.link(r.id);
  const metadata = { reservation_id: r.id, reservation_number: r.number };
  const image = moto.images[0]?.startsWith("https://") ? { images: [moto.images[0]] } : {};
  try {
    const session = await gateway.createCheckoutSession({
      mode: "payment",
      locale: "es",
      customer_email: r.customer_email,
      metadata,
      payment_intent_data: { metadata, description: `Señal ${r.number} · ${moto.name}` },
      line_items: [{
        quantity: 1,
        price_data: { currency: "eur", unit_amount: toCents(deposit), product_data: { name: `Señal: ${moto.name}`, description: "Se descuenta del precio de la moto", ...image } },
      }],
      success_url: back,
      cancel_url: `${back}&cancelar=1`,
      // Stripe exige 30 minutos como mínimo; la base de datos aparta la unidad 45
      expires_at: Math.floor((deps.now?.() ?? Date.now()) / 1000) + 31 * 60,
    }, `reserva_${r.id}`);
    if (!session.url) throw new Error("sesión sin dirección");
    await rpc("attach_reservation_session", { p_id: r.id, p_session_id: session.id });
    return { ok: true, data: { url: session.url } };
  } catch (e) {
    console.error("[reserva]", r.number, (e as Error).message);
    await rpc("cancel_motorcycle_reservation", { p_id: r.id }).catch(() => undefined);
    return { ok: false, status: 502, error: "No hemos podido abrir el pago. Vuelve a probar o llámanos." };
  }
}

/** Solo se cancela si Stripe confirma que esa sesión ya no se puede pagar. */
export async function cancelReservation(r: Reservation, { rpc, gateway }: Pick<ReservationDeps, "rpc" | "gateway">): Promise<void> {
  if (r.status !== "pending") return;
  const state = r.stripe_checkout_session_id && gateway ? await gateway.expireCheckoutSession(r.stripe_checkout_session_id) : "expired";
  if (state === "expired") await rpc("cancel_motorcycle_reservation", { p_id: r.id });
}

/* ─────────────── Avisos de Stripe ─────────────── */

/** Repetirla no duplica nada: ni la reserva ni los emails. */
export async function reservationPaid(s: Stripe.Checkout.Session, deps: ReservationDeps): Promise<"paid" | "unknown_order"> {
  let r: Reservation;
  try {
    r = (await deps.rpc("confirm_motorcycle_reservation", {
      p_id: s.metadata!.reservation_id, p_payment_intent_id: idOf(s.payment_intent), p_amount_cents: s.amount_total, p_currency: s.currency,
    })) as Reservation;
  } catch (e) {
    if (e instanceof DbError && /reservation_not_found|invalid input syntax for type uuid/.test(e.message)) return "unknown_order";
    throw e;
  }
  if (r.status === "paid" && (await deps.rpc("claim_reservation_email", { p_id: r.id }))) {
    try {
      await deps.send({ to: deps.storeEmail, ...reservationForStore(r, deps.siteUrl) });
      await deps.send({ to: r.customer_email, ...reservationConfirmed(r, deps.link(r.id)) });
    } catch (e) {
      await deps.rpc("release_reservation_email", { p_id: r.id });
      throw e;
    }
  }
  return "paid";
}

/* ─────────────── Panel ─────────────── */

/** Devuelve la señal entera y avisa al cliente. La moto queda libre. */
export async function refundReservation(id: string, deps: ReservationDeps): Promise<{ ok: boolean; text: string }> {
  const r = await getReservation(id, deps.rpc);
  if (!r?.stripe_payment_intent_id || r.status !== "paid") return { ok: false, text: "Esta reserva no tiene una señal que devolver." };
  if (!deps.gateway) return { ok: false, text: "Faltan las claves de Stripe: devuélvela desde su panel." };
  const { refundedCents } = await deps.gateway.refund(r.stripe_payment_intent_id, toCents(r.deposit), `reserva_${r.id}`);
  await deps.rpc("refund_motorcycle_reservation", { p_payment_intent_id: r.stripe_payment_intent_id, p_refunded_cents: refundedCents });
  const sent = await deps.send({ to: r.customer_email, ...reservationRefunded(r) }).then(() => true, () => false);
  return { ok: true, text: `Señal devuelta. ${sent ? `Le hemos mandado un email a ${firstName(r.customer_name)}.` : "El email no ha salido: avísale tú."}` };
}

/* ─────────────── Emails ─────────────── */

/** Los mismos pasos que enseña la ficha. */
export const RESERVATION_STEPS: { title: string; text: string }[] = [
  { title: "Reservas", text: "Pagas la señal y te llamamos en un día laborable" },
  { title: "La ves", text: `Vienes a ${SITE.address.city} y cerramos el precio final` },
  { title: "La preparamos", text: "Matriculación y puesta a punto en nuestro taller" },
  { title: "Te la llevas", text: "Te explicamos la moto y te damos cita para la primera revisión" },
];

export function reservationConfirmed(r: Reservation, url: string): EmailContent {
  return {
    subject: `Reserva ${r.number}: ${r.motorcycle}`,
    replyTo: SITE.email,
    html: layout({
      preview: `Apartada a tu nombre hasta el ${longDay(r.hold_until!)}.`,
      body: h1("Tu moto está reservada")
        + para(`Hola, ${strong(firstName(r.customer_name))}. Hemos recibido la señal. La moto queda apartada a tu nombre hasta el ${strong(longDay(r.hold_until!))}.`)
        + box(`Reserva ${r.number}`, r.motorcycle, [esc(`Señal pagada: ${formatPriceRound(r.deposit)}. Se descuenta del precio.`)])
        + button(url, "Ver mi reserva") + h2("Qué pasa ahora") + list(RESERVATION_STEPS.slice(1).map((s) => `${strong(s.title)}. ${esc(s.text)}.`))
        + para("¿Al final no la quieres? Contesta a este email antes de esa fecha y te devolvemos la señal entera.", true),
    }),
  };
}

export function reservationForStore(r: Reservation, siteUrl: string): EmailContent {
  return {
    subject: `${r.attention ? "[REVISAR] " : ""}Moto reservada: ${r.motorcycle} · ${r.customer_name}`,
    replyTo: r.customer_email,
    html: layout({
      internal: true,
      preview: "Llama al cliente en un día laborable.",
      body: h1("Moto reservada") + (r.attention ? para(strong(r.attention)) : "") + dataTable([
        ["Moto", esc(r.motorcycle)], ["Reserva", esc(r.number)], ["Señal", formatPriceRound(r.deposit)], ["Apartada hasta", esc(longDay(r.hold_until!))],
        ["Cliente", esc(r.customer_name)], ["Teléfono", link(`tel:${r.customer_phone}`, r.customer_phone)], ["Email", link(`mailto:${r.customer_email}`, r.customer_email)],
      ]) + button(`${siteUrl}/admin/motos?ver=reservas`, "Abrir en el panel"),
    }),
  };
}

export function reservationRefunded(r: Reservation): EmailContent {
  return {
    subject: `Te hemos devuelto la señal de ${formatPriceRound(r.deposit)}`,
    replyTo: SITE.email,
    html: layout({
      preview: "Tu banco puede tardar unos días en reflejarlo.",
      body: h1("Señal devuelta") + para(`Hola, ${strong(firstName(r.customer_name))}. Hemos devuelto ${strong(formatPriceRound(r.deposit))} de la reserva ${esc(r.number)} (${esc(r.motorcycle)}) por el mismo medio con el que pagaste. Tu banco puede tardar unos días en reflejarlo.`),
    }),
  };
}

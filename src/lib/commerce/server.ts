/**
 * Dependencias reales del checkout (solo servidor): Stripe, Supabase y
 * Resend a partir de variables de entorno. Ningún secreto llega al cliente:
 * estas variables no llevan prefijo PUBLIC_.
 */
import Stripe from "stripe";
import { createOrdersRepo, isMissingInDb, type OrdersRepo, type RpcCaller } from "./orders-repo";
import { stripeGateway, type PaymentGateway } from "./stripe-checkout";
import { createAftersalesRepo, type AftersalesRepo } from "./aftersales-repo";
import type { AdminDeps } from "./admin-actions";
import { afterPayment, afterRefund, type AfterPaymentDeps } from "./after-payment";
import type { TaskDeps } from "./daily-tasks";
import { measurePurchase } from "./measure";
import type { EmailLinks, EmailSender } from "./order-emails";
import { reservationPaid, type ReservationDeps } from "./moto-reservations";
import { orderLink, orderSecret, sign } from "./order-access";
import type { WebhookDeps } from "./stripe-webhook";

import { getRpc } from "../db";

export { json, readJson } from "../http";
export { isSameOrigin } from "../origin";
export { isOnlineCheckoutReady, isReservationReady } from "./readiness";

const env = import.meta.env;

let stripe: Stripe | null = null;
function getStripe(): Stripe {
  if (!env.STRIPE_SECRET_KEY) throw new Error("STRIPE_SECRET_KEY no configurada");
  stripe ??= new Stripe(env.STRIPE_SECRET_KEY, { maxNetworkRetries: 2, appInfo: { name: "motokass-web" } });
  return stripe;
}

async function requireRpc(): Promise<RpcCaller> {
  const rpc = await getRpc();
  if (!rpc) throw new Error("Supabase no configurado");
  return rpc;
}

let repo: OrdersRepo | null = null;
export async function getOrdersRepo(): Promise<OrdersRepo> {
  if (!repo) {
    repo = createOrdersRepo(await requireRpc());
  }
  return repo;
}

let aftersales: AftersalesRepo | null = null;
export async function getAftersalesRepo(): Promise<AftersalesRepo> {
  if (!aftersales) {
    aftersales = createAftersalesRepo(await requireRpc());
  }
  return aftersales;
}

export function getPaymentGateway(): PaymentGateway {
  return stripeGateway(getStripe());
}

export const sendWithResend: EmailSender = async (msg) => {
  const { default: resend } = await import("../resend");
  const { error } = await resend.emails.send({
    from: env.RESEND_FROM!,
    to: msg.to,
    subject: msg.subject,
    html: msg.html,
    replyTo: msg.replyTo,
    // El segundo permite darse de baja desde el propio Gmail (RFC 8058)
    ...(msg.unsubscribeUrl && { headers: { "List-Unsubscribe": `<${msg.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }),
    ...(msg.attachments?.length && { attachments: msg.attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content) })) }),
  });
  if (error) throw new Error(error.message);
};

/** Buzón de la tienda que recibe pedidos, cambios y desistimientos. */
export const storeEmail = (): string => env.STORE_ORDERS_EMAIL || env.TALLER_EMAIL || env.RESEND_FROM!;
/** Buzón de las consultas y las citas de taller. */
export const inboxEmail = (): string => env.TALLER_EMAIL || env.RESEND_FROM!;

/** Enlaces de los emails: llevan al cliente a su pedido sin contraseña. */
export function emailLinks(siteUrl: string): EmailLinks {
  return { siteUrl, order: (id, page) => orderLink(id, siteUrl, orderSecret(), page ? `/mi-pedido/${page}` : "/mi-pedido") };
}

export async function getAfterPaymentDeps(siteUrl: string): Promise<AfterPaymentDeps> {
  return {
    repo: await getOrdersRepo(),
    aftersales: await getAftersalesRepo(),
    send: sendWithResend,
    storeEmail: storeEmail(),
    links: emailLinks(siteUrl),
    measure: measurePurchase,
  };
}

/** Todo lo que necesitan las acciones del panel. Sin claves de Stripe, `gateway` es null. */
export async function getAdminDeps(request: Request): Promise<AdminDeps> {
  const tasks = await getTaskDeps(request);
  if (!tasks) throw new Error("Supabase no configurado");
  return { ...tasks, gateway: env.STRIPE_SECRET_KEY ? getPaymentGateway() : null };
}

/** Tareas diarias y avisos de stock. null si no hay base de datos. */
export async function getTaskDeps(request: Request): Promise<TaskDeps | null> {
  const rpc = await getRpc();
  if (!rpc) return null;
  return { rpc, orders: await getOrdersRepo(), aftersales: await getAftersalesRepo(), send: sendWithResend, storeEmail: storeEmail(), links: emailLinks(getSiteUrl(request)) };
}

/** Enlace de /reserva: solo lo abre quien lo recibe. */
export const reservationKey = (id: string): string => sign(orderSecret() ?? "", `reserva:${id}`);

export async function getReservationDeps(siteUrl: string): Promise<ReservationDeps> {
  return {
    rpc: await requireRpc(),
    gateway: env.STRIPE_SECRET_KEY ? getPaymentGateway() : null,
    send: sendWithResend,
    storeEmail: storeEmail(),
    siteUrl,
    link: (id) => `${siteUrl}/reserva?r=${id}&k=${reservationKey(id)}`,
  };
}

export async function getWebhookDeps(siteUrl: string): Promise<WebhookDeps> {
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new Error("STRIPE_WEBHOOK_SECRET no configurada");
  const [deps, reservations] = await Promise.all([getAfterPaymentDeps(siteUrl), getReservationDeps(siteUrl)]);
  const client = getStripe();
  return {
    repo: deps.repo,
    verify: (rawBody, signature) => client.webhooks.constructEventAsync(rawBody, signature, secret),
    notifyPaid: (orderId) => afterPayment(orderId, deps),
    notifyRefunded: (orderId, cents) => afterRefund(orderId, cents, deps.aftersales).catch((e: Error) => {
      // El reembolso ya está anotado: la rectificativa se puede emitir desde el panel
      if (!isMissingInDb(e)) throw e;
    }),
    reservations: {
      paid: (s) => reservationPaid(s, reservations),
      expired: (id) => reservations.rpc("cancel_motorcycle_reservation", { p_id: id }),
      refunded: (pi, cents) => reservations.rpc("refund_motorcycle_reservation", { p_payment_intent_id: pi, p_refunded_cents: cents }).then(Boolean, (e) => {
        if (isMissingInDb(e)) return false;
        throw e;
      }),
    },
  };
}

/** URL pública para success/cancel. SITE_URL en producción; si no, el origen de la petición. */
export function getSiteUrl(request: Request): string {
  return (env.SITE_URL || new URL(request.url).origin).replace(/\/$/, "");
}

/* ─────────────── Utilidades HTTP ─────────────── */

/** Vercel Cron manda `Authorization: Bearer <CRON_SECRET>`. */
export const isCron = (request: Request): boolean => Boolean(env.CRON_SECRET) && request.headers.get("authorization") === `Bearer ${env.CRON_SECRET}`;

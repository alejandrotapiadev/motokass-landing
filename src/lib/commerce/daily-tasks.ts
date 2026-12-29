/**
 * Tareas diarias de la tienda (las lanza Vercel Cron, ver vercel.json).
 *
 * Todas se pueden repetir sin duplicar nada y ninguna depende de otra: si una
 * falla, las demás siguen y el fallo sale en el registro.
 */
import { button, dataTable, h1, layout, link, para, type EmailSender } from "../email/layout";
import { cartReminder, serviceReminder, type ServiceDue } from "../email/reminder-emails";
import { productUrl } from "../catalog/equipment-categories";
import { esc } from "../sanitize";
import { unsubscribeUrl } from "../unsubscribe";
import { renderStockAlert, renderWithdrawalReceipt } from "./aftersales-emails";
import type { AftersalesRepo } from "./aftersales-repo";
import { longDay, madridClock } from "./delivery";
import { renderReviewEmail, sendNoticeOnce, type EmailLinks } from "./order-emails";
import { isMissingInDb, type OrdersRepo, type RpcCaller } from "./orders-repo";
import { linesOf, savedCartUrl, type SavedItem } from "./saved-cart";
import type { PaymentGateway } from "./stripe-checkout";
import { applyPaidSession, type WebhookDeps } from "./stripe-webhook";
import { STORE_CONFIG } from "./store-config";

export interface TaskDeps {
  orders: OrdersRepo;
  aftersales: AftersalesRepo;
  rpc: RpcCaller;
  send: EmailSender;
  storeEmail: string;
  links: EmailLinks;
  /** Espera entre emails: Resend limita los envíos por segundo. */
  wait?: () => Promise<unknown>;
}

const pause = () => new Promise((r) => setTimeout(r, 600));

/** Días de Stripe que se repasan cada noche (los avisos perdidos se reintentan tres días). */
const RECONCILE_DAYS = 4;

export type TaskResult = Record<string, unknown>;

export async function runTasks(tasks: Record<string, () => Promise<unknown>>): Promise<{ ok: boolean; results: TaskResult }> {
  const results: TaskResult = {};
  let ok = true;
  for (const [name, task] of Object.entries(tasks)) {
    try {
      results[name] = await task();
    } catch (e) {
      if (isMissingInDb(e)) {
        results[name] = "falta aplicar la migración";
        continue;
      }
      ok = false;
      results[name] = `error: ${(e as Error).message}`;
      console.error(`[tareas] ${name}`, (e as Error).message);
    }
  }
  return { ok, results };
}

/* ── Conciliación con Stripe ── */

/**
 * Compara los cobros y devoluciones de Stripe con los pedidos y aplica lo que
 * falte, igual que si el aviso hubiera llegado. Red de seguridad por si el
 * webhook estuvo caído.
 */
export async function reconcile(gateway: PaymentGateway, deps: WebhookDeps, now = Date.now()): Promise<TaskResult> {
  const { sessions, refunds } = await gateway.recentActivity(Math.floor(now / 1000) - RECONCILE_DAYS * 86_400);
  const count: Record<string, number> = {};
  for (const s of sessions) {
    const r = await applyPaidSession(s, deps);
    count[r] = (count[r] ?? 0) + 1;
  }
  for (const r of refunds) {
    const saved = await deps.repo.recordRefund(r.paymentIntentId, r.refundedCents);
    if (saved.orderId) await deps.notifyRefunded?.(saved.orderId, r.refundedCents);
    else if (!saved.found) await deps.reservations?.refunded(r.paymentIntentId, r.refundedCents);
  }
  return { cobros: count, devoluciones: refunds.length };
}

/* ── Emails ── */

/** Envía uno a uno; los que fallan se quedan para mañana. */
async function each<T>(items: T[], deps: TaskDeps, send: (item: T) => Promise<unknown>): Promise<TaskResult> {
  let sent = 0;
  let failed = 0;
  for (const item of items) {
    try {
      if ((await send(item)) !== false) sent++;
    } catch (e) {
      failed++;
      console.error("[tareas] email", (e as Error).message);
    }
    await (deps.wait ?? pause)();
  }
  return { enviados: sent, ...(failed && { fallidos: failed }) };
}

/** Pide la opinión una semana después de la entrega, una vez por pedido. */
export async function askForReviews(deps: TaskDeps): Promise<TaskResult> {
  return each(await deps.orders.dueForReview(STORE_CONFIG.reviewRequestDays, 30), deps, async (id) => {
    const o = await deps.orders.getOrder(id);
    return o ? sendNoticeOnce(id, "review", { to: o.customerEmail, ...renderReviewEmail(o, deps.links) }, { repo: deps.orders, send: deps.send }) : false;
  });
}

interface DueAlert { id: string; email: string; size: string | null; color: string | null; name: string; brand: string; slug: string; category: string; image: string | null; price: number }

/** «Avísame cuando vuelva»: también se llama al reponer desde el panel. */
export async function sendStockAlerts(deps: TaskDeps, limit = 40): Promise<TaskResult> {
  const due = ((await deps.rpc("claim_stock_alerts", { p_limit: limit })) as DueAlert[] | null) ?? [];
  return each(due, deps, async (a) => {
    const params = new URLSearchParams({ ...(a.color && { color: a.color }), ...(a.size && { talla: a.size }) }).toString();
    const url = productUrl(a.category, a.slug) + (params ? `?${params}` : "");
    try {
      await deps.send({ to: a.email, ...renderStockAlert({ productName: a.name, brand: a.brand, size: a.size, color: a.color, price: Number(a.price), image: a.image, url }, deps.links) });
    } catch (e) {
      await deps.rpc("release_stock_alert", { p_id: a.id });
      throw e;
    }
  });
}

/** Un recordatorio del carrito, solo a quien lo pidió y si no ha comprado mientras tanto. */
export async function remindCarts(deps: TaskDeps): Promise<TaskResult> {
  const { siteUrl } = deps.links;
  const due = ((await deps.rpc("claim_cart_reminders", { p_limit: 30 })) as { id: string; email: string; items: SavedItem[] }[] | null) ?? [];
  return each(due, deps, async (c) => {
    try {
      const lines = await linesOf(c.items);
      if (!lines.length) return false; // ya no se vende nada de lo que guardó
      await deps.send({ to: c.email, ...cartReminder(lines, savedCartUrl(c.id, siteUrl), siteUrl, unsubscribeUrl(c.email, siteUrl)) });
    } catch (e) {
      await deps.rpc("release_cart_reminder", { p_id: c.id });
      throw e;
    }
  });
}

/** «Toca revisión»: lo pide el cliente con su cita y el taller elige cuándo. */
export async function remindServices(deps: TaskDeps): Promise<TaskResult> {
  const { siteUrl } = deps.links;
  const due = ((await deps.rpc("claim_service_reminders", { p_limit: 30 })) as (ServiceDue & { id: string; email: string })[] | null) ?? [];
  return each(due, deps, async (s) => {
    try {
      await deps.send({ to: s.email, ...serviceReminder(s, siteUrl, unsubscribeUrl(s.email, siteUrl)) });
    } catch (e) {
      await deps.rpc("release_service_reminder", { p_id: s.id });
      throw e;
    }
  });
}

/** Justificantes de desistimiento que no salieron en su momento. */
export async function retryWithdrawalReceipts(deps: TaskDeps): Promise<TaskResult> {
  return each(await deps.aftersales.withoutReceipt(), deps, async (id) => {
    const r = await deps.aftersales.getReturn(id);
    if (!r) return false;
    await deps.send({
      to: r.customerEmail,
      ...renderWithdrawalReceipt({ number: r.number, at: r.createdAt, name: r.customerName, orderNumber: r.typedOrder ?? r.order?.orderNumber ?? "", email: r.customerEmail, details: r.details }),
    });
    await deps.aftersales.markReceiptSent(id);
  });
}

/** Un solo aviso a la tienda por pedido que nadie ha venido a recoger. */
export async function warnOverduePickups(deps: TaskDeps): Promise<TaskResult> {
  const { holdDays } = STORE_CONFIG.pickup;
  const late = [];
  for (const o of await deps.orders.overduePickups(holdDays)) if (await deps.orders.claimNotice(o.id, "pickup_overdue")) late.push(o);
  if (!late.length) return { avisados: 0 };
  try {
    await deps.send({
      to: deps.storeEmail,
      subject: late.length === 1 ? `Sin recoger: ${late[0].orderNumber}` : `${late.length} pedidos sin recoger`,
      html: layout({
        preview: `Llevan más de ${holdDays} días en la tienda.`,
        internal: true,
        body: `${h1("Pedidos sin recoger")}${para(`Llevan más de ${holdDays} días apartados. Llama al cliente: puede venir otro día o le devolvemos el dinero.`)}
          ${dataTable(late.map((o) => [o.orderNumber, `${esc(o.customerName)}${o.customerPhone ? ` · ${link(`tel:${o.customerPhone}`, o.customerPhone)}` : ""}<br><span style="font-weight:400;">Listo desde el ${esc(longDay(madridClock(new Date(o.since)).day))}</span>`]))}
          ${button(`${deps.links.siteUrl}/admin/pedidos?filtro=pickup`, "Abrir en el panel")}`,
      }),
    });
  } catch (e) {
    await Promise.all(late.map((o) => deps.orders.releaseNotice(o.id, "pickup_overdue")));
    throw e;
  }
  return { avisados: late.length };
}

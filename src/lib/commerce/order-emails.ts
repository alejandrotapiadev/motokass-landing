/**
 * Emails del pedido: confirmación, aviso a la tienda, «va de camino», «listo
 * para recoger» y petición de opinión.
 *
 * Cada email se «reclama» en base de datos antes de enviarse, de modo que una
 * tarea o un webhook repetidos nunca lo duplican. Si el envío falla se libera
 * la marca y el error hace que se reintente.
 */
import { whenText } from "../agenda";
import { formatPrice } from "../catalog/types";
import { photoJpeg } from "../catalog/images";
import { box, button, dataTable, h1, h2, layout, link, para, strong, type EmailAttachment, type EmailContent, type EmailMessage, type EmailSender } from "../email/layout";
import { esc } from "../sanitize";
import { SITE, directionsUrl } from "../site";
import { arrival } from "./customer-order";
import { addDays, betweenDays, eitherDay, longDay, madridClock } from "./delivery";
import type { EmailKind, OrderItemRecord, OrderRecord, OrdersRepo } from "./orders-repo";
import { STORE_CONFIG } from "./store-config";

export type { EmailAttachment, EmailContent, EmailMessage, EmailSender };

/** Direcciones de la web que aparecen en los emails. */
export interface EmailLinks {
  siteUrl: string;
  /** Enlace firmado a «Mi pedido» o a una de sus páginas. */
  order: (orderId: string, page?: "cambios" | "opinion" | "direccion") => string;
}

export const PUBLIC_LINKS: EmailLinks = {
  siteUrl: SITE.url,
  order: (_id, page) => `${SITE.url}/mi-pedido${page ? `/${page}` : ""}`,
};

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";
const units = (n: number) => `${n} ud.`;

/** Las fotos del email necesitan la dirección completa. */
export function emailImage(src: string | null, siteUrl: string): string | null {
  if (!src) return null;
  try {
    return new URL(photoJpeg(src), siteUrl).toString();
  } catch {
    return null;
  }
}

export interface EmailLine {
  name: string;
  detail: string;
  image: string | null;
  price?: string;
}

export const productLines = (lines: EmailLine[], siteUrl: string) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 6px;">${lines
    .map((l) => {
      const src = emailImage(l.image, siteUrl);
      return `<tr>
        <td width="60" style="padding:0 14px 12px 0;vertical-align:middle;">${src ? `<img src="${esc(src)}" alt="" width="60" height="60" style="display:block;width:60px;height:60px;object-fit:contain;background:#F4F4F2;border-radius:4px;">` : ""}</td>
        <td style="padding:0 10px 12px 0;vertical-align:middle;font-size:15px;line-height:1.4;"><b>${esc(l.name)}</b><br><span style="color:#5F6570;font-size:13px;">${esc(l.detail)}</span></td>
        <td align="right" style="padding:0 0 12px;vertical-align:middle;font-weight:700;white-space:nowrap;">${l.price ? esc(l.price) : ""}</td></tr>`;
    })
    .join("")}</table>`;

const orderLine = (i: OrderItemRecord): EmailLine => ({
  name: i.name, detail: [i.brand, i.variantName, units(i.quantity)].filter(Boolean).join(" · "), image: i.imageUrl, price: formatPrice(i.subtotal),
});

function totals(o: OrderRecord): string {
  const rows: [string, string][] = [
    ...(o.discountAmount > 0 ? [["Descuento", `-${formatPrice(o.discountAmount)}`] as [string, string]] : []),
    [o.deliveryMethod === "pickup" ? "Recogida en Ávila" : "Envío", o.shippingAmount === 0 ? "Gratis" : formatPrice(o.shippingAmount)],
  ];
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E3E3E0;margin:0 0 20px;font-size:15px;">
    ${rows.map(([k, v]) => `<tr><td style="padding:10px 0 0;color:#5F6570;">${k}</td><td align="right" style="padding:10px 0 0;font-weight:600;">${v}</td></tr>`).join("")}
    <tr><td style="padding:10px 0 0;font-weight:800;font-size:18px;">Total, IVA incluido</td><td align="right" style="padding:10px 0 0;font-weight:800;font-size:18px;">${formatPrice(o.total)}</td></tr></table>`;
}

const addressText = (o: OrderRecord) => {
  const a = o.shippingAddress;
  return a ? `${a.line1}${a.line2 ? `, ${a.line2}` : ""}, ${a.postalCode} ${a.city}` : "";
};

const customerFoot = (o: OrderRecord, links: EmailLinks) => ({ returnsUrl: links.order(o.id, "cambios"), withdrawUrl: `${links.siteUrl}/desistir` });

export function renderCustomerOrderEmail(o: OrderRecord, links: EmailLinks = PUBLIC_LINKS, files: { invoice?: boolean; contract?: boolean } = {}): EmailContent {
  const pickup = o.deliveryMethod === "pickup";
  const eta = arrival(o);
  const when = pickup
    ? `${strong("Lo recoges")} en ${esc(SITE.address.street)}, ${esc(SITE.address.city)}${o.promisedFrom ? `. Estará listo el ${esc(longDay(o.promisedFrom))}` : ""}. Te avisamos por email antes de que vengas.`
    : `${strong("Llega")} ${eta ? esc(betweenDays(eta.from, eta.to)) : "en el plazo que viste al comprar"} a ${esc(addressText(o))}. ${link(links.order(o.id, "direccion"), "¿Está mal la dirección?")}`;
  const attached = files.contract
    ? `${strong("Guarda este email: es tu contrato.")} Te adjuntamos las condiciones de venta y cómo desistir de la compra${files.invoice ? ", y tu factura" : ""} (PDF).`
    : `${strong("Guarda este email.")} Puedes leer las ${link(`${links.siteUrl}/condiciones-venta`, "condiciones de venta")} y cómo desistir de la compra en la web.`;
  const title = `Gracias, ${firstName(o.customerName)}. Ya tenemos tu pedido`;
  return {
    subject: `Pedido ${o.orderNumber} confirmado — ${SITE.name}`,
    replyTo: SITE.email,
    html: layout({
      preview: pickup ? "Te avisamos en cuanto puedas recogerlo." : `Llega ${eta ? betweenDays(eta.from, eta.to) : "pronto"}.`,
      ...customerFoot(o, links),
      body: `${h1(title)}
        ${para(`Hemos recibido el pago. Lo preparamos en la tienda y te escribimos en cuanto ${pickup ? "puedas recogerlo" : "salga"}.`)}
        ${button(links.order(o.id), "Seguir mi pedido")}
        ${h2(`Pedido ${o.orderNumber}`)}${productLines(o.items.map(orderLine), links.siteUrl)}${totals(o)}
        ${para(when, true)}${o.fitting ? para(`${strong("Montaje en el taller")}: has pedido el ${esc(whenText(o.fitting.day, o.fitting.hour))} para tu ${esc(o.fitting.vehicle)}. Te confirmamos la cita y el precio.`, true) : ""}${para(attached, true)}`,
    }),
  };
}

export function renderStoreOrderEmail(o: OrderRecord, links: EmailLinks = PUBLIC_LINKS): EmailContent {
  const rows: [string, string][] = [
    ["Cliente", esc(o.customerName)],
    ["Email", link(`mailto:${o.customerEmail}`, o.customerEmail)],
    ...(o.customerPhone ? [["Teléfono", link(`tel:${o.customerPhone}`, o.customerPhone)] as [string, string]] : []),
    ["Entrega", o.deliveryMethod === "pickup" ? "Recogida en tienda" : esc(addressText(o))],
    ...(o.promisedFrom ? [["Prometido", esc(o.promisedTo && o.promisedTo !== o.promisedFrom ? betweenDays(o.promisedFrom, o.promisedTo) : longDay(o.promisedFrom))] as [string, string]] : []),
    ...(o.fitting ? [["Montaje", `${esc(whenText(o.fitting.day, o.fitting.hour))} · ${esc(o.fitting.vehicle)}<br>${link(`${links.siteUrl}/admin/citas?ver=pendientes`, "Confirmar la cita")}`] as [string, string]] : []),
    ...(o.notes ? [["Indicaciones", esc(o.notes)] as [string, string]] : []),
    ...(o.billing ? [["Factura a", `${esc(o.billing.name)} · ${esc(o.billing.taxId)}`] as [string, string]] : []),
  ];
  return {
    subject: `${o.requiresAttention ? "[REVISAR] " : ""}Nuevo pedido ${o.orderNumber} — ${formatPrice(o.total)}`,
    replyTo: o.customerEmail,
    html: layout({
      preview: `${o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}`,
      internal: true,
      body: `${h1("Nuevo pedido")}${para(`${strong(o.orderNumber)} · ${formatPrice(o.total)}`)}
        ${o.requiresAttention ? `<div style="background:#FCEBEA;color:#8E1B15;border-radius:4px;padding:14px 16px;margin:0 0 20px;"><b>Requiere revisión:</b> ${esc(o.attentionReason ?? "")}</div>` : ""}
        ${button(`${links.siteUrl}/admin/pedidos/${o.id}`, "Abrir en el panel")}
        ${productLines(o.items.map((i) => ({ ...orderLine(i), detail: [i.brand, i.variantName, units(i.quantity), i.sku && `Ref. ${i.sku}`].filter(Boolean).join(" · ") })), links.siteUrl)}${totals(o)}
        ${dataTable(rows)}`,
    }),
  };
}

/** «Va de camino» o «Listo para recoger»; null si ese estado no se avisa. */
export function renderFulfillmentEmail(o: OrderRecord, links: EmailLinks = PUBLIC_LINKS): EmailContent | null {
  if (o.fulfillmentStatus === "shipped") {
    const eta = arrival(o);
    const days = eta && eitherDay(eta.from, eta.to);
    return {
      subject: `Tu pedido va de camino${days ? `: llega ${days}` : ""} — ${SITE.name}`,
      replyTo: SITE.email,
      html: layout({
        preview: `Pedido ${o.orderNumber}. ${o.carrier ? `Lo lleva ${o.carrier}.` : ""}`,
        ...customerFoot(o, links),
        body: `${h1("Tu pedido va de camino")}
          ${para("Lo hemos entregado al transportista. Te llamará o te mandará un SMS antes de llegar.")}
          ${box("Entrega prevista", eta ? betweenDays(eta.from, eta.to).replace(/^(entre )?el /, "").replace(/^./, (c) => c.toUpperCase()) : "En los próximos días", [
            esc([o.carrier, o.trackingNumber && `Nº de seguimiento ${o.trackingNumber}`].filter(Boolean).join(" · ")),
            esc(addressText(o)),
          ])}
          ${button(o.trackingUrl ?? links.order(o.id), "Ver dónde está")}
          ${para(`${strong("¿La caja llega golpeada?")} Ábrela delante del repartidor si puedes, haz una foto y escríbenos. Lo arreglamos nosotros.`, true)}
          ${o.trackingUrl ? para(`Todo tu pedido, en ${link(links.order(o.id), "Mi pedido")}.`, true) : ""}`,
      }),
    };
  }

  if (o.fulfillmentStatus === "ready_for_pickup") {
    const { holdDays } = STORE_CONFIG.pickup;
    const until = o.shippedAt ? addDays(madridClock(new Date(o.shippedAt)).day, holdDays) : null;
    return {
      subject: `Ya puedes recoger tu pedido en ${SITE.address.city} — ${SITE.name}`,
      replyTo: SITE.email,
      html: layout({
        preview: `Pedido ${o.orderNumber}, listo para recoger. Te lo guardamos ${holdDays} días.`,
        ...customerFoot(o, links),
        body: `${h1("Tu pedido te espera en la tienda")}
          ${para("Lo tenemos apartado a tu nombre. Pruébatelo aquí: si no es tu talla, te la cambiamos en el momento.")}
          ${box("Tu número de pedido", o.orderNumber, [`${esc(SITE.address.street)} · ${esc(SITE.address.postalCode)} ${esc(SITE.address.city)}`, esc(SITE.scheduleShort)])}
          ${button(directionsUrl, "Cómo llegar")}
          ${para(`Te lo guardamos ${holdDays} días${until ? `, hasta el ${esc(longDay(until))}` : ""}. Trae el número de pedido y tu DNI. ¿No puedes venir tú? Contesta a este email con el nombre de quien lo recoge.`, true)}`,
      }),
    };
  }
  return null;
}

/** Devolución de dinero hecha desde el pedido, sin una solicitud del cliente. */
export function renderRefundEmail(o: OrderRecord, amount: number, links: EmailLinks = PUBLIC_LINKS, opts: { reason?: string | null; invoice?: boolean } = {}): EmailContent {
  return {
    subject: `Te hemos devuelto ${formatPrice(amount)} — ${SITE.name}`,
    replyTo: SITE.email,
    html: layout({
      preview: `Pedido ${o.orderNumber}. Tu banco puede tardar unos días en reflejarlo.`,
      ...customerFoot(o, links),
      body: `${h1("Dinero devuelto")}
        ${para(`Hemos devuelto ${strong(formatPrice(amount))} de tu pedido ${esc(o.orderNumber)} por el mismo medio con el que pagaste. Tu banco puede tardar unos días en reflejarlo.`)}
        ${opts.reason ? para(`Nota de la tienda: ${esc(opts.reason)}`, true) : ""}
        ${button(links.order(o.id), "Ver mi pedido")}
        ${opts.invoice ? para("Te adjuntamos la factura rectificativa (PDF).", true) : ""}`,
    }),
  };
}

export function renderInvoiceEmail(o: OrderRecord, number: string, links: EmailLinks = PUBLIC_LINKS): EmailContent {
  return {
    subject: `Tu factura ${number} — ${SITE.name}`,
    replyTo: SITE.email,
    html: layout({
      preview: `Pedido ${o.orderNumber}.`,
      ...customerFoot(o, links),
      body: `${h1("Aquí tienes tu factura")}
        ${para(`Te adjuntamos la factura ${strong(number)} del pedido ${esc(o.orderNumber)} en PDF. También puedes bajarla cuando quieras desde tu pedido.`)}
        ${button(links.order(o.id), "Ver mi pedido")}`,
    }),
  };
}

/** Una semana después de recibirlo: opinión y recordatorio del plazo de cambio. */
export function renderReviewEmail(o: OrderRecord, links: EmailLinks = PUBLIC_LINKS): EmailContent {
  const sized = o.items.some((i) => i.size);
  const main = o.items[0];
  const opinion = links.order(o.id, "opinion");
  return {
    subject: `¿Qué tal ${main ? `con ${main.name}` : "tu compra"}? — ${SITE.name}`,
    replyTo: SITE.email,
    html: layout({
      preview: "Tu opinión ayuda a otros a elegir, sea buena o mala.",
      ...customerFoot(o, links),
      body: `${h1(sized ? "¿Acertaste con la talla?" : "¿Qué te ha parecido?")}
        ${para("Hace una semana que recibiste tu pedido. Tu opinión ayuda a otros a elegir, sea buena o mala.")}
        ${productLines(o.items.filter((i) => i.productId).map((i) => ({ ...orderLine(i), price: undefined })), links.siteUrl)}
        <p style="text-align:center;margin:0 0 18px;font-size:34px;line-height:1;letter-spacing:6px;">${[1, 2, 3, 4, 5].map((n) => `<a href="${esc(`${opinion}${opinion.includes("?") ? "&" : "?"}nota=${n}`)}" title="${n} de 5" style="color:#D7261E;text-decoration:none;">☆</a>`).join("")}</p>
        ${button(opinion, "Dejar mi opinión")}
        ${STORE_CONFIG.returns ? para(`${strong(sized ? "¿No es tu talla?" : "¿No te convence?")} Todavía estás a tiempo: tienes ${STORE_CONFIG.returns.days} días desde que lo recibiste. ${link(links.order(o.id, "cambios"), "Cambiar o devolver")}`, true) : ""}
        ${para("Te escribimos esto una sola vez por pedido.", true)}`,
    }),
  };
}

/* ─────────────── Envío ─────────────── */

export interface OrderEmailDeps {
  repo: OrdersRepo;
  send: EmailSender;
  storeEmail: string;
  links?: EmailLinks;
  /** Contrato y factura en PDF para el cliente. Si falla, el email sale sin adjuntos. */
  attachments?: (order: OrderRecord) => Promise<EmailAttachment[]>;
}

/**
 * Envía los emails pendientes de un pedido pagado. Idempotente.
 * Lanza error si algún envío falla (tras liberar su marca) para que el
 * webhook responda 500 y Stripe lo reintente.
 */
export async function sendOrderEmails(orderId: string, deps: OrderEmailDeps): Promise<EmailKind[]> {
  const order = await deps.repo.getOrder(orderId);
  if (!order || !["paid", "partially_refunded", "refunded"].includes(order.paymentStatus)) return [];

  const sent: EmailKind[] = [];
  const errors: string[] = [];
  const jobs: [EmailKind, () => Promise<EmailMessage>][] = [
    ["customer", async () => {
      const files = (await deps.attachments?.(order).catch((e: Error) => (console.error("[email] adjuntos", order.orderNumber, e.message), []))) ?? [];
      const content = renderCustomerOrderEmail(order, deps.links, { contract: files.some((f) => f.filename.startsWith("contrato")), invoice: files.some((f) => f.filename.startsWith("factura")) });
      return { to: order.customerEmail, ...content, ...(files.length && { attachments: files }) };
    }],
    ["store", async () => ({ to: deps.storeEmail, ...renderStoreOrderEmail(order, deps.links) })],
  ];

  for (const [kind, message] of jobs) {
    if (!(await deps.repo.claimEmail(orderId, kind))) continue;
    try {
      await deps.send(await message());
      sent.push(kind);
    } catch (err) {
      await deps.repo.releaseEmailClaim(orderId, kind);
      errors.push(`${kind}: ${(err as Error)?.message ?? "error"}`);
    }
  }
  if (errors.length) throw new Error(`order_email_failed ${order.orderNumber} (${errors.join("; ")})`);
  return sent;
}

/** Envía un aviso una sola vez por pedido (p. ej. la petición de opinión). */
export async function sendNoticeOnce(orderId: string, kind: string, message: EmailMessage, deps: Pick<OrderEmailDeps, "repo" | "send">): Promise<boolean> {
  if (!(await deps.repo.claimNotice(orderId, kind))) return false;
  try {
    await deps.send(message);
    return true;
  } catch (err) {
    await deps.repo.releaseNotice(orderId, kind);
    throw err;
  }
}

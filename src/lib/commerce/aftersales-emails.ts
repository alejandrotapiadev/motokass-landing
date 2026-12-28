/** Emails de cambios, devoluciones, desistimientos, problemas y avisos de stock. */
import { formatPrice } from "../catalog/types";
import { box, button, dataTable, h1, layout, link, list, para, strong, type EmailContent } from "../email/layout";
import { esc } from "../sanitize";
import { SITE } from "../site";
import type { ReturnRequest } from "./aftersales-repo";
import { addDays, longDay, madridClock } from "./delivery";
import { PUBLIC_LINKS, productLines, type EmailLinks } from "./order-emails";
import { KIND_LABEL, METHOD_LABEL, reasonLabel, returnInstructions } from "./returns";
import { STORE_CONFIG } from "./store-config";

const eur = formatPrice;
const storeAddress = `${SITE.address.street}, ${SITE.address.postalCode} ${SITE.address.city}`;

/** «16 de enero de 2027, 18:24:07» (hora de Madrid, con segundos). */
export function exactTime(iso: string): string {
  return new Intl.DateTimeFormat("es-ES", {
    timeZone: "Europe/Madrid", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).format(new Date(iso));
}

/* ── Desistimiento ── */

export interface WithdrawalReceipt {
  /** null si no se pudo guardar: el justificante sale igualmente. */
  number: string | null;
  at: string;
  name: string;
  orderNumber: string;
  email: string;
  details: string | null;
}

/** Lo que tiene que hacer el cliente después de desistir. */
export function withdrawalSteps(at: string): string[] {
  const { returns } = STORE_CONFIG;
  const until = longDay(addDays(madridClock(new Date(at)).day, 14));
  return [
    `**Si ya lo tienes, mándanos los artículos** antes del ${until} (14 días desde hoy). Si todavía no ha salido, no tienes que hacer nada.`,
    returns && !returns.free
      ? `**Elige cómo:** con nuestra etiqueta (${eur(returns.labelCost)}, que descontamos del reembolso), con el transportista que prefieras o en la tienda de ${SITE.address.city}, gratis.`
      : `**Elige cómo:** con nuestra etiqueta, con el transportista que prefieras o en la tienda de ${SITE.address.city}.`,
    "**Te devolvemos el dinero** en 14 días como máximo, por el mismo medio de pago. Podemos esperar a recibir el paquete o el resguardo de envío.",
  ];
}

const bold = (text: string) => esc(text).replace(/\*\*(.+?)\*\*/g, '<b style="color:#15171B;">$1</b>');

export function renderWithdrawalReceipt(w: WithdrawalReceipt): EmailContent {
  return {
    subject: `Justificante de desistimiento${w.number ? ` ${w.number}` : ""} — ${SITE.name}`,
    replyTo: SITE.email,
    html: layout({
      preview: `Recibido el ${exactTime(w.at)}. Guarda este email.`,
      body: `${h1("Hemos recibido tu desistimiento")}
        ${para("Este email es tu justificante. Guárdalo: recoge lo que nos has comunicado y cuándo.")}
        ${dataTable([
          ["Fecha y hora", `${esc(exactTime(w.at))} (hora peninsular)`],
          ...(w.number ? [["Justificante", esc(w.number)] as [string, string]] : []),
          ["Pedido", esc(w.orderNumber)],
          ["Cliente", esc(w.name)],
          ["Email", esc(w.email)],
          ["Desiste de", esc(w.details || "Todo el pedido")],
        ])}
        ${para(`«Comunico que desisto de mi contrato de venta del pedido indicado.» Enviado desde ${link(`${SITE.url}/desistir`, "motokass.com/desistir")}.`, true)}
        <h2 style="font-size:16px;margin:26px 0 10px;">Qué tienes que hacer</h2>${list(withdrawalSteps(w.at).map(bold))}
        ${para(`Dirección para enviarlo: ${strong(SITE.name)}, ${esc(storeAddress)}. Pon el número de pedido dentro de la caja.`, true)}`,
    }),
  };
}

export function renderWithdrawalForStore(w: WithdrawalReceipt, info: { orderFound: boolean; emailMatches: boolean; saved: boolean }, links: EmailLinks = PUBLIC_LINKS): EmailContent {
  const warning = !info.saved
    ? "No se ha podido guardar en el panel: apúntalo a mano."
    : !info.orderFound
      ? "Ese número de pedido no existe. Contesta al cliente para aclararlo."
      : !info.emailMatches
        ? "El email no es el del pedido. Comprueba quién lo pide antes de devolver el dinero."
        : "";
  return {
    subject: `${warning ? "[REVISAR] " : ""}Desistimiento del pedido ${w.orderNumber}`,
    replyTo: w.email,
    html: layout({
      preview: `${w.name} ha desistido del pedido ${w.orderNumber}.`,
      internal: true,
      body: `${h1("Un cliente ha desistido")}
        ${warning ? `<div style="background:#FCEBEA;color:#8E1B15;border-radius:4px;padding:14px 16px;margin:0 0 20px;">${esc(warning)}</div>` : ""}
        ${dataTable([
          ["Pedido", esc(w.orderNumber)], ["Cliente", esc(w.name)], ["Email", link(`mailto:${w.email}`, w.email)],
          ["Fecha y hora", esc(exactTime(w.at))], ["Desiste de", esc(w.details || "Todo el pedido")], ...(w.number ? [["Número", esc(w.number)] as [string, string]] : []),
        ])}
        ${para("Si el pedido no ha salido, no lo envíes. El dinero hay que devolverlo en 14 días como máximo desde hoy.", true)}
        ${button(`${links.siteUrl}/admin/devoluciones`, "Abrir en el panel")}`,
    }),
  };
}

/* ── Cambios y devoluciones ── */

const returnLines = (r: ReturnRequest, links: EmailLinks) =>
  productLines(
    r.items.map((i) => ({
      name: i.name,
      detail: r.kind === "exchange" ? `Devuelves talla ${i.size ?? "—"} · Recibes talla ${i.newSize ?? "—"}` : [i.brand, i.variantName, `${i.quantity} ud.`].filter(Boolean).join(" · "),
      image: i.imageUrl,
    })),
    links.siteUrl,
  );

export function renderReturnReceived(r: ReturnRequest, links: EmailLinks = PUBLIC_LINKS): EmailContent {
  const title = r.kind === "exchange" ? "Tu cambio está en marcha" : r.kind === "problem" ? "Lo miramos ahora mismo" : "Tu devolución está en marcha";
  return {
    subject: `${KIND_LABEL[r.kind]} ${r.number} — ${SITE.name}`,
    replyTo: SITE.email,
    html: layout({
      preview: r.kind === "exchange" ? "Te hemos apartado la talla nueva." : "Te contamos los siguientes pasos.",
      withdrawUrl: `${links.siteUrl}/desistir`,
      body: `${h1(title)}
        ${para(`Hemos recibido tu solicitud ${strong(r.number)} del pedido ${esc(r.order?.orderNumber ?? r.typedOrder)}.`)}
        ${returnLines(r, links)}
        ${list(returnInstructions(r).map(bold))}
        ${r.labelCost > 0 ? para(`La etiqueta cuesta ${eur(r.labelCost)} y la descontamos del reembolso.`, true) : ""}
        ${r.order ? button(links.order(r.order.id), "Ver mi pedido") : ""}`,
    }),
  };
}

export function renderReturnForStore(r: ReturnRequest, links: EmailLinks = PUBLIC_LINKS): EmailContent {
  return {
    subject: `${KIND_LABEL[r.kind]} ${r.number} del pedido ${r.order?.orderNumber ?? r.typedOrder}`,
    replyTo: r.customerEmail,
    html: layout({
      preview: `${r.customerName}: ${reasonLabel(r.reason) ?? "sin motivo"}`,
      internal: true,
      body: `${h1(KIND_LABEL[r.kind])}${para(`${strong(r.number)} · Pedido ${esc(r.order?.orderNumber ?? r.typedOrder)}`)}
        ${returnLines(r, links)}
        ${dataTable([
          ["Cliente", esc(r.customerName)], ["Email", link(`mailto:${r.customerEmail}`, r.customerEmail)],
          ...(r.order?.customerPhone ? [["Teléfono", link(`tel:${r.order.customerPhone}`, r.order.customerPhone)] as [string, string]] : []),
          ["Motivo", esc(reasonLabel(r.reason) ?? "—")], ["Detalles", esc(r.details ?? "—")], ["Cómo lo devuelve", esc(r.method ? METHOD_LABEL[r.method] : "—")],
        ])}
        ${button(`${links.siteUrl}/admin/devoluciones`, "Abrir en el panel")}`,
    }),
  };
}

/** Aviso al cliente cuando la tienda avanza su solicitud. null = sin aviso. */
export function renderReturnUpdate(r: ReturnRequest, links: EmailLinks = PUBLIC_LINKS, hasLabel = false): EmailContent | null {
  const wrap = (subject: string, title: string, body: string, preview = ""): EmailContent => ({
    subject: `${subject} — ${SITE.name}`,
    replyTo: SITE.email,
    html: layout({ preview, withdrawUrl: `${links.siteUrl}/desistir`, body: `${h1(title)}${body}${r.order ? button(links.order(r.order.id), "Ver mi pedido") : ""}` }),
  });
  if (r.status === "label_sent") {
    return wrap(`Tu etiqueta para la devolución ${r.number}`, "Aquí tienes la etiqueta", `
      ${para(hasLabel ? "La tienes adjunta en PDF. Imprímela y pégala en la caja de fuera, nunca en la caja del producto." : "El transportista llevará la etiqueta cuando pase a recogerlo.")}
      ${r.carrier || r.trackingNumber ? box("Transportista", r.carrier ?? "—", [r.trackingNumber ? `Nº de seguimiento ${esc(r.trackingNumber)}` : "", r.trackingUrl ? link(r.trackingUrl, "Ver el envío") : ""]) : ""}
      ${para("¿No tienes impresora? Contesta a este email y lo resolvemos.", true)}`);
  }
  if (r.status === "completed" && r.refundAmount) {
    return wrap(`Te hemos devuelto ${eur(r.refundAmount)}`, "Dinero devuelto", `
      ${para(`Hemos devuelto ${strong(eur(r.refundAmount))} por el mismo medio con el que pagaste. Tu banco puede tardar unos días en reflejarlo.`)}
      ${r.labelCost > 0 ? para(`Hemos descontado ${eur(r.labelCost)} de la etiqueta de devolución.`, true) : ""}
      ${r.inspectionNote ? para(`Nota de la tienda: ${esc(r.inspectionNote)}`, true) : ""}`);
  }
  if (r.status === "completed" && r.kind !== "withdrawal") {
    const sent = r.trackingNumber || r.carrier;
    return wrap(r.kind === "exchange" ? "Tu nueva talla va de camino" : `Resuelto: ${r.number}`, r.kind === "exchange" ? (sent ? "Tu nueva talla va de camino" : "Cambio hecho") : "Resuelto", `
      ${returnLines(r, links)}
      ${sent ? box("Transportista", r.carrier ?? "—", [r.trackingNumber ? `Nº de seguimiento ${esc(r.trackingNumber)}` : "", r.trackingUrl ? link(r.trackingUrl, "Ver dónde está") : ""]) : para("Gracias por comprar en MOTOKASS.")}`);
  }
  if (r.status === "rejected") {
    return wrap(`Sobre tu solicitud ${r.number}`, "No hemos podido aceptarla", `
      ${para(esc(r.adminNote ?? ""))}${para("Si no estás de acuerdo, contesta a este email y lo revisamos contigo.", true)}`);
  }
  return null;
}

/* ── Aviso de stock ── */

export interface StockAlertInfo {
  productName: string;
  brand: string;
  size: string | null;
  color: string | null;
  price: number;
  image: string | null;
  url: string;
}

export function renderStockAlert(a: StockAlertInfo, links: EmailLinks = PUBLIC_LINKS): EmailContent {
  const what = a.size ? `la talla ${a.size}` : a.productName;
  return {
    subject: `Ya ha vuelto ${what}: ${a.brand} ${a.productName}`.slice(0, 140),
    replyTo: SITE.email,
    html: layout({
      preview: "Nos pediste que te avisáramos.",
      body: `${h1("Ya ha vuelto")}
        ${para("Nos pediste que te avisáramos y aquí está. No lo tenemos reservado: se vende por orden de compra.")}
        ${productLines([{ name: a.productName, detail: [a.brand, a.color, a.size && `Talla ${a.size}`].filter(Boolean).join(" · "), image: a.image, price: eur(a.price) }], links.siteUrl)}
        ${button(new URL(a.url, links.siteUrl).toString(), "Ver producto")}
        ${para("Este es el único aviso que te mandamos.", true)}`,
    }),
  };
}

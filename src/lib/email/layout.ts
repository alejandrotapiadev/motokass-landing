/**
 * Diseño común de los emails. HTML con tablas y estilos en línea: es lo único
 * que entienden bien todos los programas de correo.
 */
import { esc } from "../sanitize";
import { SITE, whatsappUrl } from "../site";

export interface EmailAttachment {
  filename: string;
  content: Uint8Array;
}

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  replyTo?: string;
  attachments?: EmailAttachment[];
  /** Publicidad: enlace de baja, también para el botón que ponen Gmail y Outlook. */
  unsubscribeUrl?: string;
}

export type EmailSender = (msg: EmailMessage) => Promise<void>;
export type EmailContent = Omit<EmailMessage, "to">;

const BODY = "font-family:Inter,'Segoe UI',Arial,sans-serif;";
const DISPLAY = "font-family:'Barlow Condensed','Arial Narrow',Arial,sans-serif;font-weight:800;";
const TEXT = "#15171B";
const MUTED = "#5F6570";

export const h1 = (text: string) => `<h1 style="${DISPLAY}text-transform:uppercase;font-size:32px;line-height:1.05;margin:0 0 12px;color:${TEXT};">${esc(text)}</h1>`;
export const h2 = (text: string) => `<h2 style="${BODY}font-size:16px;font-weight:700;margin:28px 0 12px;color:${TEXT};">${esc(text)}</h2>`;
/** `html` ya escapado por quien llama. */
export const para = (html: string, small = false) => `<p style="margin:0 0 18px;line-height:1.6;color:${MUTED};font-size:${small ? 14 : 16}px;">${html}</p>`;
export const strong = (text: string) => `<b style="color:${TEXT};">${esc(text)}</b>`;
export const link = (href: string, text: string) => `<a href="${esc(href)}" style="color:${TEXT};text-decoration:underline;">${esc(text)}</a>`;

export const button = (href: string, text: string) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;"><tr><td align="center" style="background:#D7261E;border-radius:4px;">
    <a href="${esc(href)}" style="display:block;padding:15px 20px;color:#ffffff;font-weight:700;font-size:16px;text-decoration:none;">${esc(text)}</a></td></tr></table>`;

/** Recuadro gris: primera línea pequeña, segunda destacada, resto pequeñas. */
export const box = (label: string, value: string, extra: string[] = []) =>
  `<div style="background:#F4F4F2;border-radius:6px;padding:18px 20px;margin:0 0 20px;color:${MUTED};font-size:13px;line-height:1.5;">${esc(label)}
    <div style="font-size:18px;font-weight:700;color:${TEXT};margin:2px 0;">${esc(value)}</div>${extra.filter(Boolean).map((e) => `<div>${e}</div>`).join("")}</div>`;

/** Datos en dos columnas: etiqueta y valor (valor ya escapado). */
export const dataTable = (rows: [string, string][]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;font-size:14px;line-height:1.5;">${rows
    .map(([k, v]) => `<tr><td style="padding:9px 12px 9px 0;border-bottom:1px solid #E3E3E0;color:${MUTED};width:34%;vertical-align:top;">${esc(k)}</td><td style="padding:9px 0;border-bottom:1px solid #E3E3E0;color:${TEXT};font-weight:600;">${v}</td></tr>`)
    .join("")}</table>`;

export const list = (items: string[]) => `<ol style="margin:0 0 20px;padding-left:20px;color:${MUTED};line-height:1.6;font-size:15px;">${items.map((i) => `<li style="margin-bottom:6px;">${i}</li>`).join("")}</ol>`;

export interface LayoutOptions {
  /** Texto que enseña la bandeja de entrada junto al asunto. */
  preview: string;
  body: string;
  /** Enlaces del pie; si no se indican, los generales de la tienda. */
  returnsUrl?: string;
  withdrawUrl?: string;
  /** Obligatorio en la publicidad (LSSI, art. 21). */
  unsubscribeUrl?: string;
  /** Email interno: sin pie para clientes. */
  internal?: boolean;
}

export function layout({ preview, body, returnsUrl, withdrawUrl, unsubscribeUrl, internal }: LayoutOptions): string {
  const links = [["Cambios y devoluciones", returnsUrl], ["Desistir del contrato aquí", withdrawUrl], ["Darme de baja de estos emails", unsubscribeUrl]].filter((l): l is [string, string] => Boolean(l[1]));
  const foot = internal
    ? "Aviso automático de la web."
    : `¿Dudas? Contesta a este email, llama al <a href="tel:${SITE.phone}" style="color:${MUTED};">${SITE.phoneDisplay}</a> o <a href="${esc(whatsappUrl("Hola, tengo una duda sobre mi pedido: "))}" style="color:${MUTED};">escríbenos por WhatsApp</a>.<br>
      ${SITE.name} · ${SITE.address.street} · ${SITE.address.postalCode} ${SITE.address.city}
      ${links.length ? `<br>${links.map(([text, url]) => `<a href="${esc(url)}" style="color:${MUTED};">${text}</a>`).join(" · ")}` : ""}`;
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#E9E9E6;${BODY}">
<div style="display:none;max-height:0;overflow:hidden;">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#E9E9E6;"><tr><td align="center" style="padding:22px 10px;">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;">
<tr><td style="background:#0E0F12;padding:15px 30px;${DISPLAY}font-size:27px;letter-spacing:.04em;color:#ffffff;">MOTO<span style="color:#5B85D0;">KASS</span></td></tr>
<tr><td style="padding:32px 30px 24px;${BODY}color:${TEXT};">${body}</td></tr>
<tr><td style="background:#F4F4F2;padding:20px 30px;${BODY}font-size:13px;line-height:1.7;color:${MUTED};">${foot}</td></tr>
</table></td></tr></table></body></html>`;
}

/**
 * Contrato del pedido en PDF: resumen de la compra, condiciones aceptadas y
 * modelo de desistimiento. Va adjunto al email de confirmación porque la ley
 * pide el contrato en un soporte que el cliente pueda guardar (art. 98.7).
 */
import { arrival } from "../commerce/customer-order";
import { betweenDays, longDay, madridClock } from "../commerce/delivery";
import type { OrderRecord } from "../commerce/orders-repo";
import { STORE_CONFIG, type StoreConfig } from "../commerce/store-config";
import { formatPrice } from "../catalog/types";
import { termsDocument, WITHDRAWAL_FORM } from "../legal/terms";
import { SITE } from "../site";
import { Pdf, STORE_LINES } from "./document";

export async function contractPdf(o: OrderRecord, config: StoreConfig = STORE_CONFIG): Promise<Uint8Array> {
  const terms = termsDocument(config);
  const day = madridClock(new Date(o.paidAt ?? o.createdAt)).day;
  const pdf = await Pdf.create(`Contrato del pedido ${o.orderNumber}`, `${SITE.name} · Pedido ${o.orderNumber}`);

  pdf.letterhead(STORE_LINES);
  pdf.heading(`Tu pedido ${o.orderNumber}`);
  pdf.paragraph(`Comprado el ${longDay(day)} de ${day.slice(0, 4)}. Guarda este documento: es la confirmación de tu contrato.`, { grey: true, gap: 12 });

  const a = o.shippingAddress;
  const eta = arrival(o, config);
  pdf.columns([
    { title: "Cliente", lines: [o.customerName, o.customerEmail, o.customerPhone ?? ""].filter(Boolean) },
    a
      ? { title: "Entrega", lines: [`${a.line1}${a.line2 ? `, ${a.line2}` : ""}`, `${a.postalCode} ${a.city} (${a.province})`, eta ? `Prevista ${betweenDays(eta.from, eta.to)}` : ""].filter(Boolean) }
      : { title: "Recogida en tienda", lines: [SITE.address.street, `${SITE.address.postalCode} ${SITE.address.city}`, o.promisedFrom ? `Listo el ${longDay(o.promisedFrom)}` : ""].filter(Boolean) },
  ]);
  pdf.table(
    [{ title: "Artículo", width: 275 }, { title: "Unidades", width: 60, align: "right" }, { title: "Precio", width: 80, align: "right" }, { title: "Total", width: 80, align: "right" }],
    o.items.map((i) => [[`${i.brand} ${i.name}`, i.variantName].filter(Boolean).join(" · "), String(i.quantity), formatPrice(i.unitPrice), formatPrice(i.subtotal)]),
  );
  pdf.totals([
    ...(o.discountAmount > 0 ? [["Descuento", `-${formatPrice(o.discountAmount)}`] as [string, string]] : []),
    [o.deliveryMethod === "pickup" ? "Recogida en tienda" : "Envío", o.shippingAmount === 0 ? "Gratis" : formatPrice(o.shippingAmount)],
    ["Total, IVA incluido", formatPrice(o.total), true],
  ]);

  pdf.newPage();
  pdf.heading(terms.title);
  pdf.paragraph(`Versión del ${(o.termsVersion ?? terms.version).split("-").reverse().join("/")}`, { grey: true });
  terms.sections.forEach((s) => pdf.section(s));

  // El modelo, siempre en una sola pieza para poder imprimirlo
  pdf.space(24);
  pdf.room(210);
  pdf.heading(WITHDRAWAL_FORM.title);
  pdf.blocks(WITHDRAWAL_FORM.blocks);
  return pdf.bytes();
}

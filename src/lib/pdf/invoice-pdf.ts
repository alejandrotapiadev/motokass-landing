/** Ticket (factura simplificada), factura completa y rectificativa en PDF. */
import type { Invoice, InvoiceParty } from "../commerce/aftersales-repo";
import { formatPrice } from "../catalog/types";
import { SITE } from "../site";
import { Pdf, STORE_LINES } from "./document";

export const INVOICE_TITLE: Record<Invoice["kind"], string> = {
  simplified: "Factura simplificada",
  full: "Factura",
  rectifying: "Factura rectificativa",
};

const date = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const party = (p: InvoiceParty) => [p.name, p.tax_id ? `NIF ${p.tax_id}` : "", p.address].filter(Boolean);

export async function invoicePdf(f: Invoice, orderNumber: string): Promise<Uint8Array> {
  const pdf = await Pdf.create(`${INVOICE_TITLE[f.kind]} ${f.number}`, `${SITE.name} · ${f.number}`);
  pdf.letterhead(STORE_LINES);
  pdf.heading(`${INVOICE_TITLE[f.kind]} ${f.number}`);
  pdf.paragraph(
    [`Fecha: ${date(f.issuedOn)}`, date(f.operationDate) !== date(f.issuedOn) ? `Fecha de la operación: ${date(f.operationDate)}` : "", `Pedido ${orderNumber}`].filter(Boolean).join(" · "),
    { grey: true, gap: 4 },
  );
  if (f.refersNumber) {
    pdf.paragraph(f.kind === "rectifying" ? `Corrige la factura ${f.refersNumber}. Motivo: ${f.reason ?? "devolución de productos"}.` : `Sustituye al ticket ${f.refersNumber}.`, { grey: true, gap: 4 });
  }
  pdf.space(10);
  pdf.columns([{ title: "Vendedor", lines: party(f.seller) }, ...(f.buyer ? [{ title: "Cliente", lines: party(f.buyer) }] : [])]);
  pdf.table(
    [{ title: "Descripción", width: 275 }, { title: "Unidades", width: 60, align: "right" }, { title: "Precio", width: 80, align: "right" }, { title: "Total", width: 80, align: "right" }],
    f.lines.map((l) => [l.description, String(l.quantity), formatPrice(l.unitPrice), formatPrice(l.total)]),
  );
  pdf.totals([
    ["Base imponible", formatPrice(f.base)],
    [`IVA ${(f.vatRate * 100).toLocaleString("es-ES")} %`, formatPrice(f.vatAmount)],
    ["Total", formatPrice(f.total), true],
  ]);
  pdf.space(14);
  pdf.paragraph("Los precios de la tabla incluyen el IVA.", { size: 8.5, grey: true });
  return pdf.bytes();
}

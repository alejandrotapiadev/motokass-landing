/** GET /admin/facturas/csv?desde=&hasta= → libro de facturas emitidas para la gestoría. */
import type { APIRoute } from "astro";
import { toCsv, type CsvCell } from "@/lib/admin/csv";
import { readPeriod } from "@/lib/admin/periods";
import { isAdmin } from "@/lib/adminSession";
import { madridClock } from "@/lib/commerce/delivery";
import { getAftersalesRepo } from "@/lib/commerce/server";
import { INVOICE_TITLE } from "@/lib/pdf/invoice-pdf";

const PAGE = 1000;
const date = (day: string) => day.slice(0, 10).split("-").reverse().join("/");

export const GET: APIRoute = async ({ cookies, url, redirect }) => {
  if (!isAdmin(cookies)) return redirect("/admin", 303);
  const { from, to } = readPeriod(url.searchParams, madridClock().day);
  const repo = await getAftersalesRepo();
  const rows: CsvCell[][] = [["Número", "Tipo", "Fecha de factura", "Fecha de operación", "Pedido", "Corrige o sustituye a", "Cliente", "NIF", "Base", "Tipo de IVA (%)", "IVA", "Total"]];
  for (let offset = 0; ; offset += PAGE) {
    const { invoices, count } = await repo.invoicesForAdmin(from, to, PAGE, offset);
    for (const f of invoices) {
      rows.push([f.number, INVOICE_TITLE[f.kind], date(f.issuedOn), date(f.operationDate), f.orderNumber, f.refersNumber, f.buyer?.name, f.buyer?.tax_id, f.base, f.vatRate * 100, f.vatAmount, f.total]);
    }
    if (offset + PAGE >= count || !invoices.length) break;
  }
  return new Response(toCsv(rows), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="facturas-${from}-a-${to}.csv"` },
  });
};

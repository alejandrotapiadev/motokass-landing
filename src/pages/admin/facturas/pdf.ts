/** GET /admin/facturas/pdf?pedido=<id>&n=<número> → la factura en PDF. */
import type { APIRoute } from "astro";
import { isAdmin } from "@/lib/adminSession";
import { getAftersalesRepo } from "@/lib/commerce/server";
import { invoicePdf } from "@/lib/pdf/invoice-pdf";
import { isUuid } from "@/lib/admin/panel";

export const GET: APIRoute = async ({ cookies, url, redirect }) => {
  if (!isAdmin(cookies)) return redirect("/admin", 303);
  const orderId = url.searchParams.get("pedido") ?? undefined;
  const number = url.searchParams.get("n");
  const invoice = isUuid(orderId) ? (await (await getAftersalesRepo()).listInvoices(orderId)).find((f) => f.number === number) : null;
  if (!invoice) return new Response("No se encontró esa factura.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(Buffer.from(await invoicePdf(invoice, invoice.orderNumber ?? "")), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="factura-${invoice.number}.pdf"` },
  });
};

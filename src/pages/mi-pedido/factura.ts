/** GET /mi-pedido/factura → PDF de la factura del pedido abierto. `?n=` elige una (p. ej. la rectificativa). */
import type { APIRoute } from "astro";
import { issueOrderInvoice } from "@/lib/commerce/invoices";
import { currentOrder } from "@/lib/commerce/order-access";
import { getAftersalesRepo, getOrdersRepo } from "@/lib/commerce/server";
import { invoicePdf } from "@/lib/pdf/invoice-pdf";

export const GET: APIRoute = async ({ cookies, url, redirect }) => {
  const id = currentOrder(cookies);
  if (!id) return redirect("/mi-pedido", 303);
  try {
    const [orders, aftersales] = await Promise.all([getOrdersRepo(), getAftersalesRepo()]);
    const [order, issued] = await Promise.all([orders.getOrder(id), aftersales.listInvoices(id)]);
    if (!order?.paidAt) return redirect("/mi-pedido", 303);
    const wanted = url.searchParams.get("n");
    // La completa sustituye al ticket: si están las dos, se baja la completa
    const invoice = wanted
      ? issued.find((f) => f.number === wanted)
      : issued.find((f) => f.kind === "full") ?? issued.find((f) => f.kind === "simplified") ?? (await issueOrderInvoice(order, aftersales));
    if (!invoice) return redirect("/mi-pedido", 303);
    return new Response(Buffer.from(await invoicePdf(invoice, order.orderNumber)), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="factura-${invoice.number}.pdf"`, "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    console.error("[mi-pedido/factura]", (e as Error).message);
    return new Response("No hemos podido preparar la factura. Prueba dentro de un rato.", { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
};

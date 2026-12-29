/**
 * Lo que pasa cuando un pedido se paga o se devuelve: cita de montaje,
 * factura, emails y medición. Lo llaman el webhook de Stripe y la conciliación diaria, y se
 * puede repetir sin duplicar nada.
 */
import { contractPdf } from "../pdf/contract-pdf";
import { invoicePdf } from "../pdf/invoice-pdf";
import type { AftersalesRepo, Invoice } from "./aftersales-repo";
import { issueOrderInvoice } from "./invoices";
import { sendOrderEmails, type EmailAttachment, type OrderEmailDeps } from "./order-emails";
import { isMissingInDb, type OrderRecord } from "./orders-repo";
import { STORE_CONFIG, type StoreConfig } from "./store-config";

export interface AfterPaymentDeps extends Omit<OrderEmailDeps, "attachments"> {
  aftersales: AftersalesRepo;
  config?: StoreConfig;
  legalName?: string | null;
  /** Envía la compra a Google Analytics desde el servidor (si el cliente dio permiso). */
  measure?: (order: OrderRecord) => Promise<unknown>;
}

const warn = (what: string, orderNumber: string) => (e: Error) => {
  console.error(`[pedido] ${what}`, orderNumber, e.message);
  return null;
};

export async function afterPayment(orderId: string, deps: AfterPaymentDeps): Promise<void> {
  const { aftersales, config = STORE_CONFIG, legalName } = deps;
  const attachments = async (order: OrderRecord): Promise<EmailAttachment[]> => {
    // Sin factura el email sale igual: se puede emitir después desde el panel
    const invoice: Invoice | null = await issueOrderInvoice(order, aftersales, { config, legalName }).catch(warn("factura", order.orderNumber));
    return [
      { filename: `contrato-${order.orderNumber}.pdf`, content: await contractPdf(order, config) },
      ...(invoice ? [{ filename: `factura-${invoice.number}.pdf`, content: await invoicePdf(invoice, order.orderNumber) }] : []),
    ];
  };
  await deps.repo.bookFitting(orderId).catch((e: Error) => isMissingInDb(e) || warn("montaje sin cita", orderId)(e));
  await sendOrderEmails(orderId, { ...deps, attachments });

  if (deps.measure) {
    const order = await deps.repo.getOrder(orderId);
    if (order?.analyticsClientId && (await deps.repo.claimNotice(orderId, "ga4").catch(() => false))) {
      await deps.measure(order).catch(warn("medición", order.orderNumber));
    }
  }
}

/** Rectificativa por lo devuelto hasta ahora. Sin factura previa no hace nada. */
export async function afterRefund(orderId: string, refundedCents: number, aftersales: AftersalesRepo, config: StoreConfig = STORE_CONFIG): Promise<Invoice | null> {
  return aftersales.issueRectifying(orderId, config.invoices.rectifyingSeries, refundedCents / 100, "Devolución de productos");
}

/** Emisión de facturas (solo servidor). La numeración la lleva la base de datos. */
import { SITE } from "../site";
import type { AftersalesRepo, Invoice, InvoiceParty } from "./aftersales-repo";
import type { BillingDetails, OrderRecord } from "./orders-repo";
import { needsFullInvoice, STORE_CONFIG, type StoreConfig } from "./store-config";

/**
 * Solo se factura con los datos del vendedor completos y el régimen de IVA
 * confirmado por la gestoría. Hasta entonces los pedidos se guardan y las
 * facturas se pueden emitir después desde el panel.
 */
export const invoicesReady = (config: StoreConfig = STORE_CONFIG, legalName: string | null = SITE.legalName): boolean =>
  Boolean(config.invoices.vatRegime && config.tax.rate != null && legalName);

export const buyerParty = (b: BillingDetails): InvoiceParty => ({
  name: b.name, tax_id: b.taxId, address: `${b.line1}, ${b.postalCode} ${b.city} (${b.province})`,
});

/**
 * Emite el ticket del pedido, o la factura completa si hay datos fiscales.
 * Repetir la llamada devuelve la misma. null si todavía no se puede facturar.
 */
export async function issueOrderInvoice(
  order: OrderRecord,
  repo: AftersalesRepo,
  opts: { config?: StoreConfig; legalName?: string | null; billing?: BillingDetails | null } = {},
): Promise<Invoice | null> {
  const { config = STORE_CONFIG, legalName = SITE.legalName, billing = order.billing } = opts;
  if (!invoicesReady(config, legalName) || (!billing && needsFullInvoice(order.total, config))) return null;
  return repo.issueInvoice({
    orderId: order.id,
    kind: billing ? "full" : "simplified",
    series: billing ? config.invoices.fullSeries : config.invoices.simplifiedSeries,
    seller: { name: `${legalName} (${SITE.name})`, tax_id: SITE.taxId, address: `${SITE.address.street}, ${SITE.address.postalCode} ${SITE.address.city}` },
    buyer: billing ? buyerParty(billing) : null,
    vatRate: config.tax.rate!,
    regime: config.invoices.vatRegime!,
  });
}

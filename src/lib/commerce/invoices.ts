/** Emisión de facturas (solo servidor). La numeración la lleva la base de datos. */
import { SITE } from "../site";
import { STORE_CONFIG, type StoreConfig } from "./store-config";

/**
 * Solo se factura con los datos del vendedor completos y el régimen de IVA
 * confirmado por la gestoría. Hasta entonces los pedidos se guardan y las
 * facturas se pueden emitir después desde el panel.
 */
export const invoicesReady = (config: StoreConfig = STORE_CONFIG, legalName: string | null = SITE.legalName): boolean =>
  Boolean(config.invoices.vatRegime && config.tax.rate != null && legalName);

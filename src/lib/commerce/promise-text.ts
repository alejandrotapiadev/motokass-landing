/** Textos de entrega de la ficha y el mini-carrito, a partir de las fechas calculadas. */
import { betweenDays, pickupPromise, relativeDay, shippingPromise } from "./delivery";
import { STORE_CONFIG, isFreeShipping, isOnlineCheckoutConfigured, type StoreConfig } from "./store-config";

export interface PromiseLine {
  title: string;
  text: string;
}

const eur = (n: number) => `${n.toLocaleString("es-ES", { minimumFractionDigits: 2 })} €`;

export function shippingLine(amount: number, now: Date, leadDays: number | null = null, config: StoreConfig = STORE_CONFIG): PromiseLine | null {
  const p = shippingPromise(now, config, leadDays ?? 0);
  if (!p || !config.shipping) return null;
  // Sin pago online, la cuenta empieza al confirmar el pedido por WhatsApp
  const act = isOnlineCheckoutConfigured(config) ? "Pidiéndolo" : "Confirmando tu pedido";
  const when = leadDays
    ? `Lo pedimos a la marca para ti: sale en ${leadDays} ${leadDays === 1 ? "día laborable" : "días laborables"}.`
    : p.cutoffToday
      ? `${act} hoy antes de las ${p.cutoffToday}.`
      : `Sale de la tienda ${relativeDay(p.dispatch, now)}.`;
  const cost = isFreeShipping(amount, config) ? `Envío gratis a ${config.shipping.zones}.` : `Envío a ${config.shipping.zones}: ${eur(config.shipping.flatRate)}.`;
  return { title: `Recíbelo ${betweenDays(p.from, p.to)}`, text: `${when} ${cost}` };
}

export function pickupLine(now: Date, opts: { leadDays?: number | null; units?: number | null; size?: string | null } = {}, config: StoreConfig = STORE_CONFIG): PromiseLine | null {
  const day = pickupPromise(now, config, opts.leadDays ?? 0);
  if (!day) return null;
  const units = opts.units ?? 0;
  const stock = opts.leadDays
    ? "Lo pedimos a la marca para ti."
    : opts.size && units > 0
      ? `${units === 1 ? "Hay 1 unidad" : `Hay ${units > 5 ? "más de 5" : units} unidades`} en ${opts.size} en tienda.`
      : units > 0 && units <= 5
        ? `${units === 1 ? "Hay 1 unidad" : `Hay ${units} unidades`} en tienda.`
        : "";
  return { title: `Recógelo ${relativeDay(day, now)} en Ávila, gratis`, text: `${stock} Te lo puedes probar allí.`.trim() };
}

export function returnsLine(hasSizes: boolean, config: StoreConfig = STORE_CONFIG): PromiseLine | null {
  if (!config.returns) return null;
  return {
    title: hasSizes ? `${config.returns.days} días para devolverlo o cambiar la talla` : `${config.returns.days} días para devolverlo`,
    text: hasSizes ? "Pruébatelo en casa sin quitar las etiquetas." : "Míralo en casa sin estrenarlo.",
  };
}

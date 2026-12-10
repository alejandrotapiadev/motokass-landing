/**
 * Configuración comercial de la tienda online.
 *
 * REGLA: todo lo que no esté confirmado por MOTOKASS queda en null/false y
 * la interfaz NO lo muestra. No afirmar envíos gratis, devoluciones, pago
 * seguro, recogida en tienda, etc. hasta rellenarlo aquí con datos reales.
 */

export interface ShippingPolicy {
  /** Coste fijo en euros. */
  flatRate: number;
  /** Importe a partir del cual el envío es gratis; null = nunca. */
  freeFrom: number | null;
  /** Texto de plazo, p.ej. "24–72 h laborables". */
  deliveryTime: string;
  /** Zonas, p.ej. "Península". */
  zones: string;
  /** Países admitidos en el checkout (ISO 3166-1 alfa-2), p.ej. ["ES"]. */
  countries: string[];
  /**
   * Prefijos de código postal (2 dígitos) a los que NO se envía aunque el país
   * esté admitido. Para «Península»: Baleares (07), Las Palmas (35),
   * Santa Cruz de Tenerife (38), Ceuta (51) y Melilla (52).
   */
  excludedPostalPrefixes?: string[];
}

/** Códigos postales de España fuera de la Península. */
export const NON_PENINSULAR_ES_PREFIXES = ["07", "35", "38", "51", "52"];

/** true si la dirección está dentro de la zona de envío configurada. */
export function isPostalCodeServed(shipping: ShippingPolicy, country: string, postalCode: string): boolean {
  if (!shipping.countries.includes(country)) return false;
  if (country !== "ES" || !shipping.excludedPostalPrefixes?.length) return true;
  const prefix = postalCode.trim().slice(0, 2);
  return !shipping.excludedPostalPrefixes.includes(prefix);
}

export interface TaxConfig {
  /** true = los precios del catálogo ya incluyen el IVA (lo que muestra hoy la web). */
  pricesIncludeTax: boolean;
  /** Tipo de IVA a desglosar, p.ej. 0.21. null = no confirmado: no se desglosa. */
  rate: number | null;
}

export interface ReturnsPolicy {
  days: number;
  /** true si el cliente no paga el envío de la devolución. */
  free: boolean;
  details: string;
}

export interface StoreConfig {
  currency: "EUR";
  /**
   * Pago online con Stripe. Solo se activa de verdad si además hay al menos
   * un método de entrega (shipping o pickupInStore) y las claves de Stripe
   * están en el entorno (ver isOnlineCheckoutConfigured / getCheckoutEnv).
   */
  onlinePaymentEnabled: boolean;
  /** Pedido por WhatsApp (checkout manual). Alternativa o único canal. */
  manualOrderEnabled: boolean;
  /** Métodos visibles en la ficha/carrito, solo si onlinePaymentEnabled. */
  paymentMethods: string[];
  shipping: ShippingPolicy | null;
  returns: ReturnsPolicy | null;
  pickupInStore: boolean;
  promoCodesEnabled: boolean;
  /** Guía de tallas genérica (por marca se añadirá en el producto). */
  sizeGuideAvailable: boolean;
  maxQuantityPerLine: number;
  tax: TaxConfig;
  /** Minutos que se reserva el stock mientras el cliente paga (Stripe exige ≥ 30). */
  checkoutReservationMinutes: number;
  /**
   * El negocio ha completado y revisado /condiciones-venta (sin marcadores
   * PENDIENTE). Sin esto no se activa el pago online.
   */
  legalTermsReviewed: boolean;
}

/*
 * Valores propuestos en el plan de venta 2027 (dic. 2026). Las cifras de envío
 * (4,95 € y gratis desde 99 €) son provisionales: ajustarlas cuando lleguen las
 * primeras cotizaciones de Sendcloud / Packlink.
 *
 * Para cobrar online faltan dos interruptores que solo puede activar el
 * negocio: legalTermsReviewed (asesor revisa /condiciones-venta) y
 * onlinePaymentEnabled (cuenta Stripe verificada + claves live en Vercel).
 */
export const STORE_CONFIG: StoreConfig = {
  currency: "EUR",
  onlinePaymentEnabled: false,
  manualOrderEnabled: true,
  paymentMethods: ["Tarjeta", "Apple Pay", "Google Pay"],
  shipping: {
    flatRate: 4.95,
    freeFrom: 99,
    deliveryTime: "48–72 h laborables",
    zones: "Península",
    countries: ["ES"],
    excludedPostalPrefixes: NON_PENINSULAR_ES_PREFIXES,
  },
  returns: {
    days: 14,
    free: false,
    details:
      "Los gastos de devolución corren a cargo del cliente, salvo que el producto sea defectuoso o no se corresponda con el pedido.",
  },
  pickupInStore: true,
  promoCodesEnabled: false,
  sizeGuideAvailable: false,
  maxQuantityPerLine: 10,
  tax: { pricesIncludeTax: true, rate: 0.21 },
  checkoutReservationMinutes: 30,
  legalTermsReviewed: false,
};

export type DeliveryMethod = "shipping" | "pickup";

export interface DeliveryOption {
  id: DeliveryMethod;
  label: string;
  description: string;
  /** Coste en euros antes de aplicar el envío gratuito. */
  price: number;
  freeFrom: number | null;
  /** Países admitidos (solo envío). */
  countries: string[];
}

/** Métodos de entrega disponibles según la configuración (nunca inventados). */
export function getDeliveryOptions(config: StoreConfig = STORE_CONFIG): DeliveryOption[] {
  const options: DeliveryOption[] = [];
  if (config.shipping && config.shipping.countries.length) {
    options.push({
      id: "shipping",
      label: "Envío a domicilio",
      description: `${config.shipping.zones} · ${config.shipping.deliveryTime}`,
      price: config.shipping.flatRate,
      freeFrom: config.shipping.freeFrom,
      countries: config.shipping.countries,
    });
  }
  if (config.pickupInStore) {
    options.push({
      id: "pickup",
      label: "Recogida en tienda",
      description: "Gratis · en nuestra tienda de Ávila, lista en 24 h laborables",
      price: 0,
      freeFrom: null,
      countries: [],
    });
  }
  return options;
}

/** Configuración comercial suficiente para cobrar online (sin mirar claves). */
export function isOnlineCheckoutConfigured(config: StoreConfig = STORE_CONFIG): boolean {
  return (
    config.onlinePaymentEnabled &&
    config.legalTermsReviewed &&
    getDeliveryOptions(config).length > 0 &&
    config.checkoutReservationMinutes >= 30
  );
}

/**
 * Argumentos de confianza que SÍ son verdaderos hoy (verificados en la web
 * actual) + los condicionales que se activan al configurar la tienda.
 */
export interface TrustPoint {
  key: string;
  title: string;
  text: string;
  icon: string;
}

export function getStoreTrustPoints(config: StoreConfig = STORE_CONFIG): TrustPoint[] {
  const points: TrustPoint[] = [];
  if (isOnlineCheckoutConfigured(config)) {
    points.push({ key: "payment", title: "Pago seguro", text: config.paymentMethods.join(" · ") || "Pasarela segura", icon: "lock" });
  }
  if (config.shipping) {
    points.push({
      key: "shipping",
      title: "Envíos",
      text: config.shipping.freeFrom != null
        ? `Gratis desde ${config.shipping.freeFrom} € · ${config.shipping.deliveryTime}`
        : config.shipping.deliveryTime,
      icon: "truck",
    });
  }
  if (config.returns) {
    points.push({ key: "returns", title: "Devoluciones", text: `${config.returns.days} días${config.returns.free ? " gratis" : ""}`, icon: "return" });
  }
  if (config.pickupInStore) {
    points.push({ key: "pickup", title: "Recogida en tienda", text: "En nuestra tienda de Ávila", icon: "store" });
  }
  points.push(
    { key: "store", title: "Tienda física", text: "Ven a verlo en Ávila", icon: "store" },
    { key: "whatsapp", title: "Atención directa", text: "Por WhatsApp y teléfono", icon: "chat" },
    { key: "workshop", title: "Taller propio", text: "Servicio postventa", icon: "wrench" },
  );
  return points;
}

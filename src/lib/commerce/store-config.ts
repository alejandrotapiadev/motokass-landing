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
  /** Días laborables que tarda el transportista desde que sale de la tienda. */
  businessDays: { min: number; max: number };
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

/** true si un importe (en euros) tiene el envío gratis. */
export function isFreeShipping(amount: number, config: Pick<StoreConfig, "shipping"> = STORE_CONFIG): boolean {
  return config.shipping?.freeFrom != null && amount >= config.shipping.freeFrom;
}

/** «Envío gratis» o «Envío 4,95 €» para la tarjeta y la ficha; null si no hay envío. */
export function shippingText(amount: number, config: Pick<StoreConfig, "shipping"> = STORE_CONFIG): string | null {
  if (!config.shipping) return null;
  if (isFreeShipping(amount, config)) return "Envío gratis";
  return `Envío ${config.shipping.flatRate.toLocaleString("es-ES", { minimumFractionDigits: 2 })} €`;
}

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
  /** Días naturales para cambiar o devolver (política comercial de la tienda). */
  days: number;
  /** Desistimiento legal, art. 104 TRLGDCU: nunca menos de 14 días. */
  withdrawalDays: number;
  /** true si el cliente no paga el envío de la devolución. */
  free: boolean;
  /** Precio de la etiqueta de devolución que mandamos nosotros, en euros. */
  labelCost: number;
  /** Devolver o cambiar en la tienda no cuesta nada. */
  freeInStore: boolean;
  /** El primer cambio de talla de cada pedido lo paga la tienda. */
  firstSizeChangeFree: boolean;
  details: string;
}

/** Hora límite (de la tienda) para que un pedido salga el mismo día. */
export interface CutoffConfig {
  /** Lunes a jueves, "HH:MM". */
  monThu: string;
  /** Viernes, "HH:MM". */
  fri: string;
}

export interface PickupConfig {
  /** Días laborables que tarda en estar listo. */
  readyBusinessDays: number;
  /** Días naturales que se guarda desde el aviso «listo para recoger». */
  holdDays: number;
}

export type VatRegime = "general" | "recargo_equivalencia";

export interface InvoiceConfig {
  /** Serie de las facturas simplificadas (tiques) y de las completas. */
  simplifiedSeries: string;
  fullSeries: string;
  rectifyingSeries: string;
  /** Límite de la factura simplificada en comercio minorista (RD 1619/2012, art. 4). */
  simplifiedMax: number;
  /**
   * Régimen de IVA. PENDIENTE de que lo confirme la gestoría: mientras sea
   * null no se emiten facturas (se guarda el pedido y se emiten después).
   */
  vatRegime: VatRegime | null;
}

/** Reserva de moto con señal (2.ª etapa). */
export interface MotorcycleReservationConfig {
  enabled: boolean;
  /** Señal en euros; se descuenta del precio de la moto. */
  deposit: number;
  /** Días naturales que se guarda la moto. */
  holdDays: number;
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
  pickup: PickupConfig;
  cutoff: CutoffConfig;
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
  invoices: InvoiceConfig;
  /** Días tras la entrega para pedir opinión por email (0 = no se pide). */
  reviewRequestDays: number;
  motorcycleReservation: MotorcycleReservationConfig;
}

/*
 * Valores aceptados del plan de tienda 2027 (dic. 2026): envío 4,95 € y gratis
 * desde 99 € solo a Península, recogida gratis en Ávila, 30 días para cambios y
 * devoluciones, primer cambio de talla gratis y etiqueta de devolución a 5,95 €.
 *
 * Para cobrar online faltan dos interruptores que solo puede activar el
 * negocio: legalTermsReviewed (asesor revisa /condiciones-venta) y
 * onlinePaymentEnabled (cuenta Stripe verificada + claves live en Vercel).
 */
export const STORE_CONFIG: StoreConfig = {
  currency: "EUR",
  onlinePaymentEnabled: false,
  manualOrderEnabled: true,
  paymentMethods: ["Tarjeta", "Bizum", "Apple Pay", "Google Pay"],
  shipping: {
    flatRate: 4.95,
    freeFrom: 99,
    deliveryTime: "48–72 h laborables",
    businessDays: { min: 2, max: 3 },
    zones: "Península",
    countries: ["ES"],
    excludedPostalPrefixes: NON_PENINSULAR_ES_PREFIXES,
  },
  returns: {
    days: 30,
    withdrawalDays: 14,
    free: false,
    labelCost: 5.95,
    freeInStore: true,
    firstSizeChangeFree: true,
    details:
      "Devolver en la tienda es gratis. Si lo envías, puedes usar nuestra etiqueta por 5,95 €, que descontamos del reembolso. Si el producto llega mal o no es lo que pediste, la devolución la pagamos nosotros.",
  },
  pickupInStore: true,
  pickup: { readyBusinessDays: 1, holdDays: 10 },
  cutoff: { monThu: "13:00", fri: "12:00" },
  promoCodesEnabled: false,
  sizeGuideAvailable: false,
  maxQuantityPerLine: 10,
  tax: { pricesIncludeTax: true, rate: 0.21 },
  checkoutReservationMinutes: 30,
  legalTermsReviewed: false,
  invoices: { simplifiedSeries: "T", fullSeries: "F", rectifyingSeries: "R", simplifiedMax: 3000, vatRegime: null },
  reviewRequestDays: 7,
  motorcycleReservation: { enabled: false, deposit: 300, holdDays: 15 },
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
    points.push({
      key: "returns",
      title: `${config.returns.days} días para cambiarlo`,
      text: config.returns.firstSizeChangeFree ? "El primer cambio de talla es gratis" : "Cambios y devoluciones",
      icon: "return",
    });
  }
  if (config.pickupInStore) {
    points.push({ key: "pickup", title: "Recógelo en Ávila", text: "Gratis, te avisamos por email", icon: "store" });
  } else {
    points.push({ key: "store", title: "Tienda física", text: "Ven a verlo en Ávila", icon: "store" });
  }
  points.push(
    { key: "whatsapp", title: "Te ayudamos con la talla", text: "Por WhatsApp, de tú a tú", icon: "whatsapp" },
    { key: "workshop", title: "Taller propio", text: "Servicio postventa", icon: "wrench" },
  );
  return points;
}

/** Mensajes cortos de la barra superior y de las garantías de la portada. */
export function getAnnouncements(config: StoreConfig = STORE_CONFIG): { icon: string; text: string }[] {
  const out: { icon: string; text: string }[] = [];
  if (config.shipping) {
    out.push({
      icon: "truck",
      text: config.shipping.freeFrom != null
        ? `Envío gratis desde ${config.shipping.freeFrom} € en ${config.shipping.zones}`
        : `Envío a ${config.shipping.zones}`,
    });
  }
  if (config.pickupInStore) out.push({ icon: "store", text: "Recogida gratis en Ávila" });
  if (config.returns) out.push({ icon: "return", text: `${config.returns.days} días para cambios y devoluciones` });
  return out;
}

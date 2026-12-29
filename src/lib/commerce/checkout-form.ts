/** Formulario del checkout: estado, borrador en la pestaña y petición al servidor. */
import type { CartLine } from "./cart";
import { provinceOf } from "./postal";
import type { DeliveryMethod } from "./store-config";

export const EMPTY_FORM = {
  email: "", phone: "", name: "",
  postalCode: "", city: "", line1: "", notes: "",
  invoice: false, taxId: "", company: "",
  /** La dirección fiscal es la misma que la de entrega. */
  sameAddress: true, billPostalCode: "", billCity: "", billLine1: "",
  /** «Montádmelo en el taller»: solo con recogida en la tienda. */
  fit: false, fitVehicle: "", fitDay: "", fitHour: "",
  acceptTerms: false,
};
export type CheckoutForm = typeof EMPTY_FORM;

const KEY = "mk_checkout_v1";

/**
 * Lo escrito se guarda en la pestaña (sessionStorage) para no tener que
 * repetirlo al volver de Stripe. Se borra al pagar o al cerrar la pestaña.
 */
export function saveDraft(form: CheckoutForm, delivery: DeliveryMethod): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ form: { ...form, acceptTerms: false }, delivery }));
  } catch {
    /* modo privado */
  }
}

export function readDraft(): { form: CheckoutForm; delivery: DeliveryMethod | null } {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    const form = { ...EMPTY_FORM };
    for (const k of Object.keys(EMPTY_FORM) as (keyof CheckoutForm)[]) {
      if (typeof v?.form?.[k] === typeof EMPTY_FORM[k]) (form as Record<string, unknown>)[k] = v.form[k];
    }
    return { form, delivery: v?.delivery === "pickup" || v?.delivery === "shipping" ? v.delivery : null };
  } catch {
    return { form: { ...EMPTY_FORM }, delivery: null };
  }
}

export function clearDraft(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* sin almacenamiento */
  }
}

export const toItems = (lines: CartLine[]) =>
  lines.map((l) => ({ productId: l.productId, sku: l.sku, color: l.color, size: l.size, quantity: l.quantity }));

/** Cuerpo de POST /api/checkout. Sin precios: los pone el servidor. */
export function buildRequest(f: CheckoutForm, o: { delivery: DeliveryMethod; items: ReturnType<typeof toItems>; idempotencyKey: string; gaClientId: string | null; canFit?: boolean }) {
  const address = { line1: f.line1, city: f.city, postalCode: f.postalCode, province: provinceOf(f.postalCode) ?? "", country: "ES" };
  const same = f.sameAddress && o.delivery === "shipping";
  return {
    idempotencyKey: o.idempotencyKey,
    items: o.items,
    customer: { name: f.name, email: f.email, phone: f.phone },
    deliveryMethod: o.delivery,
    address: o.delivery === "shipping" ? address : null,
    billing: f.invoice
      ? {
          name: f.company, taxId: f.taxId,
          ...(same ? address : { line1: f.billLine1, city: f.billCity, postalCode: f.billPostalCode, province: provinceOf(f.billPostalCode) ?? "", country: "ES" }),
        }
      : null,
    fitting: o.canFit && f.fit && o.delivery === "pickup" ? { vehicle: f.fitVehicle, day: f.fitDay, hour: f.fitHour } : null,
    notes: f.notes,
    acceptTerms: f.acceptTerms,
    gaClientId: o.gaClientId,
  };
}

import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "../ui/Icon";
import AddressFields from "./AddressFields";
import OrderSummary from "./OrderSummary";
import { useCart } from "../../lib/commerce/useCart";
import { cart } from "../../lib/commerce/cart";
import { EMPTY_FORM, buildRequest, readDraft, saveDraft, toItems, type CheckoutForm } from "../../lib/commerce/checkout-form";
import { checkoutRequestSchema, fieldErrors } from "../../lib/commerce/checkout-schema";
import type { Quote } from "../../lib/commerce/checkout-service";
import type { LineIssue } from "../../lib/commerce/pricing";
import { fittingDays } from "../../lib/agenda";
import { bikeLabel, readBike } from "../../lib/catalog/my-bike";
import { betweenDays, longDay, pickupPromise, readyText, shippingPromise } from "../../lib/commerce/delivery";
import { checkPostalCode } from "../../lib/commerce/postal";
import { readPostal, savePostal } from "../../lib/commerce/saved-postal";
import { STORE_CONFIG, isFreeShipping, needsFullInvoice, type DeliveryMethod, type StoreConfig } from "../../lib/commerce/store-config";
import { clearPendingOrder, readPendingOrder, savePendingOrder } from "../../lib/commerce/pending-order";
import { formatPrice } from "../../lib/catalog/types";
import { SITE } from "../../lib/site";
import { track } from "../../lib/analytics";
import { readGaClientId } from "../../lib/ga4";
import { useNow } from "../../lib/useNow";
import "./CheckoutPage.css";

interface Props {
  /** Hora del servidor (ms): las fechas de entrega salen de aquí. */
  now: number;
  /** Enlace de WhatsApp para pedir ayuda. */
  helpUrl: string;
  storePhoto?: string;
  config?: StoreConfig;
}

async function postJson<T>(url: string, body: unknown): Promise<{ ok: boolean; data: T }> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: res.ok, data: (await res.json().catch(() => ({}))) as T };
}

const NO_ERRORS: Record<string, string> = {};

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const listOf = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} o ${items.at(-1)}` : items[0] ?? "");

export default function CheckoutPage({ now: serverNow, helpUrl, storePhoto, config = STORE_CONFIG }: Props) {
  const { state } = useCart();
  const date = useNow(serverNow);
  const [hydrated, setHydrated] = useState(false);
  const [form, setForm] = useState<CheckoutForm>(EMPTY_FORM);
  const [delivery, setDelivery] = useState<DeliveryMethod>(config.shipping ? "shipping" : "pickup");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  /** Lo que falló en el último intento, con lo escrito en ese momento. */
  const [failed, setFailed] = useState<{ errors: Record<string, string>; form: CheckoutForm } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const idempotencyKey = useRef<string | null>(null);
  const started = useRef(false);
  const root = useRef<HTMLFormElement>(null);

  const items = useMemo(() => toItems(state.lines), [state.lines]);
  const { shipping, returns, pickup } = config;

  useEffect(() => {
    const draft = readDraft();
    const bike = readBike();
    setForm({ ...draft.form, postalCode: draft.form.postalCode || readPostal(), fitVehicle: draft.form.fitVehicle || (bike ? bikeLabel(bike) : "") });
    if (draft.delivery && (draft.delivery === "pickup" ? config.pickupInStore : shipping)) setDelivery(draft.delivery);
    setHydrated(true);
    // Volver atrás desde Stripe recupera la página congelada en «Conectando…»
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      submitting.current = false;
      idempotencyKey.current = null;
      setBusy(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  useEffect(() => {
    if (hydrated) saveDraft(form, delivery);
  }, [hydrated, form, delivery]);

  // Resumen con precios y stock reales del servidor
  useEffect(() => {
    if (!hydrated || !items.length) return;
    let cancelled = false;
    setQuoteError(null);
    postJson<Quote & { error?: string }>("/api/checkout/quote", { items, deliveryMethod: delivery })
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (!ok) return setQuoteError(data.error ?? "No hemos podido calcular tu pedido.");
        setQuote(data);
        if (!started.current) {
          started.current = true;
          track("checkout_started", { value: data.total, currency: "EUR", items: data.lines.length });
        }
      })
      .catch(() => !cancelled && setQuoteError("No hemos podido calcular tu pedido. Revisa tu conexión."));
    return () => {
      cancelled = true;
    };
  }, [hydrated, items, delivery]);

  // Tras un intento con errores, el cursor va al primer campo que falla
  useEffect(() => {
    if (failed) root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [failed]);

  const mustInvoice = quote != null && needsFullInvoice(quote.total, config);
  const requestOf = (f: CheckoutForm) => buildRequest({ ...f, invoice: f.invoice || mustInvoice }, { delivery, items, idempotencyKey: idempotencyKey.current ?? "0".repeat(16), gaClientId: null, canFit: quote?.canFit });
  const validate = (f: CheckoutForm): Record<string, string> => {
    const parsed = checkoutRequestSchema.safeParse(requestOf(f));
    const found = parsed.success ? {} : fieldErrors(parsed.error);
    if (delivery === "shipping" && !found["address.postalCode"] && checkPostalCode(f.postalCode, config) === "not_served") {
      found["address.postalCode"] = "Por ahora no enviamos a esta zona.";
    }
    return found;
  };

  // Cada aviso desaparece en cuanto el campo queda bien, sin esperar a «Pagar»
  const errors = useMemo(() => {
    if (!failed) return NO_ERRORS;
    if (failed.form === form) return failed.errors;
    const now = validate(form);
    return Object.fromEntries(Object.keys(failed.errors).filter((k) => k in now).map((k) => [k, now[k]]));
  }, [failed, form, delivery, items, mustInvoice]);
  const message = Object.keys(errors).length ? "Falta algún dato. Te lo hemos marcado en rojo." : formError;

  const patch = (p: Partial<CheckoutForm>) => {
    setForm((f) => ({ ...f, ...p }));
    idempotencyKey.current = null; // datos distintos → petición distinta
  };

  /** Si el cliente volvió atrás desde Stripe, libera la reserva anterior antes de crear otra. */
  async function releasePreviousAttempt() {
    const pending = readPendingOrder();
    if (!pending) return;
    await postJson("/api/checkout/cancel", pending).catch(() => undefined);
    clearPendingOrder();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting.current) return; // evita el doble envío
    setFormError(null);
    idempotencyKey.current ??= crypto.randomUUID();
    const found = validate(form);
    setFailed(Object.keys(found).length ? { errors: found, form } : null);
    if (Object.keys(found).length) return;
    const request = { ...requestOf(form), gaClientId: readGaClientId() };

    submitting.current = true;
    setBusy(true);
    if (delivery === "shipping") savePostal(form.postalCode);
    try {
      await releasePreviousAttempt();
      const { ok, data } = await postJson<{
        url?: string; orderId?: string; orderNumber?: string; accessToken?: string | null; total?: number;
        error?: string; fields?: Record<string, string>; issues?: LineIssue[];
      }>("/api/checkout", request);
      if (ok && data.url) {
        track("payment_started", { value: data.total, currency: "EUR", order_number: data.orderNumber });
        if (data.orderId && data.accessToken) savePendingOrder({ order: data.orderId, token: data.accessToken });
        window.location.assign(data.url);
        return; // sigue ocupado hasta que el navegador cambia de página
      }
      idempotencyKey.current = null;
      if (data.fields) setFailed({ errors: data.fields, form });
      if (data.issues && quote) setQuote({ ...quote, issues: data.issues });
      setFormError(data.error ?? "No hemos podido iniciar el pago. Inténtalo de nuevo.");
    } catch {
      idempotencyKey.current = null;
      setFormError("No hemos podido iniciar el pago. Revisa tu conexión e inténtalo de nuevo.");
    }
    submitting.current = false;
    setBusy(false);
  }

  const head = (
    <>
      <a href="/carrito" className="co__back"><Icon name="arrow-left" size={15} /> Volver al carrito</a>
      <h1 className="page-title">Finalizar compra</h1>
    </>
  );

  if (!hydrated) return <div className="co__main">{head}<p className="is-muted" aria-busy="true">Preparando tu pedido…</p></div>;

  if (!state.lines.length) {
    return (
      <div className="co__main">
        {head}
        <div className="empty-state">
          <strong>Tu carrito está vacío.</strong>
          <p><a href="/equipamiento" className="btn btn--dark">Ver equipamiento</a></p>
        </div>
      </div>
    );
  }

  const issues = quote?.issues ?? [];
  const lead = quote?.leadDays ?? 0;
  const ship = shippingPromise(date, config, lead);
  const ready = pickupPromise(date, config, lead);
  const shipPrice = quote && isFreeShipping(quote.subtotal, config) ? 0 : shipping?.flatRate ?? 0;
  const count = state.lines.reduce((n, l) => n + l.quantity, 0);
  const imageOf = (productId: string) => state.lines.find((l) => l.productId === productId)?.image ?? null;

  const err = (key: string) => (errors[key] ? <span className="field__error" id={`err-${key}`} role="alert">{errors[key]}</span> : null);
  const slots = quote?.canFit && delivery === "pickup" && form.fit && ready ? fittingDays(ready, date) : [];
  const input = (key: "email" | "phone" | "name" | "taxId" | "company" | "fitVehicle", errKey: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input value={form[key]} onChange={(e) => patch({ [key]: e.target.value })} aria-invalid={Boolean(errors[errKey])} aria-describedby={errors[errKey] ? `err-${errKey}` : undefined} {...props} />
  );

  const summary = quote && (
    <OrderSummary
      title="Tu pedido"
      lines={quote.lines.map((l) => ({
        name: l.name, brand: l.brand, variant: [l.color, l.size && `Talla ${l.size}`].filter(Boolean).join(" · ") || null,
        quantity: l.quantity, total: l.lineTotal, image: l.image ?? imageOf(l.productId),
      }))}
      subtotal={quote.subtotal}
      shipping={quote.shipping}
      shippingLabel={delivery === "pickup" ? `Recogida en ${SITE.address.city}` : `Envío a ${shipping?.zones}`}
      tax={quote.taxAmount}
      total={quote.total}
      date={delivery === "pickup" ? ready && `Listo para recoger ${readyText(ready, date)}` : ship && `Llega ${betweenDays(ship.from, ship.to)}`}
    >
      {issues.length > 0 && (
        <div className="notice notice--error co__issues" role="alert">
          {issues.map((i) => {
            const line = state.lines[i.index];
            return (
              <p key={`${i.index}-${i.code}`}>
                <b>{line?.name ?? "Artículo"}:</b> {i.message}{" "}
                {line && (i.code === "insufficient_stock" && i.available > 0
                  ? <button type="button" className="link" onClick={() => cart.setQuantity(line.lineId, i.available)}>Dejar {i.available}</button>
                  : <button type="button" className="link" onClick={() => cart.remove(line.lineId)}>Quitar</button>)}
              </p>
            );
          })}
        </div>
      )}
    </OrderSummary>
  );

  return (
    <form className="co" ref={root} onSubmit={submit} noValidate>
      <div className="co__main">
        {head}
        <p className="co__intro">
          {shipping && `Enviamos a toda la ${shipping.zones}`}{shipping && config.pickupInStore && " o lo recoges en Ávila"}. Puedes pagar con {listOf(config.paymentMethods.map((m, i) => (i ? m : m.toLowerCase())))}. No hace falta crear una cuenta.
        </p>
        <details className="co__mini">
          <summary><span><Icon name="cart" size={18} /> Ver mi pedido ({count}) <Icon name="chevron-down" size={14} /></span><b>{quote ? formatPrice(quote.total) : "…"}</b></summary>
          {summary}
        </details>

        <fieldset disabled={busy}>
          <legend><i>1</i>Tus datos</legend>
          <div className="fields fields--stack">
            <label className="field">Email
              {input("email", "customer.email", { type: "email", autoComplete: "email", inputMode: "email" })}
              {err("customer.email") ?? <small>Aquí te mandamos la confirmación y el seguimiento.</small>}
            </label>
            <label className="field">Teléfono
              {input("phone", "customer.phone", { type: "tel", autoComplete: "tel" })}
              {err("customer.phone") ?? <small>{delivery === "pickup" ? "Por si tenemos que llamarte por tu pedido." : "Solo lo usa el repartidor para avisarte."}</small>}
            </label>
          </div>
        </fieldset>

        <fieldset disabled={busy}>
          <legend><i>2</i>Entrega</legend>
          <div className="co__opts" role="radiogroup" aria-label="Cómo lo quieres recibir">
            {shipping && (
              <label className="radio-card">
                <input type="radio" name="delivery" checked={delivery === "shipping"} onChange={() => setDelivery("shipping")} />
                <span><b>Envío a domicilio</b><small>{ship && capital(betweenDays(ship.from, ship.to))}</small></span>
                <b className={shipPrice === 0 ? "is-ok" : ""}>{shipPrice === 0 ? "Gratis" : formatPrice(shipPrice)}</b>
              </label>
            )}
            {config.pickupInStore && (
              <label className="radio-card">
                <input type="radio" name="delivery" checked={delivery === "pickup"} onChange={() => setDelivery("pickup")} />
                <span><b>Recoger en la tienda de Ávila</b><small>{ready && `Listo ${readyText(ready, date)}. `}Te avisamos por email</small></span>
                <b className="is-ok">Gratis</b>
              </label>
            )}
          </div>
          {lead > 0 && <p className="notice co__lead">Un artículo lo pedimos a la marca para ti, por eso tarda más. Sale en {lead} {lead === 1 ? "día laborable" : "días laborables"}.</p>}
          {err("deliveryMethod")}

          {delivery === "pickup" && (
            <div className="co__store">
              {storePhoto && <img src={storePhoto} alt="Fachada de la tienda" loading="lazy" />}
              <div>
                <b>{SITE.name}</b>
                <p>{SITE.address.street} · {SITE.address.postalCode} {SITE.address.city}<br />{SITE.scheduleShort}</p>
                <p className="is-muted">Trae el número de pedido y tu DNI. Te lo guardamos {pickup.holdDays} días. Si algo no te vale, lo cambiamos allí mismo.</p>
              </div>
            </div>
          )}

          {quote?.canFit && (delivery === "pickup" ? (
            <div className="card co__fit">
              <label className="check">
                <input type="checkbox" checked={form.fit} onChange={(e) => patch({ fit: e.target.checked })} />
                <span><b>Montádmelo en el taller</b><br />El montaje se paga allí. Te decimos el precio al confirmarte la cita.</span>
              </label>
              {form.fit && (
                <div className="fields fields--stack">
                  <label className="field full">Tu moto
                    {input("fitVehicle", "fitting.vehicle", { maxLength: 120, placeholder: "Marca, modelo y año" })}
                    {err("fitting.vehicle")}
                  </label>
                  <label className="field">Día
                    <select value={form.fitDay} onChange={(e) => patch({ fitDay: e.target.value, fitHour: "" })} aria-invalid={Boolean(errors["fitting.day"])}>
                      <option value="">Elige un día</option>
                      {slots.map((s) => <option key={s.day} value={s.day}>{capital(longDay(s.day))}</option>)}
                    </select>
                    {err("fitting.day")}
                  </label>
                  <label className="field">Hora
                    <select value={form.fitHour} disabled={!form.fitDay} onChange={(e) => patch({ fitHour: e.target.value })} aria-invalid={Boolean(errors["fitting.hour"])}>
                      <option value="">Elige la hora</option>
                      {slots.find((s) => s.day === form.fitDay)?.hours.map((h) => <option key={h}>{h}</option>)}
                    </select>
                    {err("fitting.hour")}
                  </label>
                </div>
              )}
            </div>
          ) : (
            <p className="co__fit-tip"><Icon name="wrench" size={18} /> <span>¿Quieres que te lo montemos? <button type="button" className="link" onClick={() => { setDelivery("pickup"); patch({ fit: true }); }}>Recógelo en la tienda y elige día en el taller</button></span></p>
          ))}

          <div className="fields fields--stack">
            <label className="field full">Nombre y apellidos
              {input("name", "customer.name", { autoComplete: "name", maxLength: 120 })}
              {err("customer.name")}
            </label>
            {delivery === "shipping" && (
              <>
                <AddressFields value={form} onChange={patch} errors={errors} prefix="address" onPickup={config.pickupInStore ? () => setDelivery("pickup") : undefined} />
                <label className="field full">Indicaciones para el repartidor (opcional)
                  <input value={form.notes} maxLength={300} placeholder="Portal, portería, horario…" onChange={(e) => patch({ notes: e.target.value })} />
                </label>
              </>
            )}
          </div>
        </fieldset>

        <fieldset disabled={busy}>
          <legend><i>3</i>Factura</legend>
          <label className="check">
            <input type="checkbox" checked={form.invoice || mustInvoice} disabled={mustInvoice} onChange={(e) => patch({ invoice: e.target.checked })} />
            <span>{mustInvoice ? `Los pedidos de más de ${formatPrice(config.invoices.simplifiedMax)} llevan factura con tu nombre y tu NIF` : "Necesito factura a nombre de una empresa o autónomo"}</span>
          </label>
          {(form.invoice || mustInvoice) && (
            <div className="fields fields--stack co__bill">
              <label className="field">NIF o CIF
                {input("taxId", "billing.taxId", { autoCapitalize: "characters", maxLength: 20 })}
                {err("billing.taxId")}
              </label>
              <label className="field">{mustInvoice ? "Nombre completo o razón social" : "Nombre o razón social"}
                {input("company", "billing.name", { autoComplete: "organization", maxLength: 120 })}
                {err("billing.name")}
              </label>
              {delivery === "shipping" && (
                <label className="check full">
                  <input type="checkbox" checked={form.sameAddress} onChange={(e) => patch({ sameAddress: e.target.checked })} />
                  <span>La dirección fiscal es la misma que la de entrega</span>
                </label>
              )}
              {(delivery === "pickup" || !form.sameAddress) && (
                <AddressFields
                  value={{ postalCode: form.billPostalCode, city: form.billCity, line1: form.billLine1 }}
                  onChange={(p) => patch({ ...(p.postalCode !== undefined && { billPostalCode: p.postalCode }), ...(p.city !== undefined && { billCity: p.city }), ...(p.line1 !== undefined && { billLine1: p.line1 }) })}
                  errors={errors} prefix="billing" lineLabel="Dirección fiscal" delivery={false}
                />
              )}
            </div>
          )}
        </fieldset>

        <div className="co__end">
          <label className="check">
            <input type="checkbox" checked={form.acceptTerms} onChange={(e) => patch({ acceptTerms: e.target.checked })} disabled={busy} aria-invalid={Boolean(errors.acceptTerms)} />
            <span>He leído y acepto las <a href="/condiciones-venta" target="_blank" rel="noopener">condiciones de venta</a> y la <a href="/privacidad" target="_blank" rel="noopener">política de privacidad</a>.</span>
          </label>
          {err("acceptTerms")}
          {quoteError && <p className="notice notice--error" role="alert">{quoteError}</p>}
          {message && <p className="notice notice--error" role="alert">{message}</p>}
          <button type="submit" className="btn btn--accent btn--block co__pay" disabled={busy || !quote || issues.length > 0}>
            <Icon name="lock" size={18} /> {busy ? "Conectando con el pago seguro…" : quote ? `Pagar ${formatPrice(quote.total)}` : "Pagar"}
          </button>
          <p className="is-muted">Al pulsar, haces un pedido con obligación de pago. Pagas en la página segura de Stripe: MOTOKASS nunca ve tu tarjeta. Te guardamos los artículos {config.checkoutReservationMinutes} minutos.</p>
          <a className="notice notice--ok co__help" href={helpUrl} target="_blank" rel="noopener noreferrer" data-track="click_whatsapp" data-track-location="checkout">
            <Icon name="whatsapp" size={20} /> <span>¿Algo no va bien? Escríbenos y te ayudamos a terminar el pedido.</span>
          </a>
        </div>
      </div>

      <aside className="card card--soft co__aside" aria-label="Resumen del pedido">
        {summary ?? <p className="is-muted" aria-busy="true">{quoteError ?? "Comprobando precios y stock…"}</p>}
        <ul className="co__trust">
          {returns && <li><Icon name="return" size={17} /> {returns.days} días para cambiar o devolver</li>}
          <li><Icon name="shield" size={17} /> 3 años de garantía legal</li>
          <li><Icon name="store" size={17} /> Tienda física en {SITE.address.city}</li>
        </ul>
      </aside>
    </form>
  );
}

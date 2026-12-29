import { useEffect, useMemo, useState } from "react";
import Icon from "../ui/Icon";
import FreeBar from "./FreeBar";
import DeliveryEstimate from "./DeliveryEstimate";
import ProductGrid from "./ProductGrid";
import SaveCart from "./SaveCart";
import { useCart } from "../../lib/commerce/useCart";
import { cart, lineIdFor, type CartLine, type NewLine } from "../../lib/commerce/cart";
import { includedTax, leadDaysOf, syncCart, type CartSync } from "../../lib/commerce/cart-sync";
import { removeFromCart } from "../../lib/commerce/actions";
import { getCheckoutOptions, type CheckoutProvider } from "../../lib/commerce/checkout";
import { STORE_CONFIG } from "../../lib/commerce/store-config";
import { formatPrice, type EquipmentProduct } from "../../lib/catalog/types";
import { findVariant, variantStock } from "../../lib/catalog/equipment-mapper";
import { photoSrc } from "../../lib/catalog/images";
import { track } from "../../lib/analytics";
import "./CartPage.css";

interface Props {
  whatsappNumber: string;
  /** Pago online listo (lo calcula el servidor: configuración + claves). */
  onlineReady: boolean;
  now: number;
  /** Líneas del carrito guardado que se abre desde el email. */
  saved?: NewLine[];
}

const NO_SYNC: Pick<CartSync, "problems" | "notes"> = { problems: {}, notes: {} };

export default function CartPage({ whatsappNumber, onlineReady, now, saved = [] }: Props) {
  const { state, totals } = useCart();
  const [hydrated, setHydrated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [promo, setPromo] = useState("");
  const [products, setProducts] = useState<EquipmentProduct[]>([]);
  const [suggestions, setSuggestions] = useState<EquipmentProduct[]>([]);
  const [sync, setSync] = useState(NO_SYNC);
  const [removed, setRemoved] = useState<CartLine | null>(null);
  const { primary, alternative } = getCheckoutOptions({ whatsappNumber, onlineReady });
  const { lines } = state;

  useEffect(() => {
    // Se añade lo que falte: abrir el enlace dos veces no duplica nada
    const have = new Set(cart.getState().lines.map((l) => l.lineId));
    saved.filter((l) => !have.has(lineIdFor(l.productId, l.color, l.size))).forEach((l) => cart.add(l));
    if (window.location.search.includes("g=")) window.history.replaceState(null, "", window.location.pathname);
    setHydrated(true);
  }, []);

  // Precio, stock y tallas al día al entrar y al cambiar los productos
  const ids = useMemo(() => [...new Set(lines.map((l) => l.productId))].join(","), [lines]);
  useEffect(() => {
    if (!hydrated || !ids) return;
    let cancelled = false;
    fetch(`/api/carrito?n=4&ids=${encodeURIComponent(ids)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { products: EquipmentProduct[]; suggestions: EquipmentProduct[] } | null) => {
        if (cancelled || !d) return;
        const result = syncCart(cart.getState(), d.products);
        setProducts(d.products);
        setSuggestions(d.suggestions);
        setSync(result);
        if (result.changed) cart.replaceLines(result.lines);
      })
      .catch(() => undefined); // sin conexión: se enseña lo guardado y el servidor lo comprueba al pagar
    return () => {
      cancelled = true;
    };
  }, [hydrated, ids]);

  async function checkout(provider: CheckoutProvider) {
    setBusy(true);
    setError(null);
    track("begin_checkout", { value: totals.total, currency: "EUR", items: lines.length, provider: provider.id });
    const result = await provider.begin(state, totals);
    if (result.kind === "redirect" && result.newTab) window.open(result.url, "_blank", "noopener");
    else if (result.kind === "redirect") return window.location.assign(result.url);
    else setError(result.message);
    setBusy(false);
  }

  function remove(line: CartLine) {
    removeFromCart(line);
    setRemoved(line);
  }

  const count = totals.itemCount;
  const head = (
    <header className="cart__head">
      <h1 className="page-title">Tu carrito</h1>
      {hydrated && count > 0 && <span className="is-muted">{count} {count === 1 ? "artículo" : "artículos"}</span>}
    </header>
  );
  const undo = removed && !lines.some((l) => l.lineId === removed.lineId) && (
    <p className="notice cart__undo" role="status">
      Has quitado {removed.name}. <button type="button" className="link" onClick={() => { cart.replaceLines([...lines, removed]); setRemoved(null); }}>Deshacer</button>
    </p>
  );

  if (!hydrated) return <>{head}<p className="is-muted" aria-busy="true">Cargando tu carrito…</p></>;

  if (!lines.length) {
    return (
      <>
        {head}
        {undo}
        <div className="empty-state cart__empty">
          <strong>Aún no has añadido nada.</strong>
          Empieza por lo que más falta te haga: te ayudamos con la talla.
          <p>
            <a href="/equipamiento" className="btn btn--dark">Ver equipamiento</a>
            <a href="/equipamiento/cascos" className="btn btn--outline">Ver cascos</a>
          </p>
        </div>
      </>
    );
  }

  const blocked = lines.filter((l) => sync.problems[l.lineId]);
  const tax = includedTax(totals.total);

  return (
    <>
      {head}
      <div className="cart">
        <section aria-label="Artículos del carrito">
          <FreeBar totals={totals} className="cart__free" />
          {undo}
          <ul className="cart__lines">
            {lines.map((l) => <Line key={l.lineId} line={l} product={products.find((p) => p.id === l.productId)} problem={sync.problems[l.lineId]} note={sync.notes[l.lineId]} onRemove={() => remove(l)} />)}
          </ul>
          <DeliveryEstimate leadDays={leadDaysOf(lines)} now={now} />
          <SaveCart lines={lines} />
        </section>

        <aside className="card card--soft cart__aside" aria-label="Resumen del pedido">
          <h2 className="sub-title">Resumen</h2>
          <dl className="sum">
            <div><dt>Subtotal</dt><dd><b>{formatPrice(totals.subtotal)}</b></dd></div>
            {totals.discount > 0 && <div><dt>Descuento</dt><dd><b>-{formatPrice(totals.discount)}</b></dd></div>}
            {totals.shipping != null && (
              <div><dt>Envío a {STORE_CONFIG.shipping?.zones}</dt><dd><b className={totals.shipping === 0 ? "is-ok" : ""}>{totals.shipping === 0 ? "Gratis" : formatPrice(totals.shipping)}</b></dd></div>
            )}
            <div className="is-total"><dt>Total</dt><dd>{formatPrice(totals.total)}</dd></div>
          </dl>
          <small className="is-muted">IVA incluido{tax != null && ` (${formatPrice(tax)})`}.{totals.shipping ? " Si lo recoges en la tienda, el envío no se paga." : ""}</small>

          {blocked.length > 0 && <p className="notice notice--warn" role="alert">{blocked.length === 1 ? "Hay un artículo que ya no queda" : `Hay ${blocked.length} artículos que ya no quedan`}. Quítalo o cambia la talla para seguir.</p>}
          <button type="button" className="btn btn--accent btn--block cart__cta" onClick={() => checkout(primary)} disabled={busy || blocked.length > 0}>
            {busy ? "Un momento…" : primary.ctaLabel}
          </button>
          {!onlineReady && <small className="is-muted">{primary.note}</small>}
          {alternative && <button type="button" className="btn btn--outline btn--block" onClick={() => checkout(alternative)} disabled={busy || blocked.length > 0}>{alternative.ctaLabel}</button>}
          {error && <p className="field__error" role="alert">{error}</p>}
          {onlineReady && <ul className="paychips" aria-label="Formas de pago">{STORE_CONFIG.paymentMethods.map((m) => <li key={m}>{m}</li>)}</ul>}
          <ul className="cart__trust">
            {onlineReady && <li><Icon name="lock" size={17} /> Pago seguro: no guardamos tu tarjeta</li>}
            {STORE_CONFIG.returns && <li><Icon name="return" size={17} /> {STORE_CONFIG.returns.days} días para cambiar o devolver</li>}
            <li><Icon name="whatsapp" size={17} /> <button type="button" className="link" data-open-help>¿Dudas? Escríbenos antes de comprar</button></li>
          </ul>
          {STORE_CONFIG.promoCodesEnabled && (
            <details className="cart__promo">
              <summary>Tengo un código de descuento</summary>
              <form onSubmit={(e) => { e.preventDefault(); cart.setPromoCode(promo); }}>
                <input className="input" aria-label="Código de descuento" value={promo} onChange={(e) => setPromo(e.target.value)} />
                <button type="submit" className="btn btn--outline btn--sm">Aplicar</button>
              </form>
            </details>
          )}
        </aside>
      </div>

      {suggestions.length > 0 && (
        <section className="cart__more" aria-labelledby="cart-more">
          <h2 id="cart-more" className="sub-title">Para completar el equipo</h2>
          <ProductGrid products={suggestions} />
        </section>
      )}
    </>
  );
}

function Line({ line: l, product, problem, note, onRemove }: { line: CartLine; product?: EquipmentProduct; problem?: "gone" | "sold_out"; note?: string; onRemove: () => void }) {
  const max = l.maxQuantity;
  // Solo se puede cambiar a tallas que quedan (la suya siempre se ve)
  const sizes = product ? product.sizes.filter((s) => s === l.size || variantStock(product, l.color, s) > 0) : [];

  function changeSize(size: string) {
    const v = product && findVariant(product, l.color, size);
    if (v) cart.changeVariant(l.lineId, { color: l.color, size, sku: v.sku, unitPrice: v.price ?? product.price ?? l.unitPrice, maxQuantity: v.stock });
  }

  return (
    <li className={`cl${problem ? " is-off" : ""}`}>
      <a href={l.url} className="cl__img" tabIndex={-1} aria-hidden="true">
        {l.image ? <img src={photoSrc(l.image, 400)} alt="" width={124} height={124} /> : <Icon name="helmet" size={40} strokeWidth={1.2} />}
      </a>
      <div className="cl__info">
        <span className="cl__brand">{l.brand}</span>
        <a href={l.url} className="cl__name">{l.name}</a>
        {(l.color || l.size) && (
          <span className="cl__variant">
            {l.color && <>{l.color}{l.size && " · "}</>}
            {l.size && (sizes.length > 1 ? (
              <label>Talla <select value={l.size} onChange={(e) => changeSize(e.target.value)}>{sizes.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
            ) : `Talla ${l.size}`)}
          </span>
        )}
        <small className={problem ? "is-warn" : l.leadDays ? "is-warn" : "is-ok"}>
          {problem === "gone" ? "Ya no está a la venta" : problem === "sold_out" ? "Agotada: quítala o cambia de talla" : l.leadDays ? `Lo pedimos a la marca: sale en ${l.leadDays} días laborables` : max === 1 ? "En stock en Ávila: queda 1" : "En stock en Ávila"}
        </small>
        {note && <small role="status">{note}</small>}
        <button type="button" className="cl__remove" onClick={onRemove} aria-label={`Quitar ${l.name}`}>Quitar</button>
      </div>
      <div className="qty">
        <button type="button" aria-label={`Restar una unidad de ${l.name}`} onClick={() => cart.setQuantity(l.lineId, l.quantity - 1)} disabled={l.quantity <= 1}><Icon name="minus" size={14} /></button>
        <span aria-live="polite" aria-label={`${l.quantity} unidades`}>{l.quantity}</span>
        <button type="button" aria-label={`Sumar una unidad de ${l.name}`} onClick={() => cart.setQuantity(l.lineId, l.quantity + 1)} disabled={Boolean(problem) || (max != null && l.quantity >= max) || l.quantity >= STORE_CONFIG.maxQuantityPerLine}><Icon name="plus" size={14} /></button>
      </div>
      <b className="cl__price">{formatPrice(l.unitPrice * l.quantity)}</b>
    </li>
  );
}

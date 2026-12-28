import { useEffect, useRef, useState } from "react";
import Icon from "../ui/Icon";
import Modal from "../ui/Modal";
import FreeBar from "./FreeBar";
import { useCart } from "../../lib/commerce/useCart";
import { cart } from "../../lib/commerce/cart";
import { addToCart, removeFromCart, type CartAdded } from "../../lib/commerce/actions";
import { STORE_CONFIG } from "../../lib/commerce/store-config";
import type { EquipmentProduct } from "../../lib/catalog/types";
import { formatPrice } from "../../lib/catalog/types";
import { priceFrom, variantStock } from "../../lib/catalog/equipment-mapper";
import { getCategory } from "../../lib/catalog/equipment-categories";
import { photoSrc } from "../../lib/catalog/images";
import "./MiniCart.css";

interface Props {
  /** Pago online listo: si no, el pedido se cierra por WhatsApp desde el carrito. */
  onlineReady: boolean;
}

const PAY = STORE_CONFIG.paymentMethods.map((m) => (m === "Tarjeta" ? "tarjeta" : m));
const payText = PAY.length > 1 ? `${PAY.slice(0, -1).join(", ")} o ${PAY.at(-1)}` : PAY[0];

/**
 * Panel lateral del carrito. Se abre al añadir un producto y con los botones
 * [data-open-cart]; con el carrito vacío el enlace lleva a /carrito.
 */
export default function MiniCart({ onlineReady }: Props) {
  const { state, totals } = useCart();
  const [open, setOpen] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<EquipmentProduct[]>([]);
  const fromPanel = useRef(false);

  useEffect(() => {
    const show = (lineId: string | null) => {
      setAdded(lineId);
      setOpen(true);
      const lines = cart.getState().lines;
      const first = lines.find((l) => l.lineId === lineId);
      const ids = [...new Set([first, ...lines].filter((l) => l !== undefined).map((l) => l.productId))];
      setSuggestions([]);
      fetch(`/api/carrito?n=2&ids=${encodeURIComponent(ids.join(","))}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { suggestions?: EquipmentProduct[] } | null) => setSuggestions(d?.suggestions ?? []))
        .catch(() => undefined);
    };
    const onAdded = (e: Event) => {
      // Añadido desde las sugerencias: el panel ya está abierto y no cambia de sitio
      if (fromPanel.current) return void (fromPanel.current = false);
      if (location.pathname !== "/carrito") show((e as CustomEvent<CartAdded>).detail.lineId);
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (!(e.target as HTMLElement | null)?.closest?.("[data-open-cart]")) return;
      if (location.pathname === "/carrito" || !cart.getState().lines.length) return;
      e.preventDefault();
      show(null);
    };
    window.addEventListener("mk:cart-added", onAdded);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("mk:cart-added", onAdded);
      document.removeEventListener("click", onClick);
    };
  }, []);

  if (!open) return null;
  const close = () => setOpen(false);
  const lines = [...state.lines].sort((a, b) => Number(b.lineId === added) - Number(a.lineId === added));
  const thisOne = getCategory(lines.find((l) => l.lineId === added)?.url.split("/")[2] ?? "")?.thisOne;

  return (
    <Modal kind="side" title={added ? "Añadido a tu carrito" : "Tu carrito"} onClose={close} className="mini">
      <div className="mini__body">
        {lines.length === 0 && <p className="is-muted">Has quitado todo del carrito.</p>}
        <ul className="mini__lines">
          {lines.map((l) => (
            <li key={l.lineId} className="line">
              <a className="line__img" href={l.url} tabIndex={-1} aria-hidden="true">{l.image ? <img src={photoSrc(l.image, 400)} alt="" width={84} height={84} /> : <Icon name="helmet" size={30} strokeWidth={1.2} />}</a>
              <div>
                <b><a href={l.url}>{l.name}</a></b>
                <small>{[l.brand, l.color, l.size && `Talla ${l.size}`, `${l.quantity} ${l.quantity === 1 ? "unidad" : "unidades"}`].filter(Boolean).join(" · ")}</small>
                <button type="button" className="mini__rm" onClick={() => removeFromCart(l)} aria-label={`Quitar ${l.name}`}>Quitar</button>
              </div>
              <b>{formatPrice(l.unitPrice * l.quantity)}</b>
            </li>
          ))}
        </ul>
        {lines.length > 0 && <FreeBar totals={totals} />}
        {suggestions.length > 0 && (
          <section className="mini__more" aria-labelledby="mini-more">
            <h3 id="mini-more">{thisOne ? `Con ${thisOne} se suele llevar` : "Para completar el equipo"}</h3>
            {suggestions.map((p) => <Suggestion key={p.id} product={p} onAdd={() => (fromPanel.current = true)} />)}
          </section>
        )}
      </div>
      <div className="mini__foot">
        <p className="mini__sum" aria-live="polite"><span>Subtotal</span><b>{formatPrice(totals.subtotal)}</b></p>
        {onlineReady ? (
          <>
            <a className="btn btn--accent btn--block" href="/checkout" aria-disabled={!lines.length}>Tramitar pedido</a>
            <a className="btn btn--outline btn--block" href="/carrito">Ver carrito</a>
            <small>IVA incluido. Pagas con {payText}.</small>
          </>
        ) : (
          <>
            <a className="btn btn--accent btn--block" href="/carrito">Ver carrito y pedir</a>
            <button type="button" className="btn btn--outline btn--block" onClick={close}>Seguir comprando</button>
            <small>IVA incluido. La tienda te confirma el pedido por WhatsApp.</small>
          </>
        )}
      </div>
    </Modal>
  );
}

function Suggestion({ product: p, onAdd }: { product: EquipmentProduct; onAdd: () => void }) {
  const color = p.colors.find((c) => variantStock(p, c.name, null) > 0)?.name ?? null;
  const sizes = p.sizes.filter((s) => variantStock(p, color, s) > 0);
  const [size, setSize] = useState<string | null>(p.sizes.length === 1 ? (sizes[0] ?? null) : null);
  const [ask, setAsk] = useState(false);
  const [done, setDone] = useState(false);
  const { price, varies } = priceFrom(p);

  function add() {
    if (p.sizes.length && !size) return setAsk(true);
    onAdd();
    addToCart(p, { color, size });
    setDone(true);
  }

  return (
    <div className="line line--sm mini__sug">
      <a className="line__img" href={p.url} tabIndex={-1} aria-hidden="true">{p.images[0] ? <img src={photoSrc(p.images[0], 400)} alt="" width={72} height={72} loading="lazy" /> : <Icon name={getCategory(p.category)?.icon ?? "helmet"} size={26} strokeWidth={1.2} />}</a>
      <div>
        <b><a href={p.url}>{p.name}</a></b>
        <small>{varies && "Desde "}{price != null && formatPrice(price)}</small>
        {p.sizes.length > 1 && (
          <div className={`mini__sizes${ask && !size ? " is-ask" : ""}`} role="group" aria-label={`Talla de ${p.name}`}>
            {sizes.map((s) => <button key={s} type="button" aria-pressed={s === size} onClick={() => { setSize(s); setDone(false); }}>{s}</button>)}
          </div>
        )}
        {ask && !size && <small className="field__error" role="alert">Elige tu talla</small>}
      </div>
      <button type="button" className="btn btn--outline btn--sm" onClick={add} disabled={done} aria-label={done ? `${p.name} añadido` : `Añadir ${p.name}`}>{done ? "✓ Añadido" : "Añadir"}</button>
    </div>
  );
}

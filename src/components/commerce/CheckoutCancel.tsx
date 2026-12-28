import { useEffect, useState } from "react";
import Icon from "../ui/Icon";
import type { PublicOrder } from "../../lib/commerce/checkout-service";
import { clearPendingOrder } from "../../lib/commerce/pending-order";
import "./CheckoutPage.css";

/**
 * El cliente salió de Stripe sin pagar. Se pide al servidor que expire la
 * sesión y libere el stock reservado; el carrito y lo escrito se conservan.
 */
export default function CheckoutCancel({ helpUrl }: { helpUrl: string }) {
  const [order, setOrder] = useState<PublicOrder | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("order");
    const token = params.get("t");
    if (!id || !token) return setDone(true);
    fetch("/api/checkout/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order: id, token }),
    })
      .then((r) => r.json().catch(() => ({})))
      .then((data) => {
        if (data.order) setOrder(data.order as PublicOrder);
        clearPendingOrder(id);
      })
      .catch(() => undefined)
      .finally(() => setDone(true));
  }, []);

  // Si Stripe completó el pago a pesar de todo, se enseña en la página de éxito.
  if (order && (order.state === "paid" || order.state === "processing")) {
    return (
      <div className="st">
        <span className="st__icon st__icon--ok"><Icon name="check" size={28} /></span>
        <h1 className="page-title">Este pedido ya está pagado</h1>
        <p className="is-muted">Pedido {order.orderNumber}.</p>
        <div className="co__ctas"><a href={`/checkout/success${window.location.search}`} className="btn btn--dark">Ver pedido</a></div>
      </div>
    );
  }

  return (
    <div className="st" aria-busy={!done}>
      <span className="st__icon"><Icon name="cart" size={28} /></span>
      <h1 className="page-title">No se ha hecho ningún cargo</h1>
      <p className="is-muted">Has salido del pago sin terminar. Tu carrito y tus datos siguen aquí: puedes acabar la compra cuando quieras.</p>
      <div className="co__ctas">
        <a href="/checkout" className="btn btn--accent">Terminar la compra</a>
        <a href="/carrito" className="btn btn--outline">Ver carrito</a>
      </div>
      <a className="notice notice--ok co__help" href={helpUrl} target="_blank" rel="noopener noreferrer" data-track="click_whatsapp" data-track-location="checkout_cancel">
        <Icon name="whatsapp" size={20} /> <span>¿Te ha fallado el pago? Escríbenos y lo vemos contigo.</span>
      </a>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import Icon from "../ui/Icon";
import OrderSummary from "./OrderSummary";
import type { PublicOrder } from "../../lib/commerce/checkout-service";
import { whenText } from "../../lib/agenda";
import { cart } from "../../lib/commerce/cart";
import { clearDraft } from "../../lib/commerce/checkout-form";
import { betweenDays, longDay, madridClock } from "../../lib/commerce/delivery";
import { clearPendingOrder } from "../../lib/commerce/pending-order";
import { STORE_CONFIG } from "../../lib/commerce/store-config";
import { SITE } from "../../lib/site";
import { track } from "../../lib/analytics";
import "./CheckoutPage.css";

/**
 * Página de vuelta desde Stripe. Llegar aquí NO significa que el pago esté
 * confirmado: se consulta el estado real (fijado por el webhook) con un
 * sondeo limitado.
 */
const POLL_DELAYS_MS = [1500, 2000, 2000, 3000, 3000, 4000, 5000, 5000, 6000, 8000]; // ~40 s

type View =
  | { kind: "loading" }
  | { kind: "order"; order: PublicOrder }
  | { kind: "timeout"; order: PublicOrder }
  | { kind: "error"; message: string };

function trackOnce(key: string, fn: () => void) {
  try {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, "1");
  } catch {
    /* sin almacenamiento: se registra igualmente */
  }
  fn();
}

/** `serverMeasured`: la compra ya la manda el servidor a Google Analytics (lib/commerce/measure). */
export default function CheckoutSuccess({ invoices = false, serverMeasured = false }: { invoices?: boolean; serverMeasured?: boolean }) {
  const [view, setView] = useState<View>({ kind: "loading" });
  const attempt = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const access = useRef<{ order: string; token: string } | null>(null);

  const fetchStatus = useCallback(async () => {
    const a = access.current;
    if (!a) return;
    try {
      const res = await fetch("/api/orders/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(a),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setView({ kind: "error", message: data.error ?? "No encontramos este pedido." });
      const order = data.order as PublicOrder;
      if (order.state === "pending") {
        const delay = POLL_DELAYS_MS[attempt.current++];
        if (delay == null) return setView({ kind: "timeout", order });
        timer.current = window.setTimeout(fetchStatus, delay);
      }
      setView({ kind: "order", order });
    } catch {
      setView({ kind: "error", message: "No hemos podido consultar tu pedido. Revisa tu conexión." });
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const order = params.get("order");
    const token = params.get("t");
    if (!order || !token) return setView({ kind: "error", message: "No encontramos este pedido." });
    access.current = { order, token };
    fetchStatus();
    return () => window.clearTimeout(timer.current);
  }, [fetchStatus]);

  // Efectos de un estado definitivo (una sola vez por pedido).
  useEffect(() => {
    if (view.kind !== "order") return;
    const { order } = view;
    if (order.state === "paid" || order.state === "processing") {
      cart.clear();
      clearDraft();
      clearPendingOrder(access.current?.order);
    }
    if (order.state === "paid" && !serverMeasured) {
      trackOnce(`mk_purchase_${order.orderNumber}`, () =>
        track("purchase", {
          transaction_id: order.orderNumber, value: order.total, shipping: order.shippingAmount, tax: order.taxAmount,
          currency: order.currency.toUpperCase(),
          items: order.items.map((i) => ({ item_name: `${i.brand} ${i.name}`, item_variant: i.variantName, price: i.unitPrice, quantity: i.quantity })),
        }),
      );
    }
    if (order.state === "failed") {
      trackOnce(`mk_payment_failed_${order.orderNumber}`, () => track("payment_failed", { transaction_id: order.orderNumber, value: order.total }));
    }
  }, [view]);

  function retry() {
    attempt.current = POLL_DELAYS_MS.length - 3; // unos pocos intentos más, no infinitos
    setView({ kind: "loading" });
    fetchStatus();
  }

  if (view.kind === "loading") return <Status busy title="Comprobando tu pedido…" />;
  if (view.kind === "error") {
    return (
      <Status icon="close" tone="ko" title="No encontramos el pedido" text={view.message}>
        <a href="/mi-pedido" className="btn btn--dark">Buscar mi pedido</a>
        <a href="/contacto" className="btn btn--outline">Contactar</a>
      </Status>
    );
  }

  const { order } = view;
  if (view.kind === "timeout") {
    return (
      <Status icon="clock" title="Todavía no tenemos la confirmación del pago" text="Si has terminado de pagar, lo confirmaremos en unos minutos y te llegará un email. No repitas la compra.">
        <button type="button" className="btn btn--dark" onClick={retry}>Comprobar de nuevo</button>
      </Status>
    );
  }
  if (order.state === "pending") return <Status busy title="Estamos confirmando tu pago…" text="Suele tardar unos segundos. No cierres esta página." />;
  if (order.state === "failed" || order.state === "cancelled") {
    return (
      <Status icon="close" tone="ko" title={order.state === "failed" ? "El pago no se ha completado" : "Pedido cancelado"} text="No te hemos cobrado nada. Tu carrito sigue aquí.">
        <a href="/checkout" className="btn btn--accent">Volver a intentarlo</a>
        <a href="/carrito" className="btn btn--outline">Ver carrito</a>
      </Status>
    );
  }
  if (order.state === "refunded") return <Status icon="return" title="Pedido reembolsado" text="Te hemos devuelto el importe de este pedido." />;

  return <Thanks order={order} invoices={invoices} />;
}

function Status({ icon, tone, busy, title, text, children }: { icon?: "close" | "clock" | "return"; tone?: "ko"; busy?: boolean; title: string; text?: string; children?: React.ReactNode }) {
  return (
    <div className="st" aria-live="polite" aria-busy={busy}>
      <span className={`st__icon${tone ? ` st__icon--${tone}` : ""}`}>{busy ? <span className="st__spinner" /> : <Icon name={icon ?? "clock"} size={28} />}</span>
      <h1 className="page-title">{title}</h1>
      {text && <p className="is-muted">{text}</p>}
      {children && <div className="co__ctas">{children}</div>}
    </div>
  );
}

function Thanks({ order, invoices }: { order: PublicOrder; invoices: boolean }) {
  const pickup = order.deliveryMethod === "pickup";
  const processing = order.state === "processing";
  const { returns } = STORE_CONFIG;
  const a = order.shippingAddress;
  const placed = longDay(madridClock(new Date(order.createdAt)).day);
  const steps = [
    processing
      ? ["clock", "Tu banco está confirmando el pago", `En cuanto lo confirme te escribimos a ${order.customerEmail}.`]
      : ["check", "Pago recibido", `Te hemos mandado la confirmación a ${order.customerEmail}.`],
    ["bag", "Lo preparamos", "Revisamos las tallas y lo dejamos listo en la tienda."],
    ...(order.fitting ? [["wrench", "Lo montamos en el taller", `Has pedido el ${whenText(order.fitting.day, order.fitting.hour)}. Te confirmamos la cita y el precio del montaje.`]] : []),
    ...(pickup && !order.fitting
      ? [["mail", "Te avisamos por email", order.promisedFrom ? `Estará listo el ${longDay(order.promisedFrom)}.` : "En cuanto esté listo."], ["store", "Lo recoges en Ávila", `Trae el número de pedido y tu DNI. Te lo guardamos ${STORE_CONFIG.pickup.holdDays} días.`]]
      : pickup ? [] : [["truck", "Sale de la tienda", "Te llega un email con el número de seguimiento."], ["pin", "En tu casa", order.promisedFrom && order.promisedTo ? `${cap(betweenDays(order.promisedFrom, order.promisedTo))}.` : "En el plazo que viste al comprar."]]),
  ] as [string, string, string][];

  return (
    <div className="co co--done">
      <div>
        <span className="st__icon st__icon--ok"><Icon name={processing ? "clock" : "check"} size={30} strokeWidth={2.4} /></span>
        <h1 className="page-title">Gracias, {order.customerName.split(" ")[0]}. {processing ? "Estamos confirmando el pago" : "Pedido confirmado"}</h1>
        <p className="co__number">Pedido <b>{order.orderNumber}</b> · {placed}</p>
        <div className="co__ctas">
          <a className="btn btn--dark" href="/mi-pedido">Seguir mi pedido</a>
          {invoices && !processing && <a className="btn btn--outline" href="/mi-pedido/factura"><Icon name="doc" size={17} /> Descargar factura</a>}
        </div>
        <h2 className="sub-title">Qué pasa ahora</h2>
        <ol className="co__steps">
          {steps.map(([icon, title, text], i) => (
            <li key={title} className={i === 0 && !processing ? "on" : undefined}>
              <span><Icon name={icon} size={20} /></span>
              <div><b>{title}</b><p>{text}</p></div>
            </li>
          ))}
        </ol>
        <div className="co__two">
          <div className="card">
            <b>{pickup ? "Lo recoges en" : "Se envía a"}</b>
            {pickup || !a
              ? <p>{SITE.name}<br />{SITE.address.street}<br />{SITE.address.postalCode} {SITE.address.city}<br />{SITE.scheduleShort}</p>
              : <p>{order.customerName}<br />{a.line1}{a.line2 && <>, {a.line2}</>}<br />{a.postalCode} {a.city}{order.customerPhone && ` · ${order.customerPhone}`}</p>}
            {!pickup && <a className="link" href="/mi-pedido/direccion">¿Está mal? Cámbiala antes de que salga</a>}
          </div>
          {returns && (
            <div className="card">
              <b>¿Y si no me vale?</b>
              <p>Tienes {returns.days} días para cambiar la talla o devolverlo. Lo pides en la web, sin llamar.</p>
              <a className="link" href="/mi-pedido/cambios">Cambios y devoluciones</a>
            </div>
          )}
        </div>
      </div>
      <aside className="card card--soft">
        <OrderSummary
          title="Resumen"
          lines={order.items.map((i) => ({ name: i.name, brand: i.brand, variant: i.variantName, quantity: i.quantity, total: i.subtotal, image: i.imageUrl }))}
          subtotal={order.subtotal} discount={order.discountAmount} shipping={order.shippingAmount}
          shippingLabel={pickup ? `Recogida en ${SITE.address.city}` : "Envío"} tax={order.taxAmount} total={order.total}
        />
      </aside>
    </div>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

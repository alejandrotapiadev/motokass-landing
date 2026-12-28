import { useEffect, useRef, useState, type FormEvent } from "react";
import Icon from "../ui/Icon";
import { photoSrc } from "../../lib/catalog/images";
import { formatPrice } from "../../lib/catalog/types";
import type { ReturnMethod, ReturnReason } from "../../lib/commerce/aftersales-repo";
import type { OrderRecord } from "../../lib/commerce/orders-repo";
import { labelCostFor, OUR_FAULT, REASONS, refundBreakdown, type ReturnableItem } from "../../lib/commerce/returns";
import { parseInline } from "../../lib/legal/text";
import { SITE } from "../../lib/site";
import "./ReturnForm.css";

type Kind = "exchange" | "refund" | "problem";
type Money = Pick<OrderRecord, "shippingAmount" | "discountAmount" | "subtotal" | "total" | "amountRefunded"> & { items: { id: string; quantity: number; unitPrice: number }[] };

interface Props {
  items: ReturnableItem[];
  money: Money;
  beforeShipping: boolean;
  /** Dentro de los 14 días legales: con el pedido entero se devuelve también el envío. */
  withinLegalPeriod: boolean;
  /** Ya hizo un cambio de talla en este pedido (el primero es gratis). */
  exchanged: boolean;
  /** Lo recogió en la tienda: lo normal es que lo traiga. */
  pickup?: boolean;
  whatsapp: string;
}

interface Done {
  number: string;
  kind: Kind;
  steps: string[];
}

const METHODS: { id: Exclude<ReturnMethod, "before_shipping">; title: string; text: (k: Kind) => string }[] = [
  { id: "label", title: "Que lo recojan en mi casa", text: () => "Te mandamos la etiqueta por email y el transportista pasa a por él." },
  { id: "store", title: `Llevarlo a la tienda de ${SITE.address.city}`, text: (k) => (k === "exchange" ? "Te lo cambiamos en el momento." : "Te devolvemos el dinero al comprobarlo.") },
  { id: "own", title: "Enviarlo por mi cuenta", text: () => "Con el transportista que prefieras. El envío lo pagas tú." },
];

export default function ReturnForm({ items, money, beforeShipping, withinLegalPeriod, exchanged, pickup = false, whatsapp }: Props) {
  const open = items.filter((i) => i.units > 0);
  const [picked, setPicked] = useState<Record<string, number>>(() => (open.length === 1 ? { [open[0].id]: open[0].units } : {}));
  const [reason, setReason] = useState<ReturnReason | null>(null);
  const [kindChoice, setKind] = useState<Kind | null>(null);
  const [sizes, setSizes] = useState<Record<string, string>>({});
  const [method, setMethod] = useState<Exclude<ReturnMethod, "before_shipping">>(pickup ? "store" : "label");
  const [details, setDetails] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const doneBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    doneBox.current?.focus();
    doneBox.current?.scrollIntoView?.({ block: "start" });
  }, [done]);

  const chosen = open.filter((i) => picked[i.id]);
  const ourFault = Boolean(reason && OUR_FAULT.includes(reason));
  const canExchange = chosen.length > 0 && chosen.every((i) => i.sizes.some((s) => s.stock >= picked[i.id]));
  const reasons = REASONS.filter((r) => (!r.sizeOnly || chosen.some((i) => i.size) || !chosen.length) && (!beforeShipping || !OUR_FAULT.includes(r.id)));

  // Lo que más conviene en cada caso sale ya marcado; el cliente puede cambiarlo
  const suggested: Kind = ourFault ? "problem" : canExchange && reason !== "unexpected" ? "exchange" : "refund";
  const possible: Record<Kind, boolean> = { exchange: canExchange && !ourFault, problem: ourFault, refund: true };
  const kind = kindChoice && possible[kindChoice] ? kindChoice : suggested;
  const needsShipping = !beforeShipping && kind !== "problem";
  const labelCost = needsShipping ? labelCostFor({ kind, reason, method }, exchanged) : 0;
  const labelPrice = labelCostFor({ kind, reason, method: "label" }, exchanged);
  const refundLabel = beforeShipping ? 0 : labelCostFor({ kind: "refund", reason, method: "label" }, exchanged);
  const refund = refundBreakdown(money, { kind, reason, labelCost, beforeShipping, withinLegalPeriod, items: chosen.map((i) => ({ orderItemId: i.id, quantity: picked[i.id] })) });
  const missingSize = kind === "exchange" && chosen.some((i) => !sizes[i.id]);

  function toggle(i: ReturnableItem) {
    setError(null);
    setPicked(({ [i.id]: had, ...rest }) => (had ? rest : { ...rest, [i.id]: i.units }));
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    const problem = !chosen.length ? "Marca qué artículo quieres cambiar o devolver." : !reason ? "Dinos qué ha pasado." : missingSize ? "Elige la talla que quieres recibir." : null;
    if (problem) return setError(problem);
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/mi-pedido/cambio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, reason, method, details, items: chosen.map((i) => ({ orderItemId: i.id, quantity: picked[i.id], newVariantId: kind === "exchange" ? sizes[i.id] : null })) }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDone({ kind, ...data });
      } else setError(data.error ?? "No hemos podido guardar la solicitud. Prueba otra vez.");
    } catch {
      setError("No hemos podido enviarla. Revisa tu conexión y prueba otra vez.");
    }
    setSending(false);
  }

  if (done) {
    const title = done.kind === "exchange" ? "Tu cambio está en marcha" : done.kind === "problem" ? "Lo miramos ahora mismo" : "Tu devolución está en marcha";
    const text = encodeURIComponent(`Hola, os mando la foto de la solicitud ${done.number}: `);
    return (
      <div className="card rf__done" ref={doneBox} tabIndex={-1} role="status">
        <span className="rf__ok"><Icon name="check" size={28} strokeWidth={2.6} /></span>
        <h2 className="sub-title">{title}</h2>
        <p className="is-muted">Solicitud <b>{done.number}</b>. Te hemos mandado un email con estos pasos.</p>
        <ol>{done.steps.map((s) => <li key={s}><Inline text={s} /></li>)}</ol>
        <div className="rf__ctas">
          {done.kind === "problem" && <a className="btn btn--accent" href={`https://wa.me/${whatsapp}?text=${text}`} target="_blank" rel="noopener noreferrer">Mandar la foto</a>}
          <a className="btn btn--dark" href="/mi-pedido">Volver a mi pedido</a>
        </div>
      </div>
    );
  }

  const solutions = [
    { id: "problem" as const, title: "Mandadme otro igual", text: "O la talla que pedí. Si no nos queda, te devolvemos el dinero.", side: "Sin coste", ok: true },
    { id: "exchange" as const, title: "Cambiarlo por otra talla", text: "Te la apartamos ya, para que no se agote.", side: beforeShipping ? "Sin coste" : exchanged ? "Al mismo precio" : "El primer cambio, gratis", ok: !exchanged || beforeShipping },
    {
      id: "refund" as const, title: beforeShipping ? "Anularlo y recuperar el dinero" : "Devolverlo y recuperar el dinero", text: "Por el mismo medio de pago, en 14 días como máximo.",
      side: refundLabel ? `Etiqueta: ${formatPrice(refundLabel)}` : "Sin coste", ok: false,
    },
  ].filter((s) => possible[s.id]);

  return (
    <form className="rf" onSubmit={send} noValidate>
      <div>
        <fieldset>
          <legend><i>1</i>¿Qué artículo?</legend>
          {items.map((i) => (
            <div key={i.id} className={`rf__item${picked[i.id] ? " is-on" : ""}`}>
              <label>
                <input type="checkbox" checked={Boolean(picked[i.id])} disabled={!i.units} onChange={() => toggle(i)} />
                <span className="line__img">{i.image ? <img src={photoSrc(i.image, 400)} alt="" width={72} height={72} /> : <Icon name="bag" size={26} strokeWidth={1.2} />}</span>
                <span><b>{i.name}</b><small>{i.units ? [i.variant, formatPrice(i.unitPrice)].filter(Boolean).join(" · ") : "Ya está en otra solicitud"}</small></span>
              </label>
              {i.units > 1 && picked[i.id] && (
                <label className="rf__qty">Unidades
                  <select value={picked[i.id]} onChange={(e) => setPicked((p) => ({ ...p, [i.id]: Number(e.target.value) }))}>
                    {Array.from({ length: i.units }, (_, n) => <option key={n} value={n + 1}>{n + 1}</option>)}
                  </select>
                </label>
              )}
            </div>
          ))}
        </fieldset>

        <fieldset>
          <legend><i>2</i>¿Qué ha pasado?</legend>
          <div className="rf__chips">
            {reasons.map((r) => (
              <label key={r.id}><input type="radio" name="reason" checked={reason === r.id} onChange={() => { setReason(r.id); setKind(null); setError(null); }} /><span>{r.label}</span></label>
            ))}
          </div>
          {reason && (
            <label className="field rf__details">{ourFault ? "¿Qué le pasa?" : "¿Quieres contarnos algo más? (opcional)"}
              <textarea rows={3} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} />
            </label>
          )}
        </fieldset>

        <fieldset disabled={!chosen.length || !reason}>
          <legend><i>3</i>¿Qué prefieres?</legend>
          <div className="rf__opts">
            {solutions.map((s) => (
              <label className="radio-card" key={s.id}>
                <input type="radio" name="kind" checked={kind === s.id} onChange={() => setKind(s.id)} />
                <span><b>{s.title}</b><small>{s.text}</small></span>
                <b className={s.ok ? "is-ok" : undefined}>{s.side}</b>
              </label>
            ))}
          </div>
          {!canExchange && chosen.some((i) => i.size) && reason && !ourFault && <p className="notice rf__note">No nos queda otra talla de {chosen.length > 1 ? "todos los artículos marcados" : "este artículo"}. Podemos devolverte el dinero.</p>}
          {kind === "exchange" && chosen.map((i) => (
            <div className="rf__sizes" key={i.id} role="radiogroup" aria-label={`Talla nueva de ${i.name}`}>
              <b>{chosen.length > 1 ? `${i.name}: ¿qué talla quieres?` : "¿Qué talla quieres?"}</b>
              <div>
                {i.sizes.map((s) => (
                  <label key={s.variantId}><input type="radio" name={`size-${i.id}`} disabled={s.stock < picked[i.id]} checked={sizes[i.id] === s.variantId} onChange={() => { setSizes((v) => ({ ...v, [i.id]: s.variantId })); setError(null); }} /><span>{s.size}</span></label>
                ))}
              </div>
            </div>
          ))}
        </fieldset>

        {needsShipping && (
          <fieldset disabled={!chosen.length || !reason}>
            <legend><i>4</i>¿Cómo nos lo mandas?</legend>
            <div className="rf__opts">
              {METHODS.map((m) => {
                const side = m.id === "store" ? "Gratis" : m.id === "own" ? "Lo pagas tú" : labelPrice ? formatPrice(labelPrice) : "Incluido";
                return (
                  <label className="radio-card" key={m.id}>
                    <input type="radio" name="method" checked={method === m.id} onChange={() => setMethod(m.id)} />
                    <span><b>{m.title}</b><small>{m.text(kind)}{m.id === "label" && labelPrice > 0 && (kind === "refund" ? " Lo descontamos del reembolso." : " Te mandamos el enlace de pago con la etiqueta.")}</small></span>
                    <b className={side === "Gratis" || side === "Incluido" ? "is-ok" : undefined}>{side}</b>
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}
      </div>

      <aside className="card card--soft">
        <h2 className="sub-title">{kind === "exchange" ? "Tu cambio" : kind === "problem" ? "Lo arreglamos" : beforeShipping ? "Anular el pedido" : "Tu devolución"}</h2>
        {!chosen.length && <p className="is-muted">Marca un artículo para ver el resumen.</p>}
        {kind === "exchange" && chosen.map((i) => {
          const to = i.sizes.find((s) => s.variantId === sizes[i.id])?.size;
          const image = i.image ? <img src={photoSrc(i.image, 400)} alt="" /> : <Icon name="bag" size={40} strokeWidth={1.2} />;
          return (
            <div className="rf__swap" key={i.id}>
              <div>{image}<small>Devuelves</small><b>Talla {i.size}</b></div>
              <Icon name="arrow-right" size={24} />
              <div>{image}<small>Recibes</small><b>{to ? `Talla ${to}` : "Elige talla"}</b></div>
            </div>
          );
        })}
        {chosen.length > 0 && kind !== "problem" && (
          <dl className="sum">
            {kind === "exchange" ? (
              <>
                <div><dt>Diferencia de precio</dt><dd><b>0,00 €</b></dd></div>
                {!beforeShipping && <div><dt>{method === "store" ? "Cambio en la tienda" : method === "own" ? "Nuevo envío" : "Recogida y nuevo envío"}</dt><dd><b className={labelCost ? undefined : "is-ok"}>{labelCost ? formatPrice(labelCost) : "Gratis"}</b></dd></div>}
              </>
            ) : (
              <>
                <div><dt>Artículos</dt><dd><b>{formatPrice(refund.items)}</b></dd></div>
                {refund.shipping > 0 && <div><dt>Gastos de envío</dt><dd><b>{formatPrice(refund.shipping)}</b></dd></div>}
                {refund.label > 0 && <div><dt>Etiqueta de devolución</dt><dd><b>−{formatPrice(refund.label)}</b></dd></div>}
                <div className="is-total"><dt>Te devolvemos</dt><dd>{formatPrice(refund.total)}</dd></div>
              </>
            )}
          </dl>
        )}
        {chosen.length > 0 && kind === "problem" && <p className="is-muted">Te pedimos una foto por WhatsApp o por email y te decimos cómo lo arreglamos. No pagas ningún envío.</p>}
        {error && <p className="notice notice--error" role="alert">{error}</p>}
        <button className="btn btn--accent btn--block" disabled={sending}>
          {sending ? "Enviando…" : kind === "exchange" ? "Pedir el cambio" : kind === "problem" ? "Enviar" : beforeShipping ? "Anular el pedido" : "Pedir la devolución"}
        </button>
        {needsShipping && (
          <ul className="rf__tips">
            <li><Icon name="check" size={16} /> Sin usar y con sus etiquetas</li>
            <li><Icon name="check" size={16} /> En su caja, dentro de otra caja</li>
            <li><Icon name="check" size={16} /> {kind === "exchange" ? "Lo revisamos y enviamos la talla nueva" : "Lo revisamos y te devolvemos el dinero"}</li>
          </ul>
        )}
      </aside>
    </form>
  );
}

function Inline({ text }: { text: string }) {
  return <>{parseInline(text).map((p, i) => (p.bold ? <b key={i}>{p.text}</b> : p.text))}</>;
}

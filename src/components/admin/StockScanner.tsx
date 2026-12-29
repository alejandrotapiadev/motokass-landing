/** Stock con la cámara del móvil, un lector o el teclado: se lee el código y se mueve la unidad. */
import { useRef, useState } from "react";
import Icon from "../ui/Icon";
import CameraReader from "./CameraReader";
import { panelFetch, postJson } from "../../lib/admin/client";
import type { StockMatch, StockReason } from "../../lib/admin/stock";
import { photoSrc } from "../../lib/catalog/images";
import "./stock-scanner.css";

type Mode = "look" | "sell" | "receive";

interface Move {
  id: number;
  item: StockMatch;
  delta: number;
  what: string;
  undone: boolean;
}

const MODES: Record<Mode, { label: string; help: string }> = {
  look: { label: "Consultar", help: "Lee un código o busca por nombre para ver cuántas quedan." },
  sell: { label: "Vender", help: "Cada lectura resta una unidad: se ha vendido en el mostrador." },
  receive: { label: "Recibir", help: "Cada lectura suma una unidad que acaba de llegar." },
};

const detail = (m: StockMatch) => [m.brand, m.color, m.size && `Talla ${m.size}`].filter(Boolean).join(" · ");
const left = (n: number) => (n === 1 ? "Queda 1" : `Quedan ${n}`);

function Thumb({ item }: { item: StockMatch }) {
  return item.image ? <img className="ad-thumb" src={photoSrc(item.image, 400)} alt="" /> : <span className="ad-thumb"><Icon name="camera" size={20} /></span>;
}

export default function StockScanner() {
  const [mode, setMode] = useState<Mode>("look");
  const [camera, setCamera] = useState(false);
  const [text, setText] = useState("");
  const [choices, setChoices] = useState<StockMatch[]>([]);
  const [item, setItem] = useState<StockMatch | null>(null);
  const [unknown, setUnknown] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [moves, setMoves] = useState<Move[]>([]);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const modeNow = useRef(mode);
  modeNow.current = mode;
  const queue = useRef(Promise.resolve());
  const nextId = useRef(1);

  /** De una en una y en orden: con la cámara o un lector pueden llegar varias seguidas. */
  function run(work: () => Promise<void>) {
    queue.current = queue.current.then(async () => {
      setBusy(true);
      try {
        await work();
      } catch (e) {
        setMessage({ ok: false, text: (e as Error).message });
      }
      setBusy(false);
      // Con teclado o lector, listo para el siguiente; en el móvil abriría el teclado
      if (matchMedia("(pointer: fine)").matches) input.current?.focus();
    });
  }

  const send = (target: StockMatch, delta: number, reason: StockReason, note?: string) =>
    postJson<Pick<StockMatch, "stock" | "reserved">>("/admin/api/stock", { productId: target.productId, variantId: target.variantId, delta, reason, note });

  async function move(target: StockMatch, delta: number, reason: StockReason, what: string) {
    const next = { ...target, ...(await send(target, delta, reason)) };
    setItem(next);
    setMoves((list) => [{ id: nextId.current++, item: next, delta, what, undone: false }, ...list].slice(0, 40));
    setMessage({ ok: true, text: `${what}. ${left(next.stock)} a la venta.` });
  }

  async function undo(m: Move) {
    const next = { ...m.item, ...(await send(m.item, -m.delta, "ajuste", "Deshacer")) };
    setMoves((list) => list.map((x) => (x.id === m.id ? { ...x, undone: true } : x)));
    setItem((now) => (now && now.productId === next.productId && now.variantId === next.variantId ? next : now));
    setMessage({ ok: true, text: `Deshecho. ${left(next.stock)} a la venta.` });
  }

  async function pick(target: StockMatch) {
    setChoices([]);
    setItem(target);
    if (modeNow.current === "sell") await move(target, -1, "venta_tienda", "Vendida");
    if (modeNow.current === "receive") await move(target, 1, "entrada", "Sumada");
  }

  async function look(raw: string) {
    const code = raw.trim();
    if (!code) return;
    setMessage(null);
    setUnknown("");
    setChoices([]);
    setItem(null);
    const ask = async (key: "codigo" | "q") => (await panelFetch<{ matches: StockMatch[] }>(`/admin/api/stock?${key}=${encodeURIComponent(code)}`)).matches;
    const byCode = await ask("codigo");
    if (byCode.length === 1) return pick(byCode[0]);
    // Buscando por nombre hay que elegir siempre, aunque solo salga uno
    const found = byCode.length || !/\D/.test(code) ? byCode : await ask("q");
    if (found.length) setChoices(found);
    else setUnknown(code);
  }

  function count(target: StockMatch, total: number) {
    const delta = total - target.stock - target.reserved;
    if (!delta) return setMessage({ ok: true, text: "Cuadra: no hay que cambiar nada." });
    run(() => move(target, delta, "recuento", "Recuento guardado"));
  }

  /** Un número y un botón: «Han llegado [5] Sumar». */
  const amount = (label: string, button: string, act: (n: number) => void, start = "") => (
    <form className="st-amount" onSubmit={(e) => { e.preventDefault(); const box = e.currentTarget.elements.namedItem("n") as HTMLInputElement; act(Number(box.value)); box.value = start; }}>
      <label>{label} <input className="input" name="n" type="number" min={start ? 1 : 0} max={500} required defaultValue={start} inputMode="numeric" /></label>
      <button className="btn btn--outline btn--sm" disabled={busy}>{button}</button>
    </form>
  );

  return (
    <section className="card st">
      <div className="st-modes" role="group" aria-label="Qué vas a hacer">
        {(Object.keys(MODES) as Mode[]).map((m) => <button key={m} type="button" aria-pressed={m === mode} onClick={() => { setMode(m); setItem(null); setChoices([]); setMessage(null); setUnknown(""); }}>{MODES[m].label}</button>)}
      </div>
      <p className="ad-hint">{MODES[mode].help}</p>

      <form className="st-search" onSubmit={(e) => { e.preventDefault(); const code = text; setText(""); run(() => look(code)); }}>
        <input ref={input} className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={60} autoComplete="off" autoFocus placeholder="Código de barras o nombre" aria-label="Código de barras o nombre" />
        <button className="btn btn--dark btn--sm">Buscar</button>
        <button type="button" className="btn btn--outline btn--sm" aria-pressed={camera} onClick={() => setCamera(!camera)}><Icon name="camera" size={17} /> {camera ? "Apagar" : "Cámara"}</button>
      </form>
      {camera && <CameraReader onCode={(code) => run(() => look(code))} />}

      <div aria-live="polite">
        {message && <p className={`notice ${message.ok ? "notice--ok" : "notice--error"} st-message`}><Icon name={message.ok ? "check" : "alert"} size={18} /> {message.text}</p>}
        {unknown && <p className="notice notice--warn st-message"><span>No hay nada con <b>{unknown}</b>. {!/[^\w-]/.test(unknown) && <a className="link" href={`/admin/productos/nuevo?ean=${encodeURIComponent(unknown)}`}>Dar de alta un producto con este código</a>}</span></p>}
      </div>

      {choices.length > 0 && (
        <ul className="st-choices" aria-label="Elige cuál es">
          {choices.map((c) => (
            <li key={c.variantId ?? c.productId}>
              <button type="button" disabled={busy} onClick={() => run(() => pick(c))}><Thumb item={c} /><span><b>{c.name}</b><small>{detail(c)}</small></span><span className={`pill pill--${c.stock > 0 ? "v" : "r"}`}>{c.stock} ud.</span></button>
            </li>
          ))}
        </ul>
      )}

      {item && (
        <article className="st-item">
          <Thumb item={item} />
          <div><a href={`/admin/productos/${item.productId}`}><b>{item.name}</b></a><small>{detail(item)}</small>{!item.active && <span className="pill pill--g">Borrador</span>}</div>
          <p><b>{item.stock}</b> a la venta{item.reserved > 0 && <small>{item.reserved} más en la tienda, de pedidos</small>}</p>
          {mode === "look" && (
            <div className="st-actions">
              <button type="button" className="btn btn--accent btn--sm" disabled={busy || item.stock < 1} onClick={() => run(() => move(item, -1, "venta_tienda", "Vendida"))}>Vendida en tienda</button>
              <button type="button" className="btn btn--outline btn--sm" disabled={busy || item.stock < 1} onClick={() => run(() => move(item, -1, "merma", "Quitada"))}>Rota o perdida</button>
            </div>
          )}
          {mode !== "sell" && amount(mode === "receive" ? "Han llegado más" : "Han llegado", "Sumar", (n) => run(() => move(item, n, "entrada", n === 1 ? "Sumada" : `Sumadas ${n}`)), "1")}
          {mode === "look" && amount("En la tienda hay en total", "Corregir", (n) => count(item, n))}
        </article>
      )}

      {moves.length > 0 && (
        <>
          <h3>Lo que llevas hecho</h3>
          <ul className="st-moves">
            {moves.map((m) => (
              <li key={m.id} className={m.undone ? "is-undone" : ""}>
                <b className={m.delta > 0 ? "is-in" : ""}>{m.delta > 0 ? `+${m.delta}` : m.delta}</b>
                <span>{m.item.name}<small>{detail(m.item)}</small></span>
                {m.undone ? <small>Deshecho</small> : <button type="button" className="link" disabled={busy} onClick={() => run(() => undo(m))}>Deshacer</button>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

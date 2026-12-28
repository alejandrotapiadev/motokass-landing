import { useId, useState } from "react";
import MeasureDrawing from "./MeasureDrawing";
import Icon from "../ui/Icon";
import { MEASURES, matchSize, parseMeasure, rangeText, type SizeGuide } from "../../lib/catalog/size-guides";
import type { MeasureKind } from "../../lib/catalog/equipment-categories";
import "./size.css";

interface Props {
  measure: MeasureKind;
  /** null: la marca aún no tiene tabla; se explica cómo medir y se pregunta por WhatsApp. */
  guide: SizeGuide | null;
  /** Talla → ¿queda? Solo desde una ficha. */
  stock?: Record<string, boolean>;
  /** Talla ya elegida en la ficha. */
  selected?: string | null;
  onPick?: (size: string) => void;
  onAlert?: (size: string) => void;
  /** Enlace de WhatsApp; se le añade la medida que haya escrito. */
  helpUrl: string;
}

/** El cliente escribe su medida y la tabla marca la talla y si queda. */
export default function SizeGuideTool({ measure, guide, stock, selected, onPick, onAlert, helpUrl }: Props) {
  const m = MEASURES[measure];
  const id = useId();
  const [text, setText] = useState("");
  const cm = parseMeasure(text, measure);
  const match = guide && cm != null ? matchSize(guide, cm) : null;
  const size = match && "size" in match ? match.size : null;
  // Con stock (en la ficha) solo cuentan las tallas que tiene ese producto
  const known = size != null && (!stock || size in stock);
  const inStock = size != null && (stock ? stock[size] === true : true);
  const ask = cm != null ? `${helpUrl}${encodeURIComponent(` Mido ${text.trim()} cm ${m.of}.`)}` : helpUrl;
  const badInput = text.trim().length > 1 && cm == null;

  return (
    <div className="gt">
      <div className="gt__body">
        <div className="gt__how">
          <MeasureDrawing measure={measure} />
          <ol>{m.steps.map((s) => <li key={s}>{s}</li>)}</ol>
        </div>
        <div>
          <label className="gt__in" htmlFor={id}>
            <span>{m.field}</span>
            <span><input id={id} inputMode="decimal" autoComplete="off" value={text} placeholder={String((guide?.sizes[Math.floor(guide.sizes.length / 2)]?.min ?? (m.range[0] + m.range[1]) / 2)).replace(".", ",")} onChange={(e) => setText(e.target.value)} aria-describedby={`${id}-out`} /> cm</span>
          </label>
          {guide ? (
            <table>
              <thead><tr><th scope="col">Talla</th><th scope="col">{m.column}</th>{stock && <th scope="col">Stock</th>}</tr></thead>
              <tbody>
                {guide.sizes.map((r) => (
                  <tr key={r.size} className={r.size === (size ?? (text ? null : selected)) ? "on" : ""}>
                    <th scope="row">{r.size}{r.extra && <small> {r.extra}</small>}</th>
                    <td>{rangeText(r)}</td>
                    {stock && <td>{r.size in stock ? (stock[r.size] ? <span className="is-ok">Disponible</span> : <span className="is-muted">Agotada</span>) : <span className="is-muted">No hay</span>}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="gt__none">Cada marca talla distinto. Mándanos tu medida y te decimos qué talla pedir de esta marca.</p>
          )}
          {guide && (guide.notes || guide.source) && <p className="gt__src">{guide.notes} {guide.source && <>Tabla oficial: {guide.source}</>}</p>}
        </div>
      </div>
      <div className="gt__foot">
        <p id={`${id}-out`} aria-live="polite">
          {badInput ? <>Escribe la medida en centímetros, por ejemplo {String(Math.round((m.range[0] + m.range[1]) / 2))}.</>
            : match?.kind === "size" ? <><b>Tu talla es la {match.size}.</b> {!known ? "Este modelo no la tiene." : inStock ? m.between : "Ahora mismo está agotada."}</>
            : match?.kind === "between" ? <><b>Estás entre la {match.small} y la {match.large}.</b> {m.between.replace(/^Si estás entre dos( y [^,]+)?, /, (_, extra) => (extra ? `Si${extra.replace(/^ y/, "")}, ` : "")).replace(/^./, (c) => c.toUpperCase())}</>
            : match ? <><b>Tu medida se sale de la tabla.</b> Pregúntanos: buscamos otra marca que te valga.</>
            : guide ? <>Escribe tu medida y te marcamos la talla. {m.between}</>
            : <>Te contestamos en horario de tienda.</>}
        </p>
        {onPick && size && known && inStock && <button type="button" className="btn btn--dark" onClick={() => onPick(size)}>Elegir la {size}</button>}
        {onAlert && size && known && !inStock && <button type="button" className="btn btn--dark" onClick={() => onAlert(size)}>Avísame cuando vuelva</button>}
        <a className="btn btn--outline" href={ask} target="_blank" rel="noopener noreferrer" data-track="click_whatsapp" data-track-location="size_guide"><Icon name="whatsapp" size={18} /> Preguntar</a>
      </div>
    </div>
  );
}

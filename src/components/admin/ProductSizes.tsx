import { useState } from "react";
import Icon from "../ui/Icon";
import Modal from "../ui/Modal";
import CameraReader from "./CameraReader";
import { useEditor } from "./editor-fields";
import { isValidGtin } from "../../lib/catalog/gtin";
import { getCategory } from "../../lib/catalog/equipment-categories";
import { compareSizes } from "../../lib/catalog/sizes";
import { newVariant, sortVariants, type VariantForm } from "../../lib/catalog/product-form";

type Units = Pick<VariantForm, "ean" | "inStore" | "reserved" | "before" | "low">;

/** Unidades que se pueden vender: las que hay menos las que ya son de un pedido. */
function Sellable({ units }: { units: Units }) {
  const n = (Number(units.inStore) || 0) - units.reserved;
  return <span className={`pill pill--${n <= 0 ? "r" : n <= (Number(units.low) || 0) ? "a" : "v"}`}>{n <= 0 ? "Agotada" : `${n} ud.`}</span>;
}

/** Tallas, colores, códigos de barras y unidades. */
export default function ProductSizes() {
  const { form, patch, errors } = useEditor();
  const [reading, setReading] = useState<number | null>(null);
  const [other, setOther] = useState("");
  const [note, setNote] = useState("");
  const [prices, setPrices] = useState(() => form.variants.some((v) => v.price));

  const { variants, colors, single } = form;
  const sizes = [...new Set(variants.map((v) => v.size))].filter(Boolean).sort(compareSizes);
  const quick = [...new Set([...(getCategory(form.category)?.sizeScale ?? []), ...sizes])].sort(compareSizes);
  const groups = colors.length ? colors.map((c) => c.name) : [""];

  const setVariant = (i: number, change: Partial<VariantForm>) => patch((f) => ({ variants: f.variants.map((v, j) => (j === i ? { ...v, ...change } : v)) }));
  const setSingle = (change: Partial<Units>) => patch((f) => ({ single: { ...f.single, ...change } }));

  /** Pregunta antes de quitar algo con unidades; lo que está en un pedido no se quita. */
  function canRemove(gone: VariantForm[], what: string): boolean {
    if (gone.some((v) => v.reserved > 0)) {
      setNote(`No se puede quitar ${what}: hay un pedido que todavía no ha salido.`);
      return false;
    }
    setNote("");
    return !gone.some((v) => Number(v.inStore) > 0) || confirm(`¿Quitar ${what}? También se quitan sus unidades.`);
  }

  function toggleSize(size: string) {
    const gone = variants.filter((v) => v.size === size);
    if (gone.length) {
      if (!canRemove(gone, `la talla ${size}`)) return;
      const rest = variants.filter((v) => v.size !== size);
      // Varios colores y ninguna talla: las unidades se cuentan por color
      patch({ variants: rest.length || colors.length < 2 ? rest : colors.map((c) => newVariant("", c.name, single.low)) });
      return;
    }
    const loose = Number(single.inStore) || 0;
    setNote(!variants.length && loose > 0 ? `Había ${loose} ${loose === 1 ? "unidad" : "unidades"} sin talla. Apúntalas en la que corresponda.` : "");
    // La primera talla se queda con lo que ya estuviera apuntado en cada color
    const added = groups.map((color) => {
      const bare = variants.find((v) => v.color === color && !v.size);
      return bare ? { ...bare, size } : newVariant(size, color, single.low);
    });
    patch({ variants: sortVariants([...variants.filter((v) => v.size), ...added], colors) });
  }

  function addOther() {
    const size = other.trim().toUpperCase();
    if (size && !sizes.includes(size)) toggleSize(size);
    setOther("");
  }

  const taken = (name: string, except = -1) => colors.some((c, i) => i !== except && c.name.toLowerCase() === name.toLowerCase());

  function addColor(name: string) {
    if (!name) return;
    if (taken(name)) return setNote(`${name} ya está en la lista.`);
    setNote("");
    const next = [...colors, { name }];
    if (!colors.length) return patch({ colors: next, variants: variants.map((v) => ({ ...v, color: name })) });
    // Un color más, con las mismas tallas. Sin tallas, las unidades pasan a contarse por color
    const base = variants.length ? variants : [{ ...newVariant("", colors[0].name, single.low), ean: single.ean, inStore: String(Math.max(0, (Number(single.inStore) || 0) - single.reserved)) }];
    const added = (sizes.length ? sizes : [""]).map((s) => newVariant(s, name, single.low));
    patch({ colors: next, variants: sortVariants([...base, ...added], next), ...(variants.length ? {} : { single: { ...single, ean: "" } }) });
  }

  /** false si el nombre no vale: el campo vuelve al que tenía. */
  function renameColor(i: number, name: string): boolean {
    const old = colors[i].name;
    if (!name || name === old) return false;
    if (taken(name, i)) {
      setNote(`${name} ya está en la lista.`);
      return false;
    }
    setNote("");
    patch({ colors: colors.map((c, j) => (j === i ? { ...c, name } : c)), variants: variants.map((v) => (v.color === old ? { ...v, color: name } : v)) });
    return true;
  }

  function removeColor(i: number) {
    const { name } = colors[i];
    const rest = colors.filter((_, j) => j !== i);
    const own = variants.filter((v) => v.color === name);
    if (rest.length) {
      if (canRemove(own, `el color ${name}`)) patch({ colors: rest, variants: variants.filter((v) => v.color !== name) });
      return;
    }
    if (sizes.length || !own.length) return patch({ colors: rest, variants: variants.map((v) => ({ ...v, color: "" })) });
    // Era el único color y no hay tallas: las unidades vuelven a ser del producto
    if (own.some((v) => v.reserved > 0)) return void canRemove(own, `el color ${name}`);
    patch({ colors: rest, variants: [], single: { ...single, ean: own[0].ean, inStore: own[0].inStore, low: own[0].low } });
  }

  /** Los lectores de USB escriben el código y pulsan Intro: se pasa al siguiente. */
  function nextCode(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const all = [...document.querySelectorAll<HTMLInputElement>("[data-ean]")];
    all[all.indexOf(e.currentTarget) + 1]?.focus();
  }

  const cells = (units: Units, set: (change: Partial<Units>) => void, key: string, name: string, index: number) => {
    const bad = (field: string) => (errors[`${key}.${field}`] ? (true as const) : undefined);
    const error = ["ean", "inStore", "low", "size", "price"].map((x) => errors[`${key}.${x}`]).find(Boolean);
    const code = units.ean.trim();
    const count = (field: "inStore" | "low", label: string, max: number) => (
      <input className="input pe-num" value={units[field]} onChange={(e) => set({ [field]: e.target.value })} onFocus={(e) => e.target.select()} inputMode="numeric" maxLength={max} aria-label={`${label}${name}`} aria-invalid={bad(field)} />
    );
    return (
      <>
        <td className="is-wide" data-label="Código de barras">
          <span className="pe-code">
            <input className="input" data-ean value={units.ean} onChange={(e) => set({ ean: e.target.value })} onKeyDown={nextCode} inputMode="numeric" maxLength={40} aria-label={`Código de barras${name}`} aria-invalid={bad("ean")} />
            <button type="button" onClick={() => setReading(index)} aria-label={`Leer con la cámara el código${name}`}><Icon name="barcode" size={18} /></button>
          </span>
          {error ? <span className="field__error">{error}</span> : code && !isValidGtin(code) && <small>No parece un código EAN. Repásalo.</small>}
        </td>
        <td data-label="En tienda">{count("inStore", "Unidades en tienda", 4)}</td>
        <td data-label="Reservadas">{units.reserved}</td>
        <td data-label="Se puede vender"><Sellable units={units} /></td>
        <td data-label="Avisar si quedan">{count("low", "Avisar si quedan", 3)}</td>
      </>
    );
  };

  const loose = variants.length > 0 ? single.ean.trim() : "";
  const columns = 6 + Number(prices);
  return (
    <section className="card" id="tallas">
      <h2>{sizes.length || quick.length ? "Tallas y stock" : "Stock"}</h2>

      {quick.length > 0 && (
        <div className="pe-pick" role="group" aria-label="Tallas que vendes">
          {quick.map((s) => <button key={s} type="button" aria-pressed={sizes.includes(s)} onClick={() => toggleSize(s)}>{s}</button>)}
        </div>
      )}
      <div className="pe-adds">
        <form onSubmit={(e) => { e.preventDefault(); addOther(); }}>
          <input className="input" value={other} onChange={(e) => setOther(e.target.value)} maxLength={20} placeholder={quick.length ? "Otra talla" : "Añadir talla"} aria-label="Añadir una talla" />
          <button className="btn btn--outline btn--sm">Añadir</button>
        </form>
        <form onSubmit={(e) => { e.preventDefault(); const box = e.currentTarget.elements.namedItem("color") as HTMLInputElement; addColor(box.value.trim()); box.value = ""; }}>
          <input className="input" name="color" maxLength={60} placeholder={colors.length ? "Otro color" : "Color"} aria-label="Añadir un color" />
          <button className="btn btn--outline btn--sm">Añadir</button>
        </form>
      </div>
      {colors.length > 0 && (
        <ul className="pe-colors">
          {colors.map((c, i) => (
            <li key={c.name}>
              <input type="color" value={c.hex ?? "#cccccc"} onChange={(e) => patch({ colors: colors.map((x, j) => (j === i ? { ...x, hex: e.target.value } : x)) })} aria-label={`Muestra de ${c.name}`} />
              <input className="input" defaultValue={c.name} maxLength={60} aria-label={`Nombre del color ${i + 1}`} onBlur={(e) => { if (!renameColor(i, e.target.value.trim())) e.target.value = c.name; }} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
              <button type="button" onClick={() => removeColor(i)} aria-label={`Quitar el color ${c.name}`}><Icon name="close" size={16} /></button>
            </li>
          ))}
        </ul>
      )}
      {errors.variants ? <p className="notice notice--error" role="alert">{errors.variants}</p> : note && <p className="notice notice--warn" role="status">{note}</p>}
      {loose && (
        <p className="notice notice--info pe-loose">
          <span>¿De qué talla es el código <b>{loose}</b>?</span>
          {variants.map((v, i) => <button key={`${v.color}-${v.size}`} type="button" className="btn btn--outline btn--sm" onClick={() => { setVariant(i, { ean: loose }); setSingle({ ean: "" }); }}>{[colors.length > 1 && v.color, v.size].filter(Boolean).join(" ")}</button>)}
        </p>
      )}

      <table className="ad-table ad-table--cards pe-units">
        <thead><tr>{variants.length > 0 && <th>{sizes.length ? "Talla" : "Color"}</th>}<th>Código de barras</th><th>En tienda</th><th>Reservadas</th><th>Se puede vender</th><th>Avisar si quedan</th>{prices && <th>Otro precio</th>}</tr></thead>
        {variants.length === 0 ? (
          <tbody><tr>{cells(single, setSingle, "single", "", -1)}</tr></tbody>
        ) : groups.map((color) => (
          <tbody key={color}>
            {groups.length > 1 && sizes.length > 0 && <tr className="pe-units__color"><th colSpan={columns} scope="rowgroup">{color}</th></tr>}
            {variants.map((v, i) => v.color === color && (
              <tr key={v.id ?? `${v.color}-${v.size}`}>
                <th scope="row">{v.size || v.color}</th>
                {cells(v, (change) => setVariant(i, change), `variants.${i}`, `, ${[v.color, v.size && `talla ${v.size}`].filter(Boolean).join(" ")}`, i)}
                {prices && <td data-label="Otro precio"><input className="input pe-price" value={v.price} onChange={(e) => setVariant(i, { price: e.target.value })} inputMode="decimal" maxLength={12} placeholder={form.price} aria-label={`Precio de ${[v.color, v.size].filter(Boolean).join(" ")}`} aria-invalid={errors[`variants.${i}.price`] ? true : undefined} /></td>}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      {variants.length > 0 && !prices && <p className="ad-hint"><button type="button" className="link" onClick={() => setPrices(true)}>Alguna talla tiene otro precio</button></p>}
      <p className="ad-hint">¿Has vendido uno en el mostrador? Resta aquí la unidad y guarda, o <a className="link" href="/admin/stock">escanéala con el móvil</a>: la web se actualiza al momento.</p>

      {reading != null && (
        <Modal title="Leer el código" onClose={() => setReading(null)}>
          <div className="pe-camera">
            <CameraReader onCode={(code) => { if (reading < 0) setSingle({ ean: code }); else setVariant(reading, { ean: code }); setReading(null); }} />
          </div>
        </Modal>
      )}
    </section>
  );
}

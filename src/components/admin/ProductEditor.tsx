/**
 * Ficha de producto del panel. Se escribe todo aquí y se guarda de una vez; a
 * la derecha se ve lo que falta para poder publicarla.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "../ui/Icon";
import ProductPhotos from "./ProductPhotos";
import ProductSizes from "./ProductSizes";
import { EditorContext, Select, Text, type Editor } from "./editor-fields";
import { PanelError, postJson } from "../../lib/admin/client";
import { uploadPdf } from "../../lib/admin/photos";
import { moneyInput, parseMoney } from "../../lib/admin/format";
import type { EditorData } from "../../lib/admin/products";
import { EQUIPMENT_CATEGORIES, SPARES_CATEGORY, getCategory, productUrl } from "../../lib/catalog/equipment-categories";
import { EQUIPMENT_USES } from "../../lib/catalog/equipment-uses";
import { photoSrc } from "../../lib/catalog/images";
import { checklist, isProtective, missingText, parseNumber, validate, type FieldErrors, type ProductForm } from "../../lib/catalog/product-form";
import { findGuide, measureOf } from "../../lib/catalog/size-guides";
import type { EquipmentProduct } from "../../lib/catalog/types";
import { PACKAGES } from "../../lib/commerce/admin-orders";
import { STORE_CONFIG } from "../../lib/commerce/store-config";
import "./product-editor.css";

interface Props {
  initial: ProductForm;
  data: EditorData;
  /** Modelos de moto del catálogo, para los recambios. */
  models: { slug: string; name: string }[];
  /** Personas que esperan a que vuelva una talla. */
  alerts?: number;
}

type Action = "save" | "publish" | "hide" | "delete";
type Other = EditorData["others"][number];

const GENDERS = [{ value: "hombre", label: "Hombre" }, { value: "mujer", label: "Mujer" }, { value: "unisex", label: "Unisex" }, { value: "infantil", label: "Infantil" }];
const SEASONS = [{ value: "verano", label: "Verano" }, { value: "invierno", label: "Invierno" }, { value: "entretiempo", label: "Entretiempo" }, { value: "todo-el-ano", label: "Todo el año" }];
const CATEGORIES = EQUIPMENT_CATEGORIES.filter((c) => c.active).sort((a, b) => a.order - b.order).map((c) => ({ value: c.slug, label: c.name }));
const MAX_COMPLEMENTS = 4;

/** Enlace a un PDF: se pega la dirección o se sube el archivo. */
function Pdf({ name, label, patch }: { name: "manualUrl" | "conformityUrl"; label: string; patch: Editor["patch"] }) {
  const [state, setState] = useState("");
  async function upload(file: File) {
    setState("Subiendo…");
    try {
      const url = await uploadPdf(file);
      patch({ [name]: url });
      setState("Subido. Guarda la ficha.");
    } catch (e) {
      setState((e as Error).message);
    }
  }
  return (
    <div className="pe-pdf">
      <Text name={name} label={label} placeholder="https://" maxLength={500} hint={state} />
      <label className="btn btn--outline btn--sm">
        Subir PDF
        <input type="file" accept="application/pdf" className="sr-only" aria-label={`Subir PDF: ${label}`} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void upload(file); }} />
      </label>
    </div>
  );
}

function OtherProducts({ items, icon, verb, onPick }: { items: Other[]; icon: "plus" | "close"; verb: string; onPick: (id: string) => void }) {
  if (!items.length) return null;
  return (
    <ul className="pe-others">
      {items.map((p) => (
        <li key={p.id}>
          {p.image ? <img src={photoSrc(p.image, 400)} alt="" /> : <i />}
          <span>{p.brand} {p.name}</span>
          <button type="button" onClick={() => onPick(p.id)} aria-label={`${verb} ${p.brand} ${p.name}`}><Icon name={icon} size={16} /></button>
        </li>
      ))}
    </ul>
  );
}

export default function ProductEditor({ initial, data, models, alerts = 0 }: Props) {
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<Action | "photos" | null>(null);
  const [dirty, setDirty] = useState(false);
  const [search, setSearch] = useState("");
  const latest = useRef(form);
  latest.current = form;
  const unsaved = useRef(false);
  unsaved.current = dirty;
  const goToError = useRef(false);

  const patch = useCallback<Editor["patch"]>((change) => {
    setForm((f) => ({ ...f, ...(typeof change === "function" ? change(f) : change) }));
    setDirty(true);
    setNotice(null);
  }, []);
  // Cada error se va al corregirlo, sin esperar a guardar otra vez
  useEffect(() => {
    setErrors((old) => {
      if (!Object.keys(old).length) return old;
      const now = validate(form);
      return Object.fromEntries(Object.entries(old).filter(([key]) => now[key]));
    });
  }, [form]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (unsaved.current) e.preventDefault(); };
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, []);
  useEffect(() => {
    if (!goToError.current) return;
    goToError.current = false;
    const bad = document.querySelector<HTMLElement>('.pe [aria-invalid="true"]');
    bad?.focus({ preventScroll: true });
    bad?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [errors]);

  function fail(text: string, fields: FieldErrors = {}) {
    goToError.current = Object.keys(fields).length > 0;
    setErrors(fields);
    setNotice({ ok: false, text });
    return null;
  }

  /** Devuelve el id del producto si se ha guardado. */
  async function send(action: Action): Promise<string | null> {
    const sent = latest.current;
    if (action === "save" || action === "publish") {
      const found = validate(sent);
      if (Object.keys(found).length) return fail("Repasa lo que está en rojo.", found);
      const missing = action === "publish" || sent.active ? missingText(sent) : "";
      if (missing) return fail(`${sent.active ? "Para tenerlo publicado" : "Para publicarlo"} falta: ${missing}.`);
    }
    setBusy(action);
    setNotice(null);
    try {
      const r = await postJson<{ message: string; form?: ProductForm }>("/admin/api/producto", { action, form: sent });
      if (action === "delete") {
        unsaved.current = false;
        location.assign("/admin/productos");
        return null;
      }
      const saved = r.form;
      if (action === "hide") setForm((f) => ({ ...f, active: false }));
      if (saved) {
        if (!sent.id) history.replaceState(null, "", `/admin/productos/${saved.id}`);
        if (latest.current === sent) {
          setForm(saved);
          setDirty(false);
        } else {
          // Se ha seguido escribiendo mientras guardaba: no se pisa
          setForm((f) => ({ ...f, id: saved.id, slug: saved.slug, active: saved.active, wasPublished: saved.wasPublished }));
        }
      }
      setErrors({});
      setNotice({ ok: true, text: r.message });
      return saved?.id ?? sent.id;
    } catch (e) {
      return fail((e as Error).message, e instanceof PanelError ? e.fields : {});
    } finally {
      setBusy(null);
    }
  }

  async function preview() {
    // La pestaña se abre al pulsar: después de guardar, el navegador la bloquearía
    const tab = window.open("", "_blank");
    const id = dirty || !form.id ? await send("save") : form.id;
    if (id) tab?.location.assign(`/admin/productos/${id}/vista`);
    else tab?.close();
  }

  const editor = useMemo<Editor>(() => ({ form, patch, errors }), [form, patch, errors]);
  const checks = checklist(form);
  const complete = checks.every((c) => c.ok);
  const spare = form.category === SPARES_CATEGORY;
  const types = getCategory(form.category)?.types ?? [];
  const brand = form.brand.trim();
  const brands = [...new Set([...data.others, ...data.guides].map((x) => x.brand))].sort((a, b) => a.localeCompare(b, "es"));
  const maker = data.makers[brand.toLowerCase()];

  const measure = measureOf(form.category);
  const guides = data.guides.filter((g) => g.measure === measure);
  const guide = measure ? findGuide(data.guides, { brand, category: form.category, gender: (form.gender || null) as EquipmentProduct["gender"], sizeGuideId: form.sizeGuideId }) : null;

  const box = [form.length, form.width, form.height].map(parseNumber);
  const volume = box.every(Boolean) ? (box[0]! * box[1]! * box[2]!) / 6000 : null;
  const price = parseMoney(form.price), cost = parseMoney(form.cost), vat = STORE_CONFIG.tax.rate;
  const margin = price && cost != null && vat != null ? price / (1 + vat) - cost : null;

  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const chosen = form.complementIds.map((id) => data.others.find((p) => p.id === id)).filter((p) => p !== undefined);
  const found = words.length ? data.others.filter((p) => !form.complementIds.includes(p.id) && words.every((w) => `${p.brand} ${p.name}`.toLowerCase().includes(w))).slice(0, 6) : [];

  const button = (action: Action, label: string, wait: string, style: string, off = false) => (
    <button type="button" className={`btn btn--sm btn--${style}`} onClick={() => send(action)} disabled={busy != null || off}>{busy === action ? wait : label}</button>
  );

  return (
    <EditorContext.Provider value={editor}>
      <div className="pe">
        <header className="ad-head pe-head">
          <div>
            <p className="ad-back"><a href="/admin/productos"><Icon name="arrow-left" size={14} /> Productos</a></p>
            <h1>{form.name.trim() || "Producto nuevo"} <span className={`pill pill--${form.active ? "v" : "g"}`}>{form.active ? "Publicado" : "Borrador"}</span></h1>
          </div>
          <div className="pe-bar">
            <div className="pe-notice" aria-live="polite">{notice && <p className={`notice ${notice.ok ? "notice--ok" : "notice--error"}`}><Icon name={notice.ok ? "check" : "alert"} size={18} /> <span>{notice.text}</span></p>}</div>
            <div className="ad-acts">
              {form.active ? (
                <>
                  <a className="btn btn--outline btn--sm" href={productUrl(form.category, form.slug)} target="_blank" rel="noopener">Ver en la web</a>
                  {button("hide", "Esconder", "Escondiendo…", "outline")}
                  {button("save", "Guardar", "Guardando…", "accent", !dirty)}
                </>
              ) : (
                <>
                  <button type="button" className="btn btn--outline btn--sm" onClick={preview} disabled={busy != null}>Vista previa</button>
                  {button("save", "Guardar", "Guardando…", "dark", !dirty)}
                  {button("publish", "Publicar", "Publicando…", "accent")}
                </>
              )}
            </div>
          </div>
        </header>

        <div className="ad-cols">
          <div>
            <ProductPhotos onBusy={(on) => setBusy(on ? "photos" : null)} />

            <section className="card" id="basico">
              <h2>Lo básico</h2>
              <div className="fields">
                <Text name="name" label="Nombre" full maxLength={120} hint="Qué es y el modelo, sin la marca" />
                <Text name="brand" label="Marca" list="pe-brands" maxLength={60} />
                <Select name="category" label="Categoría" empty="Elige una" options={CATEGORIES} />
                <Text name="price" label="Precio con IVA" inputMode="decimal" maxLength={12} placeholder="0,00" />
                <Text name="compareAt" label="Precio anterior (si está rebajado)" inputMode="decimal" maxLength={12} hint={form.referencePrice != null ? `Como mucho ${moneyInput(form.referencePrice)} €, el más bajo de los últimos 30 días` : "El más bajo de los últimos 30 días"} />
              </div>
              <datalist id="pe-brands">{brands.map((b) => <option key={b} value={b} />)}</datalist>
              {form.compareAt.trim() && form.referencePrice == null && (
                <label className="check pe-gap">
                  <input type="checkbox" checked={form.priorConfirmed} onChange={(e) => patch({ priorConfirmed: e.target.checked })} aria-invalid={errors.priorConfirmed ? true : undefined} />
                  <span>Lo he vendido a ese precio y es el más bajo de los últimos 30 días.{errors.priorConfirmed && <span className="field__error">{errors.priorConfirmed}</span>}</span>
                </label>
              )}
              <div className="fields pe-gap">
                {types.length > 0 && <Select name="type" label="Tipo" empty="Sin indicar" options={types} />}
                {!spare && <Select name="gender" label="Para quién" empty="Sin indicar" options={GENDERS} />}
                {!spare && <Select name="season" label="Temporada" empty="Sin indicar" options={SEASONS} />}
                <Text name="model" label="Referencia de la marca" maxLength={80} />
              </div>
              {!spare && (
                <fieldset className="pe-uses">
                  <legend>¿Para qué uso es?</legend>
                  <div className="pe-pick">
                    {EQUIPMENT_USES.map((u) => <button key={u.slug} type="button" aria-pressed={form.uses.includes(u.slug)} onClick={() => patch((f) => ({ uses: f.uses.includes(u.slug) ? f.uses.filter((x) => x !== u.slug) : [...f.uses, u.slug] }))}>{u.name}</button>)}
                  </div>
                </fieldset>
              )}
              <div className="ad-form pe-gap">
                <Text name="description" label="Descripción" rows={5} maxLength={4000} hint="Tres frases: para qué es, por qué va bien para eso y para qué no. Como se lo contarías a alguien en la tienda." />
                <Text name="features" label="Características, una por línea" rows={4} maxLength={3000} placeholder={"Peso: 1.350 g\nVisera desmontable"} hint="Las que llevan dos puntos salen en una tabla" />
                <div className="fields">
                  <Text name="materials" label="Materiales, separados por comas" maxLength={500} />
                  <Text name="technology" label="Tecnología, separada por comas" maxLength={500} placeholder="MIPS, D3O" />
                </div>
              </div>
            </section>

            <ProductSizes />

            {spare && (
              <section className="card">
                <h2>Le vale a <small>{form.compatibleModels.length ? `${form.compatibleModels.length} ${form.compatibleModels.length === 1 ? "modelo" : "modelos"}` : "Marca los modelos"}</small></h2>
                <div className="pe-models">
                  {models.map((m) => (
                    <label className="check" key={m.slug}>
                      <input type="checkbox" checked={form.compatibleModels.includes(m.slug)} onChange={(e) => { const on = e.target.checked; patch((f) => ({ compatibleModels: on ? [...f.compatibleModels, m.slug] : f.compatibleModels.filter((s) => s !== m.slug) })); }} />
                      <span>{m.name}</span>
                    </label>
                  ))}
                </div>
                <div className="fields pe-years">
                  <Text name="compatibleFrom" label="Desde el año" inputMode="numeric" maxLength={4} placeholder="Todos" />
                  <Text name="compatibleTo" label="Hasta el año" inputMode="numeric" maxLength={4} placeholder="Todos" />
                </div>
                {!form.compatibleModels.length && <p className="ad-hint">Sin modelos marcados, no sale cuando el cliente elige su moto.</p>}
              </section>
            )}
          </div>

          <div>
            <section className="card">
              <h2>{complete ? (form.active ? "Ficha completa" : "Lista para publicar") : form.active ? "Falta en la ficha" : "Falta para publicar"}</h2>
              <ul className="ad-checks">
                {checks.map((c) => <li key={c.id} className={c.ok ? "" : "is-missing"}><Icon name={c.ok ? "check" : "close"} size={16} strokeWidth={2.4} />{c.ok ? <span>{c.label}</span> : <a href={`#${c.section}`}>{c.label}</a>}</li>)}
              </ul>
              {alerts > 0 && <p className="ad-hint">{alerts === 1 ? "Una persona espera" : `${alerts} personas esperan`} a que vuelva una talla. Al sumar unidades les llega un email.</p>}
            </section>

            <section className="card" id="seguridad">
              <h2>Seguridad <small>Obligatorio para vender por internet</small></h2>
              <div className="ad-form">
                <Text name="homologation" label="Homologación" need={isProtective(form.category)} maxLength={200} placeholder={form.category === "cascos" ? "ECE 22.06" : ""} />
                {maker && !form.manufacturerName.trim() && <button type="button" className="link pe-maker" onClick={() => patch({ ...maker, outsideEu: Boolean(maker.euResponsible) })}>Usar los datos que ya tienes de {brand}</button>}
                <Text name="manufacturerName" label="Fabricante" need maxLength={160} />
                <Text name="manufacturerAddress" label="Dirección del fabricante" need maxLength={250} />
                <Text name="manufacturerContact" label="Email o web de contacto" need maxLength={200} />
                <label className="check"><input type="checkbox" checked={form.outsideEu} onChange={(e) => patch({ outsideEu: e.target.checked })} /><span>El fabricante está fuera de la Unión Europea</span></label>
                {form.outsideEu && <Text name="euResponsible" label="Responsable en la UE" need rows={3} maxLength={400} hint="Nombre, dirección y email. Viene en la etiqueta o en el manual." />}
                <Text name="warnings" label="Advertencias" rows={3} maxLength={1500} hint="Las del manual, en español" />
                <Pdf name="manualUrl" label="Manual en español" patch={patch} />
                <Pdf name="conformityUrl" label="Declaración de conformidad" patch={patch} />
              </div>
            </section>

            <section className="card" id="envio">
              <h2>Envío</h2>
              <div className="ad-form">
                <Text name="weightKg" label="Peso con su caja, en kg" need inputMode="decimal" maxLength={8} />
                <div className="pe-box">
                  <Text name="length" label="Largo, cm" need inputMode="decimal" maxLength={6} />
                  <Text name="width" label="Ancho, cm" need inputMode="decimal" maxLength={6} />
                  <Text name="height" label="Alto, cm" need inputMode="decimal" maxLength={6} />
                </div>
                <div className="pe-pick">
                  {PACKAGES.map(({ id, label, cm }) => cm && <button key={id} type="button" aria-pressed={cm.every((x, i) => x === box[i])} onClick={() => patch({ length: String(cm[0]), width: String(cm[1]), height: String(cm[2]) })}>{label}</button>)}
                </div>
              </div>
              {volume != null && <p className="ad-hint">El transportista lo cobrará como {Math.ceil(Math.max(volume, parseNumber(form.weightKg) ?? 0))} kg: cuenta lo que ocupa si es más que lo que pesa.</p>}
            </section>

            {measure && (
              <section className="card">
                <h2>Guía de tallas</h2>
                <Select name="sizeGuideId" label="Tabla que se enseña" empty={`La de ${brand || "la marca"} (automática)`} options={guides.map((g) => ({ value: g.id, label: `${g.brand} · ${g.name}` }))} />
                <p className="ad-hint">{guide ? `Se usa «${guide.name}», de ${guide.brand}.` : <>No hay ninguna para esta marca. <a className="link" href="/admin/ajustes/tallas" target="_blank">Crear la guía</a></>}</p>
              </section>
            )}

            {!spare && (
              <section className="card">
                <h2>Completa el equipo <small>Hasta {MAX_COMPLEMENTS}</small></h2>
                <OtherProducts items={chosen} icon="close" verb="Quitar" onPick={(id) => patch((f) => ({ complementIds: f.complementIds.filter((x) => x !== id) }))} />
                {chosen.length < MAX_COMPLEMENTS && <input className="input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Busca otro producto" aria-label="Buscar un producto para completar el equipo" />}
                <OtherProducts items={found} icon="plus" verb="Añadir" onPick={(id) => { patch((f) => ({ complementIds: [...f.complementIds, id] })); setSearch(""); }} />
                <p className="ad-hint">Si no eliges ninguno, la web enseña productos del mismo uso.</p>
              </section>
            )}

            <section className="card">
              <h2>En la tienda</h2>
              <div className="ad-form">
                <label className="check"><input type="checkbox" checked={form.badges.includes("new")} onChange={(e) => { const on = e.target.checked; patch((f) => ({ badges: [...f.badges.filter((b) => b !== "new"), ...(on ? ["new"] : [])] })); }} /><span>Marcar como novedad</span></label>
                <Text name="manualRank" label="Puesto en los listados" inputMode="numeric" maxLength={4} hint="1 sale el primero. Vacío: por ventas" />
                <Text name="supplierLeadDays" label="Días que tarda el proveedor" inputMode="numeric" maxLength={2} hint="Solo si lo pides al venderlo: se suman al plazo que ve el cliente" />
              </div>
            </section>

            <section className="card">
              <h2>Solo para ti <small>No sale en la web</small></h2>
              <div className="ad-form">
                <Text name="cost" label="Lo que te cuesta, sin IVA" inputMode="decimal" maxLength={12} hint={margin != null && `${margin < 0 ? "Pierdes" : "Te quedan"} ${moneyInput(Math.abs(margin))} € sin IVA, antes de envío y comisiones`} />
                <Text name="supplier" label="Proveedor" maxLength={120} />
                <Text name="supplierRef" label="Referencia del proveedor" maxLength={80} />
                <Text name="shelf" label="Dónde está" maxLength={40} placeholder="Estantería A-3" />
                <Text name="notes" label="Notas" rows={3} maxLength={1000} />
              </div>
            </section>

            {form.id && (
              <p className="pe-end">
                <a className="link" href={`/admin/productos/nuevo?copia=${form.id}`}>Hacer una copia</a>
                {!form.active && <button type="button" className="link" disabled={busy != null} onClick={() => confirm("¿Borrar este producto? No se puede deshacer.") && send("delete")}>Borrar</button>}
              </p>
            )}
          </div>
        </div>
      </div>
    </EditorContext.Provider>
  );
}

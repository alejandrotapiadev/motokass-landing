import { useRef, useState } from "react";
import Icon from "../ui/Icon";
import { MIN_SIDE, uploadPhoto } from "../../lib/admin/photos";
import { isCutout, photoSrc } from "../../lib/catalog/images";
import { photoColor, spreadPhotos } from "../../lib/catalog/product-form";
import { useEditor } from "./editor-fields";

const MAX = 12;

/** Fotos del producto: se suben tal cual salen de la cámara y se reducen solas. */
export default function ProductPhotos({ onBusy }: { onBusy: (busy: boolean) => void }) {
  const { form, patch } = useEditor();
  const input = useRef<HTMLInputElement>(null);
  const [waiting, setWaiting] = useState(0);
  const [problems, setProblems] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const colors = form.colors.filter((c) => c.name.trim());

  async function add(files: File[]) {
    const batch = files.slice(0, MAX - form.images.length);
    if (!batch.length || waiting) return;
    const found: string[] = [];
    setWaiting(batch.length);
    onBusy(true);
    // De una en una: varias fotos grandes a la vez llenan la memoria de un móvil
    for (const file of batch) {
      try {
        const { url, side } = await uploadPhoto(file);
        patch((f) => ({ images: [...f.images, url] }));
        if (side < MIN_SIDE) found.push(`${file.name} mide ${side} px: se verá borrosa al ampliarla. Busca una de ${MIN_SIDE.toLocaleString("es-ES", { useGrouping: "always" } as Intl.NumberFormatOptions)} px o más.`);
      } catch (e) {
        found.push(`${file.name}: ${(e as Error).message}`);
      }
      setWaiting((n) => n - 1);
    }
    setProblems(found);
    onBusy(false);
  }

  const move = (i: number, d: number) => patch((f) => {
    const images = [...f.images];
    [images[i], images[i + d]] = [images[i + d], images[i]];
    return { images };
  });
  const remove = (url: string) => patch((f) => ({ images: f.images.filter((u) => u !== url), colors: f.colors.map((c) => ({ ...c, images: c.images?.filter((u) => u !== url) })) }));
  const assign = (url: string, color: string) => patch((f) => ({ colors: spreadPhotos(f.colors, f.images, (u) => (u === url ? color : photoColor(f, u))) }));

  return (
    <section
      className={`card pe-photos${over ? " is-over" : ""}`}
      id="fotos"
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); void add([...e.dataTransfer.files]); }}
    >
      <h2>Fotos <small>Mínimo 4. La primera es la que sale en los listados</small></h2>
      <ol>
        {form.images.map((src, i) => (
          <li key={src} className={isCutout(src) ? "is-cutout" : ""}>
            <img src={photoSrc(src, 400)} alt={`Foto ${i + 1}`} />
            <div>
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Poner antes la foto ${i + 1}`}><Icon name="arrow-left" size={15} /></button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === form.images.length - 1} aria-label={`Poner después la foto ${i + 1}`}><Icon name="arrow-right" size={15} /></button>
              <button type="button" onClick={() => remove(src)} aria-label={`Quitar la foto ${i + 1}`}><Icon name="trash" size={15} /></button>
            </div>
            {colors.length > 1 && (
              <select value={photoColor(form, src)} onChange={(e) => assign(src, e.target.value)} aria-label={`Color de la foto ${i + 1}`}>
                <option value="">Todos</option>
                {colors.map((c) => <option key={c.name}>{c.name}</option>)}
              </select>
            )}
          </li>
        ))}
        {form.images.length < MAX && (
          <li className="pe-photos__add">
            <button type="button" onClick={() => input.current?.click()} disabled={waiting > 0}>
              <Icon name={waiting ? "clock" : "plus"} size={22} />{waiting ? `Subiendo ${waiting}…` : "Añadir fotos"}
            </button>
          </li>
        )}
      </ol>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ""; }} />
      {problems.map((p) => <p key={p} className="notice notice--warn" role="alert">{p}</p>)}
      <p className="ad-hint">Lo que ayuda a decidir: el producto entero, puesto, lo que lo distingue, el material de cerca y lo que más te preguntan. Usa fotos tuyas o las que te dé la marca, nunca las de otra tienda.</p>
    </section>
  );
}

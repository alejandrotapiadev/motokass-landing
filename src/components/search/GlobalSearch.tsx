import { useEffect, useRef, useState } from "react";
import Icon from "../ui/Icon";
import { track } from "../../lib/analytics";
import "./search.css";

type Group = "motorcycle" | "equipment" | "blog";

interface ResultDoc {
  group: Group;
  id: string;
  title: string;
  subtitle: string;
  url: string;
  image: string | null;
  price: number | null;
  inStock?: boolean;
}

interface Response {
  total: number;
  approximate: boolean;
  size: string | null;
  categories: { label: string; url: string }[];
  groups: Record<Group, ResultDoc[]>;
}

interface Props {
  whatsappUrl: string;
  categories: { slug: string; name: string; icon: string }[];
}

const SUGGESTIONS = ["Casco off-road", "Botas 44", "Guantes homologados", "Gafas", "Rieju", "Sherco", "Trial"];

const eur = (n: number) =>
  n.toLocaleString("es-ES", { style: "currency", currency: "EUR", maximumFractionDigits: n % 1 ? 2 : 0 });

/** Apunta la búsqueda sin resultados una sola vez por texto. */
const missed = new Set<string>();
export function reportMiss(q: string): void {
  const key = q.trim().toLowerCase();
  if (key.length < 3 || missed.has(key)) return;
  missed.add(key);
  fetch("/api/search/miss", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q: key }) }).catch(() => undefined);
}

/**
 * Buscador (capa sobre la página). Lo abre cualquier elemento
 * [data-open-search] o la tecla "/". Enter lleva a /buscar?q=.
 */
export default function GlobalSearch({ whatsappUrl, categories }: Props) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [data, setData] = useState<Response | null>(null);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const show = (from: HTMLElement | null) => {
      lastFocus.current = from;
      setOpen(true);
    };
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement)?.closest<HTMLElement>("[data-open-search]");
      if (!el || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      show(el);
    };
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable);
      if (e.key === "/" && !typing) {
        e.preventDefault();
        show(document.activeElement as HTMLElement);
      }
    };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = "hidden";
    const t = setTimeout(() => inputRef.current?.focus(), 30);
    const onEsc = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", onEsc);
    return () => {
      clearTimeout(t);
      document.body.style.overflow = "";
      document.removeEventListener("keydown", onEsc);
    };
  }, [open]);

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) {
      setData(null);
      return;
    }
    const ctrl = new AbortController();
    let miss: ReturnType<typeof setTimeout>;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: ctrl.signal });
        if (res.ok) {
          const json = (await res.json()) as Response;
          setData(json);
          track("search", { search_term: query, results: json.total, source: "overlay" });
          // Solo si se para a mirar: evita apuntar palabras a medio escribir
          if (!json.total || json.approximate) miss = setTimeout(() => reportMiss(query), 2500);
        }
      } catch {
        /* cancelada o sin red */
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => {
      clearTimeout(t);
      clearTimeout(miss);
      ctrl.abort();
    };
  }, [q]);

  function close() {
    setOpen(false);
    lastFocus.current?.focus?.();
  }

  if (!open) return null;

  const query = q.trim();
  const equipment = data?.groups.equipment ?? [];
  const motos = data?.groups.motorcycle ?? [];
  const blog = data?.groups.blog ?? [];
  const hasResults = !!data && data.total > 0;
  const askUrl = query ? `${whatsappUrl}${encodeURIComponent(query)}` : whatsappUrl;

  const list = (docs: ResultDoc[], icon: string) => (
    <ul className="gs__list">
      {docs.map((d) => (
        <li key={d.id}>
          <a href={d.url} className="gs__item">
            <span className="gs__thumb">{d.image ? <img src={d.image} alt="" loading="lazy" width={64} height={64} /> : <Icon name={icon} size={24} />}</span>
            <span className="gs__text">
              <strong>{d.title}</strong>
              <span>{d.subtitle}{d.price != null ? ` · ${eur(d.price)}` : ""}</span>
            </span>
            {d.inStock && <span className="gs__stock">En stock</span>}
          </a>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="gs" role="dialog" aria-modal="true" aria-label="Buscar en MOTOKASS">
      <div className="gs__backdrop" onClick={close} />
      <div className="gs__panel">
        <form className="gs__form" action="/buscar" method="get" role="search">
          <Icon name="search" size={20} />
          <input ref={inputRef} name="q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Busca casco, botas, “MR 300”…" aria-label="Buscar" autoComplete="off" enterKeyHint="search" maxLength={80} />
          <button type="button" className="gs__close" onClick={close} aria-label="Cerrar búsqueda"><Icon name="close" size={22} /></button>
        </form>

        <div className="gs__body" aria-live="polite">
          {!data && !loading && (
            <>
              <div>
                <p className="gs__tt">Se busca mucho</p>
                <div className="gs__chips">{SUGGESTIONS.map((s) => <button key={s} type="button" onClick={() => setQ(s)}>{s}</button>)}</div>
              </div>
              <div>
                <p className="gs__tt">Categorías</p>
                <div className="gs__cats">{categories.map((c) => <a key={c.slug} href={`/equipamiento/${c.slug}`}><Icon name={c.icon} size={20} strokeWidth={1.5} />{c.name}</a>)}</div>
              </div>
            </>
          )}

          {loading && !data && <p className="gs__status">Buscando…</p>}

          {data && !hasResults && (
            <div className="gs__none">
              <p><strong>No tenemos «{query}» en la web.</strong> Dinos qué buscas y te decimos si lo podemos conseguir.</p>
              <a className="btn gs__wa" href={askUrl} target="_blank" rel="noopener noreferrer" onClick={() => track("click_whatsapp", { location: "search_empty" })}>
                <Icon name="whatsapp" size={18} /> Pídenoslo por WhatsApp
              </a>
            </div>
          )}

          {hasResults && (
            <div className="gs__grid">
              <div>
                {data.approximate && <p className="gs__status">No hay nada escrito así. Quizá buscabas:</p>}
                {equipment.length > 0 && (
                  <section>
                    <h3 className="gs__tt">{data.size ? `Productos con talla ${data.size} en stock` : "Productos"}</h3>
                    {list(equipment, "helmet")}
                  </section>
                )}
                {motos.length > 0 && <section><h3 className="gs__tt">Motos</h3>{list(motos, "moto")}</section>}
                {blog.length > 0 && <section><h3 className="gs__tt">Blog</h3>{list(blog, "doc")}</section>}
              </div>
              <div>
                {data.categories.length > 0 && (
                  <section>
                    <h3 className="gs__tt">Categorías</h3>
                    <ul className="gs__links">{data.categories.map((c) => <li key={c.url}><a href={c.url}>{c.label}</a></li>)}</ul>
                  </section>
                )}
                <section>
                  <h3 className="gs__tt">¿No lo ves?</h3>
                  <a className="gs__ask" href={askUrl} target="_blank" rel="noopener noreferrer" onClick={() => track("click_whatsapp", { location: "search" })}>
                    <Icon name="whatsapp" size={18} /> Pídenoslo por WhatsApp
                  </a>
                </section>
              </div>
            </div>
          )}
        </div>

        {hasResults && (
          <a className="gs__all" href={`/buscar?q=${encodeURIComponent(query)}`}>
            {data.total === 1 ? "Ver el resultado" : `Ver los ${data.total} resultados`} de «{query}» <Icon name="arrow-right" size={15} />
          </a>
        )}
      </div>
    </div>
  );
}

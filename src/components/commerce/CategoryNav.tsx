import { useEffect, useRef } from "react";
import { SHOP_URL, categoryUrl } from "../../lib/catalog/equipment-categories";
import type { SortKey } from "../../lib/catalog/equipment-filters";
import "./CategoryNav.css";

interface Props {
  categories: { slug: string; name: string }[];
  /** slug de la categoría activa; null = todas. */
  active: string | null;
  /** Texto del primer botón: «Todos», «Todo enduro», «Todo Leatt». */
  allLabel?: string;
  /** Orden actual: se conserva al cambiar de categoría. */
  sort?: SortKey;
  /** Páginas de uso y de marca: la categoría filtra aquí mismo en vez de cambiar de página. */
  onPick?: (slug: string | null) => void;
  hrefFor?: (slug: string | null) => string;
}

/** Chips de categorías: Todos | Cascos | Chaquetas… */
export default function CategoryNav({ categories, active, allLabel = "Todos", sort = "relevance", onPick, hrefFor }: Props) {
  const ref = useRef<HTMLElement>(null);
  const qs = sort !== "relevance" ? `?orden=${sort}` : "";
  const href = hrefFor ?? ((slug: string | null) => `${slug ? categoryUrl(slug) : SHOP_URL}${qs}`);

  // En móvil la lista hace scroll horizontal: deja a la vista la categoría activa.
  useEffect(() => {
    const nav = ref.current;
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && current) nav.scrollLeft = current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
  }, [active]);

  const items = [{ slug: null as string | null, name: allLabel }, ...categories];

  return (
    <nav className="cat-nav" aria-label="Categorías de equipamiento" ref={ref}>
      {items.map((c) => (
        <a
          key={c.slug ?? "todos"}
          href={href(c.slug)}
          aria-current={c.slug === active ? "page" : undefined}
          onClick={onPick && ((e) => { e.preventDefault(); onPick(c.slug); })}
        >
          {c.name}
        </a>
      ))}
    </nav>
  );
}

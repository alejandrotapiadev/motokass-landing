import { useEffect, useMemo, useRef, useState } from "react";
import ProductGrid from "./ProductGrid";
import CategoryNav from "./CategoryNav";
import Pagination from "./Pagination";
import PriceRange from "./PriceRange";
import Icon from "../ui/Icon";
import type { EquipmentProduct } from "../../lib/catalog/types";
import { getActiveCategories, getCategory, type SizeGroup } from "../../lib/catalog/equipment-categories";
import {
  EMPTY_FILTERS,
  SORT_OPTIONS,
  applyFilters,
  computeFacets,
  countActiveFilters,
  filtersFromParams,
  filtersToParams,
  paginate,
  relevanceLabel,
  selectedSizesFor,
  sortProducts,
  type AudienceKey,
  type EquipmentFilterState,
  type SortKey,
} from "../../lib/catalog/equipment-filters";
import { rememberListing } from "../../lib/catalog/listing-context";
import { pickupPromise, relativeDay } from "../../lib/commerce/delivery";
import { useNow } from "../../lib/useNow";
import { track } from "../../lib/analytics";
import "./EquipmentListing.css";

interface Props {
  products: EquipmentProduct[];
  /** Ruta sin filtros: /equipamiento, /equipamiento/cascos, /equipamiento/enduro, /marcas/leatt… */
  baseUrl: string;
  /** Categoría de la página; null = varias mezcladas. */
  categorySlug?: string | null;
  /** Usos y marcas: los chips filtran por categoría dentro de la página. */
  mixed?: boolean;
  /** Primer chip: «Todos», «Todo enduro»… */
  allLabel?: string;
  /** Nombre en plural para los textos ("cascos", "productos"…). */
  noun: string;
  /** Query string inicial (renderizado en servidor con los mismos filtros). */
  initialQuery: string;
  helpUrl: string;
  /** Hora del servidor (ms), para que servidor y navegador pinten lo mismo. */
  now: number;
}

const HELP_AFTER = 6;

export default function EquipmentListing({ products, baseUrl, categorySlug = null, mixed = false, allLabel = "Todos", noun, initialQuery, helpUrl, now: serverNow }: Props) {
  const initial = useMemo(() => filtersFromParams(new URLSearchParams(initialQuery)), [initialQuery]);
  const [filters, setFilters] = useState<EquipmentFilterState>(initial.filters);
  const [sort, setSort] = useState<SortKey>(initial.sort);
  const [page, setPage] = useState(initial.page);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const firstRender = useRef(true);
  const firstUrlSync = useRef(true);
  const rootRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const now = useNow(serverNow);

  const categories = useMemo(() => getActiveCategories().map((c) => ({ slug: c.slug, name: c.name })), []);
  // Con una categoría delante, los tipos y tallas son los suyos y no los de toda la página
  const current = categorySlug ?? filters.category;
  const scope = useMemo(() => (mixed && filters.category ? products.filter((p) => p.category === filters.category) : products), [products, mixed, filters.category]);
  // Los filtros cuentan solo lo que se enseña: sin lo agotado mientras esté oculto
  const facets = useMemo(() => {
    const shown = filters.includeSoldOut ? scope : scope.filter((p) => p.availability !== "out_of_stock");
    return { ...computeFacets(shown, { types: current ? getCategory(current)?.types : [] }), hasSoldOut: shown.length < scope.length || scope.some((p) => p.availability === "out_of_stock") };
  }, [scope, current, filters.includeSoldOut]);
  const typeLabel = (v: string) => (current ? getCategory(current)?.types.find((t) => t.value === v)?.label : null) ?? v;
  const mixedCategories = useMemo(() => categories.filter((c) => products.some((p) => p.category === c.slug)), [categories, products]);

  const visible = useMemo(() => sortProducts(applyFilters(products, filters), sort), [products, filters, sort]);
  // `paged.page` ya viene acotada: ?pagina=99 con 2 páginas muestra la última.
  const paged = useMemo(() => paginate(visible, page), [visible, page]);
  const urlWith = (f: EquipmentFilterState, s: SortKey, n = 1) => {
    const qs = filtersToParams(f, s, n).toString();
    return `${baseUrl}${qs ? `?${qs}` : ""}`;
  };
  const urlFor = (n: number) => urlWith(filters, sort, n);
  const activeCount = countActiveFilters(filters);
  const soldOutHidden = !filters.includeSoldOut && facets.hasSoldOut;
  const pickup = pickupPromise(now);
  const pickupLabel = pickup ? `Para recoger ${relativeDay(pickup, now)} en Ávila` : null;

  // Contexto para el "volver" de la ficha de producto
  useEffect(() => rememberListing(urlFor(paged.page)), [filters, sort, paged.page]);

  // Sincroniza la URL (compartible, recarga conserva filtros, orden y página)
  useEffect(() => {
    // Al cargar no se toca la URL, salvo que pidiera una página que no existe.
    if (firstUrlSync.current) {
      firstUrlSync.current = false;
      if (paged.page === initial.page) return;
    }
    history.replaceState(history.state, "", urlFor(paged.page));
  }, [filters, sort, paged.page]);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    track("filter_category", { category: categorySlug ?? baseUrl, filters: filtersToParams(filters, sort).toString() || "none", results: visible.length });
  }, [filters, sort]);

  useEffect(() => {
    if (!drawerOpen) return;
    document.body.style.overflow = "hidden";
    drawerRef.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawerOpen(false);
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      document.removeEventListener("keydown", onKey);
      openerRef.current?.focus();
    };
  }, [drawerOpen]);

  // Cambiar filtros u orden vuelve a la primera página.
  const change = (patch: Partial<EquipmentFilterState>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };
  const changeSort = (value: SortKey) => {
    setSort(value);
    setPage(1);
  };
  const goToPage = (n: number) => {
    setPage(n);
    rootRef.current?.scrollIntoView({ block: "start" });
  };

  const flip = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const toggle = (key: "brands" | "types" | "colors", value: string) => change({ [key]: flip(filters[key], value) });
  const toggleSize = (g: SizeGroup, s: string) => change({ sizes: { ...filters.sizes, [g]: flip(filters.sizes[g], s) } });
  const clear = () => change({ ...EMPTY_FILTERS, category: filters.category });

  const chips: { label: string; remove: () => void }[] = [
    ...(soldOutHidden ? [{ label: "En stock", remove: () => change({ includeSoldOut: true }) }] : []),
    ...(filters.pickupOnly && pickupLabel ? [{ label: "Para recoger", remove: () => change({ pickupOnly: false }) }] : []),
    ...(Object.entries(filters.sizes) as [SizeGroup, string[]][]).flatMap(([g, list]) =>
      list.map((s) => ({ label: g === "bota" ? `Bota ${s}` : g === "pantalon" ? `Pantalón ${s}` : `Talla ${s}`, remove: () => toggleSize(g, s) }))),
    ...filters.types.map((v) => ({ label: typeLabel(v), remove: () => toggle("types", v) })),
    ...filters.brands.map((v) => ({ label: v, remove: () => toggle("brands", v) })),
    ...filters.audience.map((v) => ({ label: facets.audiences.find((a) => a.value === v)?.label ?? v, remove: () => change({ audience: flip(filters.audience, v) }) })),
    ...filters.colors.map((v) => ({ label: v, remove: () => toggle("colors", v) })),
    ...(filters.priceMin != null || filters.priceMax != null
      ? [{
          label: filters.priceMax == null ? `Desde ${filters.priceMin} €` : filters.priceMin == null ? `Hasta ${filters.priceMax} €` : `${filters.priceMin}–${filters.priceMax} €`,
          remove: () => change({ priceMin: null, priceMax: null }),
        }]
      : []),
    ...(filters.minRating != null ? [{ label: `${filters.minRating}★ o más`, remove: () => change({ minRating: null }) }] : []),
    ...(filters.onSaleOnly ? [{ label: "En oferta", remove: () => change({ onSaleOnly: false }) }] : []),
    ...(filters.homologatedOnly ? [{ label: "Homologados", remove: () => change({ homologatedOnly: false }) }] : []),
  ];

  const filterPanel = (
    <div className="fl">
      <Group title="Disponibilidad">
        <Check label="En stock ahora" checked={!filters.includeSoldOut} onChange={() => change({ includeSoldOut: !filters.includeSoldOut })} />
        {pickupLabel && <Check label={pickupLabel} checked={filters.pickupOnly} onChange={() => change({ pickupOnly: !filters.pickupOnly })} />}
      </Group>
      {facets.sizeGroups.map((g) => (
        <Group key={g.key} title={facets.sizeGroups.length === 1 && current ? "Talla" : g.label}>
          <div className="fl__sizes">
            {g.sizes.map((s) => (
              <button key={s} type="button" className="fl__size" aria-pressed={filters.sizes[g.key].includes(s)} aria-label={`Talla ${s}`} onClick={() => toggleSize(g.key, s)}>{s}</button>
            ))}
          </div>
        </Group>
      ))}
      {current && facets.types.length > 1 && (
        <Group title="Tipo">
          {facets.types.map((t) => <Check key={t.value} label={t.label} checked={filters.types.includes(t.value)} onChange={() => toggle("types", t.value)} />)}
        </Group>
      )}
      {facets.brands.length > 1 && (
        <Group title="Marca">
          {facets.brands.map((b) => <Check key={b.value} label={b.label} count={b.count} checked={filters.brands.includes(b.value)} onChange={() => toggle("brands", b.value)} />)}
        </Group>
      )}
      {facets.priceRange && facets.priceRange[1] - facets.priceRange[0] >= 10 && (
        <Group title="Precio">
          <PriceRange range={facets.priceRange} min={filters.priceMin} max={filters.priceMax} onChange={(priceMin, priceMax) => (priceMin !== filters.priceMin || priceMax !== filters.priceMax) && change({ priceMin, priceMax })} />
        </Group>
      )}
      {facets.audiences.length > 0 && (
        <Group title="Para quién">
          {facets.audiences.map((a) => <Check key={a.value} label={a.label} checked={filters.audience.includes(a.value as AudienceKey)} onChange={() => change({ audience: flip(filters.audience, a.value as AudienceKey) })} />)}
        </Group>
      )}
      {facets.colors.length > 1 && (
        <Group title="Color">
          {facets.colors.map((c) => <Check key={c.value} label={c.label} checked={filters.colors.includes(c.value)} onChange={() => toggle("colors", c.value)} swatch={c.hex ?? undefined} />)}
        </Group>
      )}
      {(facets.hasSale || facets.hasHomologation || facets.hasRatings) && (
        <Group title="Además">
          {facets.hasSale && <Check label="En oferta" checked={filters.onSaleOnly} onChange={() => change({ onSaleOnly: !filters.onSaleOnly })} />}
          {facets.hasHomologation && <Check label="Homologado" checked={filters.homologatedOnly} onChange={() => change({ homologatedOnly: !filters.homologatedOnly })} />}
          {facets.hasRatings && <Check label="4★ o más" checked={filters.minRating === 4} onChange={() => change({ minRating: filters.minRating === 4 ? null : 4 })} />}
        </Group>
      )}
    </div>
  );

  const nav = mixed ? (
    mixedCategories.length > 1 && (
      <CategoryNav
        categories={mixedCategories}
        active={filters.category}
        allLabel={allLabel}
        // Al cambiar de categoría, un «Integral» elegido antes dejaría la página vacía
        onPick={(category) => change({ category, types: [] })}
        hrefFor={(slug) => urlWith({ ...filters, category: slug, types: [] }, sort)}
      />
    )
  ) : (
    <CategoryNav categories={categories} active={categorySlug} allLabel={allLabel} sort={sort} />
  );

  if (products.length === 0) {
    return (
      <div className="el">
        {nav}
        <div className="empty-state">
          <strong>Muy pronto verás aquí nuestros {noun}.</strong>
          Mientras tanto, dinos qué buscas y te contamos qué hay en la tienda, en qué tallas y a qué precio.
          <p>
            <a href={helpUrl} className="btn btn--dark" target="_blank" rel="noopener noreferrer" data-track="click_whatsapp" data-track-location={`listing_empty${baseUrl}`}>
              <Icon name="whatsapp" size={18} /> Preguntar por WhatsApp
            </a>
          </p>
        </div>
      </div>
    );
  }

  const sizesFor = (p: EquipmentProduct) => selectedSizesFor(p, filters.sizes);
  const withSizes = facets.sizeGroups.length > 0;
  const help = (
    <aside className="wa-box el__help">
      <Icon name="whatsapp" size={30} />
      <div>
        <b>{withSizes ? "¿Entre dos tallas? Mándanos tus medidas" : "¿No sabes cuál elegir? Pregúntanos"}</b>
        <span>{withSizes ? "Te decimos cuál pedir según la marca. Así aciertas a la primera." : "Dinos para qué lo quieres y te decimos cuál te vale."}</span>
      </div>
      <a className="btn btn--outline btn--sm" href={helpUrl} target="_blank" rel="noopener noreferrer" data-track="click_whatsapp" data-track-location="listing_size_help">Escribir por WhatsApp</a>
    </aside>
  );
  const soldOutMatches = filters.includeSoldOut ? 0 : applyFilters(products, { ...filters, includeSoldOut: true }).length;

  return (
    <div className="el" ref={rootRef}>
      {nav}

      <div className="el__bar">
        <button type="button" className="el__filter-btn" ref={openerRef} onClick={() => setDrawerOpen(true)} aria-haspopup="dialog">
          <Icon name="filter" size={18} /> Filtrar{chips.length > 0 && <b>{chips.length}</b>}
        </button>
        <p className="el__count" aria-live="polite">
          {visible.length} {visible.length === 1 ? "producto" : "productos"}
          {paged.totalPages > 1 && <span className="sr-only"> · página {paged.page} de {paged.totalPages}</span>}
        </p>
        <div className="el__chips">
          {chips.map((c) => (
            <button key={c.label} type="button" className="el__chip" onClick={c.remove} aria-label={`Quitar filtro ${c.label}`}>
              {c.label} <Icon name="close" size={12} strokeWidth={2.5} />
            </button>
          ))}
          {activeCount > 1 && <button type="button" className="el__clear" onClick={clear}>Borrar filtros</button>}
        </div>
        <label className="el__sort">
          <Icon name="sort" size={16} />
          <select value={sort} onChange={(e) => changeSort(e.target.value as SortKey)} aria-label="Ordenar productos">
            {SORT_OPTIONS.filter((o) => (o.value !== "rating" || facets.hasRatings) && (o.value !== "discount" || facets.hasSale)).map((o) => (
              <option key={o.value} value={o.value}>{o.value === "relevance" ? relevanceLabel(products) : o.label}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="el__layout">
        <aside className="el__side" aria-label="Filtros">{filterPanel}</aside>

        <div>
          <h2 className="sr-only">Productos</h2>
          {visible.length > 0 ? (
            <div className="el__grid" key={urlFor(paged.page)}>
              <ProductGrid products={paged.items.slice(0, HELP_AFTER)} priorityCount={3} sizesFor={sizesFor} className="product-grid--3" />
              {help}
              {paged.items.length > HELP_AFTER && <ProductGrid products={paged.items.slice(HELP_AFTER)} sizesFor={sizesFor} className="product-grid--3" />}
            </div>
          ) : (
            <div className="empty-state">
              <strong>{activeCount ? `No hay ${noun} con estos filtros.` : `Ahora mismo no queda nada en stock.`}</strong>
              {activeCount ? "Prueba a quitar alguno o pregúntanos: puede que lo tengamos en la tienda." : "Mira los agotados: puedes dejar tu email y te avisamos cuando vuelvan."}
              <p>
                {activeCount > 0 && <button type="button" className="btn btn--dark btn--sm" onClick={clear}>Borrar filtros</button>}
                {soldOutMatches > 0 && <button type="button" className="btn btn--outline btn--sm" onClick={() => change({ includeSoldOut: true })}>Ver {soldOutMatches === 1 ? "el agotado" : `los ${soldOutMatches} agotados`}</button>}
                <a className="btn btn--outline btn--sm" href={helpUrl} target="_blank" rel="noopener noreferrer" data-track="click_whatsapp" data-track-location="listing_no_results">Preguntar</a>
              </p>
            </div>
          )}
          <Pagination page={paged.page} totalPages={paged.totalPages} hrefFor={urlFor} onChange={goToPage} />
        </div>
      </div>

      {/* Filtros en móvil y tableta */}
      {drawerOpen && (
        <div className="el__drawer" role="dialog" aria-modal="true" aria-label="Filtros">
          <div className="el__drawer-backdrop" onClick={() => setDrawerOpen(false)} />
          <div className="el__drawer-panel" ref={drawerRef}>
            <div className="el__drawer-head">
              <strong className="sub-title">Filtrar</strong>
              <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Cerrar filtros"><Icon name="close" size={22} /></button>
            </div>
            <div className="el__drawer-body">{filterPanel}</div>
            <div className="el__drawer-foot">
              <button type="button" className="btn btn--outline" onClick={clear} disabled={!activeCount}>Borrar</button>
              <button type="button" className="btn btn--dark" onClick={() => setDrawerOpen(false)}>
                Ver {visible.length} {visible.length === 1 ? "producto" : "productos"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="fl__group">
      <legend>{title}</legend>
      {children}
    </fieldset>
  );
}

function Check({ label, checked, onChange, swatch, count }: { label: string; checked: boolean; onChange: () => void; swatch?: string; count?: number }) {
  return (
    <label className="fl__check">
      <input type="checkbox" checked={checked} onChange={onChange} />
      {swatch && <span className="fl__swatch" style={{ background: swatch }} aria-hidden="true" />}
      <span>{label}{count != null && <small> ({count})</small>}</span>
    </label>
  );
}

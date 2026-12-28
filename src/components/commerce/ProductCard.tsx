import Icon from "../ui/Icon";
import type { EquipmentProduct } from "../../lib/catalog/types";
import { discountPercent, formatPrice } from "../../lib/catalog/types";
import { priceFrom } from "../../lib/catalog/equipment-mapper";
import { sizeInStock } from "../../lib/catalog/equipment-filters";
import { isCutout, photoSrc, photoSrcSet } from "../../lib/catalog/images";
import { shippingText } from "../../lib/commerce/store-config";
import "./ProductCard.css";

export interface ProductCardProps {
  product: EquipmentProduct;
  /** Icono de categoría para el hueco sin foto. */
  categoryIcon?: string;
  /** Carga prioritaria (primeras tarjetas visibles). */
  priority?: boolean;
  /** Tallas que el cliente ha filtrado: se marcan y la ficha se abre con ella puesta. */
  sizes?: string[];
}

const MAX_SIZES = 8;

/** Todo lo que hace falta para descartar sin entrar: talla, precio, envío y stock. */
export default function ProductCard({ product: p, categoryIcon = "helmet", priority = false, sizes = [] }: ProductCardProps) {
  const { price, varies } = priceFrom(p);
  const discount = varies ? null : discountPercent({ price, compareAtPrice: p.compareAtPrice });
  const soldOut = p.availability === "out_of_stock";
  const available = p.sizes.filter((s) => sizeInStock(p, s));
  // Con muchas tallas se enseñan solo las que quedan
  const shown = p.sizes.length > MAX_SIZES ? available : p.sizes;
  const chosen = sizes.filter((s) => available.includes(s));
  const href = chosen.length === 1 ? `${p.url}?talla=${encodeURIComponent(chosen[0])}` : p.url;
  const src = p.images[0];

  const badges: { text: string; tone?: string }[] = [];
  if (p.isMock) badges.push({ text: "Demo", tone: "pc__mock" });
  if (discount) badges.push({ text: `-${discount}%`, tone: "badge--accent" });
  if (!soldOut && p.sizes.length > 1 && available.length === 1) badges.push({ text: "Última talla" });
  if (p.badges.includes("new")) badges.push({ text: "Nuevo", tone: "badge--brand" });

  const ship = !soldOut && price != null ? shippingText(price) : null;
  const stock = soldOut
    ? "Agotado"
    : p.supplierLeadDays != null
      ? `Sale en ${p.supplierLeadDays} días laborables`
      : p.stock > 0 && p.stock <= 3
        ? p.stock === 1 ? "Queda 1" : `Quedan ${p.stock}`
        : "En stock";

  return (
    <article className={`pc${soldOut ? " pc--soldout" : ""}`}>
      <span className="pc__media">
        {src ? (
          <img
            src={photoSrc(src, 800)}
            srcSet={photoSrcSet(src)}
            sizes="(max-width: 760px) 46vw, (max-width: 1080px) 30vw, 300px"
            alt=""
            loading={priority ? "eager" : "lazy"}
            fetchPriority={priority ? "high" : undefined}
            decoding="async"
            width={600}
            height={600}
            className={`pc__img${isCutout(src) ? "" : " pc__img--photo"}`}
          />
        ) : (
          <span className="pc__placeholder"><Icon name={categoryIcon} size={56} strokeWidth={1.2} /></span>
        )}
        {badges.length > 0 && (
          <span className="pc__badges">
            {badges.slice(0, p.isMock ? 3 : 2).map((b) => <span key={b.text} className={`badge ${b.tone ?? ""}`}>{b.text}</span>)}
          </span>
        )}
      </span>
      <span className="pc__brand">
        {p.brand}
        {p.rating != null && p.reviewCount > 0 && (
          <span className="pc__rate"><span aria-hidden="true">★</span> {p.rating.toLocaleString("es-ES")}<span className="sr-only"> de 5</span> <small>({p.reviewCount})</small></span>
        )}
      </span>
      <h3 className="pc__name"><a href={href}>{p.name}</a></h3>
      <p className="pc__price">
        {price != null && <b className={discount ? "is-sale" : ""}>{varies && <small>Desde </small>}{formatPrice(price)}</b>}
        {discount && p.compareAtPrice != null && <s><span className="sr-only">Antes </span>{formatPrice(p.compareAtPrice)}</s>}
      </p>
      <ul className="pc__sizes" aria-label="Tallas">
        {shown.length === 0 && <li>{p.sizes.length ? "Sin tallas" : "Talla única"}</li>}
        {shown.map((s) => {
          const ok = available.includes(s);
          return (
            <li key={s} className={ok ? (chosen.includes(s) ? "on" : "") : "off"}>
              {s}{!ok && <span className="sr-only"> agotada</span>}
            </li>
          );
        })}
      </ul>
      <p className="pc__ship">
        {ship && <>{ship} · </>}
        <span className={soldOut ? "is-out" : stock.startsWith("Queda") || stock.startsWith("Sale") ? "is-low" : ""}>{stock}</span>
      </p>
    </article>
  );
}

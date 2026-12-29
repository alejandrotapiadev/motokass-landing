import Icon from "../ui/Icon";
import { fitsBike, fitText, yearsText, type Bike } from "../../lib/catalog/my-bike";
import { photoSrc } from "../../lib/catalog/images";
import { formatPrice, type EquipmentProduct } from "../../lib/catalog/types";
import { addToCart } from "../../lib/commerce/actions";
import "./SpareList.css";

interface Props {
  products: EquipmentProduct[];
  bike: Bike | null;
  /** Nombre corto de cada modelo, para decir a qué le vale. */
  names: Record<string, string>;
}

export const SPARE_ICON: Record<string, string> = { kit: "oil", frenos: "brake", transmision: "wrench", carroceria: "moto", ruedas: "tire", motor: "diagnostic" };

/** Recambios en filas: qué es, a qué moto le vale, precio y añadir sin entrar en la ficha. */
export default function SpareList({ products, bike, names }: Props) {
  return (
    <ul className="sp">
      {products.map((p) => {
        const out = p.availability === "out_of_stock";
        const models = p.compatibleModels.map((s) => names[s]).filter(Boolean);
        const years = yearsText(p);
        const detail = p.features.length ? p.features.slice(0, 4).join(", ") : p.description.split("\n")[0];
        return (
          <li key={p.id}>
            <a className="sp__img" href={p.url} tabIndex={-1} aria-hidden="true">
              {p.images[0] ? <img src={photoSrc(p.images[0], 400)} alt="" width={76} height={76} loading="lazy" /> : <Icon name={SPARE_ICON[p.type ?? ""] ?? "wrench"} size={30} strokeWidth={1.5} />}
            </a>
            <div>
              <a className="sp__name" href={p.url}>{p.name}</a>
              {detail && <small>{detail}</small>}
              {bike && fitsBike(p, bike)
                ? <em className="is-ok"><Icon name="check" size={14} strokeWidth={2.6} /> {fitText(p, bike)}</em>
                : models.length > 0 && <em>Para {models.slice(0, 3).join(", ")}{models.length > 3 && ` y ${models.length - 3} más`}{years && ` (${years})`}</em>}
            </div>
            <p>
              {p.price != null && <b>{formatPrice(p.price)}</b>}
              <small className={out ? "is-warn" : ""}>{out ? "Agotado" : p.supplierLeadDays != null ? `Sale en ${p.supplierLeadDays} días laborables` : p.stock <= 3 ? (p.stock === 1 ? "Queda 1" : `Quedan ${p.stock}`) : "En stock"}</small>
            </p>
            {out || p.variants.length > 0
              ? <a className="btn btn--sm btn--outline" href={p.url}>{out ? "Avísame" : "Elegir"}</a>
              : <button type="button" className="btn btn--sm btn--dark" aria-label={`Añadir ${p.name} al carrito`} onClick={() => addToCart(p, { color: null, size: null })}>Añadir</button>}
          </li>
        );
      })}
    </ul>
  );
}

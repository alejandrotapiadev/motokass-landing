import type { ReactNode } from "react";
import Icon from "../ui/Icon";
import { formatPrice } from "../../lib/catalog/types";
import { photoSrc } from "../../lib/catalog/images";

export interface SummaryLine {
  name: string;
  brand: string;
  /** «Negro · Talla M» */
  variant: string | null;
  quantity: number;
  total: number;
  image: string | null;
}

interface Props {
  title: string;
  lines: SummaryLine[];
  subtotal: number;
  discount?: number;
  /** null = todavía no se sabe. */
  shipping: number | null;
  shippingLabel: string;
  tax: number | null;
  total: number;
  /** «Llega entre el jueves 14 y el viernes 15 de enero» */
  date?: string | null;
  children?: ReactNode;
}

/** Resumen de compra del checkout, la confirmación y «Mi pedido». */
export default function OrderSummary({ title, lines, subtotal, discount = 0, shipping, shippingLabel, tax, total, date, children }: Props) {
  return (
    <div className="rs">
      <h2 className="sub-title">{title}</h2>
      {lines.map((l, i) => (
        <div className="line line--sm" key={i}>
          <span className="line__img">{l.image ? <img src={photoSrc(l.image, 400)} alt="" width={64} height={64} loading="lazy" /> : <Icon name="helmet" size={26} strokeWidth={1.2} />}</span>
          <div><b>{l.name}</b><small>{[l.brand, l.variant, `${l.quantity} ud.`].filter(Boolean).join(" · ")}</small></div>
          <b>{formatPrice(l.total)}</b>
        </div>
      ))}
      {children}
      <dl className="sum">
        <div><dt>Subtotal</dt><dd><b>{formatPrice(subtotal)}</b></dd></div>
        {discount > 0 && <div><dt>Descuento</dt><dd><b>-{formatPrice(discount)}</b></dd></div>}
        <div><dt>{shippingLabel}</dt><dd><b className={shipping === 0 ? "is-ok" : ""}>{shipping == null ? "—" : shipping === 0 ? "Gratis" : formatPrice(shipping)}</b></dd></div>
        <div className="is-total"><dt>Total</dt><dd>{formatPrice(total)}</dd></div>
      </dl>
      <small className="is-muted">IVA incluido{tax != null && ` (${formatPrice(tax)})`}</small>
      {date && <p className="notice notice--ok rs__date">{date}</p>}
    </div>
  );
}

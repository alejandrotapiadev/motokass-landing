import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "../ui/Icon";
import Modal from "../ui/Modal";
import SizeGuideTool from "../size/SizeGuideTool";
import ProductGallery from "./ProductGallery";
import StockAlert from "./StockAlert";
import { Stars } from "./Stars";
import type { EquipmentProduct } from "../../lib/catalog/types";
import { discountPercent, formatPrice } from "../../lib/catalog/types";
import { findVariant, priceFrom, variantStock } from "../../lib/catalog/equipment-mapper";
import { brandUrl } from "../../lib/catalog/brands";
import { SPARES_CATEGORY, categoryUrl, getCategory } from "../../lib/catalog/equipment-categories";
import { MEASURES, rangeText, type SizeGuide } from "../../lib/catalog/size-guides";
import { fitLabel } from "../../lib/catalog/fit";
import { bikeLabel, fitsBike, fitText, readBike, sparesUrl, type Bike } from "../../lib/catalog/my-bike";
import { addToCart } from "../../lib/commerce/actions";
import { STORE_CONFIG, isOnlineCheckoutConfigured, shippingText } from "../../lib/commerce/store-config";
import { pickupLine, returnsLine, shippingLine } from "../../lib/commerce/promise-text";
import { useNow } from "../../lib/useNow";
import { track } from "../../lib/analytics";
import "./ProductDetail.css";

interface Props {
  product: EquipmentProduct;
  guide?: SizeGuide | null;
  /** Enlace de WhatsApp con el producto ya escrito; se le añade la talla. */
  helpUrl: string;
  initialSize?: string | null;
  initialColor?: string | null;
  now?: number;
}

const PAY = STORE_CONFIG.paymentMethods.flatMap((m) => (m === "Tarjeta" ? ["Visa", "Mastercard"] : [m]));

export default function ProductDetail({ product: p, guide = null, helpUrl, initialSize = null, initialColor = null, now: serverNow = Date.now() }: Props) {
  // Color inicial: el primero con stock (o con la talla que se pide), para no abrir en algo agotado.
  const [color, setColor] = useState<string | null>(
    (p.colors.find((c) => c.name === initialColor) ?? p.colors.find((c) => variantStock(p, c.name, initialSize) > 0) ?? p.colors.find((c) => variantStock(p, c.name, null) > 0) ?? p.colors[0])?.name ?? null,
  );
  // Talla única: se preselecciona solo si tiene stock.
  const [size, setSize] = useState<string | null>(() => {
    const wanted = initialSize ?? (p.sizes.length === 1 ? p.sizes[0] : null);
    return wanted && p.sizes.includes(wanted) && variantStock(p, color, wanted) > 0 ? wanted : null;
  });
  const [sizeError, setSizeError] = useState(false);
  const [alertSize, setAlertSize] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [showSticky, setShowSticky] = useState(false);
  /** La moto elegida en /recambios. Solo está en el navegador, por eso no sale en el HTML del servidor. */
  const [bike, setBike] = useState<Bike | null>(null);
  const ctaRef = useRef<HTMLDivElement>(null);
  const now = useNow(serverNow);

  const category = getCategory(p.category);
  const measure = category?.measure ?? null;

  // Botón de compra fijo en el móvil cuando el principal no está a la vista (y entonces sobra la barra de navegación)
  useEffect(() => {
    const el = ctaRef.current;
    if (!el || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(([e]) => setShowSticky(!e.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    document.body.classList.toggle("is-buying", showSticky);
    return () => document.body.classList.remove("is-buying");
  }, [showSticky]);

  useEffect(() => {
    track("view_product", { item_id: p.sku ?? p.id, item_name: p.name, item_brand: p.brand, item_category: p.category, price: p.price, currency: "EUR" });
  }, [p.id]);

  useEffect(() => {
    if (p.compatibleModels.length) setBike(readBike());
  }, [p.id]);

  const images = useMemo(() => {
    const byColor = p.colors.find((c) => c.name === color)?.images;
    return byColor?.length ? byColor : p.images;
  }, [p, color]);

  function pickColor(name: string) {
    setColor(name);
    setAlertSize(null);
    // La talla elegida puede no tener stock en el nuevo color.
    if (size && variantStock(p, name, size) <= 0) setSize(null);
  }

  const needsSize = p.sizes.length > 0;
  const variant = findVariant(p, color, size);
  const from = priceFrom(p);
  const price = variant ? variant.price ?? p.price : from.price;
  const discount = discountPercent({ price, compareAtPrice: p.compareAtPrice });
  const units = variantStock(p, color, needsSize ? size : null);
  const soldOut = variantStock(p, color, null) <= 0;
  const outSizes = p.sizes.filter((s) => variantStock(p, color, s) <= 0);
  const row = size ? guide?.sizes.find((r) => r.size === size) : null;
  const waUrl = `${helpUrl}${size ? encodeURIComponent(` (talla ${size})`) : ""}`;
  const ship = price != null ? shippingText(price) : null;
  const fit = fitLabel(p.fit);

  const lines = [
    { icon: "truck", line: !soldOut && price != null ? shippingLine(price, now, p.supplierLeadDays) : null },
    { icon: "store", line: soldOut ? null : pickupLine(now, { leadDays: p.supplierLeadDays, units, size: needsSize ? size : null }) },
    { icon: "return", line: returnsLine(needsSize) },
  ];

  function pickSize(s: string) {
    if (variantStock(p, color, s) <= 0) {
      setAlertSize(s);
      return;
    }
    setSize(s);
    setSizeError(false);
    setAlertSize(null);
  }

  function add() {
    if (soldOut) return;
    if (needsSize && !size) {
      setSizeError(true);
      document.getElementById("pd-sizes")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    addToCart(p, { color, size });
  }

  return (
    <div className="pd">
      <ProductGallery images={images} name={`${p.brand} ${p.name}${color && p.colors.length > 1 ? `, ${color}` : ""}`} icon={category?.icon ?? "helmet"}>
        <span className="pd__badges">
          {discount && <span className="badge badge--accent">-{discount}%</span>}
          {p.badges.includes("new") && <span className="badge badge--brand">Nuevo</span>}
        </span>
      </ProductGallery>

      <div className="pd__buy">
        <p className="pd__brand">{p.brand} · {p.category === SPARES_CATEGORY ? <a href={categoryUrl(SPARES_CATEGORY)}>Ver todo el recambio</a> : <a href={brandUrl(p.brand)}>Ver todo de la marca</a>}</p>
        <h1 className="page-title">{p.name}</h1>
        {p.rating != null && p.reviewCount > 0 && (
          <p className="pd__rate">
            <Stars rating={p.rating} /> {p.rating.toLocaleString("es-ES", { minimumFractionDigits: 1 })} · <a href="#opiniones">{p.reviewCount} {p.reviewCount === 1 ? "opinión" : "opiniones"} de compradores</a>
            {fit && <> · {fit}</>}
          </p>
        )}

        <div>
          <p className="pd__price">
            {price != null && <b className={discount ? "is-sale" : ""}>{!variant && from.varies && <small>Desde </small>}{formatPrice(price)}</b>}
            {discount && <s><span className="sr-only">Antes </span>{formatPrice(p.compareAtPrice!)}</s>}
            <span>IVA incluido{ship && <> · <strong className={ship.includes("gratis") ? "is-ok" : ""}>{ship}</strong></>}</span>
          </p>
          {discount && <p className="pd__was">El precio tachado es el más bajo de los 30 días anteriores a la rebaja.</p>}
        </div>

        {p.compatibleModels.length > 0 && (
          bike ? (
            fitsBike(p, bike)
              ? <p className="notice notice--ok pd__bike"><Icon name="check" size={18} strokeWidth={2.4} /><span>{fitText(p, bike)}</span></p>
              : <p className="notice notice--warn pd__bike"><Icon name="alert" size={18} /><span>No vale para tu {bikeLabel(bike)}. <a className="link" href={sparesUrl(bike)}>Ver los que sí</a></span></p>
          ) : <p className="pd__bike is-muted"><Icon name="moto" size={18} /><span><a className="link" href="/recambios">Dinos qué moto tienes</a> y te decimos si le vale.</span></p>
        )}

        {p.colors.length > 1 && (
          <fieldset className="pd__opt">
            <legend><b>Color: {color}</b></legend>
            <div className="pd__colors">
              {p.colors.map((c) => {
                const out = variantStock(p, c.name, null) <= 0;
                return (
                  <button
                    key={c.name} type="button" className={out ? "off" : ""} aria-pressed={c.name === color}
                    aria-label={`${c.name}${out ? ", agotado" : ""}`} title={`${c.name}${out ? " (agotado)" : ""}`}
                    onClick={() => pickColor(c.name)} style={{ background: c.hex ?? "#ccc" }}
                  />
                );
              })}
            </div>
          </fieldset>
        )}

        {needsSize && (
          <fieldset className={`pd__opt${sizeError ? " has-error" : ""}`} id="pd-sizes">
            <legend className="pd__legend">
              <span><b>{size ? `Talla: ${size}` : "Elige tu talla"}</b>{row && measure && <span className="is-muted"> · {rangeText(row)} {MEASURES[measure].of}</span>}</span>
              {measure && <button type="button" className="pd__guide" onClick={() => setGuideOpen(true)}><Icon name="ruler" size={15} /> Guía de tallas</button>}
            </legend>
            <div className="pd__sizes">
              {p.sizes.map((s) => {
                const ok = variantStock(p, color, s) > 0;
                return (
                  <button key={s} type="button" className={ok ? "" : "off"} aria-pressed={s === size} aria-label={`Talla ${s}${ok ? "" : ", agotada: avísame cuando vuelva"}`} onClick={() => pickSize(s)}>{s}</button>
                );
              })}
            </div>
            {sizeError && <p className="field__error" role="alert">Elige una talla para continuar.</p>}
            {alertSize ? (
              <StockAlert key={`${color}-${alertSize}`} productId={p.id} color={color} size={alertSize} what={`la talla ${alertSize}`} onClose={() => setAlertSize(null)} />
            ) : (
              !soldOut && outSizes.length > 0 && (
                <p className="pd__alert">
                  {outSizes.length === 1 ? `¿Necesitas la ${outSizes[0]}? ` : "¿Tu talla está tachada? Púlsala y "}
                  {outSizes.length === 1 ? <button type="button" className="link" onClick={() => setAlertSize(outSizes[0])}>Avísame cuando vuelva</button> : "te avisamos cuando vuelva."}
                </p>
              )
            )}
          </fieldset>
        )}

        <div ref={ctaRef}>
          {soldOut ? (
            !alertSize && <StockAlert productId={p.id} color={color} size={null} what={p.colors.length > 1 && color ? `en ${color.toLowerCase()}` : "este producto"} />
          ) : (
            <button type="button" className="btn btn--accent btn--block pd__cta" onClick={add}>Añadir al carrito</button>
          )}
        </div>

        <ul className="pd__deliv">
          {lines.map(({ icon, line }) => line && (
            <li key={icon}><Icon name={icon} size={22} /><div><b>{line.title}</b><span>{line.text}</span></div></li>
          ))}
        </ul>

        <a className="pd__wa" href={waUrl} target="_blank" rel="noopener noreferrer" data-track="click_whatsapp" data-track-location="pdp">
          <Icon name="whatsapp" size={22} />
          <span>{needsSize && measure ? <><b>¿Dudas con la talla?</b> Mándanos tu medida por WhatsApp</> : <><b>¿Tienes dudas?</b> Pregúntanos por WhatsApp</>}</span>
          <Icon name="chevron-right" size={18} />
        </a>
        {isOnlineCheckoutConfigured() && <ul className="paychips" aria-label="Formas de pago">{PAY.map((m) => <li key={m}>{m}</li>)}</ul>}
      </div>

      {!soldOut && (
        <div className={`pd__sticky${showSticky ? " is-visible" : ""}`} inert={!showSticky}>
          <div>
            <b>{price != null ? formatPrice(price) : ""}</b>
            <small>{[needsSize ? (size ? `Talla ${size}` : "Elige talla") : null, ship].filter(Boolean).join(" · ")}</small>
          </div>
          <button type="button" className="btn btn--accent" onClick={add}>Añadir al carrito</button>
        </div>
      )}

      {guideOpen && measure && (
        <Modal title={`Guía de tallas · ${category?.name} ${guide?.brand ?? p.brand}`} onClose={() => setGuideOpen(false)}>
          <SizeGuideTool
            measure={measure}
            guide={guide}
            stock={Object.fromEntries(p.sizes.map((s) => [s, variantStock(p, color, s) > 0]))}
            selected={size}
            helpUrl={waUrl}
            onPick={(s) => { pickSize(s); setGuideOpen(false); }}
            onAlert={(s) => { setAlertSize(s); setGuideOpen(false); }}
          />
        </Modal>
      )}
    </div>
  );
}

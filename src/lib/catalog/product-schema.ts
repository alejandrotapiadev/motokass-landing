/** Datos estructurados de la ficha: precio, stock, envío, devolución y opiniones reales. */
import type { EquipmentProduct, ProductReview } from "./types";
import { AVAILABILITY_SCHEMA } from "./types";
import { priceFrom } from "./equipment-mapper";
import { isValidGtin } from "./gtin";
import { STORE_CONFIG, isFreeShipping, type StoreConfig } from "../commerce/store-config";
import { SITE, absoluteUrl } from "../site";

const money = (value: number) => ({ "@type": "MonetaryAmount", value, currency: "EUR" });

export function shippingSchema(amount: number, config: StoreConfig = STORE_CONFIG) {
  const s = config.shipping;
  if (!s) return undefined;
  const days = (minValue: number, maxValue: number) => ({ "@type": "QuantitativeValue", minValue, maxValue, unitCode: "DAY" });
  return {
    "@type": "OfferShippingDetails",
    shippingRate: money(isFreeShipping(amount, config) ? 0 : s.flatRate),
    shippingDestination: { "@type": "DefinedRegion", addressCountry: "ES" },
    deliveryTime: { "@type": "ShippingDeliveryTime", handlingTime: days(0, 1), transitTime: days(s.businessDays.min, s.businessDays.max) },
  };
}

export function returnsSchema(config: StoreConfig = STORE_CONFIG) {
  const r = config.returns;
  if (!r) return undefined;
  return {
    "@type": "MerchantReturnPolicy",
    applicableCountry: "ES",
    returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
    merchantReturnDays: r.days,
    returnMethod: [...(r.freeInStore ? ["https://schema.org/ReturnInStore"] : []), "https://schema.org/ReturnByMail"],
    returnFees: r.free ? "https://schema.org/FreeReturn" : "https://schema.org/ReturnShippingFees",
    ...(r.free ? {} : { returnShippingFeesAmount: money(r.labelCost) }),
  };
}

export function productSchema(p: EquipmentProduct, categoryName: string, reviews: ProductReview[] = []) {
  const { price } = priceFrom(p);
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.name,
    description: p.description || undefined,
    image: p.images.length ? p.images.map(absoluteUrl) : undefined,
    sku: p.sku ?? undefined,
    ...(isValidGtin(p.ean) && { gtin: p.ean }),
    mpn: p.model ?? undefined,
    brand: { "@type": "Brand", name: p.brand },
    category: categoryName,
    color: p.colors.map((c) => c.name).join(", ") || undefined,
    ...(p.rating != null && p.reviewCount > 0
      ? { aggregateRating: { "@type": "AggregateRating", ratingValue: p.rating, reviewCount: p.reviewCount } }
      : {}),
    ...(reviews.length
      ? {
          review: reviews.slice(0, 5).map((r) => ({
            "@type": "Review",
            author: { "@type": "Person", name: r.author },
            datePublished: r.date.slice(0, 10),
            reviewBody: r.body,
            reviewRating: { "@type": "Rating", ratingValue: r.rating, bestRating: 5 },
          })),
        }
      : {}),
    offers: {
      "@type": "Offer",
      url: absoluteUrl(p.url),
      priceCurrency: "EUR",
      price,
      availability: AVAILABILITY_SCHEMA[p.availability],
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@type": "Organization", name: SITE.name },
      shippingDetails: price != null ? shippingSchema(price) : undefined,
      hasMerchantReturnPolicy: returnsSchema(),
    },
  };
}

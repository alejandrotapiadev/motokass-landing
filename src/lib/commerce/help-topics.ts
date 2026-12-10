/**
 * Páginas de ayuda de la tienda (/ayuda/[tema]).
 * Solo existen si la política correspondiente está configurada en
 * STORE_CONFIG; así nunca se publica una política inventada.
 */
import { STORE_CONFIG, type StoreConfig } from "./store-config";

export interface HelpTopic {
  slug: "envios" | "devoluciones" | "tallas";
  title: string;
  paragraphs: string[];
}

const eur = (n: number) => n.toLocaleString("es-ES", { style: "currency", currency: "EUR" });

export function getHelpTopics(config: StoreConfig = STORE_CONFIG): HelpTopic[] {
  const topics: HelpTopic[] = [];
  if (config.shipping) {
    const s = config.shipping;
    topics.push({
      slug: "envios",
      title: "Envíos",
      paragraphs: [
        `Zona de envío: ${s.zones}. Plazo estimado: ${s.deliveryTime}.`,
        `Coste de envío: ${eur(s.flatRate)}${s.freeFrom != null ? `. Gratis en pedidos desde ${eur(s.freeFrom)}` : ""}.`,
        ...(s.excludedPostalPrefixes?.length
          ? ["De momento no enviamos a Baleares, Canarias, Ceuta ni Melilla. Escríbenos por WhatsApp y buscamos una solución."]
          : []),
        "Cuando tu pedido salga de la tienda te enviaremos un email con el número de seguimiento.",
        ...(config.pickupInStore
          ? ["También puedes elegir recogida gratuita en nuestra tienda de Ávila: te avisamos por email cuando esté listo, normalmente en 24 horas laborables."]
          : []),
      ],
    });
  }
  if (config.returns) {
    topics.push({
      slug: "devoluciones",
      title: "Devoluciones",
      paragraphs: [
        `Dispones de ${config.returns.days} días naturales desde que recibes el pedido para desistir de la compra, sin necesidad de justificarlo.`,
        "Para hacerlo, escríbenos a info@motokass.com indicando tu número de pedido, o usa el formulario de desistimiento de nuestras condiciones de venta. Después tienes otros 14 días para enviarnos el producto o traerlo a la tienda.",
        "Te devolvemos el importe, incluido el envío estándar, en un máximo de 14 días desde que nos comunicas el desistimiento, por el mismo medio de pago. Podemos esperar a recibir el producto antes de hacerlo.",
        "El producto debe volver en buen estado: puedes probártelo como lo harías en una tienda, pero no usarlo.",
        config.returns.details,
      ],
    });
  }
  if (config.sizeGuideAvailable) {
    topics.push({
      slug: "tallas",
      title: "Guía de tallas",
      paragraphs: ["Cada marca tiene su propia tabla de tallas; la encontrarás en la ficha de cada producto."],
    });
  }
  return topics;
}

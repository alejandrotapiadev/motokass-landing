/**
 * Condiciones generales de venta y modelo de desistimiento.
 *
 * NO es asesoramiento jurídico: es el borrador que tiene que revisar un
 * abogado antes de activar el pago (STORE_CONFIG.legalTermsReviewed). Al
 * cambiar el texto hay que cambiar también STORE_CONFIG.termsVersion.
 *
 * La página /condiciones-venta y el PDF que se adjunta al email de
 * confirmación (art. 98.7 de la Ley de consumidores) salen de aquí.
 */
import { STORE_CONFIG, type StoreConfig } from "../commerce/store-config";
import { SITE } from "../site";
import type { LegalBlock, LegalDocument, LegalSection } from "./text";

const eur = (n: number) => `${n.toLocaleString("es-ES", { minimumFractionDigits: 2 })} €`;
const p = (text: string): LegalBlock => ({ p: text });
const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} y ${items.at(-1)}` : items[0] ?? "");

const address = `${SITE.address.street}, ${SITE.address.postalCode} ${SITE.address.city}`;

export function termsDocument(cfg: StoreConfig = STORE_CONFIG, legalName: string | null = SITE.legalName): LegalDocument {
  const { shipping, returns, pickup, cutoff, tax, motorcycleReservation: reservation } = cfg;
  const sections: LegalSection[] = [
    {
      title: "Quién vende",
      blocks: [
        p(`${legalName ? `${legalName} (${SITE.name})` : SITE.name}, NIF ${SITE.taxId}, con domicilio en ${address} (España). Email: [${SITE.email}](mailto:${SITE.email}). Teléfono: ${SITE.phoneDisplay}.`),
        ...(legalName ? [] : [{ pending: "nombre y apellidos del titular (LSSI, art. 10)" }]),
      ],
    },
    {
      title: "Qué se compra en esta web",
      blocks: [p("Equipamiento para motoristas, accesorios y recambio. La venta de motocicletas se cierra siempre en la tienda, con su propio contrato.")],
    },
    {
      title: "Cómo se hace un pedido",
      blocks: [
        { ol: [
          "Añades los productos al carrito y revisas talla, color y cantidad.",
          "Escribes tus datos y eliges envío a domicilio o recogida en tienda.",
          "Ves el importe total, con impuestos y envío, y la fecha de entrega antes de pagar. Puedes corregir cualquier dato en ese momento.",
          "Pagas en la página segura de Stripe. El contrato queda cerrado cuando se acepta el pago.",
        ] },
        p("Al terminar te mandamos un email de confirmación con el resumen del pedido, estas condiciones y el modelo de desistimiento en PDF. Guardamos tu pedido y puedes consultarlo en [Mi pedido](/mi-pedido). El contrato se hace en español."),
      ],
    },
    {
      title: "Precios e impuestos",
      blocks: [
        p(`Los precios están en euros${tax.pricesIncludeTax ? ` e incluyen el IVA${tax.rate != null ? ` (${Math.round(tax.rate * 100)} %)` : ""}` : ""}. Los gastos de envío se indican aparte, antes de pagar. Cuando un producto está rebajado, el precio anterior que enseñamos es el más bajo de los 30 días previos.`),
        p("Con cada pedido recibes un ticket (factura simplificada). Si necesitas factura a nombre de una empresa o autónomo, márcalo al comprar."),
      ],
    },
    {
      title: "Formas de pago",
      blocks: [p(`${cfg.paymentMethods.length ? `Puedes pagar con ${list(cfg.paymentMethods.map((m, i) => (i ? m : m.toLowerCase())))}. ` : ""}El cobro lo gestiona Stripe: ${SITE.name} no recibe ni guarda los datos de tu tarjeta.`)],
    },
    {
      id: "envios",
      title: "Envío y recogida",
      blocks: [
        ...(shipping
          ? [p(`**Envío a domicilio.** Enviamos a la ${shipping.zones}${shipping.excludedPostalPrefixes?.length ? "; de momento no a Baleares, Canarias, Ceuta ni Melilla" : ""}. Cuesta ${eur(shipping.flatRate)}${shipping.freeFrom != null ? ` y es gratis en pedidos desde ${eur(shipping.freeFrom)}` : ""}. Los pedidos pagados antes de las ${cutoff.monThu} de lunes a jueves, o de las ${cutoff.fri} los viernes, salen el mismo día laborable. El plazo habitual es de ${shipping.deliveryTime} y verás el día previsto antes de pagar.`)]
          : [{ pending: "zonas, plazos y costes de envío" }]),
        ...(cfg.pickupInStore
          ? [p(`**Recogida en tienda.** Es gratis, en ${address}. Te avisamos por email cuando el pedido está listo y te lo guardamos ${pickup.holdDays} días. Si no puedes venir a tiempo, te llamamos; si ya no lo quieres, te devolvemos el dinero.`)]
          : []),
        p("**Plazo máximo.** Entregaremos el pedido como mucho 30 días naturales después de la compra. Si no podemos cumplirlo, por ejemplo por falta de stock, te avisamos y puedes cancelarlo con la devolución de todo lo pagado."),
        p("**Si llega golpeado o no llega.** El riesgo es nuestro hasta que tú, o quien indiques, recibís el paquete. Mándanos una foto y te enviamos otro o te devolvemos el dinero, sin que pagues ningún envío."),
      ],
    },
    {
      id: "desistimiento",
      title: "Derecho de desistimiento",
      blocks: [
        p(`Si compras como consumidor, puedes desistir del contrato en **${returns?.withdrawalDays ?? 14} días naturales**, sin dar explicaciones (arts. 102 y siguientes del Real Decreto Legislativo 1/2007). El plazo empieza el día en que tú, o la persona que indiques, recibís el último producto del pedido. También puedes hacerlo antes de recibirlo.`),
        p(`**Cómo se hace.** Lo más rápido es el formulario [Desistir del contrato aquí](/desistir): te pide tu nombre, el número de pedido y un email, y te mandamos al momento un justificante con la fecha y la hora. También vale un email a [${SITE.email}](mailto:${SITE.email}), un escrito en la tienda o el modelo que hay al final de esta página.`),
        p("**Reembolso.** Te devolvemos todo lo que pagaste, incluido el envío normal, sin demora y como máximo en 14 días naturales desde que nos lo comunicas, por el mismo medio de pago. Podemos esperar a recibir los productos o a que nos demuestres que los has enviado."),
        p(`**Cómo nos lo devuelves.** Tienes 14 días naturales desde que nos lo comunicas para enviarlo o traerlo a la tienda. ${returns && !returns.free ? `El coste de la devolución corre de tu cuenta: ${returns.freeInStore ? "en la tienda es gratis, " : ""}con nuestra etiqueta son ${eur(returns.labelCost)}, que descontamos del reembolso, o puedes usar el transportista que prefieras.` : "La devolución no te cuesta nada."}`),
        p("**Estado del producto.** Puedes probártelo en casa como lo harías en la tienda. Solo respondes de la pérdida de valor si lo usas más de lo necesario para comprobar cómo es, por ejemplo si circulas con un casco o devuelves una prenda usada y sin etiquetas."),
        p("**Excepciones** (art. 103). No se puede desistir de productos hechos a medida o personalizados, ni de productos precintados que no se puedan devolver por higiene o salud una vez abiertos. Probarte un casco, unos guantes, unas botas o una prenda no te quita este derecho."),
      ],
    },
    {
      id: "cambios",
      title: "Cambios y devoluciones de la tienda",
      blocks: returns
        ? [
            p(`Además de lo que marca la ley, tienes **${returns.days} días naturales** desde que recibes el pedido para cambiar la talla o devolverlo, sin usar y con sus etiquetas. Lo pides en [Cambios y devoluciones](/mi-pedido/cambios).`),
            { ul: [
              ...(returns.firstSizeChangeFree ? ["El primer cambio de talla de cada pedido es gratis."] : []),
              ...(returns.freeInStore ? ["Cambiar o devolver en la tienda no cuesta nada."] : []),
              ...(!returns.free ? [`Si lo devuelves con nuestra etiqueta, descontamos ${eur(returns.labelCost)} del reembolso.`] : []),
              "Si el producto llega mal o no es lo que pediste, la devolución la pagamos nosotros.",
              "Te devolvemos el dinero al comprobar el producto, por el mismo medio de pago.",
            ] },
          ]
        : [{ pending: "política de devoluciones de la tienda" }],
    },
    {
      id: "garantia",
      title: "Garantía",
      blocks: [
        p("Los productos nuevos tienen una garantía legal de **3 años** desde la entrega (art. 120 del Real Decreto Legislativo 1/2007). Si aparece un defecto, escríbenos con el número de pedido y una foto o una descripción. Puedes elegir entre que lo reparemos o que lo cambiemos por otro y, cuando corresponda, pedir una rebaja o la devolución del dinero. Los envíos por garantía los pagamos nosotros."),
        p("Si el fabricante ofrece una garantía mayor, se suma a esta y no te quita ningún derecho."),
      ],
    },
    ...(reservation.enabled
      ? [{
          id: "reserva-motos",
          title: "Reserva de motos",
          blocks: [
            p(`**Qué es la señal.** Pagas ${eur(reservation.deposit)} y apartamos la moto a tu nombre durante **${reservation.holdDays} días naturales**. La señal se descuenta del precio. No obliga a comprar: la venta se cierra en la tienda, con su propio contrato y el precio final con matriculación.`),
            p("**Si no la quieres.** Dínoslo en ese plazo, por email o por teléfono, y te devolvemos la señal entera por el mismo medio de pago, como máximo en 14 días naturales. Si termina el plazo y no hemos cerrado la compra, la moto vuelve a la venta y te devolvemos la señal igualmente."),
            p("**Si no podemos vendértela.** Si la moto tiene un defecto o no puede entregarse, te devolvemos la señal entera."),
          ],
        }]
      : []),
    {
      title: "Opiniones de clientes",
      blocks: [p("Solo puede opinar quien ha comprado el producto en esta web: el enlace llega por email después de la entrega. Publicamos todas las opiniones, buenas y malas, salvo las que contengan insultos o datos personales, no hablen del producto o sean ilegales. No damos nada a cambio de una buena nota.")],
    },
    {
      title: "Atención al cliente y reclamaciones",
      blocks: [
        p(`Escríbenos a [${SITE.email}](mailto:${SITE.email}) o llama al ${SITE.phoneDisplay} con tu número de pedido. Tenemos hojas de reclamaciones oficiales de la Junta de Castilla y León en la tienda de ${SITE.address.city}. También puedes acudir a la oficina de información al consumidor de tu localidad o a los servicios de consumo de tu comunidad autónoma.`),
      ],
    },
    {
      title: "Ley aplicable",
      blocks: [p("Estas condiciones se rigen por la ley española. Si eres consumidor, cualquier conflicto se resuelve en los juzgados de tu domicilio.")],
    },
  ];
  return {
    title: "Condiciones de venta",
    version: cfg.termsVersion,
    draft: !cfg.legalTermsReviewed,
    sections: sections.map((s, i) => ({ ...s, title: `${i + 1}. ${s.title}` })),
  };
}

/** Modelo oficial de formulario (anexo B del RDL 1/2007). Usarlo no es obligatorio. */
export const WITHDRAWAL_FORM: LegalSection = {
  id: "formulario-desistimiento",
  title: "Modelo de formulario de desistimiento",
  blocks: [
    p("Solo tienes que rellenar y enviar este formulario si quieres desistir del contrato. Usarlo no es obligatorio."),
    p(`A la atención de ${SITE.name}, NIF ${SITE.taxId}, ${address}. Email: ${SITE.email}.`),
    p("Por la presente le comunico que desisto de mi contrato de venta del siguiente bien: ______________________________"),
    p("Número de pedido: ____________________ Pedido el / recibido el: ____________________"),
    p("Nombre del consumidor: ________________________________________"),
    p("Domicilio del consumidor: ________________________________________"),
    p("Firma del consumidor (solo si se presenta en papel): ____________________ Fecha: ____________"),
  ],
};

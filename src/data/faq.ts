/**
 * Preguntas frecuentes. Las usan /faq y el asistente de la web, así que los
 * dos contestan lo mismo. Precios y plazos salen de STORE_CONFIG.
 *
 * Los textos admiten **negrita** y [enlaces](/ruta).
 */
import { STORE_CONFIG, isOnlineCheckoutConfigured, type StoreConfig } from "../lib/commerce/store-config";
import { getAllMotorcycles } from "../lib/catalog/motorcycles";
import { SITE } from "../lib/site";

export interface FaqGroup {
  id: string;
  title: string;
  icon: string;
  items: { q: string; a: string }[];
}

const eur = (n: number) => `${n.toLocaleString("es-ES", { minimumFractionDigits: 2 })} €`;
const where = `${SITE.address.street}, ${SITE.address.postalCode} ${SITE.address.city}`;
const hours = SITE.schedule.map((s) => `${s.days.toLowerCase()}, ${s.hours.toLowerCase()}`).join("; ");

export function faqGroups(cfg: StoreConfig = STORE_CONFIG): FaqGroup[] {
  const { shipping, returns, pickup, cutoff } = cfg;
  const online = isOnlineCheckoutConfigured(cfg);
  return [
    {
      id: "tienda-online", title: "Comprar en la tienda", icon: "cart",
      items: [
        ...(online
          ? [{ q: "¿Cómo puedo pagar?", a: `Con ${cfg.paymentMethods.join(", ")}. El pago lo gestiona Stripe: no vemos ni guardamos los datos de tu tarjeta.` }]
          : [{ q: "¿Cómo hago un pedido?", a: "Añade lo que quieras al carrito y mándanoslo por WhatsApp desde ahí. Te confirmamos el stock, el precio y la forma de pago." }]),
        ...(shipping ? [
          { q: "¿Cuánto cuesta el envío?", a: `${eur(shipping.flatRate)} a toda la ${shipping.zones}${shipping.freeFrom != null ? `, y gratis desde ${shipping.freeFrom} €` : ""}. Recogerlo en la tienda de ${SITE.address.city} es gratis siempre.` },
          { q: "¿Cuándo llega mi pedido?", a: `En ${shipping.deliveryTime}. Si pagas antes de las ${cutoff.monThu} de lunes a jueves, o de las ${cutoff.fri} los viernes, sale esa misma tarde. Antes de pagar ves el día previsto. Más detalles en [Envíos y plazos](/envios).` },
          { q: "¿Enviáis a Canarias, Baleares o Portugal?", a: "De momento no. Escríbenos por WhatsApp y miramos si podemos ayudarte." },
        ] : []),
        ...(cfg.pickupInStore ? [{ q: "¿Puedo recogerlo en la tienda?", a: `Sí, gratis. Está listo en ${pickup.readyBusinessDays * 24} horas laborables, te avisamos por email y te lo guardamos ${pickup.holdDays} días en ${where}.` }] : []),
        { q: "¿Cómo acierto con la talla?", a: "En cada ficha tienes «¿Qué talla uso?»: te mides y te decimos la tuya. También puedes ver la [guía de tallas](/guia-de-tallas) o preguntarnos por WhatsApp." },
        ...(returns ? [
          { q: "¿Y si no me queda bien?", a: `Tienes ${returns.days} días para cambiarlo o devolverlo, sin usar y con las etiquetas.${returns.firstSizeChangeFree ? " El primer cambio de talla es gratis." : ""} Se pide en [Cambios y devoluciones](/mi-pedido/cambios).` },
          { q: "¿Cuánto cuesta devolver algo?", a: `En la tienda, nada. Con nuestra etiqueta son ${eur(returns.labelCost)}, que descontamos del reembolso. Si llegó mal o no era lo que pediste, lo pagamos nosotros.` },
          { q: "¿Puedo anular la compra?", a: `Sí. Tienes ${returns.withdrawalDays} días naturales desde que lo recibes para [desistir del contrato](/desistir), sin dar explicaciones. Es un derecho que te da la ley.` },
        ] : []),
        { q: "¿Dónde veo mi pedido?", a: "En [Mi pedido](/mi-pedido), con tu número de pedido y tu email. No hace falta crear una cuenta." },
        { q: "¿Qué garantía tienen los productos?", a: "3 años desde que lo recibes, por ley. Si aparece un defecto, escríbenos con el número de pedido y una foto. Más en [Garantía](/condiciones-venta#garantia)." },
        { q: "¿Me hacéis factura?", a: "Con cada pedido recibes un tique. Si necesitas factura a nombre de una empresa o de un autónomo, márcalo al comprar." },
      ],
    },
    {
      id: "motos", title: "Motos nuevas", icon: "moto",
      items: [
        { q: "¿Qué marcas vendéis?", a: `Somos concesionario oficial de Rieju y Sherco en ${SITE.address.city}. En el [catálogo](/catalogo) tienes ${getAllMotorcycles().length} modelos: enduro, trial, trail, supermotard, naked, scooter y eléctricas.` },
        { q: "¿Cómo compro una moto?", a: `Mira el catálogo y dinos cuál te gusta desde su ficha, por teléfono o por WhatsApp. La venta se cierra en la tienda, en ${where}.` },
        { q: "¿Puedo ver la moto antes de comprarla?", a: "Sí. [Pide cita](/cita-previa?motivo=prueba) o pregúntanos antes de venir, así te confirmamos si la tenemos en la tienda." },
        { q: "¿Y si no la tenéis?", a: "Te la pedimos al fabricante y te decimos cuánto tarda." },
        { q: "¿Cuánto tarda la matriculación?", a: "Suele tardar entre 5 y 10 días laborables desde que firmas. Nos encargamos de los trámites y tú vienes a recogerla." },
        { q: "¿Vendéis motos de segunda mano?", a: "Vendemos motos nuevas. A veces tenemos unidades de demostración o de cambio: pregúntanos." },
      ],
    },
    {
      id: "taller", title: "Taller", icon: "wrench",
      items: [
        { q: "¿Cómo pido cita?", a: `Desde [Cita previa](/cita-previa): eliges día y hora y te lo confirmamos. También por WhatsApp o en el ${SITE.phoneDisplay}.` },
        { q: "¿Reparáis cualquier marca?", a: "Sí. Somos especialistas en Rieju y Sherco, y aceptamos cualquier marca y modelo." },
        { q: "¿Qué incluye una revisión completa?", a: "Frenos, cadena y piñones, niveles de aceite, líquido de frenos y refrigerante, filtros, neumáticos, luces y un repaso general. Si vemos algo más, te avisamos antes de tocarlo." },
        { q: "¿Hacéis diagnóstico electrónico?", a: "Sí, de varias marcas. Leemos los errores de la centralita y te explicamos qué le pasa. Viene bien cuando se enciende un testigo o la moto no rinde." },
        { q: "¿Cuánto cuesta una revisión?", a: "Depende de la moto y de lo que haga falta. Dinos modelo y kilómetros y te damos un presupuesto sin compromiso." },
        { q: "¿Montáis lo que compro en la tienda?", a: "Sí: neumáticos, intercomunicadores, protecciones y recambio. Pide cita y te decimos el precio del montaje antes de empezar." },
      ],
    },
    {
      id: "tienda", title: "Dónde estamos", icon: "store",
      items: [
        { q: "¿Dónde está la tienda?", a: `En ${where}. Tienes cómo llegar en [Contacto](/contacto).` },
        { q: "¿Qué horario tenéis?", a: `${hours[0].toUpperCase()}${hours.slice(1)}. Los festivos de ${SITE.address.city} también cerramos.` },
        { q: "¿Cómo os contacto?", a: `Por teléfono en el ${SITE.phoneDisplay}, por WhatsApp desde el botón de ayuda, o en ${SITE.email}.` },
      ],
    },
  ];
}

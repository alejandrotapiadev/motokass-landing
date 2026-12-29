/** Emails que el cliente ha pedido: su carrito, un recordatorio y la próxima revisión. */
import { formatPrice } from "../catalog/types";
import type { NewLine } from "../commerce/cart";
import { longDay } from "../commerce/delivery";
import { productLines } from "../commerce/order-emails";
import { esc } from "../sanitize";
import { box, button, h1, layout, link, para, strong, type EmailContent } from "./layout";

const lines = (items: NewLine[], siteUrl: string) =>
  productLines(items.map((l) => ({
    name: l.name, detail: [l.brand, l.color, l.size && `talla ${l.size}`, (l.quantity ?? 1) > 1 && `${l.quantity} unidades`].filter(Boolean).join(" · "), image: l.image, price: formatPrice(l.unitPrice * (l.quantity ?? 1)),
  })), siteUrl);

export function savedCart(items: NewLine[], url: string, siteUrl: string): EmailContent {
  return {
    subject: "Tu carrito de MOTOKASS",
    html: layout({
      preview: "Ábrelo desde cualquier dispositivo durante 30 días.",
      body: h1("Tu carrito") + para("Aquí tienes lo que habías elegido. No está reservado: al abrirlo verás el precio y las tallas que quedan en ese momento.")
        + lines(items, siteUrl) + button(url, "Abrir mi carrito") + para("El enlace vale 30 días.", true),
    }),
  };
}

export function cartReminder(items: NewLine[], url: string, siteUrl: string, unsubscribeUrl: string): EmailContent {
  return {
    subject: "Tu carrito sigue aquí",
    unsubscribeUrl,
    html: layout({
      preview: "Nos pediste que te lo recordáramos.",
      unsubscribeUrl,
      body: h1("Tu carrito sigue aquí") + para("Nos pediste que te lo recordáramos. Lo hacemos solo esta vez.") + lines(items, siteUrl) + button(url, "Abrir mi carrito")
        + para("¿Dudas con la talla? Contesta a este email y te ayudamos.", true),
    }),
  };
}

export interface ServiceDue {
  nombre: string;
  vehiculo: string;
  /** Última visita, AAAA-MM-DD. */
  fecha: string;
}

export function serviceReminder({ nombre, vehiculo, fecha }: ServiceDue, siteUrl: string, unsubscribeUrl: string): EmailContent {
  return {
    subject: `Toca revisar tu ${vehiculo}`,
    unsubscribeUrl,
    html: layout({
      preview: "Pide cita en el taller cuando te venga bien.",
      unsubscribeUrl,
      body: h1("Toca revisión") + para(`Hola, ${strong(nombre.trim().split(/\s+/)[0])}. Nos pediste que te avisáramos cuando le tocara la próxima revisión.`)
        + box("Tu moto", vehiculo, [esc(`Última visita: ${longDay(fecha)} de ${fecha.slice(0, 4)}`)])
        + button(`${siteUrl}/cita-previa?motivo=revision&moto=${encodeURIComponent(vehiculo)}`, "Pedir cita")
        + para(`¿Se la haces tú? Mira los ${link(`${siteUrl}/recambios`, "kits de mantenimiento para tu moto")}.`, true),
    }),
  };
}


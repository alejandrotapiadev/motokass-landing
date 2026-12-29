/** Emails de los formularios: consultas, citas de taller y suscripción. */
import { appointmentWhen, SERVICES, type AppointmentInput } from "../appointments";
import { CONTACT_TOPICS, type ContactInput } from "../forms";
import { esc } from "../sanitize";
import { SITE } from "../site";
import { box, button, dataTable, h1, layout, link, para, strong, type EmailContent } from "./layout";

const mailto = (email: string) => link(`mailto:${email}`, email);
const tel = (phone: string) => link(`tel:${phone.replace(/[^\d+]/g, "")}`, phone);
const quote = (text: string) => `<div style="border-left:3px solid #1F3F7A;padding:2px 0 2px 16px;margin:0 0 20px;line-height:1.6;white-space:pre-wrap;">${esc(text)}</div>`;

/* ─────────────── Contacto ─────────────── */

export function contactEmail(c: ContactInput): EmailContent {
  const about = c.moto ? `Me interesa la ${c.moto}` : CONTACT_TOPICS[c.topic];
  return {
    subject: `Web · ${about} · ${c.name}`,
    replyTo: c.email,
    html: layout({
      internal: true,
      preview: c.message ?? about,
      body: h1("Consulta desde la web") + dataTable([
        ["Nombre", esc(c.name)], ["Email", mailto(c.email)], ...(c.phone ? [["Teléfono", tel(c.phone)] as [string, string]] : []), ["Sobre", esc(about)],
      ]) + (c.message ? quote(c.message) : "") + para("Contesta a este email y le llega directamente.", true),
    }),
  };
}

/* ─────────────── Citas ─────────────── */

type Booking = Omit<AppointmentInput, "motivo" | "avisar"> & { motivo: string };
const service = (motivo: string) => SERVICES[motivo as keyof typeof SERVICES]?.label ?? motivo;
const summary = (a: Booking, label: string) => box(label, appointmentWhen(a), [esc(`${service(a.motivo)} · ${a.vehiculo}`)]);
const change = para(`¿Necesitas cambiarla? Contesta a este email o llama al ${tel(SITE.phoneDisplay)}.`, true);
const firstName = (name: string) => name.trim().split(/\s+/)[0];

/** Al pedirla. La cita no es firme hasta que la tienda la confirma en el panel. */
export function appointmentReceived(a: Booking): EmailContent {
  return {
    subject: "Hemos recibido tu petición de cita",
    html: layout({
      preview: "Te confirmamos el día y la hora en horario de tienda.",
      body: h1("Cita pedida") + para(`Hola, ${strong(firstName(a.nombre))}. Miramos la agenda y te confirmamos por email o por teléfono, en horario de tienda.`) + summary(a, "Has pedido") + change,
    }),
  };
}

export function appointmentConfirmed(a: Booking): EmailContent {
  return {
    subject: `Cita confirmada: ${appointmentWhen(a)}`,
    html: layout({
      preview: `Te esperamos en ${SITE.address.street}, ${SITE.address.city}.`,
      body: h1("Cita confirmada") + para(`Hola, ${strong(firstName(a.nombre))}. Te esperamos en ${strong(`${SITE.address.street}, ${SITE.address.city}`)}.`) + summary(a, "Tu cita") + change,
    }),
  };
}

/** `saved` false: la base de datos ha fallado y este email es la única copia. */
export function appointmentForStore(a: Booking, saved: boolean, siteUrl: string): EmailContent {
  return {
    subject: `Cita por confirmar: ${appointmentWhen(a)} · ${a.nombre}`,
    replyTo: a.email,
    html: layout({
      internal: true,
      preview: `${service(a.motivo)} · ${a.vehiculo}`,
      body: h1("Cita por confirmar") + dataTable([
        ["Cuándo", esc(appointmentWhen(a))], ["Servicio", esc(service(a.motivo))], ["Moto", esc(a.vehiculo)], ["Cliente", esc(a.nombre)],
        ["Email", mailto(a.email)], ...(a.telefono ? [["Teléfono", tel(a.telefono)] as [string, string]] : []),
      ]) + (a.resumen ? quote(a.resumen) : "") + (saved
        ? button(`${siteUrl}/admin/citas?ver=pendientes`, "Confirmar la cita")
        : para(strong("No se ha podido guardar en el panel. Apúntala a mano y contesta al cliente."))),
    }),
  };
}

/* ─────────────── Novedades ─────────────── */

export function confirmSubscription(url: string): EmailContent {
  return {
    subject: "Confirma tu suscripción a MOTOKASS",
    html: layout({
      preview: "Un clic y te avisamos de novedades y ofertas.",
      body: h1("Un clic más") + para("Has pedido recibir las novedades y ofertas de MOTOKASS. Confírmalo aquí:") + button(url, "Confirmar la suscripción")
        + para("Si no has sido tú, no hagas nada: sin confirmar no te escribimos.", true),
    }),
  };
}

export function launchEmail(siteUrl: string, unsubscribeUrl: string): EmailContent {
  return {
    subject: "Ya hemos abierto la nueva web de MOTOKASS",
    unsubscribeUrl,
    html: layout({
      preview: "Motos Rieju y Sherco, equipamiento y taller en Ávila.",
      unsubscribeUrl,
      body: h1("La web ya está abierta") + para("Te apuntaste para que te avisáramos. Ya puedes ver las motos Rieju y Sherco y el equipamiento, y pedir cita en el taller.")
        + button(siteUrl, "Entrar en la web"),
    }),
  };
}

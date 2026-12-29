export const prerender = false;
import { refreshMotorcycles } from "@/lib/catalog/motorcycle-listings";
import { reservationSchema, startReservation } from "@/lib/commerce/moto-reservations";
import { getReservationDeps, getSiteUrl, isReservationReady } from "@/lib/commerce/server";
import { formRoute, MINUTE } from "@/lib/forms";
import { json } from "@/lib/http";
import { SITE } from "@/lib/site";

/** Aparta la moto y devuelve la dirección de Stripe para pagar la señal. */
export const POST = formRoute({
  name: "reserva", max: 5, windowMs: 10 * MINUTE, schema: reservationSchema,
  handle: async (data, request) => {
    if (!isReservationReady()) return json({ error: `Las reservas por la web no están abiertas. Llámanos al ${SITE.phoneDisplay}.` }, 503);
    await refreshMotorcycles(true);
    const r = await startReservation(data, await getReservationDeps(getSiteUrl(request)));
    await refreshMotorcycles(true); // la unidad queda apartada: que la ficha lo diga ya
    return r.ok ? json(r.data) : json({ error: r.error }, r.status);
  },
});

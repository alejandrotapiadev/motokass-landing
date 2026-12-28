import { useEffect, useState } from "react";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/react";

function haAceptado(): boolean {
  try {
    return localStorage.getItem("cookie_consent") === "accepted";
  } catch {
    return false;
  }
}

/** Si retira el permiso sin recargar, los scripts ya cargados dejan de enviar. */
const soloConPermiso = <T,>(evento: T): T | null => (haAceptado() ? evento : null);

/**
 * Medición de Vercel, solo después de aceptar las cookies analíticas.
 *
 * El permiso se comprueba aquí y no con un `beforeSend` en MainLayout porque
 * Astro no puede pasar funciones a una isla: el filtro llegaba como `null` y se
 * medía a todos los visitantes.
 */
export default function ConsentedAnalytics() {
  const [aceptado, setAceptado] = useState(haAceptado);

  useEffect(() => {
    const actualizar = () => setAceptado(haAceptado());
    actualizar();
    window.addEventListener("cookie-consent-change", actualizar);
    return () => window.removeEventListener("cookie-consent-change", actualizar);
  }, []);

  if (!aceptado) return null;

  return (
    <>
      <Analytics beforeSend={soloConPermiso} />
      <SpeedInsights beforeSend={soloConPermiso} />
    </>
  );
}

/** ¿Se puede cobrar online? Aparte de server.ts para no cargar Stripe en todas las páginas. */
import { STORE_CONFIG, isOnlineCheckoutConfigured } from "./store-config";

const env = import.meta.env;

/**
 * Por qué no se puede cobrar en este entorno, o null si se puede. Evita dos
 * accidentes: regalar pedidos en la web publicada con tarjetas de prueba, y que
 * una vista previa cobre de verdad o gaste stock y números de factura reales.
 */
export function paymentBlock({ STRIPE_SECRET_KEY: key, VERCEL_ENV: where, TEST_DATABASE: testDb, PROD: deployed }: Record<string, unknown> = env): string | null {
  // Vercel solo da VERCEL_ENV si se le pide. Sin ella no se sabe dónde estamos: mejor no cobrar
  if (deployed && !where) return "Marca «Enable access to System Environment Variables» en Vercel (Settings → Environment Variables) y vuelve a desplegar.";
  const live = /^(sk|rk)_live_/.test(String(key ?? ""));
  if (where === "production") return live ? null : "La clave de Stripe es de pruebas: la web publicada necesita la real.";
  if (live) return "La clave real de Stripe solo puede estar en Production.";
  // Astro convierte "true" en booleano al inyectar la variable: comparar como texto
  if (where === "preview" && String(testDb) !== "true") return "Esta vista previa usa la base de datos real. Conéctala a la de pruebas y pon TEST_DATABASE=true.";
  return null;
}

/** El pago online funciona solo con configuración comercial + claves + BD, y en el entorno que toca. */
export function isOnlineCheckoutReady(): boolean {
  return (
    isOnlineCheckoutConfigured(STORE_CONFIG) &&
    Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) &&
    !paymentBlock()
  );
}

/** Reserva de motos con señal: además de poder cobrar, tiene que estar activada. */
export const isReservationReady = (): boolean => STORE_CONFIG.motorcycleReservation.enabled && isOnlineCheckoutReady();

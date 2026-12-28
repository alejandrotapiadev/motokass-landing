/** ¿Se puede cobrar online? Aparte de server.ts para no cargar Stripe en todas las páginas. */
import { STORE_CONFIG, isOnlineCheckoutConfigured } from "./store-config";

const env = import.meta.env;

/** El pago online funciona solo con configuración comercial + claves + BD. */
export function isOnlineCheckoutReady(): boolean {
  return (
    isOnlineCheckoutConfigured(STORE_CONFIG) &&
    Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY)
  );
}

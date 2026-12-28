/**
 * Google Analytics 4 con consentimiento previo (modo básico).
 *
 * - Solo se activa si existe la variable PUBLIC_GA4_ID (p.ej. G-XXXXXXX).
 * - gtag.js NO se descarga hasta que el visitante acepta las cookies
 *   analíticas en el banner (cookie_consent = "accepted"). Sin aceptación no
 *   se envía nada a Google.
 * - Si después las rechaza, se desactiva GA y se borran sus cookies _ga*.
 * - Los eventos de lib/analytics.ts llegan a GA4 mediante un adapter; los
 *   que tienen equivalente en el comercio electrónico de GA4 se renombran.
 */
import { registerAnalyticsAdapter, type AnalyticsEvent, type AnalyticsParams } from "./analytics";

type Gtag = (...args: unknown[]) => void;
type GaWindow = Window & { dataLayer?: unknown[]; gtag?: Gtag } & Record<string, unknown>;

/** Nombres de eventos recomendados por GA4 para comercio electrónico. */
const GA4_NAMES: Partial<Record<AnalyticsEvent, string>> = {
  view_product: "view_item",
  checkout_started: "begin_checkout",
  payment_started: "add_payment_info",
};

export function toGa4Event(event: AnalyticsEvent, params: AnalyticsParams): [string, AnalyticsParams] {
  const out: AnalyticsParams = { ...params };
  if (out.value != null && out.currency == null) out.currency = "EUR";
  return [GA4_NAMES[event] ?? event, out];
}

export function isValidMeasurementId(id: string | undefined | null): id is string {
  return typeof id === "string" && /^G-[A-Z0-9]{4,}$/.test(id);
}

function consentAccepted(): boolean {
  try {
    return localStorage.getItem("cookie_consent") === "accepted";
  } catch {
    return false;
  }
}

/** Id anónimo de GA («cliente|sesión») para que el servidor pueda medir la compra. Solo con permiso. */
export function readGaClientId(): string | null {
  if (typeof document === "undefined" || !consentAccepted()) return null;
  const client = document.cookie.match(/(?:^|;\s*)_ga=GA\d+\.\d+\.(\d+\.\d+)/)?.[1];
  const session = document.cookie.match(/(?:^|;\s*)_ga_[A-Z0-9]+=GS\d+\.\d+\.s?(\d+)/)?.[1];
  return client ? `${client}${session ? `|${session}` : ""}` : null;
}

function deleteGaCookies(): void {
  const host = location.hostname.replace(/^www\./, "");
  for (const c of document.cookie.split(";")) {
    const name = c.split("=")[0]?.trim();
    if (!name || !name.startsWith("_ga")) continue;
    for (const domain of ["", `; domain=${host}`, `; domain=.${host}`]) {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domain}`;
    }
  }
}

let unregister: (() => void) | null = null;

function load(id: string): void {
  const w = window as unknown as GaWindow;
  w[`ga-disable-${id}`] = false;
  if (!w.__mkGa4Loaded) {
    w.__mkGa4Loaded = true;
    w.dataLayer = w.dataLayer || [];
    // gtag debe empujar el objeto `arguments`, no un array.
    w.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      w.dataLayer!.push(arguments);
    };
    w.gtag("consent", "default", {
      analytics_storage: "granted",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
    w.gtag("js", new Date());
    w.gtag("config", id, { anonymize_ip: true });
    const s = document.createElement("script");
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
    document.head.appendChild(s);
  }
  unregister ??= registerAnalyticsAdapter((event, params) => {
    const [name, p] = toGa4Event(event, params);
    w.gtag?.("event", name, p);
  });
}

function disable(id: string): void {
  const w = window as unknown as GaWindow;
  w[`ga-disable-${id}`] = true;
  w.gtag?.("consent", "update", { analytics_storage: "denied" });
  unregister?.();
  unregister = null;
  deleteGaCookies();
}

export function initGa4(measurementId: string | undefined): void {
  if (typeof window === "undefined" || !isValidMeasurementId(measurementId)) return;
  if (consentAccepted()) load(measurementId);
  window.addEventListener("cookie-consent-change", (e) => {
    const value = (e as CustomEvent<string>).detail;
    if (value === "accepted") load(measurementId);
    else disable(measurementId);
  });
}

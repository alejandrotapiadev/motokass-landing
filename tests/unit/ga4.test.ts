import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type W = Window & { dataLayer?: unknown[]; gtag?: (...a: unknown[]) => void } & Record<string, unknown>;
const w = () => window as unknown as W;
const gaScripts = () => document.querySelectorAll('script[src*="googletagmanager.com/gtag/js"]');

async function freshModules() {
  vi.resetModules();
  const ga4 = await import('@/lib/ga4');
  const analytics = await import('@/lib/analytics');
  return { ...ga4, ...analytics };
}

beforeEach(() => {
  localStorage.clear();
  delete w().dataLayer;
  delete w().gtag;
  delete w().__mkGa4Loaded;
  document.head.querySelectorAll('script').forEach((s) => s.remove());
});

afterEach(() => vi.restoreAllMocks());

describe('GA4', () => {
  it('renombra eventos al estándar de GA4 y añade la moneda', async () => {
    const { toGa4Event } = await freshModules();
    expect(toGa4Event('view_product', { value: 10 })).toEqual(['view_item', { value: 10, currency: 'EUR' }]);
    expect(toGa4Event('add_to_cart', { value: 5, currency: 'EUR' })[0]).toBe('add_to_cart');
    expect(toGa4Event('click_whatsapp', { location: 'header' })).toEqual(['click_whatsapp', { location: 'header' }]);
  });

  it('valida el ID de medición', async () => {
    const { isValidMeasurementId } = await freshModules();
    expect(isValidMeasurementId('G-ABC1234')).toBe(true);
    expect(isValidMeasurementId('UA-123')).toBe(false);
    expect(isValidMeasurementId(undefined)).toBe(false);
  });

  it('sin consentimiento no carga gtag.js ni envía eventos', async () => {
    const { initGa4, track } = await freshModules();
    initGa4('G-TEST1234');
    track('add_to_cart', { value: 10 });
    expect(gaScripts()).toHaveLength(0);
    expect(w().gtag).toBeUndefined();
  });

  it('sin ID configurado no hace nada aunque haya consentimiento', async () => {
    localStorage.setItem('cookie_consent', 'accepted');
    const { initGa4 } = await freshModules();
    initGa4(undefined);
    expect(gaScripts()).toHaveLength(0);
  });

  it('al aceptar carga gtag.js y reenvía los eventos; al rechazar deja de enviarlos', async () => {
    const { initGa4, track } = await freshModules();
    initGa4('G-TEST1234');

    localStorage.setItem('cookie_consent', 'accepted');
    window.dispatchEvent(new CustomEvent('cookie-consent-change', { detail: 'accepted' }));
    expect(gaScripts()).toHaveLength(1);

    const calls = () => (w().dataLayer ?? []).map((a) => Array.from(a as ArrayLike<unknown>));
    track('view_product', { item_id: 'casco-x', value: 99 });
    expect(calls()).toContainEqual(['event', 'view_item', { item_id: 'casco-x', value: 99, currency: 'EUR' }]);
    // No se duplica como objeto plano en dataLayer
    expect((w().dataLayer ?? []).some((e) => !(e && typeof e === 'object' && 'length' in (e as object)))).toBe(false);

    localStorage.setItem('cookie_consent', 'rejected');
    window.dispatchEvent(new CustomEvent('cookie-consent-change', { detail: 'rejected' }));
    expect(w()['ga-disable-G-TEST1234']).toBe(true);
    const before = calls().length;
    track('add_to_cart', { value: 1 });
    expect(calls().length).toBe(before);
  });

  it('el id para medir en el servidor lleva la sesión y solo existe con permiso', async () => {
    const { readGaClientId } = await freshModules();
    document.cookie = '_ga=GA1.1.111.222';
    expect(readGaClientId()).toBeNull();
    localStorage.setItem('cookie_consent', 'accepted');
    expect(readGaClientId()).toBe('111.222');
    document.cookie = '_ga_ABC1234=GS2.1.s1767000000$o1$g1$t1767000100$j60$l0$h0';
    expect(readGaClientId()).toBe('111.222|1767000000');
    for (const c of ['_ga', '_ga_ABC1234']) document.cookie = `${c}=; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  });
});

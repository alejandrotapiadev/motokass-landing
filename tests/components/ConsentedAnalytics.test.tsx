import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';

type Filtro = (evento: object) => object | null;
const filtros: Record<string, Filtro> = {};

vi.mock('@vercel/analytics/react', () => ({
  Analytics: ({ beforeSend }: { beforeSend: Filtro }) => {
    filtros.visitas = beforeSend;
    return <i data-testid="visitas" />;
  },
}));
vi.mock('@vercel/speed-insights/react', () => ({
  SpeedInsights: ({ beforeSend }: { beforeSend: Filtro }) => {
    filtros.velocidad = beforeSend;
    return <i data-testid="velocidad" />;
  },
}));

import ConsentedAnalytics from '@/components/ConsentedAnalytics';

// Lo mismo que hace CookieBanner.astro al pulsar un botón
function responder(valor: 'accepted' | 'rejected') {
  act(() => {
    localStorage.setItem('cookie_consent', valor);
    window.dispatchEvent(new CustomEvent('cookie-consent-change', { detail: valor }));
  });
}
const cargados = () => screen.queryAllByTestId(/visitas|velocidad/).length;

describe('ConsentedAnalytics', () => {
  beforeEach(() => localStorage.clear());

  it('no carga nada mientras el visitante no responde', () => {
    render(<ConsentedAnalytics />);
    expect(cargados()).toBe(0);
  });

  it('no carga nada si elige solo las necesarias', () => {
    render(<ConsentedAnalytics />);
    responder('rejected');
    expect(cargados()).toBe(0);
  });

  it('carga la medición al aceptar, sin recargar la página', () => {
    render(<ConsentedAnalytics />);
    responder('accepted');
    expect(cargados()).toBe(2);
  });

  it('la carga desde el principio si ya había aceptado', () => {
    localStorage.setItem('cookie_consent', 'accepted');
    render(<ConsentedAnalytics />);
    expect(cargados()).toBe(2);
  });

  it('deja de enviar si después retira el permiso', () => {
    render(<ConsentedAnalytics />);
    responder('accepted');
    const evento = { type: 'pageview' };
    expect(filtros.visitas(evento)).toBe(evento);
    responder('rejected');
    expect(cargados()).toBe(0);
    expect(filtros.visitas(evento)).toBeNull();
    expect(filtros.velocidad(evento)).toBeNull();
  });
});

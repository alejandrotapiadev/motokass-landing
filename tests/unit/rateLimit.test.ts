import { describe, it, expect, vi, afterEach } from 'vitest';
import { isRateLimited, resetRateLimit } from '@/lib/rateLimit';

const LIMITE = { max: 5, windowMs: 15 * 60 * 1000 };
const agotar = (clave: string) => {
  for (let i = 0; i < LIMITE.max; i++) expect(isRateLimited(clave, LIMITE)).toBe(false);
};

describe('isRateLimited', () => {
  afterEach(() => vi.useRealTimers());

  it('bloquea a partir del sexto intento', () => {
    agotar('admin-login:1.1.1.1');
    expect(isRateLimited('admin-login:1.1.1.1', LIMITE)).toBe(true);
  });

  it('no mezcla direcciones ni formularios', () => {
    agotar('admin-login:2.2.2.2');
    expect(isRateLimited('admin-login:3.3.3.3', LIMITE)).toBe(false);
    expect(isRateLimited('contacto:2.2.2.2', LIMITE)).toBe(false);
  });

  it('vuelve a dejar pasar cuando acaba la espera', () => {
    vi.useFakeTimers();
    agotar('admin-login:4.4.4.4');
    expect(isRateLimited('admin-login:4.4.4.4', LIMITE)).toBe(true);
    vi.advanceTimersByTime(LIMITE.windowMs + 1);
    expect(isRateLimited('admin-login:4.4.4.4', LIMITE)).toBe(false);
  });

  it('un acceso correcto borra los intentos fallidos', () => {
    agotar('admin-login:5.5.5.5');
    resetRateLimit('admin-login:5.5.5.5');
    expect(isRateLimited('admin-login:5.5.5.5', LIMITE)).toBe(false);
  });
});

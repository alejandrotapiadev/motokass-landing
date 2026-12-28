import { describe, it, expect } from 'vitest';
import { legacyRedirect } from '@/lib/redirects';

const go = (path: string) => legacyRedirect(new URL(path, 'https://www.motokass.com'));

describe('direcciones antiguas', () => {
  it('las rutas con mayúsculas van a la nueva y conservan los parámetros', () => {
    expect(go('/CitaPrevia?motivo=prueba&moto=MR%20300')).toBe('/cita-previa?motivo=prueba&moto=MR%20300');
    expect(go('/Ofertas')).toBe('/ofertas');
    expect(go('/Ofertas/')).toBe('/ofertas');
  });

  it('las páginas de ayuda antiguas van a las nuevas', () => {
    expect(go('/ayuda/envios')).toBe('/envios');
    expect(go('/ayuda/devoluciones')).toBe('/envios#devoluciones');
    expect(go('/ayuda/tallas')).toBe('/guia-de-tallas');
  });

  it('no toca las rutas actuales ni crea bucles', () => {
    for (const p of ['/', '/ofertas', '/cita-previa', '/envios', '/catalogo/rieju-mr-pro-300', '/equipamiento/cascos', '/api/search']) {
      expect(go(p), p).toBeNull();
    }
  });
});

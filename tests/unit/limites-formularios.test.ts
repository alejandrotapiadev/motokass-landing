import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { APIContext, APIRoute } from 'astro';

vi.mock('@/lib/supabase', () => ({ default: {} }));
vi.mock('@/lib/resend', () => ({ default: {} }));
vi.mock('@/lib/catalog/search-index', () => ({ getSearchDocs: async () => [] }));

import { POST as chat } from '@/pages/api/chat';
import { POST as contacto } from '@/pages/api/contacto';
import { POST as cita } from '@/pages/api/agendar-cita';
import { POST as suscripcion } from '@/pages/api/subscribe';

// Un cuerpo vacío pasa por el límite y se rechaza antes de enviar o guardar nada.
async function llamar(ruta: APIRoute, ip: string, veces = 1): Promise<number[]> {
  const estados: number[] = [];
  for (let i = 0; i < veces; i++) {
    const headers = new Map([['x-forwarded-for', ip], ['origin', 'http://localhost']]);
    const request = { url: 'http://localhost/api', headers: { get: (k: string) => headers.get(k) ?? null }, text: async () => '{}', json: async () => ({}) };
    estados.push(((await ruta({ request } as unknown as APIContext)) as Response).status);
  }
  return estados;
}

describe('límite de peticiones de los formularios', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('usar el chat no gasta los intentos de los demás formularios', async () => {
    await llamar(chat, '10.0.0.1', 12);
    expect(await llamar(contacto, '10.0.0.1')).toEqual([400]);
    expect(await llamar(cita, '10.0.0.1')).toEqual([400]);
    expect(await llamar(suscripcion, '10.0.0.1')).toEqual([400]);
  });

  it.each([
    ['chat', chat, 12, '10.0.1.1'],
    ['contacto', contacto, 6, '10.0.1.2'],
    ['cita', cita, 5, '10.0.1.3'],
    ['suscripción', suscripcion, 3, '10.0.1.4'],
  ] as const)('%s conserva su propio límite', async (_nombre, ruta, max, ip) => {
    expect(await llamar(ruta, ip, max)).not.toContain(429);
    expect(await llamar(ruta, ip)).toEqual([429]);
  });
});

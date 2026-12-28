import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { APIContext } from 'astro';

const { eq, send } = vi.hoisted(() => ({ eq: vi.fn(), send: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ default: { from: () => ({ select: () => ({ eq }) }) } }));
vi.mock('@/lib/resend', () => ({ default: { emails: { send } } }));

import { POST } from '@/pages/api/send-launch-emails';

const llamar = (authorization?: string) =>
  POST({
    request: new Request('http://localhost/api/send-launch-emails', {
      method: 'POST',
      headers: authorization ? { authorization } : {},
    }),
  } as unknown as APIContext) as Promise<Response>;

describe('POST /api/send-launch-emails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CRON_SECRET', 'clave-de-prueba');
    eq.mockResolvedValue({ data: [], error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([undefined, 'Bearer otra-clave', 'clave-de-prueba'])('rechaza %s sin leer suscriptores', async (cabecera) => {
    expect((await llamar(cabecera)).status).toBe(401);
    expect(eq).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('queda cerrado si falta CRON_SECRET en el servidor', async () => {
    vi.stubEnv('CRON_SECRET', '');
    expect((await llamar('Bearer ')).status).toBe(401);
    expect((await llamar('Bearer undefined')).status).toBe(401);
    expect(eq).not.toHaveBeenCalled();
  });

  it('funciona con la clave correcta', async () => {
    expect((await llamar('Bearer clave-de-prueba')).status).toBe(200);
    expect(eq).toHaveBeenCalledWith('notified', false);
  });
});

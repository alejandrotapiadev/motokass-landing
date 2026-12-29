// @vitest-environment node
import { existsSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { NodeApp } from 'astro/app/node';
import { describe, it, expect } from 'vitest';
import config from '../../astro.config.mjs';
import { isSameOrigin } from '@/lib/origin';
import { SITE } from '@/lib/site';

/** La petición tal y como la recibe la función en Vercel: por dentro va sin cifrar y el dominio llega en las cabeceras. */
const onVercel = (host: string, origin: string) =>
  NodeApp.createRequest(
    {
      method: 'POST',
      url: '/api/contacto',
      headers: { host, 'x-forwarded-host': host, 'x-forwarded-proto': 'https', origin },
      socket: {},
    } as unknown as IncomingMessage,
    { skipBody: true, allowedDomains: config.security?.allowedDomains },
  );

const PREVIEW = 'motokass-landing-git-develop-ejemplo.vercel.app';

describe('lo que en Vercel funciona distinto que en local', () => {
  it.each([new URL(SITE.url).host, 'motokass.com', 'develop.motokass.com', PREVIEW])('%s acepta sus propios envíos', (host) => {
    const request = onVercel(host, `https://${host}`);
    expect(new URL(request.url).origin).toBe(`https://${host}`);
    expect(isSameOrigin(request)).toBe(true);
  });

  it('rechaza los envíos que salen de otra web', () => {
    const host = new URL(SITE.url).host;
    for (const origin of ['https://otra-web.example', `https://${PREVIEW}`, `http://${host}`, 'https://www.motokass.com.otra-web.example', 'null']) {
      expect(isSameOrigin(onVercel(host, origin)), origin).toBe(false);
    }
  });

  it('no se fía de un dominio que no es de la tienda', () => {
    expect(isSameOrigin(onVercel('otra-web.example', 'https://otra-web.example'))).toBe(false);
  });

  it('hay una página comodín: sin ella, las direcciones antiguas responden 404 en vez de redirigir', () => {
    expect(existsSync('src/pages/[...ruta].astro')).toBe(true);
  });
});

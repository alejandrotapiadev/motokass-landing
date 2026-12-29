// @ts-check
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import vercel from '@astrojs/vercel';

export default defineConfig({
  site: "https://www.motokass.com",
  output: "server",
  // Imágenes de astro:assets servidas por la optimización de imágenes de Vercel
  // (/_vercel/image). El endpoint propio de Astro (/_image) descarga el original
  // por HTTP desde el despliegue y en las previews protegidas recibe una
  // redirección al login, así que respondía 404 (logo y portadas rotos).
  // `sizes` incluye anchos pequeños para que el logo y las miniaturas no se
  // sirvan a 640 px, el mínimo por defecto.
  adapter: vercel({
    imageService: true,
    imagesConfig: {
      sizes: [64, 96, 128, 256, 320, 384, 480, 640, 750, 828, 1080, 1200, 1920, 2048],
      domains: [],
    },
  }),
  integrations: [react()],
  security: {
    checkOrigin: false,
    // Sin esta lista, Astro no se fía del dominio de la petición: en Vercel cree
    // que la web está en http://localhost y lib/origin.ts rechaza los envíos de
    // la propia web (formularios, carrito y panel). Si la web estrena dominio,
    // hay que añadirlo aquí.
    allowedDomains: [
      { protocol: "https", hostname: "motokass.com" },
      { protocol: "https", hostname: "**.motokass.com" },
      { protocol: "https", hostname: "*.vercel.app" },
    ],
  },
  vite: {
    optimizeDeps: {
      include: ["@ai-sdk/react"],
    },
  },
});

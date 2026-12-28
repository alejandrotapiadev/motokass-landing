import { defineMiddleware } from "astro:middleware";
import { BLOG_ENABLED, COMPARE_ENABLED } from "./lib/site";
import { legacyRedirect } from "./lib/redirects";

/**
 * 1. Direcciones antiguas → 301 a la nueva (ver lib/redirects.ts).
 * 2. Secciones ocultas (BLOG_ENABLED y COMPARE_ENABLED en lib/site.ts): sus
 *    rutas responden con la página 404.
 * 3. El panel y las páginas con datos de un pedido no se guardan en cachés ni
 *    se indexan.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const target = legacyRedirect(context.url);
  if (target) return context.redirect(target, 301);

  const path = context.url.pathname.toLowerCase().replace(/\/$/, "");
  const blogHidden = !BLOG_ENABLED && (path === "/blog" || path.startsWith("/blog/"));
  const compareHidden = !COMPARE_ENABLED && path === "/comparar";
  if (blogHidden || compareHidden) {
    return context.rewrite(new Request(new URL("/404", context.url)));
  }

  const response = await next();
  if (/^\/(admin|mi-pedido|desistir|checkout)(\/|$)/.test(path)) {
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
});

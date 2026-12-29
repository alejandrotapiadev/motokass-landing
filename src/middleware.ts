import { defineMiddleware } from "astro:middleware";
import { isAdmin } from "./lib/adminSession";
import { isSameOrigin } from "./lib/origin";
import { BLOG_ENABLED, COMPARE_ENABLED } from "./lib/site";
import { legacyRedirect } from "./lib/redirects";

/** «/%61dmin//pedidos/» → «/admin/pedidos», para comparar rutas sin sorpresas. */
function cleanPath(pathname: string): string {
  let path = pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Codificación rota: se compara tal cual
  }
  return path.toLowerCase().replace(/\/{2,}/g, "/").replace(/\/$/, "");
}

/**
 * 1. Direcciones antiguas → 301 a la nueva (ver lib/redirects.ts).
 * 2. Secciones ocultas (BLOG_ENABLED y COMPARE_ENABLED en lib/site.ts): sus
 *    rutas responden con la página 404.
 * 3. Panel: sin sesión solo se ve la entrada, y nada se modifica desde otra
 *    web. Cada página lo vuelve a comprobar por su cuenta (lo vigila un test).
 * 4. El panel y las páginas con datos de un pedido no se guardan en cachés ni
 *    se indexan.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const target = legacyRedirect(context.url);
  if (target) return context.redirect(target, 301);

  const path = cleanPath(context.url.pathname);
  const blogHidden = !BLOG_ENABLED && (path === "/blog" || path.startsWith("/blog/"));
  const compareHidden = !COMPARE_ENABLED && path === "/comparar";
  if (blogHidden || compareHidden) {
    return context.rewrite(new Request(new URL("/404", context.url)));
  }

  if (path === "/admin" || path.startsWith("/admin/")) {
    const { request, cookies, url } = context;
    if (!["GET", "HEAD"].includes(request.method) && !isSameOrigin(request)) return new Response("Origen no permitido.", { status: 403 });
    if (path !== "/admin" && path !== "/admin/logout" && !isAdmin(cookies)) {
      return path.startsWith("/admin/api/")
        ? new Response(JSON.stringify({ error: "La sesión ha caducado. Vuelve a entrar en el panel." }), { status: 401, headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" } })
        : context.redirect(`/admin?ir=${encodeURIComponent(url.pathname + url.search)}`, 303);
    }
  }

  const response = await next();
  if (/^\/(admin|mi-pedido|desistir|checkout)(\/|$)/.test(path)) {
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
});

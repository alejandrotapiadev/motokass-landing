/** POST { action: save|publish|hide|delete, form } → { message, form } con la ficha como ha quedado, o { error, errors }. */
import type { APIRoute } from "astro";
import { z } from "astro/zod";
import { productFormSchema, saveProduct } from "@/lib/admin/products";
import { setFlash } from "@/lib/admin/flash";
import { isAdmin } from "@/lib/adminSession";
import { clearEquipmentCache } from "@/lib/catalog/equipment";
import { alertWaiting } from "@/lib/commerce/admin-actions";
import { DbError, isMissingInDb } from "@/lib/commerce/orders-repo";
import { getTaskDeps, json, readJson } from "@/lib/commerce/server";

const schema = z.object({ action: z.enum(["save", "publish", "hide", "delete"]), form: productFormSchema });

export const POST: APIRoute = async ({ request, cookies }) => {
  if (!isAdmin(cookies)) return json({ error: "La sesión ha caducado. Vuelve a entrar en otra pestaña y guarda otra vez." }, 401);
  let input: z.infer<typeof schema>;
  try {
    input = schema.parse(await readJson(request, 200_000));
  } catch (e) {
    console.warn("[panel/producto]", e instanceof z.ZodError ? e.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`) : (e as Error).message);
    return json({ error: "Hay algún dato que no se puede guardar. Repasa los textos muy largos." }, 400);
  }
  const { action, form } = input;
  try {
    const deps = await getTaskDeps(request);
    if (!deps) return json({ error: "Sin base de datos configurada." }, 503);
    if (action === "delete") {
      if (form.id) await deps.rpc("admin_delete_product", { p_id: form.id });
      clearEquipmentCache();
      setFlash(cookies, { ok: true, text: "Producto borrado." });
      return json({ message: "Borrado." });
    }
    // Esconder tiene que poder hacerse siempre, aunque la ficha esté a medio editar
    if (action === "hide") {
      if (form.id) await deps.rpc("admin_set_product_active", { p_id: form.id, p_active: false });
      clearEquipmentCache();
      return json({ message: "Escondido. Ya no se ve en la web." });
    }
    const active = action === "publish" || (action === "save" && form.active);
    const result = await saveProduct(deps.rpc, form, active);
    if (!result.ok) return json({ error: result.message, errors: result.errors }, 422);
    clearEquipmentCache();
    if (active) await alertWaiting(deps);
    return json({ message: action === "publish" ? "Publicado. En un minuto está en la web." : "Guardado.", form: result.form });
  } catch (e) {
    if (e instanceof DbError && e.message === "product_has_orders") return json({ error: "Ya se ha vendido alguna vez y no se puede borrar. Escóndelo." }, 409);
    console.error("[panel/producto]", (e as Error).message);
    return json({ error: isMissingInDb(e) ? "Falta aplicar una migración en la base de datos. Míralo en Ajustes." : "No se ha podido guardar. Prueba otra vez." }, 500);
  }
};

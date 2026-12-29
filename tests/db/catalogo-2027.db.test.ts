// @vitest-environment node
/**
 * Migración 20261228_catalogo_2027.sql contra PostgreSQL real (PGlite):
 * alta y edición de productos, precio anterior legal, stock y avisos.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asRole, createTestDb, pgliteRpc, seedProduct } from "./pglite";
import type { RpcCaller } from "../../src/lib/commerce/orders-repo";

let db: PGlite;
let rpc: RpcCaller;

beforeEach(async () => {
  db = await createTestDb();
  rpc = pgliteRpc(db);
}, 60_000);

const product = (over: Record<string, unknown> = {}) => ({
  slug: "casco-prueba", brand: "Marca", name: "Casco de prueba", category: "cascos", type: "off-road", price: 200,
  images: ["/a.webp", " ", "/b.webp"], uses: ["enduro"], homologation: "ECE 22.06", active: true,
  private: { cost: 110.5, supplier: "Proveedor", shelf: "A-3" },
  variants: [
    { sku: "CP-M", ean: "0012345678905", size: "M", stock: 3, stock_before: 0 },
    { sku: "CP-L", size: "L", stock: 0, stock_before: 0 },
  ],
  ...over,
});
type Row = { id: string; slug: string; stock: number; active: boolean; images: string[]; reference_price: number | null; compare_at_price: number | null; private: Record<string, unknown> | null; variants: { id: string; sku: string; size: string; stock: number; reserved: number }[] };
const save = (p: Record<string, unknown>) => rpc("admin_save_product", { p: JSON.stringify(p) }) as Promise<{ id: string; slug: string }>;
const get = (id: string) => rpc("admin_get_product", { p_id: id }) as Promise<Row>;
const age = (id: string, days: number) =>
  db.query(`UPDATE equipment_price_history SET valid_from = valid_from - make_interval(days => $2), valid_to = valid_to - make_interval(days => $2) WHERE product_id = $1`, [id, days]);

describe("admin_save_product", () => {
  it("crea el producto con tallas, datos internos y movimientos de alta", async () => {
    const { id } = await save(product());
    const p = await get(id);
    expect(p.images).toEqual(["/a.webp", "/b.webp"]);
    expect(p.private).toMatchObject({ cost: 110.5, shelf: "A-3" });
    expect(p.variants.map((v) => [v.size, v.stock])).toEqual([["L", 0], ["M", 3]]);
    const mov = (await rpc("admin_stock_movements", {})) as { reason: string; delta: number }[];
    expect(mov.map((m) => [m.reason, m.delta])).toEqual([["alta", 3]]);
  });

  it("no pisa una venta que entra mientras se edita la ficha", async () => {
    const { id } = await save(product());
    const m = (await get(id)).variants.find((v) => v.size === "M")!;
    await db.query("UPDATE equipment_variants SET stock = stock - 1 WHERE id = $1", [m.id]); // venta
    // El formulario se abrió con 3 y el dueño añade 2: 3 → 5
    await save(product({ id, variants: [{ id: m.id, sku: "CP-M", size: "M", stock: 5, stock_before: 3 }] }));
    const after = await get(id);
    expect(after.variants).toHaveLength(1); // la L se ha quitado
    expect(after.variants[0].stock).toBe(4); // 2 que quedaban + 2
  });

  it("rechaza dirección repetida, referencia repetida y stock negativo", async () => {
    const { id } = await save(product());
    await expect(save(product())).rejects.toThrow("slug_taken");
    await expect(save(product({ slug: "otro" }))).rejects.toThrow("sku_taken");
    const m = (await get(id)).variants.find((v) => v.size === "M")!;
    await expect(save(product({ id, variants: [{ id: m.id, sku: "CP-M", size: "M", stock: 0, stock_before: 9 }] }))).rejects.toThrow("stock_negative");
    expect((await get(id)).variants).toHaveLength(2); // nada a medias
  });

  it("no deja quitar una talla con unidades apartadas en un pedido", async () => {
    const { id } = await save(product());
    const m = (await get(id)).variants.find((v) => v.size === "M")!;
    await rpc("create_checkout_order", {
      p_order: JSON.stringify({ idempotency_key: "k".repeat(20), access_token_hash: "a".repeat(64), customer_email: "a@example.com", customer_name: "A", delivery_method: "pickup" }),
      p_items: JSON.stringify([{ product_id: id, variant_id: m.id, quantity: 1, expected_unit_price: 200 }]),
    });
    expect((await get(id)).variants.find((v) => v.size === "M")).toMatchObject({ stock: 2, reserved: 1 });
    await expect(save(product({ id, variants: [] }))).rejects.toThrow("variant_in_use");
  });

  it("un producto vendido no se borra; uno sin ventas, sí", async () => {
    const { id } = await save(product());
    const other = await save(product({ slug: "sin-ventas", variants: [] }));
    const m = (await get(id)).variants.find((v) => v.size === "M")!;
    await rpc("create_checkout_order", {
      p_order: JSON.stringify({ idempotency_key: "k".repeat(20), access_token_hash: "a".repeat(64), customer_email: "a@example.com", customer_name: "A", delivery_method: "pickup" }),
      p_items: JSON.stringify([{ product_id: id, variant_id: m.id, quantity: 1, expected_unit_price: 200 }]),
    });
    await expect(rpc("admin_delete_product", { p_id: id })).rejects.toThrow("product_has_orders");
    expect(await rpc("admin_delete_product", { p_id: other.id })).toBe(true);
  });
});

describe("precio anterior: el más bajo de los 30 días previos", () => {
  it("sin historial hay que confirmar que es un precio real de tienda", async () => {
    await expect(save(product({ price: 150, compare_at_price: 200 }))).rejects.toThrow("prior_price_unconfirmed");
    const { id } = await save(product({ price: 150, compare_at_price: 200, prior_confirmed: true }));
    expect((await get(id)).compare_at_price).toBe(200);
  });

  it("no deja subir el precio para rebajarlo después", async () => {
    const { id } = await save(product({ price: 200, variants: [] }));
    await age(id, 40);
    await save(product({ id, price: 260, variants: [] })); // sube
    await age(id, 5); // hace 5 días
    await expect(save(product({ id, price: 210, compare_at_price: 260, variants: [] }))).rejects.toMatchObject({ message: "compare_at_too_high", details: "200.00" });
    await save(product({ id, price: 180, compare_at_price: 200, variants: [] }));
    expect(await get(id)).toMatchObject({ compare_at_price: 200, reference_price: 200 });
  });

  it("una rebaja que baja otra vez conserva la referencia del principio", async () => {
    const { id } = await save(product({ price: 200, variants: [] }));
    await age(id, 40);
    await save(product({ id, price: 180, compare_at_price: 200, variants: [] }));
    await save(product({ id, price: 150, compare_at_price: 200, variants: [] }));
    expect((await get(id)).reference_price).toBe(200);
    await expect(save(product({ id, price: 150, compare_at_price: 150, variants: [] }))).rejects.toThrow("compare_at_too_low");
  });

  it("los borradores no cuentan como precio aplicado", async () => {
    const { id } = await save(product({ price: 300, active: false, variants: [] }));
    const { rows } = await db.query("SELECT 1 FROM equipment_price_history WHERE product_id = $1", [id]);
    expect(rows).toHaveLength(0);
  });
});

describe("stock por código de barras", () => {
  it("encuentra por EAN (con o sin ceros) y por referencia, y resta sin bajar de cero", async () => {
    const { id } = await save(product());
    for (const code of ["0012345678905", "12345678905", "cp-m"]) {
      const hits = (await rpc("admin_find_by_code", { p_code: code })) as { size: string; variant_id: string }[];
      expect(hits.map((h) => h.size), code).toEqual(["M"]);
    }
    const m = (await get(id)).variants.find((v) => v.size === "M")!;
    expect(await rpc("admin_adjust_stock", { p_product_id: id, p_variant_id: m.id, p_delta: -1, p_reason: "venta_tienda" })).toMatchObject({ stock: 2 });
    await expect(rpc("admin_adjust_stock", { p_product_id: id, p_variant_id: m.id, p_delta: -5 })).rejects.toThrow("stock_negative");
    expect(await rpc("admin_find_by_code", { p_code: "" })).toEqual([]);
  });
});

describe("avisos de talla", () => {
  it("un solo aviso por persona, y solo cuando vuelve", async () => {
    const { id } = await save(product());
    const l = (await get(id)).variants.find((v) => v.size === "L")!;
    const m = (await get(id)).variants.find((v) => v.size === "M")!;
    const alert = (v: string, email = "Ana@example.com") => rpc("create_stock_alert", { p_product_id: id, p_variant_id: v, p_email: email });
    expect(await alert(l.id)).toBe("created");
    expect(await alert(l.id, "ana@example.com")).toBe("exists");
    expect(await alert(m.id)).toBe("in_stock");
    expect(await rpc("claim_stock_alerts", {})).toEqual([]);

    await rpc("admin_adjust_stock", { p_product_id: id, p_variant_id: l.id, p_delta: 1, p_reason: "entrada" });
    const due = (await rpc("claim_stock_alerts", {})) as { id: string; email: string; size: string }[];
    expect(due).toMatchObject([{ email: "ana@example.com", size: "L", slug: "casco-prueba" }]);
    expect(await rpc("claim_stock_alerts", {})).toEqual([]); // ya enviado
    await rpc("release_stock_alert", { p_id: due[0].id }); // falló el email
    expect(await rpc("claim_stock_alerts", {})).toHaveLength(1);
  });
});

describe("listado y búsquedas", () => {
  it("filtra por estado, poco stock y texto (los comodines no cuentan)", async () => {
    await save(product());
    await save(product({ slug: "borrador", name: "Guante 100%", active: false, variants: [], stock: 9, stock_before: 0 }));
    const list = async (f: string, q: string | null = null) =>
      ((await rpc("admin_list_products", { p_filter: f, p_query: q })) as { total: number; products: { slug: string }[] }).products.map((p) => p.slug).sort();
    expect(await list("all")).toEqual(["borrador", "casco-prueba"]);
    expect(await list("draft")).toEqual(["borrador"]);
    expect(await list("low")).toEqual(["casco-prueba"]);
    expect(await list("out")).toEqual([]);
    expect(await list("all", "%")).toEqual(["borrador"]);
    expect(await list("all", "0012345678905")).toEqual(["casco-prueba"]);
  });

  it("cuenta las búsquedas sin resultado", async () => {
    for (const t of ["botas forma", "botas forma", "airbag"]) await rpc("log_search_miss", { p_term: t });
    expect(await rpc("admin_search_misses", {})).toMatchObject([{ term: "botas forma", hits: 2 }, { term: "airbag", hits: 1 }]);
  });
});

describe("permisos", () => {
  it("el público no ve costes ni llama a las funciones del panel", async () => {
    const { productId } = await seedProduct(db, { slug: "x", price: 10, stock: 1 });
    await db.query("INSERT INTO equipment_private (product_id, cost) VALUES ($1, 5)", [productId]);
    for (const role of ["anon", "authenticated"]) {
      for (const t of ["equipment_private", "equipment_price_history", "stock_alerts", "search_misses", "stock_movements", "size_guides"]) {
        await expect(asRole(db, role, () => db.query(`SELECT * FROM ${t}`)), `${role} ${t}`).rejects.toThrow(/permission denied/);
      }
      await expect(pgliteRpc(db, role)("admin_list_products", {})).rejects.toThrow(/permission denied/);
      await expect(pgliteRpc(db, role)("log_search_miss", { p_term: "hola" })).rejects.toThrow(/permission denied/);
    }
  });

  it("los artículos en borrador no son públicos", async () => {
    await db.exec(`INSERT INTO blog_posts (slug, title, description, content, category, image, status) VALUES
      ('a','A','d','c','Rutas','/i','published'), ('b','B','d','c','Rutas','/i','draft')`);
    const { rows } = await asRole(db, "anon", () => db.query<{ slug: string }>("SELECT slug FROM blog_posts"));
    expect(rows.map((r) => r.slug)).toEqual(["a"]);
  });
});

describe("almacén de fotos", () => {
  const buckets = "SELECT public, file_size_limit::int AS max, allowed_mime_types AS types FROM storage.buckets WHERE id = 'productos'";
  const migrate = () => db.exec(readFileSync(path.resolve(__dirname, "../../supabase/migrations/20261228_catalogo_2027.sql"), "utf8"));
  beforeEach(() => db.exec("CREATE SCHEMA storage; CREATE TABLE storage.buckets (id TEXT PRIMARY KEY, name TEXT, public BOOLEAN, file_size_limit BIGINT, allowed_mime_types TEXT[])"));

  it("si no existe, lo crea para fotos y manuales", async () => {
    await migrate();
    const { rows } = await db.query<{ types: string[] }>(buckets);
    expect(rows[0].types).toEqual(expect.arrayContaining(["image/webp", "image/jpeg", "application/pdf"]));
  });

  it("si ya existe solo para imágenes, añade el PDF y respeta lo demás", async () => {
    await db.exec("INSERT INTO storage.buckets VALUES ('productos', 'productos', TRUE, 5000000, ARRAY['image/jpeg','image/png','image/webp','image/avif'])");
    await migrate();
    const { rows } = await db.query<{ public: boolean; max: number; types: string[] }>(buckets);
    expect(rows[0]).toMatchObject({ public: true, max: 5000000 });
    expect([...rows[0].types].sort()).toEqual(["application/pdf", "image/avif", "image/jpeg", "image/png", "image/webp"]);
  });

  it("si admite cualquier archivo, no lo limita", async () => {
    await db.exec("INSERT INTO storage.buckets VALUES ('productos', 'productos', TRUE, NULL, NULL)");
    await migrate();
    expect((await db.query<{ types: string[] | null }>(buckets)).rows[0].types).toBeNull();
  });
});

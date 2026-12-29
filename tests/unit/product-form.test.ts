import { describe, expect, it, vi } from "vitest";
import { productFormSchema, saveProduct } from "@/lib/admin/products";
import { isValidGtin } from "@/lib/catalog/gtin";
import { checklist, copyOf, emptyForm, missingText, newVariant, parseNumber, photoColor, saveError, slugFor, sortVariants, toForm, toPayload, validate, type ProductForm } from "@/lib/catalog/product-form";
import { DbError, type RpcCaller } from "@/lib/commerce/orders-repo";

const variant = (size: string, over = {}) => ({ ...newVariant(size), ...over });
const complete = (over: Partial<ProductForm> = {}): ProductForm =>
  emptyForm({
    name: "Casco Aero", brand: "Marca", category: "cascos", price: "249,90", images: ["1", "2", "3", "4"], homologation: "ECE 22.06",
    description: "Casco ligero para enduro. Ventila mucho y pesa poco. No es para carretera: hace ruido a partir de 90.",
    manufacturerName: "Fábrica", manufacturerAddress: "Calle 1", manufacturerContact: "hola@fabrica.test", weightKg: "1,8", length: "40", width: "30", height: "30",
    variants: [variant("M", { inStore: "3" }), variant("S", { inStore: "1" })], ...over,
  });

describe("código de barras", () => {
  it("comprueba el último dígito", () => {
    for (const ok of ["8412345678905", "96385074", "036000291452"]) expect(isValidGtin(ok), ok).toBe(true);
    for (const bad of ["8412345678904", "123", "84123456789o5", "", null]) expect(isValidGtin(bad), String(bad)).toBe(false);
  });
});

describe("lo que impide guardar", () => {
  it("un borrador solo necesita nombre, marca y categoría", () => {
    expect(Object.keys(validate(emptyForm()))).toEqual(["name", "brand", "category"]);
    expect(validate(emptyForm({ name: "Casco", brand: "Marca", category: "cascos" }))).toEqual({});
  });

  it("precio anterior: ni más bajo que el de ahora, ni inventado", () => {
    const compareAt = (over: Partial<ProductForm>) => validate(complete(over));
    expect(compareAt({ compareAt: "200" }).compareAt).toContain("mayor");
    expect(compareAt({ compareAt: "300", referencePrice: 280 }).compareAt).toContain("280,00 €");
    expect(compareAt({ compareAt: "300" }).priorConfirmed).toContain("Confírmalo");
    expect(compareAt({ compareAt: "300", priorConfirmed: true })).toEqual({});
    expect(compareAt({ compareAt: "280", referencePrice: 280 })).toEqual({});
  });

  it("tallas y códigos sin repetir, y nunca menos unidades que las vendidas", () => {
    const e = validate(complete({ variants: [variant("M", { ean: "1" }), variant("m", { ean: "1" }), variant("L", { inStore: "1", reserved: 2 }), variant("XL", { inStore: "dos" })] }));
    expect(e["variants.1.size"]).toContain("repetida");
    expect(e["variants.1.ean"]).toContain("otra talla");
    expect(e["variants.2.inStore"]).toContain("2 vendidas");
    expect(e["variants.3.inStore"]).toBe("Pon un número.");
  });

  it("colores repetidos, enlaces sin https y números raros", () => {
    const e = validate(complete({ colors: [{ name: "Negro" }, { name: "negro" }, { name: "" }], manualUrl: "http://web.test/m.pdf", weightKg: "mucho", supplierLeadDays: "120" }));
    expect(e["colors.1"]).toContain("repetido");
    expect(e["colors.2"]).toContain("Escribe el nombre");
    expect(e).toMatchObject({ manualUrl: expect.stringContaining("https://"), weightKg: expect.any(String), supplierLeadDays: "Entre 1 y 90 días." });
    expect(["1,35", "1.35", "", "1,2,3", "0"].map(parseNumber)).toEqual([1.35, 1.35, null, null, 0]);
  });
});

describe("lo que falta para publicar", () => {
  it("nada si está completo; si no, lo dice con palabras", () => {
    expect(missingText(complete())).toBe("");
    expect(missingText(complete({ images: ["1", "2"], homologation: "", description: "Casco." }))).toBe("4 fotos (hay 2); descripción: para qué es y para qué no; homologación");
  });

  it("pide lo que toca a cada producto", () => {
    const ids = (over: Partial<ProductForm>) => checklist(complete(over)).filter((c) => !c.ok).map((c) => c.id);
    expect(ids({ category: "accesorios", variants: [], homologation: "" })).toEqual([]);
    expect(ids({ variants: [] })).toEqual(["sizes"]);
    expect(ids({ outsideEu: true })).toEqual(["eu"]);
    expect(ids({ price: "0" })).toEqual(["price"]);
  });
});

describe("de la ficha a la base de datos", () => {
  it("la dirección lleva la marca una sola vez", () => {
    expect(slugFor({ brand: "Marca Ñ", name: "Casco Aéro 2" })).toBe("marca-n-casco-aero-2");
    expect(slugFor({ brand: "Marca", name: "Marca Casco" })).toBe("marca-casco");
  });

  it("el stock va como diferencia: lo vendido mientras se edita no se pierde", () => {
    // En la tienda hay 5, dos de ellas vendidas; había 3 a la venta al abrir la ficha
    const p = toPayload(complete({ variants: [variant("M", { inStore: "6", reserved: 2, before: 3 })] }), "marca-casco", true);
    expect(p.variants).toEqual([{ id: null, sku: "MARCA-CASCO-M", ean: "", color: "", size: "M", price: null, stock: 4, stock_before: 3, low_stock_threshold: 1 }]);
    expect(p).toMatchObject({ stock: 0, stock_before: 0, price: 249.9, compare_at_price: null, weight_grams: 1800, active: true, private: { cost: null } });
  });

  it("sin tallas, las unidades y el código van en el producto", () => {
    const p = toPayload(complete({ category: "accesorios", variants: [], single: { ean: "96385074", inStore: "4", reserved: 1, before: 1, low: "2" } }), "x", false);
    expect(p).toMatchObject({ ean: "96385074", stock: 3, stock_before: 1, low_stock_threshold: 2, variants: [] });
  });

  it("cada color se lleva sus fotos y después las comunes", () => {
    const f = complete({ colors: [{ name: "Negro", images: ["2"] }, { name: "Rojo", images: ["3"] }, { name: "Sin tallas" }], variants: [variant("M", { color: "Negro" }), variant("M", { color: "Rojo" })] });
    expect(photoColor(f, "2")).toBe("Negro");
    expect(toPayload(f, "x", false).colors).toEqual([{ name: "Negro", images: ["2", "1", "4"] }, { name: "Rojo", images: ["3", "1", "4"] }]);
  });

  it("ordena por color y de talla menor a mayor", () => {
    const list = sortVariants([variant("XL", { color: "Rojo" }), variant("M", { color: "Negro" }), variant("S", { color: "Rojo" })], [{ name: "Negro" }, { name: "Rojo" }]);
    expect(list.map((v) => `${v.color} ${v.size}`)).toEqual(["Negro M", "Rojo S", "Rojo XL"]);
  });

  it("lee la fila de la base de datos y cuenta lo vendido que sigue en la tienda", () => {
    const f = toForm({ id: "1", slug: "s", active: true, was_published: true, category: "cascos", name: "Casco", brand: "Marca", price: 1249.9, compare_at_price: null, weight_grams: 1350, stock: 0, reserved: 0,
      variants: [{ id: "v", size: "M", color: "Negro", sku: "K", ean: null, stock: 2, reserved: 1, low_stock_threshold: 1, price: null }], private: { cost: 120.5 } });
    expect(f).toMatchObject({ price: "1249,90", weightKg: "1,35", cost: "120,50", colors: [{ name: "Negro" }], variants: [{ inStore: "3", reserved: 1, before: 2 }] });
    expect(productFormSchema.safeParse({ ...f, id: null, variants: [] }).success).toBe(true);
  });

  it("la copia empieza de cero: sin fotos, códigos ni unidades", () => {
    const c = copyOf(complete({ id: "1", slug: "s", active: true, variants: [variant("M", { id: "v", ean: "96385074", inStore: "3", low: "2" })] }));
    expect(c).toMatchObject({ id: null, slug: "", active: false, images: [], name: "Casco Aero", variants: [{ id: null, ean: "", inStore: "0", low: "2" }] });
  });

  it("los errores de la base de datos apuntan al campo", () => {
    expect(saveError("compare_at_too_high", "280")).toEqual({ compareAt: expect.stringContaining("280,00 €") });
    expect(saveError("variant_in_use", "M")).toEqual({ variants: expect.stringContaining("la talla M") });
    expect(saveError("otra_cosa", null)).toBeNull();
  });
});

describe("guardar", () => {
  const row = { id: "9", slug: "marca-casco-aero", active: false, category: "cascos", name: "Casco Aero", brand: "Marca", price: 249.9, variants: [], stock: 0 };
  /** Base de datos de mentira: falla las primeras veces con esos errores. */
  const fake = (errors: string[], saved: object = row) => {
    const calls: Record<string, any>[] = [];
    const rpc: RpcCaller = async (fn, args) => {
      if (fn === "admin_get_product") return saved;
      calls.push(args.p as Record<string, any>);
      const error = errors.shift();
      if (error) throw new DbError(error, null);
      return { id: "9" };
    };
    return { rpc, calls };
  };

  it("no publica una ficha incompleta aunque alguien se salte el editor", async () => {
    const { rpc, calls } = fake([]);
    expect(await saveProduct(rpc, complete({ homologation: "" }), true)).toMatchObject({ ok: false, message: expect.stringContaining("homologación") });
    expect(await saveProduct(rpc, emptyForm(), false)).toMatchObject({ ok: false, errors: { name: expect.any(String) } });
    expect(calls).toEqual([]);
  });

  it("si la dirección está cogida prueba con otra", async () => {
    const { rpc, calls } = fake(["slug_taken", "slug_taken"]);
    expect(await saveProduct(rpc, complete(), true)).toMatchObject({ ok: true });
    expect(calls.map((c) => c.slug)).toEqual(["marca-casco-aero", "marca-casco-aero-2", "marca-casco-aero-3"]);
  });

  it("una dirección que ya se publicó no cambia con el nombre", async () => {
    const { rpc, calls } = fake([], { ...row, was_published: true, slug: "marca-casco-antiguo" });
    await saveProduct(rpc, complete({ id: "9", name: "Nombre nuevo" }), false);
    expect(calls[0].slug).toBe("marca-casco-antiguo");
  });

  it("dos productos con la misma referencia: la nueva se distingue sola", async () => {
    const { rpc, calls } = fake(["sku_taken"]);
    await saveProduct(rpc, complete(), false);
    expect(calls[1].variants[0].sku).toMatch(/^MARCA-CASCO-AERO-[0-9A-F]{4}-/);
  });

  it("un fallo desconocido no se disfraza de aviso", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(saveProduct(fake(["algo_raro"]).rpc, complete(), false)).rejects.toThrow("algo_raro");
    error.mockRestore();
  });
});

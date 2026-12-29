import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ProductEditor from "@/components/admin/ProductEditor";
import StockScanner from "@/components/admin/StockScanner";
import type { StockMatch } from "@/lib/admin/stock";
import { emptyForm, newVariant, type ProductForm } from "@/lib/catalog/product-form";

type Reply = [body: unknown, status?: number];
/** Contesta en orden y guarda lo que se ha pedido. */
let replies: Reply[];
const calls = () => vi.mocked(fetch).mock.calls.map(([url, init]) => ({ url: String(url), body: init?.body ? JSON.parse(init.body as string) : null }));

beforeEach(() => {
  replies = [];
  vi.stubGlobal("fetch", vi.fn(async () => { const [body, status = 200] = replies.shift() ?? [{}]; return new Response(JSON.stringify(body), { status }); }));
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
});
afterEach(() => vi.unstubAllGlobals());

const maker = { manufacturerName: "Fábrica", manufacturerAddress: "Calle 1", manufacturerContact: "hola@fabrica.test", euResponsible: "" };
const data = { others: [{ id: "x1", name: "Guantes Pro", brand: "Marca", image: null, active: true }], makers: { marca: maker }, guides: [] };
const setup = (over: Partial<ProductForm> = {}, alerts = 0) => render(<ProductEditor initial={emptyForm(over)} data={data} models={[]} alerts={alerts} />);
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

describe("ficha de producto", () => {
  it("vacía no se manda: marca lo que falta y lo quita al corregirlo", () => {
    setup();
    press("Publicar");
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(3);
    type(/^Nombre/, "Casco Aero");
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("para publicar dice qué falta, con palabras", () => {
    setup({ name: "Casco", brand: "Marca", category: "cascos" });
    press("Publicar");
    expect(screen.getByText(/^Para publicarlo falta: 4 fotos \(no hay ninguna\); precio con IVA; .*homologación/)).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("se marcan las tallas, el lector salta a la siguiente y se guarda el borrador", async () => {
    setup({ name: "Casco", brand: "Marca", category: "cascos" });
    const sizes = document.querySelector<HTMLElement>("#tallas")!;
    for (const s of ["L", "S"]) fireEvent.click(within(sizes).getByRole("button", { name: s }));
    const codes = [...sizes.querySelectorAll<HTMLInputElement>("[data-ean]")];
    fireEvent.change(codes[0], { target: { value: "8412345678905" } });
    fireEvent.keyDown(codes[0], { key: "Enter" });
    expect(document.activeElement).toBe(codes[1]);
    type(/^Unidades en tienda, talla S/, "2");
    replies = [[{ message: "Guardado.", form: emptyForm({ id: "p1", slug: "marca-casco", name: "Casco", brand: "Marca", category: "cascos" }) }]];
    press("Guardar");
    expect(await screen.findByText("Guardado.")).toBeInTheDocument();
    expect(calls()[0]).toMatchObject({ url: "/admin/api/producto", body: { action: "save", form: { variants: [{ size: "S", ean: "8412345678905", inStore: "2" }, { size: "L" }] } } });
    expect(location.pathname).toBe("/admin/productos/p1");
    expect(screen.getByRole("button", { name: "Guardar" })).toBeDisabled();
  });

  it("una talla con unidades vendidas sin salir no se puede quitar", () => {
    setup({ name: "Casco", brand: "Marca", category: "cascos", variants: [{ ...newVariant("M"), id: "v1", inStore: "2", reserved: 1, before: 1 }] });
    const toggle = within(document.querySelector<HTMLElement>("#tallas")!).getByRole("button", { name: "M" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
  });

  it("copia el fabricante de otra ficha de la marca y calcula lo que queda", () => {
    setup({ name: "Casco", brand: "MARCA", category: "cascos", price: "121" });
    press(/Usar los datos que ya tienes/);
    expect(screen.getByLabelText(/^Dirección del fabricante/)).toHaveValue("Calle 1");
    type(/^Lo que te cuesta/, "60");
    expect(screen.getByText(/Te quedan 40,00 €/)).toBeInTheDocument();
  });

  it("enseña los errores del servidor en su campo y avisa si alguien espera talla", async () => {
    setup({ name: "Casco", brand: "Marca", category: "cascos", price: "100", compareAt: "150", referencePrice: 160, priorConfirmed: true }, 2);
    expect(screen.getByText(/2 personas esperan/)).toBeInTheDocument();
    type(/^Precio con IVA/, "110");
    replies = [[{ error: "Por ley, como máximo…", errors: { compareAt: "Por ley, como máximo 120,00 €." } }, 409]];
    press("Guardar");
    await waitFor(() => expect(screen.getByLabelText(/^Precio anterior/)).toHaveAttribute("aria-invalid", "true"));
    expect(screen.getByText("Por ley, como máximo 120,00 €.")).toBeInTheDocument();
  });
});

describe("stock con lector", () => {
  const match = (over: Partial<StockMatch> = {}): StockMatch => ({ productId: "p1", variantId: "v1", name: "Casco", brand: "Marca", size: "M", color: "Negro", image: null, active: true, stock: 3, reserved: 1, ...over }) as StockMatch;
  const read = (code: string) => {
    fireEvent.change(screen.getByLabelText("Código de barras o nombre"), { target: { value: code } });
    press("Buscar");
  };

  it("vender resta una por lectura y se puede deshacer", async () => {
    render(<StockScanner />);
    press("Vender");
    replies = [[{ matches: [match()] }], [{ stock: 2, reserved: 1 }], [{ stock: 3, reserved: 1 }]];
    read("8412345678905");
    expect(await screen.findByText("Vendida. Quedan 2 a la venta.")).toBeInTheDocument();
    expect(calls()[1]).toEqual({ url: "/admin/api/stock", body: { productId: "p1", variantId: "v1", delta: -1, reason: "venta_tienda" } });
    press("Deshacer");
    expect(await screen.findByText("Deshecho. Quedan 3 a la venta.")).toBeInTheDocument();
    expect(calls()[2].body).toMatchObject({ delta: 1, reason: "ajuste", note: "Deshacer" });
  });

  it("consultar no mueve nada; el recuento cuenta también lo vendido que no ha salido", async () => {
    render(<StockScanner />);
    replies = [[{ matches: [match()] }], [{ stock: 5, reserved: 1 }]];
    read("8412345678905");
    const total = await screen.findByLabelText(/En la tienda hay en total/);
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.change(total, { target: { value: "6" } });
    press("Corregir");
    expect(await screen.findByText("Recuento guardado. Quedan 5 a la venta.")).toBeInTheDocument();
    expect(calls()[1].body).toMatchObject({ delta: 2, reason: "recuento" });
  });

  it("un código desconocido ofrece darlo de alta; por nombre hay que elegir", async () => {
    render(<StockScanner />);
    press("Vender");
    replies = [[{ matches: [] }]];
    read("0000000000017");
    expect(await screen.findByRole("link", { name: /Dar de alta/ })).toHaveAttribute("href", "/admin/productos/nuevo?ean=0000000000017");
    replies = [[{ matches: [] }], [{ matches: [match()] }]];
    read("casco");
    expect(await screen.findByRole("list", { name: "Elige cuál es" })).toBeInTheDocument();
    expect(calls().every((c) => c.body === null)).toBe(true); // nada vendido todavía
  });

  it("si no quedan unidades lo dice y no apunta el movimiento", async () => {
    render(<StockScanner />);
    press("Vender");
    replies = [[{ matches: [match({ stock: 0 })] }], [{ error: "No quedan tantas unidades a la venta." }, 409]];
    read("8412345678905");
    expect(await screen.findByText("No quedan tantas unidades a la venta.")).toBeInTheDocument();
    expect(screen.queryByText("Lo que llevas hecho")).toBeNull();
  });
});

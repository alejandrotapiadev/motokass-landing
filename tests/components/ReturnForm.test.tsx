import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ReturnForm from "@/components/order/ReturnForm";
import type { ReturnableItem } from "@/lib/commerce/returns";

const item = (over: Partial<ReturnableItem> = {}): ReturnableItem => ({
  id: "oi-1", name: "Casco", brand: "Marca", variant: "Negro · Talla M", size: "M", image: null, unitPrice: 100, units: 1,
  sizes: [{ variantId: "v-l", size: "L", stock: 1 }], ...over,
});
const money = { items: [{ id: "oi-1", quantity: 1, unitPrice: 100 }], shippingAmount: 4.95, discountAmount: 0, subtotal: 100, total: 104.95, amountRefunded: 0 };
const setup = (over: Record<string, unknown> = {}) =>
  render(<ReturnForm items={[item()]} money={money} beforeShipping={false} withinLegalPeriod exchanged={false} whatsapp="34600000000" {...over} />);

const sent = () => JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string);
beforeEach(() => vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ number: "CD-2027-00001", steps: ["**Prepáralo** bien"] }), { status: 200 }))));
afterEach(() => vi.unstubAllGlobals());

describe("formulario de cambios", () => {
  it("con un solo artículo va marcado y propone el cambio de talla gratis", async () => {
    setup();
    fireEvent.click(screen.getByLabelText("Me queda pequeño"));
    expect(screen.getByRole("radio", { name: /Cambiarlo por otra talla/ })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Pedir el cambio" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Elige la talla");
    fireEvent.click(screen.getByLabelText("L"));
    fireEvent.click(screen.getByRole("button", { name: "Pedir el cambio" }));
    await waitFor(() => expect(screen.getByText("Tu cambio está en marcha")).toBeInTheDocument());
    expect(sent()).toMatchObject({ kind: "exchange", reason: "small", method: "label", items: [{ orderItemId: "oi-1", quantity: 1, newVariantId: "v-l" }] });
  });

  it("devolución: enseña lo que se cobra y lo que se devuelve antes de pedirla", () => {
    setup();
    fireEvent.click(screen.getByLabelText("No es lo que esperaba"));
    expect(screen.getByText("Te devolvemos").nextSibling).toHaveTextContent("99,00 €");
    fireEvent.click(screen.getByRole("radio", { name: /Llevarlo a la tienda/ }));
    expect(screen.getByText("Te devolvemos").nextSibling).toHaveTextContent("104,95 €");
  });

  it("si llegó mal ofrece otro igual y no cobra nada", () => {
    setup();
    fireEvent.click(screen.getByLabelText("Llegó dañado"));
    expect(screen.getByRole("radio", { name: /Mandadme otro igual/ })).toBeChecked();
    expect(screen.queryByText(/Cambiarlo por otra talla/)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Devolverlo y recuperar/ }));
    expect(screen.getByText("Te devolvemos").nextSibling).toHaveTextContent("104,95 €");
  });

  it("sin otra talla lo explica; antes de salir no pregunta cómo mandarlo", () => {
    setup({ items: [item({ sizes: [] })], beforeShipping: true });
    fireEvent.click(screen.getByLabelText("Me queda grande"));
    expect(screen.getByText(/No nos queda otra talla/)).toBeInTheDocument();
    expect(screen.queryByText("¿Cómo nos lo mandas?")).toBeNull();
    expect(screen.queryByLabelText("Llegó dañado")).toBeNull();
    expect(screen.getByRole("button", { name: "Anular el pedido" })).toBeInTheDocument();
  });

  it("si la talla se agota mientras tanto enseña el aviso del servidor", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ error: "Esa talla se acaba de agotar." }), { status: 409 }));
    setup();
    fireEvent.click(screen.getByLabelText("Me queda pequeño"));
    fireEvent.click(screen.getByLabelText("L"));
    fireEvent.click(screen.getByRole("button", { name: "Pedir el cambio" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("agotar"));
  });
});

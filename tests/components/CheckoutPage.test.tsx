import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import CheckoutPage from '@/components/commerce/CheckoutPage';
import { cart, CART_STORAGE_KEY } from '@/lib/commerce/cart';

const NOW = Date.parse('2027-01-12T10:42:00Z'); // martes, 11:42 en Ávila

const quote = {
  lines: [{ productId: 'p1', sku: 'V-M', name: 'Casco X', brand: 'Marca', color: 'Negro', size: 'M', quantity: 1, unitPrice: 50, lineTotal: 50, available: 3, image: null }],
  issues: [], subtotal: 50, shipping: 4.95, taxAmount: 9.54, total: 54.95, leadDays: 0,
};
const TOWNS: Record<string, string[]> = { '05001': ['Ávila'], '05400': ['Arenas de San Pedro', 'Guisando'] };

function mockFetch(checkout: () => Promise<Response> = () => Promise.reject(new Error('no debería llamarse')), over = {}) {
  return vi.fn((url: string) => {
    if (url === '/api/checkout/quote') return Promise.resolve(new Response(JSON.stringify({ ...quote, ...over }), { status: 200 }));
    if (url === '/api/checkout') return checkout();
    if (url === '/cp/05.json') return Promise.resolve(new Response(JSON.stringify(TOWNS), { status: 200 }));
    return Promise.resolve(new Response('{}', { status: 200 }));
  });
}
const calls = (f: ReturnType<typeof mockFetch>, url: string) => f.mock.calls.filter(([u]) => u === url) as unknown as [string, RequestInit][];

const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const payButton = () => screen.findByRole('button', { name: /Pagar 54,95/ });

async function fillForm() {
  type(/^Email/, 'ana@example.com');
  type(/^Teléfono/, '600 123 123');
  type(/^Nombre y apellidos/, 'Ana López');
  type(/^Código postal/, '05001');
  await waitFor(() => expect(screen.getByLabelText(/^Localidad/)).toHaveValue('Ávila'));
  type(/^Dirección/, 'Calle Mayor 1');
  fireEvent.click(screen.getByLabelText(/He leído y acepto/));
}

describe('CheckoutPage', () => {
  const assign = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    localStorage.removeItem(CART_STORAGE_KEY);
    localStorage.removeItem('mk_cp');
    sessionStorage.clear();
    cart.clear();
    cart.add({
      productId: 'p1', sku: 'V-M', slug: 'casco', url: '/x', name: 'Casco X', brand: 'Marca', image: null,
      color: 'Negro', size: 'M', unitPrice: 50, compareAtPrice: null, maxQuantity: 3,
    });
    Object.defineProperty(window, 'location', { value: { ...window.location, assign, origin: 'http://localhost' }, writable: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    assign.mockReset();
  });

  it('enseña el total del servidor y el día de entrega antes de pagar', async () => {
    vi.stubGlobal('fetch', mockFetch());
    render(<CheckoutPage now={NOW} helpUrl="https://wa.me/x" />);
    expect(await payButton()).toBeEnabled();
    expect(screen.getAllByText('Llega entre el jueves 14 y el viernes 15 de enero').length).toBeGreaterThan(0);
    expect(screen.getByText(/pedido con obligación de pago/)).toBeInTheDocument();
  });

  it('valida sin llamar al servidor y marca cada campo', async () => {
    const f = mockFetch();
    vi.stubGlobal('fetch', f);
    render(<CheckoutPage now={NOW} helpUrl="x" />);
    fireEvent.click(await payButton());
    expect(await screen.findByText(/Falta algún dato/)).toBeInTheDocument();
    expect(screen.getByText('Indica un teléfono.')).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByLabelText(/^Email/));

    // Al corregir un campo su aviso se va, sin perder el cursor ni esperar a «Pagar»
    screen.getByLabelText(/^Teléfono/).focus();
    type(/^Teléfono/, '600 123 123');
    expect(screen.queryByText('Indica un teléfono.')).toBeNull();
    expect(screen.getByText('Indica tu email.')).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByLabelText(/^Teléfono/));
    await fillForm();
    expect(screen.queryByText(/Falta algún dato/)).toBeNull();
    expect(calls(f, '/api/checkout')).toHaveLength(0);
  });

  it('el código postal rellena la localidad, o deja elegir si hay varias', async () => {
    vi.stubGlobal('fetch', mockFetch());
    render(<CheckoutPage now={NOW} helpUrl="x" />);
    await payButton();
    type(/^Código postal/, '05400');
    const select = await screen.findByRole('combobox', { name: /Localidad/ });
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Elige tu localidad', 'Arenas de San Pedro', 'Guisando', 'Otra…']);
    expect(screen.getByText('Provincia: Ávila.')).toBeInTheDocument();
  });

  it('fuera de la zona ofrece la recogida en lugar de dejar pagar', async () => {
    const f = mockFetch();
    vi.stubGlobal('fetch', f);
    render(<CheckoutPage now={NOW} helpUrl="x" />);
    await payButton();
    type(/^Código postal/, '35001');
    expect(await screen.findByText(/no enviamos a Las Palmas/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /recogerlo gratis en Ávila/ }));
    expect(screen.queryByLabelText(/^Código postal/)).toBeNull();
    expect(screen.getByText(/Trae el número de pedido y tu DNI/)).toBeInTheDocument();
  });

  it('evita el doble clic, manda solo lo necesario y va a Stripe', async () => {
    let resolve!: (r: Response) => void;
    const f = mockFetch(() => new Promise<Response>((r) => (resolve = r)));
    vi.stubGlobal('fetch', f);
    render(<CheckoutPage now={NOW} helpUrl="x" />);
    const pay = await payButton();
    await fillForm();
    fireEvent.click(pay);
    fireEvent.click(pay);
    await waitFor(() => expect(screen.getByRole('button', { name: /Conectando con el pago seguro/ })).toBeDisabled());
    expect(calls(f, '/api/checkout')).toHaveLength(1);
    const body = JSON.parse(calls(f, '/api/checkout')[0][1].body as string);
    expect(body.items[0]).toEqual({ productId: 'p1', sku: 'V-M', color: 'Negro', size: 'M', quantity: 1 }); // sin precios
    expect(body.address).toEqual({ line1: 'Calle Mayor 1', city: 'Ávila', postalCode: '05001', province: 'Ávila', country: 'ES' });
    expect(body.gaClientId).toBeNull(); // sin permiso no se mide

    await act(async () => {
      resolve(new Response(JSON.stringify({ url: 'https://checkout.stripe.com/c/pay/cs_1', orderId: 'o1', accessToken: 'a'.repeat(64), orderNumber: 'MK-2026-000001', total: 54.95 }), { status: 200 }));
    });
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_1'));
  });

  it('por encima del límite del ticket pide los datos de factura sin poder quitarlos', async () => {
    const f = mockFetch(undefined, { total: 3000.01 });
    vi.stubGlobal('fetch', f);
    render(<CheckoutPage now={NOW} helpUrl="x" />);
    const pay = await screen.findByRole('button', { name: /Pagar 3\.000,01/ });
    expect(screen.getByLabelText(/llevan factura con tu nombre y tu NIF/)).toBeDisabled();
    await fillForm();
    fireEvent.click(pay);
    expect(await screen.findByText(/Revisa el NIF/)).toBeInTheDocument();
    expect(calls(f, '/api/checkout')).toHaveLength(0);
  });

  it('si el servidor lo rechaza lo explica, y lo escrito no se pierde al volver', async () => {
    vi.stubGlobal('fetch', mockFetch(() => Promise.resolve(new Response(JSON.stringify({ error: 'La cantidad solicitada supera el stock disponible.' }), { status: 409 }))));
    const { unmount } = render(<CheckoutPage now={NOW} helpUrl="x" />);
    const pay = await payButton();
    await fillForm();
    fireEvent.click(pay);
    expect(await screen.findByText('La cantidad solicitada supera el stock disponible.')).toBeInTheDocument();
    expect(await payButton()).toBeEnabled();

    unmount();
    render(<CheckoutPage now={NOW} helpUrl="x" />);
    expect(await screen.findByLabelText(/^Email/)).toHaveValue('ana@example.com');
    expect(screen.getByLabelText(/^Dirección/)).toHaveValue('Calle Mayor 1');
    expect(screen.getByLabelText(/He leído y acepto/)).not.toBeChecked(); // esto se acepta cada vez
  });
});

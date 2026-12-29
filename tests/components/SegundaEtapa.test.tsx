import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CheckoutPage from '@/components/commerce/CheckoutPage';
import ProductDetail from '@/components/commerce/ProductDetail';
import SaveCart from '@/components/commerce/SaveCart';
import SpareList from '@/components/commerce/SpareList';
import { MOCK_EQUIPMENT } from '@/lib/catalog/equipment.mock';
import { saveBike } from '@/lib/catalog/my-bike';
import { cart, type CartLine } from '@/lib/commerce/cart';

const NOW = Date.parse('2027-01-12T10:42:00Z'); // martes
const pads = MOCK_EQUIPMENT.find((p) => p.slug === 'demo-pastillas-freno')!; // desde 2022
const slug = pads.compatibleModels[0];
const bike = (year: number | null) => ({ slug, name: 'Rieju MR Pro 300i 2026', year });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  cart.clear();
});
afterEach(() => void vi.unstubAllGlobals());

describe('recambios', () => {
  it('dice si le vale a su moto y lo añade sin entrar en la ficha', () => {
    render(<SpareList products={[pads]} bike={bike(2024)} names={{}} />);
    expect(screen.getByText('Vale para tu Rieju MR Pro 300i 2024')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `Añadir ${pads.name} al carrito` }));
    expect(cart.getState().lines[0]).toMatchObject({ productId: pads.id, quantity: 1, unitPrice: pads.price });
  });

  it('sin moto elegida dice para cuáles es; agotado, ofrece el aviso', () => {
    render(<SpareList products={[{ ...pads, availability: 'out_of_stock' }]} bike={null} names={{ [slug]: 'MR Pro 300i' }} />);
    expect(screen.getByText('Para MR Pro 300i (desde 2022)')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Avísame' })).toHaveAttribute('href', pads.url);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    ['vale', 2024, /Vale para tu Rieju MR Pro 300i 2024/],
    ['no vale', 2019, /No vale para tu Rieju MR Pro 300i 2019/],
    ['sin saber el año', null, /Vale para tu Rieju MR Pro 300i \(desde 2022\)/],
  ])('ficha: %s', async (_, year, text) => {
    saveBike(bike(year));
    render(<ProductDetail product={pads} helpUrl="x" now={NOW} />);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('ficha sin moto elegida: invita a decirla, y un casco no pregunta', () => {
    const { unmount } = render(<ProductDetail product={pads} helpUrl="x" now={NOW} />);
    expect(screen.getByRole('link', { name: 'Dinos qué moto tienes' })).toHaveAttribute('href', '/recambios');
    unmount();
    render(<ProductDetail product={MOCK_EQUIPMENT.find((p) => p.category === 'cascos')!} helpUrl="x" now={NOW} />);
    expect(screen.queryByText(/qué moto tienes/)).toBeNull();
  });
});

describe('guardar el carrito', () => {
  const line = { key: 'k', productId: 'p1', color: 'Negro', size: 'M', quantity: 2, unitPrice: 50 } as unknown as CartLine;
  const submit = () => {
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'ana@example.com' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Enviar' }).closest('form')!);
  };

  it('manda qué y cuánto, sin precios; el recordatorio viene sin marcar', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', f);
    render(<SaveCart lines={[line]} />);
    expect(screen.getByLabelText(/Recordádmelo/)).not.toBeChecked();
    submit();
    expect(await screen.findByRole('status')).toHaveTextContent('Te lo hemos mandado');
    expect(JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ email: 'ana@example.com', remind: false, items: [{ productId: 'p1', color: 'Negro', size: 'M', quantity: 2 }] });
  });

  it('si no sale, lo dice y se puede repetir', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Vuelve a probar.' }), { status: 502 })));
    render(<SaveCart lines={[line]} />);
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Vuelve a probar.');
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeEnabled();
  });
});

describe('«Montádmelo en el taller»', () => {
  const quote = (canFit: boolean) => ({
    lines: [{ productId: 'p1', sku: 'K', name: 'Kit', brand: 'Rieju', color: null, size: null, quantity: 1, unitPrice: 64.9, lineTotal: 64.9, available: 3, image: null }],
    issues: [], subtotal: 64.9, shipping: 0, taxAmount: 11.26, total: 64.9, leadDays: 0, canFit,
  });
  let checkout: ReturnType<typeof vi.fn<(init: RequestInit) => Promise<Response>>>;
  const open = (canFit = true) => {
    checkout = vi.fn(async (_init: RequestInit) => new Response(JSON.stringify({ error: 'parado aquí' }), { status: 500 }));
    vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => (url === '/api/checkout/quote' ? Promise.resolve(new Response(JSON.stringify(quote(canFit)), { status: 200 })) : url === '/api/checkout' ? checkout(init) : Promise.resolve(new Response('{}')))));
    cart.add({ productId: 'p1', sku: 'K', slug: 'kit', url: '/x', name: 'Kit', brand: 'Rieju', image: null, color: null, size: null, unitPrice: 64.9, compareAtPrice: null, maxQuantity: 3 });
    render(<CheckoutPage now={NOW} helpUrl="x" />);
  };
  const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ['Date'] }));
  afterEach(() => void vi.useRealTimers());

  it('trae la moto elegida, pide día y hora, y los manda', async () => {
    saveBike(bike(2024));
    open();
    await screen.findByRole('button', { name: /Pagar/ });
    fireEvent.click(screen.getByRole('radio', { name: /Recoger en la tienda/ }));
    fireEvent.click(await screen.findByLabelText(/Montádmelo en el taller/));
    expect(screen.getByLabelText(/^Tu moto/)).toHaveValue('Rieju MR Pro 300i 2024');
    type(/^Email/, 'ana@example.com');
    type(/^Teléfono/, '600 123 123');
    type(/^Nombre y apellidos/, 'Ana López');
    fireEvent.click(screen.getByLabelText(/He leído y acepto/));
    fireEvent.click(screen.getByRole('button', { name: /Pagar/ }));
    expect(await screen.findByText('Elige un día.')).toBeInTheDocument();
    expect(checkout).not.toHaveBeenCalled();

    type(/^Día/, '2027-01-14');
    type(/^Hora/, '10:00');
    fireEvent.click(screen.getByRole('button', { name: /Pagar/ }));
    await waitFor(() => expect(checkout).toHaveBeenCalled());
    expect(JSON.parse(checkout.mock.calls[0][0].body as string)).toMatchObject({ deliveryMethod: 'pickup', fitting: { vehicle: 'Rieju MR Pro 300i 2024', day: '2027-01-14', hour: '10:00' } });
  });

  it('no aparece si el carrito no lleva recambio', async () => {
    open(false);
    await screen.findByRole('button', { name: /Pagar/ });
    fireEvent.click(screen.getByRole('radio', { name: /Recoger en la tienda/ }));
    expect(screen.queryByLabelText(/Montádmelo/)).toBeNull();
  });
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isValidTaxId, cleanTaxId } from '@/lib/commerce/tax-id';
import { checkoutRequestSchema, fieldErrors } from '@/lib/commerce/checkout-schema';
import { EMPTY_FORM, buildRequest, type CheckoutForm } from '@/lib/commerce/checkout-form';
import { linkIsValid, orderLink, orderSecret, readSession, sessionValue } from '@/lib/commerce/order-access';

const items = [{ productId: 'p1', sku: 'V-M', color: 'Negro', size: 'M', quantity: 1 }];
const filled: CheckoutForm = {
  ...EMPTY_FORM, email: 'Laura@Ejemplo.com', phone: '600 000 000', name: 'Laura Martín',
  postalCode: '28045', city: 'Madrid', line1: 'Calle de Ejemplo, 12, 3.º B', acceptTerms: true,
};
const build = (over: Partial<CheckoutForm> = {}, delivery: 'shipping' | 'pickup' = 'shipping') =>
  checkoutRequestSchema.safeParse(buildRequest({ ...filled, ...over }, { delivery, items, idempotencyKey: 'a'.repeat(32), gaClientId: null }));
const errorsOf = (r: ReturnType<typeof build>) => (r.success ? {} : fieldErrors(r.error));

describe('NIF, NIE y CIF', () => {
  it('acepta los válidos, con o sin guiones y prefijo ES', () => {
    for (const id of ['12345678Z', '12.345.678-z', 'ES12345678Z', 'X1234567L', 'A58818501', 'B-58378431', 'Q2826000H']) expect(isValidTaxId(id), id).toBe(true);
    expect(cleanTaxId(' es-b58378431 ')).toBe('B58378431');
  });

  it('rechaza letras o números que no cuadran', () => {
    for (const id of ['12345678A', 'X1234567A', 'A58818502', '1234', '', 'B5837843', 'Q28260008']) expect(isValidTaxId(id), id).toBe(false);
  });
});

describe('datos del checkout', () => {
  it('la provincia sale del código postal y no viaja ningún precio', () => {
    const r = build();
    expect(r.success && r.data.address).toMatchObject({ postalCode: '28045', city: 'Madrid', province: 'Madrid', country: 'ES' });
    expect(JSON.stringify(r)).not.toContain('price');
    expect(r.success && r.data.billing).toBeNull();
  });

  it('el teléfono es obligatorio y cada campo explica qué falta', () => {
    expect(errorsOf(build({ phone: '' }))).toEqual({ 'customer.phone': 'Indica un teléfono.' });
    expect(errorsOf(build({ phone: '60000' }))['customer.phone']).toMatch(/faltan o sobran/);
    expect(errorsOf(build({ email: 'laura@', line1: '', acceptTerms: false }))).toEqual({
      'customer.email': 'Revisa el email: parece incompleto.',
      'address.line1': 'Indica la calle y el número.',
      acceptTerms: 'Marca la casilla para aceptar las condiciones.',
    });
  });

  it('en recogida no se pide dirección', () => {
    const r = build({ postalCode: '', city: '', line1: '' }, 'pickup');
    expect(r.success && r.data.address).toBeNull();
  });

  it('la factura usa la dirección de entrega o la fiscal', () => {
    const same = build({ invoice: true, company: 'Talleres Ejemplo SL', taxId: 'b58378431' });
    expect(same.success && same.data.billing).toMatchObject({ taxId: 'B58378431', city: 'Madrid', province: 'Madrid' });
    const other = build({ invoice: true, company: 'Talleres Ejemplo SL', taxId: 'B58378431', sameAddress: false, billPostalCode: '35001', billCity: 'Las Palmas', billLine1: 'Calle Mayor 1' });
    expect(other.success && other.data.billing).toMatchObject({ postalCode: '35001', province: 'Las Palmas' });
    // Recogida: no hay dirección de entrega que copiar
    expect(errorsOf(build({ invoice: true, company: 'Talleres Ejemplo SL', taxId: 'B58378431' }, 'pickup'))).toHaveProperty('billing.line1');
    expect(errorsOf(build({ invoice: true, company: 'Talleres Ejemplo SL', taxId: 'B58378432' }))).toEqual({ 'billing.taxId': 'Revisa el NIF: la letra o el número no cuadran.' });
  });
});

describe('acceso a «Mi pedido»', () => {
  const id = '3f0c7c1e-6f3a-4d5e-9a1b-0c2d4e6f8a9b';
  const other = '3f0c7c1e-6f3a-4d5e-9a1b-0c2d4e6f8a9c';

  it('el enlace del email solo abre su pedido', () => {
    const url = new URL(orderLink(id, 'https://www.motokass.com/', 'secreto'));
    const key = url.searchParams.get('clave')!;
    expect(url.pathname).toBe('/mi-pedido');
    expect(linkIsValid(id, key, 'secreto')).toBe(true);
    expect(linkIsValid(other, key, 'secreto')).toBe(false);
    expect(linkIsValid(id, key, 'otro')).toBe(false);
    expect(linkIsValid(id, '', 'secreto')).toBe(false);
    expect(orderLink(id, 'https://www.motokass.com', 'secreto', '/mi-pedido/cambios')).toContain('&ir=cambios');
    expect(orderLink(id, 'https://www.motokass.com', null)).toBe('https://www.motokass.com/mi-pedido');
  });

  it('la sesión caduca y no se puede retocar', () => {
    const v = sessionValue(id, 'secreto', 1_000);
    expect(readSession(v, 'secreto', 2_000)).toBe(id);
    expect(readSession(v, 'secreto', 1_000 + 2 * 3_600_000)).toBeNull();
    expect(readSession(v.replace(id, other), 'secreto', 2_000)).toBeNull();
    expect(readSession(v.replace(/\.\d+\./, '.9999999999999.'), 'secreto', 2_000)).toBeNull();
    expect(readSession(undefined, 'secreto')).toBeNull();
    expect(readSession(v, null, 2_000)).toBeNull();
  });

  it('usa la clave propia o una derivada, nunca la de Supabase tal cual', () => {
    expect(orderSecret({ ORDER_LINK_SECRET: 'propia', SUPABASE_SERVICE_ROLE_KEY: 'srk' })).toBe('propia');
    expect(orderSecret({ SUPABASE_SERVICE_ROLE_KEY: 'srk' })).toMatch(/^[a-f0-9]{48}$/);
    expect(orderSecret({})).toBeNull();
  });
});

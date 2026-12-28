import { describe, it, expect } from 'vitest';
import { addLine, changeVariant, type CartState, type NewLine } from '@/lib/commerce/cart';
import { includedTax, leadDaysOf, syncCart } from '@/lib/commerce/cart-sync';
import { pickupLine, returnsLine, shippingLine } from '@/lib/commerce/promise-text';
import { MOCK_EQUIPMENT } from '@/lib/catalog/equipment.mock';
import { variantStock } from '@/lib/catalog/equipment-mapper';
import { STORE_CONFIG } from '@/lib/commerce/store-config';

const empty: CartState = { lines: [], promoCode: null, updatedAt: 0 };
const casco = MOCK_EQUIPMENT.find((p) => p.slug === 'demo-casco-integral')!;
const jet = MOCK_EQUIPMENT.find((p) => p.slug === 'demo-casco-jet')!;
const line = (over: Partial<NewLine> = {}): NewLine => ({
  productId: casco.id, sku: null, slug: casco.slug, url: casco.url, name: casco.name, brand: casco.brand, image: null,
  color: 'Negro', size: 'M', unitPrice: casco.price!, compareAtPrice: null, maxQuantity: 10, ...over,
});

describe('carrito al día con la tienda', () => {
  it('actualiza precio y stock, y avisa de los dos', () => {
    const caro = syncCart(addLine(empty, line({ unitPrice: 150 })), [casco]);
    expect(caro.lines[0].unitPrice).toBe(129.9);
    expect(Object.values(caro.notes)[0]).toMatch(/Ha bajado de precio: antes 150,00/);

    const stock = variantStock(casco, 'Negro', 'M');
    const muchos = syncCart(addLine(empty, line({ quantity: 9 })), [casco]);
    expect(muchos.lines[0].quantity).toBe(stock);
    expect(Object.values(muchos.notes)[0]).toContain(`quedan ${stock}`);
  });

  it('marca lo agotado y lo que ya no se vende, sin quitarlo por su cuenta', () => {
    const agotado = syncCart(addLine(empty, line({ productId: jet.id, color: jet.colors[0]?.name ?? null, size: 'M' })), [jet]);
    expect(Object.values(agotado.problems)).toEqual(['sold_out']);
    const retirado = syncCart(addLine(empty, line()), []);
    expect(Object.values(retirado.problems)).toEqual(['gone']);
    expect(retirado.lines).toHaveLength(1);
  });

  it('sin cambios no toca el carrito', () => {
    const s = syncCart(addLine(empty, line()), [casco]);
    expect(syncCart({ lines: s.lines }, [casco]).changed).toBe(false);
  });

  it('cambiar de talla junta las líneas iguales', () => {
    const s = addLine(addLine(empty, line({ quantity: 2 })), line({ size: 'L' }));
    const m = s.lines[0].lineId;
    const next = changeVariant(s, m, { color: 'Negro', size: 'L', sku: 'X', unitPrice: 129.9, maxQuantity: 10 });
    expect(next.lines).toHaveLength(1);
    expect(next.lines[0]).toMatchObject({ size: 'L', quantity: 3, sku: 'X' });
  });

  it('el artículo que más tarda manda en la fecha', () => {
    expect(leadDaysOf([{ leadDays: null }, { leadDays: 5 }, {}])).toBe(5);
    expect(leadDaysOf([])).toBe(0);
  });

  it('desglosa el IVA incluido', () => {
    expect(includedTax(284.85)).toBe(49.44);
    expect(includedTax(100, { ...STORE_CONFIG, tax: { pricesIncludeTax: true, rate: null } })).toBeNull();
  });
});

describe('promesas de entrega de la ficha', () => {
  const martes = new Date('2027-01-12T10:42:00Z'); // 11:42 en Ávila

  it('dice el día y la hora límite', () => {
    const l = shippingLine(249.9, martes)!;
    expect(l.title).toBe('Recíbelo entre el jueves 14 y el viernes 15 de enero');
    // Con el pago online apagado, el pedido cuenta desde que se confirma
    expect(l.text).toBe('Confirmando tu pedido hoy antes de las 13:00. Envío gratis a Península.');
    expect(shippingLine(249.9, martes, null, { ...STORE_CONFIG, onlinePaymentEnabled: true, legalTermsReviewed: true })!.text).toContain('Pidiéndolo hoy antes de las 13:00');
    expect(shippingLine(40, martes)!.text).toContain('4,95');
  });

  it('lo que se pide a la marca lo dice, con su plazo', () => {
    expect(shippingLine(249.9, martes, 5)!.text).toMatch(/Lo pedimos a la marca para ti: sale en 5 días laborables/);
    expect(pickupLine(martes, { leadDays: 5 })!.text).toContain('Lo pedimos a la marca');
  });

  it('la recogida enseña las unidades de esa talla', () => {
    expect(pickupLine(martes, { units: 2, size: 'M' })).toEqual({ title: 'Recógelo mañana en Ávila, gratis', text: 'Hay 2 unidades en M en tienda. Te lo puedes probar allí.' });
    expect(returnsLine(false)!.title).toBe('30 días para devolverlo');
  });
});

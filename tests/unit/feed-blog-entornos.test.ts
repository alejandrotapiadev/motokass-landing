/** Google Shopping, borradores del blog y protección de los cobros por entorno. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ default: {} }));

import { parseDraft } from '@/lib/ai/blog-draft';
import { MOCK_EQUIPMENT } from '@/lib/catalog/equipment.mock';
import { isListable, shoppingFeed } from '@/lib/catalog/shopping-feed';
import type { EquipmentProduct } from '@/lib/catalog/types';
import { paymentBlock } from '@/lib/commerce/readiness';
import { articleHtml } from '@/lib/sanitize';

const real = (slug: string, over: Partial<EquipmentProduct> = {}): EquipmentProduct => ({ ...MOCK_EQUIPMENT.find((p) => p.slug === slug)!, isMock: false, images: ['https://fotos.test/a-t-800.webp', 'https://fotos.test/b-800.webp'], ...over });
const items = (xml: string) => [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => Object.fromEntries([...m[1].matchAll(/<g:(\w+)>([^<]*)<\/g:\1>/g)].map((x) => [x[1], x[2]])) as Record<string, string>);

describe('listado de Google Shopping', () => {
  const casco = real('demo-casco-integral', { brand: 'Marca & Co', compareAtPrice: 159.9 });

  it('una entrada por talla y color, con su foto, su enlace y su stock', () => {
    const list = items(shoppingFeed([casco]));
    expect(list).toHaveLength(casco.variants.length);
    const v = casco.variants.find((x) => x.color === 'Negro' && x.size === 'M')!;
    const item = list.find((i) => i.id === v.sku)!;
    expect(item).toMatchObject({
      item_group_id: casco.id, availability: 'in_stock', price: '159.90 EUR', sale_price: '129.90 EUR', condition: 'new', brand: 'Marca &amp; Co', color: 'Negro', size: 'M', google_product_category: '2110', age_group: 'adult',
      image_link: 'https://fotos.test/a-t-1600.webp', additional_image_link: 'https://fotos.test/b-1600.webp',
    });
    expect(item.title).toMatch(/^Marca &amp; Co .*, Negro, talla M$/);
    expect(item.link).toMatch(/^https:\/\/www\.motokass\.com\/equipamiento\/cascos\/demo-casco-integral\?color=Negro&amp;talla=M$/);
    expect(list.find((i) => i.size === 'S' && i.color === 'Negro')!.availability).toBe('out_of_stock');
  });

  it('sin rebaja no hay precio rebajado, y un código de barras malo no se manda', () => {
    const [item] = items(shoppingFeed([real('demo-pastillas-freno', { ean: '8412345678904' })]));
    expect(item).toMatchObject({ price: '49.90 EUR', google_product_category: '899' });
    for (const field of ['sale_price', 'gtin', 'item_group_id', 'size', 'age_group']) expect(item).not.toHaveProperty(field);
    expect(items(shoppingFeed([real('demo-pastillas-freno', { ean: '8412345678905' })]))[0].gtin).toBe('8412345678905');
  });

  it('nunca salen productos de demostración, sin foto o sin precio', () => {
    expect([MOCK_EQUIPMENT[0], real('demo-casco-jet', { images: [] }), real('demo-casco-jet', { price: null }), real('demo-casco-jet')].map(isListable)).toEqual([false, false, false, true]);
    expect(shoppingFeed([])).toMatch(/<channel>[\s\S]*<\/channel>/);
  });
});

describe('borradores del blog', () => {
  const body = `<h2>Cadena</h2><p onclick="x()">${'Limpia y engrasa la cadena cada 500 km. '.repeat(10)}</p>`;
  const raw = (over = {}) => `Aquí tienes:\n${JSON.stringify({ title: 'Cuida la <b>cadena</b>', description: 'd', category: 'Mantenimiento', content: body, tags: ['cadena', 3], image_alt: '', ...over })}\nEspero que te sirva.`;

  it('saca el artículo aunque venga con texto alrededor, y limpio', () => {
    const d = parseDraft(raw({ tags: ['cadena', 'taller'] }));
    expect(d).toMatchObject({ title: 'Cuida la cadena', category: 'Mantenimiento', tags: ['cadena', 'taller'] });
    expect(d.content).toMatch(/^<h2>Cadena<\/h2><p>Limpia/);
    expect(parseDraft(raw({ category: 'Política' })).category).toBe('Novedades');
    expect(parseDraft(raw()).tags).toEqual([]); // etiquetas raras: se quedan fuera, el artículo no
  });

  it('un artículo vacío o que no es un artículo no se guarda', () => {
    for (const bad of ['No puedo', '{}', raw({ content: '<p>Corto</p>' }), raw({ title: '' })]) expect(() => parseDraft(bad)).toThrow();
  });

  it('solo deja texto con formato: ni scripts, ni atributos, ni etiquetas a medias', () => {
    expect(articleHtml('<P class="x">Hola <a href="javascript:alert(1)">web</a></P><script>alert(1)</script><img src=x onerror=alert(1)>')).toBe('<p>Hola web</p>alert(1)');
    expect(articleHtml('5 < 6 <img src=x onerror=alert(1) ')).toBe('5 &lt; 6 &lt;img src=x onerror=alert(1) ');
    expect(articleHtml('<svg/onload=alert(1)><strong>ok</strong>')).toBe('<strong>ok</strong>');
  });
});

describe('dónde se puede cobrar', () => {
  const at = (VERCEL_ENV: string | undefined, STRIPE_SECRET_KEY: string, TEST_DATABASE?: unknown) => paymentBlock({ VERCEL_ENV, STRIPE_SECRET_KEY, TEST_DATABASE });
  it('en la web publicada, solo con la clave real', () => {
    expect(at('production', 'sk_live_x')).toBeNull();
    expect(at('production', 'rk_live_x')).toBeNull();
    expect(at('production', 'sk_test_x')).toContain('de pruebas');
  });
  it('en una vista previa, solo con clave de pruebas y base de datos de pruebas', () => {
    expect(at('preview', 'sk_live_x', true)).toContain('Production');
    expect(at('preview', 'sk_test_x')).toContain('base de datos real');
    expect([at('preview', 'sk_test_x', true), at('preview', 'sk_test_x', 'true')]).toEqual([null, null]);
  });
  it('desplegada sin que Vercel diga si es la web publicada o una prueba, no se cobra', () => {
    for (const key of ['sk_live_x', 'sk_test_x']) expect(paymentBlock({ PROD: true, STRIPE_SECRET_KEY: key, TEST_DATABASE: true })).toContain('System Environment Variables');
    expect(paymentBlock({ PROD: true, VERCEL_ENV: 'production', STRIPE_SECRET_KEY: 'sk_live_x' })).toBeNull();
  });
  it('en el ordenador, con clave de pruebas', () => {
    expect(at(undefined, 'sk_test_x')).toBeNull();
    expect(at('development', 'sk_live_x')).toContain('Production');
  });
});

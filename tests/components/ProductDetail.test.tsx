import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ProductDetail from '@/components/commerce/ProductDetail';
import { MOCK_EQUIPMENT } from '@/lib/catalog/equipment.mock';
import { applyFilters, computeFacets, EMPTY_FILTERS } from '@/lib/catalog/equipment-filters';
import { fitLabel, fitPosition } from '@/lib/catalog/fit';
import type { SizeGuide } from '@/lib/catalog/size-guides';
import { cart, CART_STORAGE_KEY } from '@/lib/commerce/cart';

// Stock del mock: Negro S y Blanco M agotadas; el resto con 4 unidades.
const casco = MOCK_EQUIPMENT.find((p) => p.slug === 'demo-casco-integral')!;
const jet = MOCK_EQUIPMENT.find((p) => p.slug === 'demo-casco-jet')!;
const now = Date.parse('2027-01-12T09:00:00Z'); // martes por la mañana
const size = (s: string, out = false) => screen.getByRole('button', { name: `Talla ${s}${out ? ', agotada: avísame cuando vuelva' : ''}` });
const add = () => screen.getAllByRole('button', { name: 'Añadir al carrito' })[0];
const show = (over: Partial<React.ComponentProps<typeof ProductDetail>> = {}) =>
  render(<ProductDetail product={casco} helpUrl="https://wa.me/0?text=Hola" now={now} {...over} />);

describe('ProductDetail — tallas según stock real', () => {
  beforeEach(() => {
    localStorage.removeItem(CART_STORAGE_KEY);
    cart.clear();
  });

  it('una talla agotada no se elige: ofrece el aviso', () => {
    show();
    fireEvent.click(size('S', true));
    expect(size('S', true)).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Te avisamos cuando vuelva la talla S')).toBeInTheDocument();
  });

  it('al cambiar de color suelta la talla si allí está agotada', () => {
    show();
    fireEvent.click(size('M'));
    expect(size('M')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Blanco' }));
    expect(size('M', true)).toHaveAttribute('aria-pressed', 'false');

    // sin talla válida no se añade nada y se explica qué falta
    fireEvent.click(add());
    expect(cart.getState().lines).toHaveLength(0);
    expect(screen.getByRole('alert')).toHaveTextContent('Elige una talla para continuar.');
  });

  it('añade la talla elegida; ?talla= la trae puesta', () => {
    show({ initialSize: 'L' });
    expect(size('L')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(add());
    expect(cart.getState().lines[0]).toMatchObject({ size: 'L', color: 'Negro', unitPrice: 129.9 });
  });

  it('producto sin stock: no se puede comprar y se puede pedir aviso', () => {
    show({ product: jet });
    expect(screen.queryByRole('button', { name: 'Añadir al carrito' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Avísame' })).toBeInTheDocument();
    expect(screen.queryByText(/^Recíbelo/)).not.toBeInTheDocument();
  });

  it('dice qué día llega, con el envío y la devolución', () => {
    show();
    expect(screen.getByText(/^Recíbelo entre el/)).toBeInTheDocument();
    expect(screen.getByText(/en Ávila, gratis$/)).toBeInTheDocument();
    expect(screen.getByText('30 días para devolverlo o cambiar la talla')).toBeInTheDocument();
  });

  it('la guía marca la talla de la medida y la elige', () => {
    const guide: SizeGuide = {
      id: 'g', name: 'Cascos', brand: 'Marca Demo', measure: 'cabeza', audience: 'adulto', source: null, notes: null,
      sizes: [{ size: 'S', min: 55, max: 56, extra: null }, { size: 'M', min: 57, max: 58, extra: null }, { size: 'L', min: 59, max: 60, extra: null }],
    } as SizeGuide;
    show({ guide });
    fireEvent.click(screen.getByRole('button', { name: 'Guía de tallas' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '57,5' } });
    expect(screen.getByText('Tu talla es la M.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Elegir la M' }));
    expect(size('M')).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('¿Cómo talla?', () => {
  it('sale de los votos reales y no se resume con menos de tres', () => {
    expect(fitPosition(null)).toBeNull();
    expect(fitPosition({ small: 0, exact: 4, large: 0, votes: 4 })).toBe(50);
    expect(fitPosition({ small: 3, exact: 0, large: 0, votes: 3 })).toBe(0);
    expect(fitLabel({ small: 2, exact: 0, large: 0, votes: 2 })).toBeNull();
    expect(fitLabel({ small: 0, exact: 1, large: 3, votes: 4 })).toBe('Talla grande');
    expect(fitLabel({ small: 1, exact: 5, large: 1, votes: 7 })).toBe('Talla exacta');
  });
});

describe('filtro de talla según stock real', () => {
  const cascos = MOCK_EQUIPMENT.filter((p) => p.category === 'cascos');

  it('filtrar por talla solo devuelve productos con esa talla en stock', () => {
    const conS = applyFilters(cascos, { ...EMPTY_FILTERS, sizes: { ...EMPTY_FILTERS.sizes, ropa: ['S'] } }).map((p) => p.slug);
    expect(conS).toContain('demo-casco-integral'); // S agotada en Negro, disponible en Blanco
    expect(conS).not.toContain('demo-casco-jet'); // agotado en todas las tallas
  });

  it('las tallas del filtro salen solo de variantes con stock', () => {
    expect(computeFacets([jet]).sizeGroups).toEqual([]);
  });
});

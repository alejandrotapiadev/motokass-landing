import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import EquipmentListing from '@/components/commerce/EquipmentListing';
import { MOCK_EQUIPMENT } from '@/lib/catalog/equipment.mock';
import { sortProducts } from '@/lib/catalog/equipment-filters';

// La tienda no mezcla recambios; lo agotado está oculto salvo que se pida
const tienda = MOCK_EQUIPMENT.filter((p) => p.category !== 'recambios');
const cascos = tienda.filter((p) => p.category === 'cascos');
const enStock = tienda.filter((p) => p.availability !== 'out_of_stock');
const ordenados = (list: typeof tienda, key: Parameters<typeof sortProducts>[1]) => sortProducts(list, key).map((p) => p.name);

function renderListing(props: Partial<React.ComponentProps<typeof EquipmentListing>> = {}) {
  return render(
    <EquipmentListing
      products={tienda}
      baseUrl={props.categorySlug ? `/equipamiento/${props.categorySlug}` : '/equipamiento'}
      noun="productos"
      now={Date.parse('2027-01-12T09:00:00Z')}
      initialQuery=""
      helpUrl="https://wa.me/0"
      {...props}
    />,
  );
}

const names = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
const nav = () => screen.getByRole('navigation', { name: 'Categorías de equipamiento' });

beforeEach(() => {
  history.replaceState(null, '', '/equipamiento');
  sessionStorage.clear();
});

describe('EquipmentListing — categorías', () => {
  it('muestra Todos + las categorías activas y marca la actual', () => {
    renderListing({ products: cascos, categorySlug: 'cascos', noun: 'cascos' });
    const links = within(nav()).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['Todos', 'Cascos', 'Gafas', 'Guantes', 'Botas', 'Chaquetas', 'Pantalones', 'Camisetas', 'Protecciones', 'Accesorios']);
    expect(within(nav()).getByRole('link', { current: 'page' })).toHaveTextContent('Cascos');
    expect(links[0]).toHaveAttribute('href', '/equipamiento');
  });

  it('una categoría sin productos mantiene la navegación y ofrece consultar', () => {
    renderListing({ products: [], categorySlug: 'pantalones', noun: 'pantalones' });
    expect(nav()).toBeInTheDocument();
    expect(screen.getByText(/Muy pronto verás aquí nuestros pantalones/)).toBeInTheDocument();
  });
});

describe('EquipmentListing — ordenación', () => {
  it('aplica el orden elegido y lo refleja en la URL', () => {
    renderListing({ products: cascos, categorySlug: 'cascos', noun: 'cascos' });
    fireEvent.change(screen.getByLabelText('Ordenar productos'), { target: { value: 'price-desc' } });
    expect(names()).toEqual(ordenados(cascos.filter((p) => p.availability !== 'out_of_stock'), 'price-desc'));
    expect(location.search).toBe('?orden=price-desc');
  });

  it('parte del orden de la URL (recarga) y lo conserva al cambiar de categoría', () => {
    renderListing({ products: cascos, categorySlug: 'cascos', noun: 'cascos', initialQuery: 'orden=price-asc' });
    expect(names()[0]).toBe('[DEMO] Casco off-road infantil');
    expect(within(nav()).getByRole('link', { name: 'Botas' })).toHaveAttribute('href', '/equipamiento/botas?orden=price-asc');
    expect(within(nav()).getByRole('link', { name: 'Todos' })).toHaveAttribute('href', '/equipamiento?orden=price-asc');
  });
});

describe('EquipmentListing — paginación', () => {
  it('"Todos" muestra todos los productos repartidos en páginas', () => {
    renderListing();
    expect(names()).toHaveLength(12);
    expect(document.querySelector('.el__count')).toHaveTextContent(`${enStock.length} productos · página 1 de 2`);
    fireEvent.click(screen.getByRole('link', { name: 'Página 2' }));
    expect(names()).toHaveLength(enStock.length - 12);
    expect(location.search).toBe('?pagina=2');
    expect(screen.getByRole('link', { name: 'Página 2' })).toHaveAttribute('aria-current', 'page');
  });

  it('combina orden y página, y vuelve a la página 1 al cambiar el orden o los filtros', () => {
    renderListing({ initialQuery: 'orden=price-asc&pagina=2' });
    expect(names()).toEqual(ordenados(enStock, 'price-asc').slice(12));
    expect(screen.getByRole('link', { name: 'Página 1' })).toHaveAttribute('href', '/equipamiento?orden=price-asc');

    fireEvent.change(screen.getByLabelText('Ordenar productos'), { target: { value: 'price-desc' } });
    expect(names()[0]).toBe(ordenados(enStock, 'price-desc')[0]);
    expect(location.search).toBe('?orden=price-desc');
  });

  it('una página inexistente cae en la última y no hay paginación si cabe en una', () => {
    renderListing({ initialQuery: 'pagina=99' });
    expect(screen.getByText(/página 2 de 2/)).toBeInTheDocument();
    expect(location.search).toBe('?pagina=2');

    renderListing({ products: cascos, categorySlug: 'cascos', noun: 'cascos' });
    expect(screen.getAllByRole('navigation', { name: 'Paginación' })).toHaveLength(1);
  });
});

describe('EquipmentListing — disponibilidad y usos', () => {
  it('solo enseña lo que hay en stock hasta que se quita el filtro', () => {
    renderListing({ products: cascos, categorySlug: 'cascos', noun: 'cascos' });
    expect(names()).not.toContain('[DEMO] Casco jet');
    fireEvent.click(screen.getByRole('button', { name: 'Quitar filtro En stock' }));
    expect(names()).toContain('[DEMO] Casco jet');
    expect(location.search).toBe('?agotados=1');
  });

  it('en un uso o una marca, la categoría filtra sin cambiar de página', () => {
    renderListing({ mixed: true, baseUrl: '/equipamiento/enduro', allLabel: 'Todo enduro' });
    fireEvent.click(within(nav()).getByRole('link', { name: 'Guantes' }));
    expect(names().every((n) => n?.includes('Guantes'))).toBe(true);
    expect(location.pathname + location.search).toBe('/equipamiento/enduro?categoria=guantes');
  });
});

describe('Volver al listado desde la ficha', () => {
  it('el listado recuerda su contexto y la flecha vuelve a él', async () => {
    const { default: BackToListing } = await import('@/components/commerce/BackToListing');
    renderListing({ initialQuery: 'orden=price-asc&pagina=2' });
    expect(sessionStorage.getItem('mk:last-listing')).toBe('/equipamiento?orden=price-asc&pagina=2');

    render(<BackToListing fallbackHref="/equipamiento/cascos" fallbackLabel="Volver a cascos" />);
    expect(screen.getByRole('link', { name: 'Volver al listado' })).toHaveAttribute('href', '/equipamiento?orden=price-asc&pagina=2');
  });

  it('sin listado previo vuelve a la categoría del producto', async () => {
    const { default: BackToListing } = await import('@/components/commerce/BackToListing');
    render(<BackToListing fallbackHref="/equipamiento/cascos" fallbackLabel="Volver a cascos" />);
    expect(screen.getByRole('link', { name: 'Volver a cascos' })).toHaveAttribute('href', '/equipamiento/cascos');
  });
});

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import MotoCard from '@/components/MotoCard.jsx';
import FilteredMotoList from '@/components/FilteredMotoList.jsx';
import ProductCard from '@/components/commerce/ProductCard';
import { MOCK_EQUIPMENT } from '@/lib/catalog/equipment.mock';

describe('MotoCard — precio', () => {
  it('muestra el PVP con separador de miles cuando existe', () => {
    render(<MotoCard marca="Rieju" nombre="Rieju MR PRO 300i 2026" imagen="" precio={9149} />);
    expect(screen.getByText(/9\.149\s€/)).toBeInTheDocument();
    expect(screen.queryByText('Consultar precio')).not.toBeInTheDocument();
  });

  it('muestra "Consultar precio" si el precio es null', () => {
    render(<MotoCard marca="Sherco" nombre="Sherco 300 SE" imagen="" precio={null} />);
    expect(screen.getByText('Consultar precio')).toBeInTheDocument();
  });
});

describe('FilteredMotoList — segmento', () => {
  const motos = [
    { marca: 'Rieju', nombre: 'Rieju MR PRO 125', imagen: '', stock: true, specs: {}, segmentos: ['enduro'] },
    { marca: 'Sherco', nombre: 'Sherco 300 ST', imagen: '', stock: true, specs: {}, segmentos: ['trial'] },
  ];

  it('aplica el segmento inicial (enlaces ?segmento= de la home)', () => {
    render(<FilteredMotoList motos={motos} segmentos={[{ value: 'trial', label: 'Trial' }]} initialSegmento="trial" />);
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByText('Sherco 300 ST')).toBeInTheDocument();
  });
});

describe('ProductCard', () => {
  const casco = MOCK_EQUIPMENT.find((p) => p.slug === 'demo-casco-integral')!;
  const jet = MOCK_EQUIPMENT.find((p) => p.slug === 'demo-casco-jet')!;

  it('muestra marca, precio, precio anterior y descuento', () => {
    render(<ProductCard product={casco} />);
    expect(screen.getByText('Marca Demo')).toBeInTheDocument();
    expect(screen.getByText('129,90 €')).toBeInTheDocument();
    expect(screen.getByText('159,90 €')).toBeInTheDocument();
    expect(screen.getByText('-19%')).toBeInTheDocument();
  });

  it('lleva a la ficha con la talla filtrada ya puesta', () => {
    const { rerender } = render(<ProductCard product={casco} sizes={['M']} />);
    expect(screen.getByRole('link')).toHaveAttribute('href', `${casco.url}?talla=M`);
    rerender(<ProductCard product={casco} />);
    expect(screen.getByRole('link')).toHaveAttribute('href', casco.url);
  });

  it('producto agotado: lo dice y tacha las tallas', () => {
    render(<ProductCard product={jet} />);
    expect(screen.getByText('Agotado')).toBeInTheDocument();
    expect(screen.getAllByText(/agotada$/)).toHaveLength(jet.sizes.length);
  });
});

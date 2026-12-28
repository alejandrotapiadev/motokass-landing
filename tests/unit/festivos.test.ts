import { describe, it, expect } from 'vitest';
import { esFestivo, esDiaCerrado, toDateStr } from '@/utils/festivos';

const dia = (iso: string) => new Date(`${iso}T12:00:00`);

function festivosDe(anio: number): string[] {
  const fechas: string[] = [];
  for (const d = new Date(anio, 0, 1, 12); d.getFullYear() === anio; d.setDate(d.getDate() + 1)) {
    if (esFestivo(d)) fechas.push(toDateStr(d));
  }
  return fechas;
}

describe('festivos de Ávila', () => {
  it.each([2026, 2027])('%i tiene los 14 festivos legales', (anio) => {
    expect(festivosDe(anio)).toHaveLength(14);
  });

  it('2027 coincide con el BOCYL y el BOP de Ávila', () => {
    expect(festivosDe(2027)).toEqual([
      '2027-01-01', '2027-01-06', '2027-03-25', '2027-03-26', '2027-04-23',
      '2027-05-01', '2027-05-03', '2027-08-16', '2027-10-12', '2027-10-15',
      '2027-11-01', '2027-12-06', '2027-12-08', '2027-12-25',
    ]);
  });

  it('cierra en festivo y fin de semana, y abre los demás días', () => {
    expect(esDiaCerrado(dia('2027-01-06'))).toBe(true);  // Reyes, miércoles
    expect(esDiaCerrado(dia('2027-01-09'))).toBe(true);  // sábado
    expect(esDiaCerrado(dia('2027-01-07'))).toBe(false); // jueves laborable
  });
});

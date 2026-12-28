import { describe, it, expect } from 'vitest';
import { addBusinessDays, betweenDays, eitherDay, longDay, madridClock, pickupPromise, readyText, relativeDay, shippingPromise } from '@/lib/commerce/delivery';
import { checkPostalCode, provinceOf, townsOf } from '@/lib/commerce/postal';

/** Hora de Madrid en enero (UTC+1). */
const at = (day: string, time: string) => new Date(`${day}T${time}:00+01:00`);

describe('entrega a domicilio', () => {
  it('martes antes del corte: sale hoy y llega jueves o viernes', () => {
    const p = shippingPromise(at('2027-01-12', '11:42'))!;
    expect(p).toEqual({ dispatch: '2027-01-12', from: '2027-01-14', to: '2027-01-15', cutoffToday: '13:00' });
    expect(betweenDays(p.from, p.to)).toBe('entre el jueves 14 y el viernes 15 de enero');
    expect(eitherDay(p.from, p.to)).toBe('el jueves 14 o el viernes 15');
  });

  it('a la hora de corte exacta ya sale al día siguiente', () => {
    expect(shippingPromise(at('2027-01-12', '12:59'))!.dispatch).toBe('2027-01-12');
    expect(shippingPromise(at('2027-01-12', '13:00'))!).toMatchObject({ dispatch: '2027-01-13', cutoffToday: null });
  });

  it('el viernes corta a las 12:00 y después sale el lunes', () => {
    expect(shippingPromise(at('2027-01-15', '11:59'))!).toMatchObject({ dispatch: '2027-01-15', from: '2027-01-19', cutoffToday: '12:00' });
    expect(shippingPromise(at('2027-01-15', '12:00'))!.dispatch).toBe('2027-01-18');
  });

  it('salta fines de semana y festivos (Reyes)', () => {
    expect(shippingPromise(at('2027-01-05', '18:00'))!).toMatchObject({ dispatch: '2027-01-07', from: '2027-01-11', to: '2027-01-12' });
    expect(addBusinessDays('2027-01-09', 0)).toBe('2027-01-11');
  });

  it('usa la hora de Madrid aunque el servidor vaya en UTC', () => {
    // 23:30 UTC del 12 es ya el 13 en Madrid; en verano son dos horas
    expect(madridClock(new Date('2027-01-12T23:30:00Z'))).toEqual({ day: '2027-01-13', minutes: 30 });
    expect(madridClock(new Date('2027-07-12T11:30:00Z')).minutes).toBe(13 * 60 + 30);
  });

  it('suma los días del proveedor si no hay stock', () => {
    expect(shippingPromise(at('2027-01-12', '10:00'), undefined, 5)).toMatchObject({ dispatch: '2027-01-19', cutoffToday: null });
  });

  it('escribe bien un rango entre dos meses', () => {
    expect(betweenDays('2027-04-30', '2027-05-04')).toBe('entre el viernes 30 de abril y el martes 4 de mayo');
    expect(betweenDays('2027-04-30', '2027-04-30')).toBe('el viernes 30 de abril');
  });
});

describe('recogida en Ávila', () => {
  it('en horario de tienda, lista el siguiente día laborable', () => {
    const now = at('2027-01-12', '11:42');
    const day = pickupPromise(now)!;
    expect(day).toBe('2027-01-13');
    expect(relativeDay(day, now)).toBe('mañana');
    expect(readyText(day, now)).toBe('mañana, miércoles 13 de enero');
  });

  it('el viernes por la mañana, el lunes; con la tienda cerrada, un día más', () => {
    const fri = at('2027-01-15', '10:00');
    expect(relativeDay(pickupPromise(fri)!, fri)).toBe('el lunes');
    expect(pickupPromise(at('2027-01-15', '15:00'))).toBe('2027-01-19');
    expect(pickupPromise(at('2027-01-16', '10:00'))).toBe('2027-01-19');
    expect(longDay('2027-01-19')).toBe('martes 19 de enero');
  });
});

describe('códigos postales', () => {
  it('distingue incompleto, inválido, fuera de zona y correcto', () => {
    expect(checkPostalCode('280')).toBe('incomplete');
    expect(checkPostalCode('28045')).toBe('ok');
    expect(checkPostalCode('07001')).toBe('not_served');
    expect(checkPostalCode('35001')).toBe('not_served');
    expect(checkPostalCode('99999')).toBe('invalid');
    expect(checkPostalCode('2804a')).toBe('invalid');
    expect(provinceOf('05003')).toBe('Ávila');
  });

  it('carga cada provincia una sola vez y no falla sin red', async () => {
    let calls = 0;
    const load = (async () => { calls++; return { ok: true, json: async () => ({ '05003': ['Ávila'] }) }; }) as unknown as typeof fetch;
    expect(await townsOf('05003', load)).toEqual(['Ávila']);
    expect(await townsOf('05999', load)).toEqual([]);
    expect(calls).toBe(1);
    const down = (async () => { throw new Error('sin red'); }) as unknown as typeof fetch;
    expect(await townsOf('28045', down)).toEqual([]);
  });
});

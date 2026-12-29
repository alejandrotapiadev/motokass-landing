import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { APIContext, APIRoute } from 'astro';

const db = vi.hoisted(() => ({ insert: vi.fn(), rows: [] as unknown[] }));
const send = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ default: { from: () => ({ insert: db.insert }) } }));
vi.mock('@/lib/commerce/server', async (original) => ({ ...(await original<object>()), sendWithResend: send }));

import { appointmentSchema, bookableWeeks, hoursFor } from '@/lib/appointments';
import { appointmentConfirmed, appointmentForStore, appointmentReceived, contactEmail } from '@/lib/email/form-emails';
import { contactSchema, emailField, optionalPhone } from '@/lib/forms';
import { openState } from '@/lib/opening';
import { POST as contacto } from '@/pages/api/contacto';
import { POST as cita } from '@/pages/api/agendar-cita';

// Martes 5 de enero de 2027, 09:30 en Madrid. El 6 es festivo y el 8, viernes.
const NOW = new Date('2027-01-05T08:30:00Z');

describe('campos comunes', () => {
  it.each(['cliente@gmail.com', 'user+tag@domain.co.uk'])('acepta %s', (email) => {
    expect(emailField.safeParse(email).success).toBe(true);
  });
  it.each(['noarrobadominio', '@sinusuario.com', 'sindominio@', '', 'espacios @mail.com'])('rechaza «%s»', (email) => {
    expect(emailField.safeParse(email).success).toBe(false);
  });
  it('el teléfono opcional puede ir vacío, pero no a medias', () => {
    expect(optionalPhone.parse('')).toBeNull();
    expect(optionalPhone.parse('920 25 40 44')).toBe('920 25 40 44');
    expect(optionalPhone.safeParse('920 25').success).toBe(false);
  });
});

describe('contacto', () => {
  const base = { name: 'Ana López', email: 'ana@mail.com', topic: 'moto', message: 'Quiero información sobre la Rieju.' };

  it('acepta un mensaje normal', () => {
    expect(contactSchema.parse(base)).toMatchObject({ name: 'Ana López', phone: null, topic: 'moto', moto: null });
  });
  it('pide nombre, email y un mensaje con sentido', () => {
    expect(contactSchema.safeParse({ ...base, name: '' }).success).toBe(false);
    expect(contactSchema.safeParse({ ...base, email: 'mal' }).success).toBe(false);
    expect(contactSchema.safeParse({ ...base, message: 'Hola' }).success).toBe(false);
    expect(contactSchema.safeParse({ ...base, message: 'a'.repeat(4001) }).success).toBe(false);
  });
  it('desde una ficha de moto, el mensaje es opcional', () => {
    expect(contactSchema.safeParse({ ...base, message: '', moto: 'Rieju MR Pro 300' }).success).toBe(true);
  });
  it('un tema desconocido no bloquea el mensaje', () => {
    expect(contactSchema.parse({ ...base, topic: 'xxx' }).topic).toBe('otro');
  });
  it('el email escapa lo que escribe el visitante', () => {
    const mail = contactEmail(contactSchema.parse({ ...base, name: '<b>Ana</b>', message: '<script>alert(1)</script>' }));
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;b&gt;Ana&lt;/b&gt;');
    expect(mail.replyTo).toBe('ana@mail.com');
  });
});

describe('horario', () => {
  it.each([
    ['2027-01-05T08:30:00Z', false, 'Cerrado. Abrimos hoy a las 10:00'],
    ['2027-01-05T10:00:00Z', true, 'Abierto hasta las 13:45'],
    ['2027-01-05T13:00:00Z', false, 'Cerrado. Abrimos hoy a las 15:30'],
    // Mañana es Reyes: abre el jueves
    ['2027-01-05T19:00:00Z', false, 'Cerrado. Abrimos el jueves a las 10:00'],
    // Viernes por la tarde: abre el lunes
    ['2027-01-08T16:00:00Z', false, 'Cerrado. Abrimos el lunes a las 10:00'],
  ])('%s', (iso, open, text) => {
    expect(openState(new Date(iso))).toEqual({ open, text });
  });
});

describe('huecos del taller', () => {
  it('un día normal ofrece mañana y tarde', () => {
    expect(hoursFor('2027-01-07', NOW)).toEqual(['10:00', '11:00', '12:00', '13:00', '15:30', '16:00', '17:00', '18:00']);
  });
  it('los viernes solo por la mañana', () => {
    expect(hoursFor('2027-01-08', NOW)).toEqual(['10:00', '11:00', '12:00', '13:00']);
  });
  it('hoy, solo lo que queda con una hora de margen', () => {
    expect(hoursFor('2027-01-05', NOW)[0]).toBe('11:00');
  });
  it('ni festivos, ni fines de semana, ni pasado, ni demasiado lejos', () => {
    for (const day of ['2027-01-06', '2027-01-09', '2027-01-04', '2027-06-01']) expect(hoursFor(day, NOW)).toEqual([]);
  });
  it('las semanas van de lunes a viernes y marcan el festivo', () => {
    const [first] = bookableWeeks(NOW);
    expect(first.map((d) => d.day)).toEqual(['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08']);
    expect(first.map((d) => d.hours.length > 0)).toEqual([false, true, false, true, true]);
    expect(first[2].holiday).toBe(true);
  });
  it('un viernes por la tarde empieza en la semana siguiente', () => {
    expect(bookableWeeks(new Date('2027-01-08T15:00:00Z'))[0][0].day).toBe('2027-01-11');
  });
});

describe('cita', () => {
  const base = { motivo: 'revision', fecha: '2027-01-07', hora: '10:00', nombre: 'Juan García', email: 'juan@mail.com', telefono: '', vehiculo: 'Rieju MR PRO', resumen: '' };
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
  afterEach(() => vi.useRealTimers());

  it('acepta un hueco libre', () => {
    expect(appointmentSchema.parse(base)).toMatchObject({ fecha: '2027-01-07', hora: '10:00', telefono: null, resumen: null });
  });
  it.each([
    [{ motivo: 'inventado' }, /qué necesitas/i], [{ fecha: '' }, /día/i], [{ fecha: '2020-01-01' }, /otro hueco/i], [{ hora: '20:00' }, /otro hueco/i],
    [{ fecha: '2027-01-08', hora: '16:00' }, /otro hueco/i], [{ nombre: ' ' }, /nombre/i], [{ email: 'mal' }, /email/i], [{ vehiculo: '' }, /moto/i],
  ])('rechaza %o', (over, message) => {
    const r = appointmentSchema.safeParse({ ...base, ...over });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0].message).toMatch(message);
  });
  it('el email al cliente no promete lo que aún no está confirmado', () => {
    const data = appointmentSchema.parse(base);
    expect(appointmentReceived(data).subject).toBe('Hemos recibido tu petición de cita');
    expect(appointmentReceived(data).html).toContain('jueves 7 de enero, 10:00');
    expect(appointmentConfirmed(data).subject).toBe('Cita confirmada: jueves 7 de enero, 10:00');
    expect(appointmentForStore(data, false, 'https://x').html).toContain('No se ha podido guardar');
  });
});

describe('rutas de los formularios', () => {
  let ip = 0;
  const call = async (route: APIRoute, body: unknown, origin = 'http://localhost') => {
    // La petición de prueba no deja poner Origin: se simula solo lo que usa la ruta
    const headers = new Map([['origin', origin], ['x-forwarded-for', `10.9.0.${++ip}`]]);
    const request = { url: 'http://localhost/api', headers: { get: (k: string) => headers.get(k) ?? null }, text: async () => JSON.stringify(body) };
    return (await route({ request } as unknown as APIContext)) as Response;
  };
  const contact = { name: 'Ana', email: 'ana@mail.com', message: 'Una pregunta larga' };
  const booking = { motivo: 'revision', fecha: '2027-01-07', hora: '10:00', nombre: 'Juan', email: 'juan@mail.com', vehiculo: 'Rieju' };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    send.mockReset().mockResolvedValue(undefined);
    db.insert.mockReset().mockResolvedValue({ error: null });
  });
  afterEach(() => vi.useRealTimers());

  it('rechaza lo que viene de otra web', async () => {
    expect((await call(contacto, contact, 'https://otra.com')).status).toBe(403);
    expect(send).not.toHaveBeenCalled();
  });
  it('contacto: si el correo no sale, no dice que sí', async () => {
    send.mockRejectedValue(new Error('caído'));
    const res = await call(contacto, contact);
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain('920 25 40 44');
  });
  it('cita: se guarda y salen los dos emails', async () => {
    expect((await call(cita, booking)).status).toBe(200);
    expect(db.insert).toHaveBeenCalledWith([expect.objectContaining({ nombre: 'Juan', fecha: '2027-01-07' })]);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('cita guardada: un fallo del correo no se le cuenta como error', async () => {
    send.mockRejectedValue(new Error('caído'));
    expect((await call(cita, booking)).status).toBe(200);
  });
  it('cita sin base de datos: basta con el email a la tienda', async () => {
    db.insert.mockResolvedValue({ error: { message: 'caída' } });
    expect((await call(cita, booking)).status).toBe(200);
    send.mockRejectedValue(new Error('caído'));
    expect((await call(cita, booking)).status).toBe(502);
  });
});

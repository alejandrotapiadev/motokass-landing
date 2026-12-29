/** Citas del taller (solo servidor). */
import type { Day } from "../commerce/delivery";
import { SERVICES } from "../appointments";

export const APPOINTMENT_STATES = { pendiente: "Sin confirmar", confirmada: "Confirmada", completada: "Hecha", cancelada: "Cancelada" } as const;
export type AppointmentState = keyof typeof APPOINTMENT_STATES;

export const serviceLabel = (motivo: string): string => SERVICES[motivo as keyof typeof SERVICES]?.label ?? motivo;

export interface Appointment {
  id: string;
  nombre: string;
  email: string;
  telefono: string | null;
  fecha: Day;
  hora: string;
  vehiculo: string;
  motivo: string;
  resumen: string | null;
  estado: AppointmentState;
}

export const APPOINTMENT_TABS = { proximas: "Próximas", pendientes: "Sin confirmar", pasadas: "Pasadas", todas: "Todas" } as const;
export type AppointmentTab = keyof typeof APPOINTMENT_TABS;

const COLUMNS = "id,nombre,email,telefono,fecha,hora,vehiculo,motivo,resumen,estado";
const table = async () => (await import("../supabase")).default.from("citas");

export async function listAppointments(tab: AppointmentTab, today: Day, limit = 50, offset = 0): Promise<{ total: number; appointments: Appointment[] }> {
  let q = (await table()).select(COLUMNS, { count: "exact" });
  if (tab === "proximas") q = q.gte("fecha", today).neq("estado", "cancelada");
  if (tab === "pendientes") q = q.gte("fecha", today).eq("estado", "pendiente");
  if (tab === "pasadas") q = q.lt("fecha", today);
  const ascending = tab === "proximas" || tab === "pendientes";
  const { data, error, count } = await q.order("fecha", { ascending }).order("hora", { ascending: true }).range(offset, offset + limit - 1);
  if (error) throw new Error(error.message);
  return { total: count ?? 0, appointments: ((data ?? []) as Appointment[]).map((c) => ({ ...c, estado: c.estado in APPOINTMENT_STATES ? c.estado : "pendiente" })) };
}

/** null si la cita ya no existe. */
export async function setAppointmentState(id: string, state: AppointmentState): Promise<Appointment | null> {
  const { data, error } = await (await table()).update({ estado: state }).eq("id", id).select(COLUMNS);
  if (error) throw new Error(error.message);
  return (data as Appointment[] | null)?.[0] ?? null;
}

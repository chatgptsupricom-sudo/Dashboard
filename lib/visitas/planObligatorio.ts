/**
 * Plan de visitas obligatorio (ticket #10, dic-2026; decidido con Gerencia de
 * Ventas): cada asesor carga el plan de la semana hasta el primer día hábil de
 * la semana a las 10:00, hora de su sede. Si no lo carga:
 *  - le llega un correo con su gerencia en copia (lib/visitas/planObligatorioDatos.ts),
 *  - ve un aviso fijo en todas sus pantallas hasta cargarlo (components/visitas/AvisoPlanSemana.tsx),
 *  - sale en la lista de faltantes de la gerencia,
 *  - y la semana cuenta 0 % en la Cobertura territorial: suma su meta de la
 *    semana a las visitas planificadas, sin ninguna realizada.
 * Con feriados (calendario de Asistencia de RRHH, `biometrico_dias`) la meta
 * baja en proporción a los días hábiles y el plazo pasa al primer día hábil.
 * Una semana sin días hábiles no exige plan.
 *
 * Todo lo de aquí es puro: lo usan el servidor, la pantalla y el chequeo
 * `node scripts/check-plan-visitas.cjs`.
 */

/** Primera semana obligatoria: las de antes no cuentan 0 % (no se recalcula lo pasado). */
export const OBLIGATORIO_DESDE = "2027-01-04";
export const META_VISITAS_BASE = 7;
export const HORA_PLAZO = "10:00";

export const ZONA_SEDE: Record<number, string> = { 9: "America/Caracas", 10: "America/Caracas", 7: "America/Panama" };

const ymdUTC = (d: Date) => d.toISOString().slice(0, 10);
export function sumarDias(fecha: string, n: number): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return ymdUTC(d);
}

/** "YYYY-MM-DD HH:mm" en la hora de la sede. */
export function ahoraEnSede(companyId: number, ahora = new Date()): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: ZONA_SEDE[companyId] || "America/Caracas",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(ahora).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** Lunes de la semana de una fecha "YYYY-MM-DD". */
export function lunesDeFecha(fecha: string): string {
  const dia = new Date(`${fecha}T00:00:00Z`).getUTCDay();
  return sumarDias(fecha, -((dia + 6) % 7));
}

/** Lunes a viernes de la semana que no son feriado. */
export function diasHabiles(lunes: string, feriados: Set<string>): string[] {
  return [0, 1, 2, 3, 4].map((i) => sumarDias(lunes, i)).filter((f) => !feriados.has(f));
}

/** Meta de visitas de la semana: 7 × días hábiles ÷ 5, redondeado. */
export function metaSemana(lunes: string, feriados: Set<string>): number {
  return Math.round((META_VISITAS_BASE * diasHabiles(lunes, feriados).length) / 5);
}

export interface EstadoSemana {
  lunes: string;
  /** false = semana anterior a OBLIGATORIO_DESDE o sin días hábiles. */
  obligatoria: boolean;
  meta: number;
  diasHabiles: number;
  /** "YYYY-MM-DD" del plazo (a las HORA_PLAZO); null si no es obligatoria. */
  plazo: string | null;
  vencido: boolean;
}

export function estadoSemana(lunes: string, feriados: Set<string>, ahoraSede: string): EstadoSemana {
  const habiles = diasHabiles(lunes, feriados);
  const obligatoria = lunes >= OBLIGATORIO_DESDE && habiles.length > 0;
  const plazo = obligatoria ? habiles[0] : null;
  return {
    lunes,
    obligatoria,
    meta: metaSemana(lunes, feriados),
    diasHabiles: habiles.length,
    plazo,
    vencido: !!plazo && ahoraSede >= `${plazo} ${HORA_PLAZO}`,
  };
}

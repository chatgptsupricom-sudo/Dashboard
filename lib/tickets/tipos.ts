/**
 * Tickets de soporte del panel (/tickets): cualquier usuario reporta una falla,
 * pide una mejora o una ayuda con el panel, y el equipo de soporte los atiende
 * en el orden de una sola cola. El orden lo decide Gabriel Camacho.
 *
 * No confundir con los "tickets" de RMA (casos de servicio técnico del portal).
 *
 * Reglas puras (sin base ni sesión), las usan el servidor y la pantalla.
 * Chequeo: node scripts/check-tickets.cjs
 */

/**
 * Quién ordena la cola y cambia la prioridad, por correo de login. Nadie más,
 * tampoco el SuperAdmin. Para sumar a otra persona se agrega aquí.
 */
export const ORDENAN_COLA = ["gabriel.camacho@supricom.com"];

/**
 * Equipo de soporte mientras nadie lo haya guardado desde la pantalla
 * (tabla `tickets_equipo`; lo cambian Gabriel y el SuperAdmin).
 */
export const EQUIPO_INICIAL = ["webmaster02@supricom.com.ve", "lino@supricom.com.ve", "dmedina@supricom.com.ve"];

export type Tono = "verde" | "rojo" | "ambar" | "azul" | "gris";

export type Prioridad = "critica" | "alta" | "media" | "baja";
/** De la que se atiende primero a la última. `ayuda` es lo que lee quien abre el ticket. */
export const PRIORIDADES: Record<Prioridad, { etiqueta: string; ayuda: string; tono: Tono; nivel: number }> = {
  critica: { etiqueta: "Crítica", ayuda: "No puedo trabajar", tono: "rojo", nivel: 0 },
  alta: { etiqueta: "Alta", ayuda: "Trabajo, pero con un problema serio", tono: "ambar", nivel: 1 },
  media: { etiqueta: "Media", ayuda: "Me retrasa, pero puedo seguir", tono: "azul", nivel: 2 },
  baja: { etiqueta: "Baja", ayuda: "Puede esperar", tono: "gris", nivel: 3 },
};

export type TipoTicket = "falla" | "datos" | "acceso" | "mejora" | "duda";
export const TIPOS: Record<TipoTicket, string> = {
  falla: "Algo no funciona",
  datos: "Un dato está mal",
  acceso: "Acceso o permisos",
  mejora: "Mejora o función nueva",
  duda: "Duda de cómo usarlo",
};

export type EstadoTicket = "nuevo" | "en_proceso" | "esperando" | "resuelto" | "no_procede" | "retirado";
export const ESTADOS: Record<EstadoTicket, { etiqueta: string; tono: Tono }> = {
  nuevo: { etiqueta: "Sin atender", tono: "ambar" },
  en_proceso: { etiqueta: "En proceso", tono: "azul" },
  esperando: { etiqueta: "Espera tu respuesta", tono: "rojo" },
  resuelto: { etiqueta: "Resuelto", tono: "verde" },
  no_procede: { etiqueta: "No procede", tono: "gris" },
  retirado: { etiqueta: "Retirado", tono: "gris" },
};
/** Los que están en la cola. */
export const ABIERTOS: EstadoTicket[] = ["nuevo", "en_proceso", "esperando"];
export const estaAbierto = (e: EstadoTicket) => ABIERTOS.includes(e);

/** "Espera tu respuesta" se lee desde quien lo abrió; para soporte es del usuario. */
export const etiquetaEstado = (e: EstadoTicket, esMio: boolean) =>
  e === "esperando" && !esMio ? "Espera al usuario" : ESTADOS[e].etiqueta;

/** Estados que pone soporte. `nota` = el texto que exige (lo lee quien abrió el ticket). */
export const ESTADOS_SOPORTE: Partial<Record<EstadoTicket, { accion: string; nota: string | null }>> = {
  en_proceso: { accion: "Poner en proceso", nota: null },
  esperando: { accion: "Pedir información", nota: "Escribe qué necesitas que te responda." },
  resuelto: { accion: "Resolver", nota: "Escribe qué se hizo." },
  no_procede: { accion: "No procede", nota: "Escribe por qué no procede." },
};

export type Ticket = {
  id: number;
  titulo: string;
  descripcion: string;
  tipo: TipoTicket;
  /** Sección del panel, "Área · Nombre" ("" = todo el panel u otra). */
  seccion: string;
  prioridad: Prioridad;
  /** La que eligió quien lo abrió; Gabriel puede haber puesto otra. */
  prioridad_pedida: Prioridad;
  estado: EstadoTicket;
  /** Puesto en la cola, desde 1. 0 = cerrado. */
  posicion: number;
  solicitante_email: string;
  solicitante_nombre: string;
  solicitante_rol: string;
  solicitante_cids: number | null;
  asignado_email: string | null;
  asignado_nombre: string | null;
  /** Hay algo que el solicitante / soporte todavía no abrió. */
  nov_solicitante: boolean;
  nov_soporte: boolean;
  created_at: string | null;
  actualizado_at: string | null;
  cerrado_at: string | null;
};

export type EventoTicket = {
  id: number;
  accion: string;
  detalle: string;
  /** Nota que solo ve soporte. */
  interno: boolean;
  usuario_email: string;
  usuario_nombre: string;
  created_at: string | null;
};

export type AdjuntoTicket = { id: number; nombre: string; mime: string; tamano: number };
export type MiembroEquipo = { email: string; nombre: string };

export const MAX_ADJUNTO = 8 * 1024 * 1024;
export const MAX_ADJUNTOS = 10;
/** Extensión → tipo con que se sirve (nunca el que dice el navegador). */
export const EXTENSIONES_ADJUNTO: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/* ------------------------------------------------------------- permisos */

export type PermisosTicket = {
  /** Mueve la cola y cambia prioridades. */
  ordena: boolean;
  /** Es del equipo de soporte. */
  atiende: boolean;
  /** Cambia estados y asigna (soporte y quien ordena). */
  gestiona: boolean;
  /** Ve los tickets de todos. */
  veTodo: boolean;
  /** Elige quién es del equipo de soporte. */
  configura: boolean;
};

const normCorreo = (c: unknown) => String(c ?? "").toLowerCase().trim();

export function permisosDe(correo: unknown, rol: unknown, equipo: string[]): PermisosTicket {
  const c = normCorreo(correo);
  const esSuper = String(rol ?? "").toLowerCase().trim() === "superadmin";
  const ordena = !!c && ORDENAN_COLA.includes(c);
  const atiende = !!c && equipo.includes(c);
  return { ordena, atiende, gestiona: ordena || atiende, veTodo: ordena || atiende || esSuper, configura: ordena || esSuper };
}

/* ------------------------------------------------------------- la cola */

export type EnCola = { id: number; prioridad: Prioridad };

/**
 * Dónde entra un ticket a la cola: donde menos contradiga las prioridades
 * (más urgentes o iguales delante, menos urgentes detrás) y, si da lo mismo,
 * lo más atrás posible. En una cola sin tocar es detrás del último de su
 * prioridad; en una que Gabriel acomodó a mano, lo acomodado conserva su orden
 * y un ticket suelto fuera de lugar no arrastra a los que entran.
 *
 * Si ya estaba en la cola y le cambiaron la prioridad se recoloca, pero subirla
 * nunca lo atrasa y bajarla nunca lo adelanta.
 */
export function ubicarEnCola(cola: EnCola[], ticket: EnCola): number[] {
  const nivel = (t: EnCola) => PRIORIDADES[t.prioridad].nivel;
  const resto = cola.filter((t) => t.id !== ticket.id);
  const mio = nivel(ticket);

  // Contradicciones si va en el puesto i: los que debían ir delante y quedan
  // detrás, más los que debían ir detrás y quedan delante.
  let cuesta = resto.filter((t) => nivel(t) <= mio).length;
  let menor = cuesta;
  let puesto = 0;
  resto.forEach((t, i) => {
    cuesta += nivel(t) <= mio ? -1 : 1;
    if (cuesta <= menor) {
      menor = cuesta;
      puesto = i + 1;
    }
  });

  const estaba = cola.findIndex((t) => t.id === ticket.id);
  if (estaba >= 0) {
    const antes = nivel(cola[estaba]);
    if (mio < antes) puesto = Math.min(puesto, estaba);
    if (mio > antes) puesto = Math.max(puesto, estaba);
  }
  const ids = resto.map((t) => t.id);
  ids.splice(puesto, 0, ticket.id);
  return ids;
}

/**
 * Mueve un ticket justo delante de otro (`antesDe` null = al final). Se dice
 * delante de cuál y no un número de puesto: si mientras tanto entró o se cerró
 * otro, el ticket igual queda donde se soltó. null = alguno ya no está en la cola.
 */
export function moverEnCola(ids: number[], id: number, antesDe: number | null): number[] | null {
  if (!ids.includes(id) || (antesDe !== null && !ids.includes(antesDe))) return null;
  if (antesDe === id) return ids;
  const resto = ids.filter((x) => x !== id);
  resto.splice(antesDe === null ? resto.length : resto.indexOf(antesDe), 0, id);
  return resto;
}

/* ------------------------------------------------------------- validación */

const texto = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const es = <T extends string>(v: unknown, mapa: Record<T, unknown>): v is T =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(mapa, v);

export type NuevoTicket = Pick<Ticket, "titulo" | "descripcion" | "tipo" | "seccion" | "prioridad">;

/** Los datos limpios, o el error que se le muestra a quien lo abre. */
export function validarTicket(b: any): { ticket: NuevoTicket } | { error: string } {
  const titulo = texto(b?.titulo, 160);
  if (titulo.length < 5) return { error: "Escribe en pocas palabras qué pasa." };
  if (!es(b?.tipo, TIPOS)) return { error: "Elige qué necesitas." };
  if (!es(b?.prioridad, PRIORIDADES)) return { error: "Elige cuánto te afecta." };
  const descripcion = texto(b?.descripcion, 6000);
  if (descripcion.length < 10) return { error: "Cuéntanos con más detalle qué pasa o qué necesitas." };
  return { ticket: { titulo, descripcion, tipo: b.tipo, seccion: texto(b?.seccion, 160), prioridad: b.prioridad } };
}

export const esPrioridad = (v: unknown): v is Prioridad => es(v, PRIORIDADES);

/* ------------------------------------------------------------- tiempos */

/** "3 h", "2 días": lo que pasó entre dos momentos (hasta ahora si falta el segundo). */
export function duracion(desde: string | null, hasta: string | null = null, ahora = Date.now()): string {
  if (!desde) return "";
  return textoMs((hasta ? Date.parse(hasta) : ahora) - Date.parse(desde));
}

export function textoMs(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 1) return "un momento";
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h`;
  const d = Math.round(h / 24);
  return `${d} día${d === 1 ? "" : "s"}`;
}

/** Promedio en ms de abierto → resuelto; null sin resueltos. */
export function promedioResolucion(lista: Pick<Ticket, "estado" | "created_at" | "cerrado_at">[]): number | null {
  const ms = lista
    .filter((t) => t.estado === "resuelto" && t.created_at && t.cerrado_at)
    .map((t) => Date.parse(t.cerrado_at!) - Date.parse(t.created_at!));
  return ms.length ? ms.reduce((a, b) => a + b, 0) / ms.length : null;
}

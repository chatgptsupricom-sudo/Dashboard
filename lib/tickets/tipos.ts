/**
 * Tickets de soporte del panel (/tickets). Cualquier usuario reporta una falla,
 * pide una mejora o una implementación nueva desde el ítem anclado del menú, y
 * los desarrolladores del panel (Lino, Riccardo y Dario) los atienden en un
 * tablero de tarjetas que se abre desde el header. Gabriel Camacho también ve
 * el tablero y es el único que cambia el orden y la prioridad a mano.
 *
 * La prioridad la propone la IA al crearse el ticket (lib/tickets/prioridad.ts);
 * mientras tanto, o si la IA no responde, la de `prioridadPorReglas`.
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
 * Los desarrolladores del panel: atienden los tickets, ven el tablero en el
 * header y reciben el correo de cada ticket nuevo (los destinatarios del
 * correo están también en el nodo «Armar correo» del flujo de n8n,
 * scripts/n8n-tickets-nuevo.json).
 */
export const DESARROLLADORES: { email: string; nombre: string }[] = [
  { email: "lino@supricom.com.ve", nombre: "Lino" },
  { email: "webmaster02@supricom.com.ve", nombre: "Riccardo" },
  { email: "dmedina@supricom.com.ve", nombre: "Dario" },
];

/**
 * Quienes le asignan un ticket a otra persona del equipo (Riccardo). Los demás
 * desarrolladores solo lo toman para sí. Gabriel (ORDENAN_COLA) también asigna.
 */
export const ASIGNAN = ["webmaster02@supricom.com.ve"];

export type Tono = "verde" | "rojo" | "ambar" | "azul" | "gris";

export type Prioridad = "critica" | "alta" | "media" | "baja";
/** De la que se atiende primero a la última. `ayuda` es lo que lee quien abre el ticket. */
export const PRIORIDADES: Record<Prioridad, { etiqueta: string; ayuda: string; tono: Tono; nivel: number }> = {
  critica: { etiqueta: "Crítica", ayuda: "No puedo trabajar", tono: "rojo", nivel: 0 },
  alta: { etiqueta: "Alta", ayuda: "Trabajo, pero con un problema serio", tono: "ambar", nivel: 1 },
  media: { etiqueta: "Media", ayuda: "Me retrasa, pero puedo seguir", tono: "azul", nivel: 2 },
  baja: { etiqueta: "Baja", ayuda: "Puede esperar", tono: "gris", nivel: 3 },
};

export type TipoTicket = "falla" | "mejora" | "implementacion";
export const TIPOS: Record<TipoTicket, { etiqueta: string; ayuda: string }> = {
  falla: { etiqueta: "Falla", ayuda: "Algo no funciona o un dato sale mal" },
  mejora: { etiqueta: "Mejora", ayuda: "Algo que ya existe y se puede hacer mejor" },
  implementacion: { etiqueta: "Implementación", ayuda: "Una función o sección nueva" },
};
/** Los tickets de antes tenían más tipos: se leen como uno de los tres. */
const TIPOS_ANTERIORES: Record<string, TipoTicket> = { datos: "falla", acceso: "falla", duda: "mejora" };
export const tipoVigente = (t: unknown): TipoTicket =>
  typeof t === "string" && Object.prototype.hasOwnProperty.call(TIPOS, t)
    ? (t as TipoTicket)
    : Object.prototype.hasOwnProperty.call(TIPOS_ANTERIORES, String(t))
      ? TIPOS_ANTERIORES[String(t)]
      : "falla";

/** De dónde salió la prioridad que tiene. */
export type OrigenPrioridad = "reglas" | "ia" | "manual";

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

/**
 * Cambios que le llegan por correo a quien abrió el ticket: le piden información
 * o se lo resuelven. No si el cambio lo hizo él mismo (un desarrollador con su
 * propio ticket).
 */
export const AVISAN_AL_USUARIO: EstadoTicket[] = ["esperando", "resuelto"];
export function avisaAlUsuario(estado: EstadoTicket, solicitante: string, quien: string): boolean {
  return AVISAN_AL_USUARIO.includes(estado) && solicitante.trim().toLowerCase() !== quien.trim().toLowerCase();
}

export type Ticket = {
  id: number;
  titulo: string;
  descripcion: string;
  tipo: TipoTicket;
  /** Sección del panel, "Área · Nombre" ("" = todo el panel u otra). */
  seccion: string;
  prioridad: Prioridad;
  /** Cuánto le afecta, según quien lo abrió (la prioridad la decide la IA o Gabriel). */
  prioridad_pedida: Prioridad;
  /** Por qué tiene esa prioridad, en una frase. */
  prioridad_motivo: string;
  prioridad_origen: OrigenPrioridad;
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

export const MB_ADJUNTO = 10;
export const MAX_ADJUNTO = MB_ADJUNTO * 1024 * 1024;
export const MAX_ADJUNTOS = 10;
/** Extensión → tipo con que se sirve (nunca el que dice el navegador). */
export const EXTENSIONES_ADJUNTO: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  zip: "application/zip",
  html: "text/html",
  htm: "text/html",
};

/** Solo imágenes y PDF se abren en el navegador. Lo demás se descarga, y un
 *  .html nunca se sirve como página: correría con la sesión del panel. */
export function descargaAdjunto(mime: string): { tipo: string; enLinea: boolean } {
  const enLinea = mime === "application/pdf" || mime.startsWith("image/");
  return { tipo: enLinea || mime !== "text/html" ? mime : "application/octet-stream", enLinea };
}

/* ------------------------------------------------------------- permisos */

export type PermisosTicket = {
  /** Mueve la cola y cambia prioridades (Gabriel). */
  ordena: boolean;
  /** Es desarrollador del panel: atiende los tickets. */
  atiende: boolean;
  /** Cambia estados (desarrolladores y quien ordena). */
  gestiona: boolean;
  /** Le asigna un ticket a otra persona del equipo (Riccardo y quien ordena). */
  asigna: boolean;
  /** Ve el tablero con los tickets de todos (desarrolladores y Gabriel). */
  veTodo: boolean;
};

const normCorreo = (c: unknown) => String(c ?? "").toLowerCase().trim();
export const esDesarrollador = (correo: unknown) => {
  const c = normCorreo(correo);
  return !!c && DESARROLLADORES.some((d) => d.email === c);
};

export function permisosDe(correo: unknown): PermisosTicket {
  const c = normCorreo(correo);
  const ordena = !!c && ORDENAN_COLA.includes(c);
  const atiende = esDesarrollador(c);
  const asigna = ordena || (!!c && ASIGNAN.includes(c));
  return { ordena, atiende, gestiona: ordena || atiende, asigna, veTodo: ordena || atiende };
}

type QuienLoTiene = { asignado_email: string | null; asignado_nombre: string | null };

/**
 * Si `miCorreo` puede poner el ticket en manos de `destino`. Tomarlo (destino =
 * uno mismo) lo hace cualquier desarrollador, pero solo si nadie lo tiene: así
 * nadie le quita la tarea a otro. Dárselo a otra persona, o quitárselo a quien
 * lo tiene, solo quien asigna (Riccardo). Devuelve el error o null.
 */
export function errorAsignar(p: PermisosTicket, miCorreo: string, t: QuienLoTiene, destino: string): string | null {
  const yo = normCorreo(miCorreo);
  const a = normCorreo(destino);
  if (!a) return "Elige a alguien del equipo.";
  if (a === normCorreo(t.asignado_email)) return a === yo ? "Ya lo tienes tú." : `Ya lo tiene ${t.asignado_nombre || a}.`;
  if (a !== yo) return p.asigna ? null : "Solo Riccardo le asigna tickets a otra persona.";
  if (!p.atiende && !p.asigna) return "Solo el equipo del panel toma tickets.";
  if (t.asignado_email && !p.asigna) return `Ya lo está haciendo ${t.asignado_nombre || t.asignado_email}. Pídele a Riccardo que te lo pase.`;
  return null;
}

/** Soltar un ticket (vuelve a «Sin atender»): quien lo tiene o quien asigna. */
export function errorSoltar(p: PermisosTicket, miCorreo: string, t: QuienLoTiene): string | null {
  if (!t.asignado_email) return "Nadie lo tiene todavía.";
  if (normCorreo(t.asignado_email) === normCorreo(miCorreo) || p.asigna) return null;
  return "Solo quien lo tiene o Riccardo pueden soltarlo.";
}

/* ------------------------------------------------------------- departamentos */

export type Departamento =
  | "direccion"
  | "ventas"
  | "finanzas"
  | "almacen"
  | "compras"
  | "marketing"
  | "rma"
  | "talento"
  | "bi"
  | "tecnologia"
  | "otro";

export const DEPARTAMENTOS: Record<Departamento, string> = {
  direccion: "Dirección",
  ventas: "Ventas",
  finanzas: "Administración y Cobranza",
  almacen: "Almacén y Logística",
  compras: "Compras",
  marketing: "Marketing y Diseño",
  rma: "Servicio técnico",
  talento: "Talento y Procesos",
  bi: "Inteligencia de Negocio",
  tecnologia: "Tecnología",
  otro: "Otro departamento",
};

const ROL_DEPARTAMENTO: Record<string, Departamento> = {
  superadmin: "direccion",
  audit: "direccion",
  seller: "ventas",
  "gerencia de ventas": "ventas",
  "asistente de ventas": "ventas",
  "gerente de marca": "ventas",
  "cuentas por cobrar": "finanzas",
  "administración": "finanzas",
  administracion: "finanzas",
  almacen: "almacen",
  "almacén": "almacen",
  seguridad: "almacen",
  "gerente de operaciones": "almacen",
  compras: "compras",
  adminleads: "marketing",
  marketing: "marketing",
  marketingmanagement: "marketing",
  "diseñador": "marketing",
  "marketing y contenido": "marketing",
  "marketing y electrodomesticos": "marketing",
  rma: "rma",
  "recursos humanos": "talento",
  procesos: "talento",
  "inteligencia de negocio": "bi",
  it: "tecnologia",
  programmers: "tecnologia",
};

/** El departamento desde el que se abrió el ticket, por el rol de quien lo abrió. */
export const departamentoDe = (rol: unknown): Departamento => {
  const r = String(rol ?? "").toLowerCase().trim();
  return Object.prototype.hasOwnProperty.call(ROL_DEPARTAMENTO, r) ? ROL_DEPARTAMENTO[r] : "otro";
};

/* ------------------------------------------------------------- prioridad por reglas */

const NIVELES: Prioridad[] = ["critica", "alta", "media", "baja"];
const subir = (p: Prioridad, n = 1) => NIVELES[Math.max(0, NIVELES.indexOf(p) - n)];
const bajar = (p: Prioridad, n = 1) => NIVELES[Math.min(3, NIVELES.indexOf(p) + n)];
const sinAcentos = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Palabras que dicen que una falla para la operación o toca dinero. */
const BLOQUEA = /\b(no (puedo|deja|carga|abre|entra|guarda|sale)|bloquead|caid|pantalla en blanco|error 500|nadie puede|todos los usuarios)/;
const DINERO = /\b(factur|cobr|pago|pagos|despach|odoo|inventario|precio|nota de credito|cliente)/;

/**
 * La prioridad que se le pone al ticket apenas entra, y la de respaldo si la IA
 * no responde. Una falla es tan urgente como dice quien la sufre (y una más si
 * bloquea o toca dinero); una mejora nunca es crítica y baja un nivel; una
 * implementación es media si le afecta mucho y si no baja.
 */
export function prioridadPorReglas(t: { tipo: TipoTicket; prioridad_pedida: Prioridad; titulo: string; descripcion: string }): {
  prioridad: Prioridad;
  motivo: string;
} {
  const texto = sinAcentos(`${t.titulo} ${t.descripcion}`);
  const pedida = t.prioridad_pedida;
  if (t.tipo === "falla") {
    const bloquea = BLOQUEA.test(texto);
    const dinero = DINERO.test(texto);
    const p = bloquea && (dinero || pedida !== "baja") ? subir(pedida) : pedida;
    const motivo = bloquea
      ? `Falla que no deja trabajar${dinero ? " y toca la operación (ventas, cobros, inventario u Odoo)" : ""}.`
      : `Falla; quien la reporta dice: «${PRIORIDADES[pedida].ayuda.toLowerCase()}».`;
    return { prioridad: p, motivo };
  }
  if (t.tipo === "mejora") {
    return { prioridad: pedida === "critica" ? "alta" : bajar(pedida), motivo: "Mejora de algo que ya funciona: va después de las fallas." };
  }
  return {
    prioridad: pedida === "critica" || pedida === "alta" ? "media" : "baja",
    motivo: "Implementación nueva: se planifica después de las fallas y mejoras urgentes.",
  };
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
  if (!es(b?.tipo, TIPOS)) return { error: "Elige si es una falla, una mejora o una implementación." };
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

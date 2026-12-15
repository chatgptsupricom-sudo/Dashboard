import { db } from "@/lib/db";
import { avisarUsuario } from "@/lib/tickets/avisos";
import {
  ABIERTOS,
  avisaAlUsuario,
  DESARROLLADORES,
  errorAsignar,
  errorSoltar,
  ESTADOS_SOPORTE,
  estaAbierto,
  moverEnCola,
  permisosDe,
  prioridadPorReglas,
  PRIORIDADES,
  tipoVigente,
  TIPOS,
  ubicarEnCola,
  validarTicket,
  type AdjuntoTicket,
  type EnCola,
  type EstadoTicket,
  type EventoTicket,
  type MiembroEquipo,
  type PermisosTicket,
  type Prioridad,
  type Ticket,
} from "@/lib/tickets/tipos";
import type { PoolConnection } from "mysql2/promise";

/**
 * Datos de los tickets de soporte del panel (ver tipos.ts). Tablas
 * `tickets_panel`, `tickets_eventos` y `tickets_adjuntos`, se crean solas
 * (referencia sql/tickets_panel.sql). La `tickets_equipo` de antes quedó sin
 * uso: el equipo son los DESARROLLADORES de tipos.ts.
 */

/** Error que se le muestra tal cual al usuario. */
export class ErrorTicket extends Error {}

const TABLAS = [
  `CREATE TABLE IF NOT EXISTS tickets_panel (
    id INT AUTO_INCREMENT PRIMARY KEY,
    titulo VARCHAR(160) NOT NULL,
    descripcion TEXT NOT NULL,
    tipo VARCHAR(20) NOT NULL,
    seccion VARCHAR(160) NOT NULL DEFAULT '',
    prioridad VARCHAR(10) NOT NULL,
    prioridad_pedida VARCHAR(10) NOT NULL,
    prioridad_motivo VARCHAR(400) NOT NULL DEFAULT '',
    prioridad_origen VARCHAR(10) NOT NULL DEFAULT 'reglas',
    estado VARCHAR(20) NOT NULL DEFAULT 'nuevo',
    posicion INT NOT NULL DEFAULT 0,
    solicitante_email VARCHAR(190) NOT NULL,
    solicitante_nombre VARCHAR(190) NOT NULL DEFAULT '',
    solicitante_rol VARCHAR(80) NOT NULL DEFAULT '',
    solicitante_cids INT NULL,
    asignado_email VARCHAR(190) NULL,
    asignado_nombre VARCHAR(190) NULL,
    nov_solicitante TINYINT NOT NULL DEFAULT 0,
    nov_soporte TINYINT NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    actualizado_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
    cerrado_at TIMESTAMP NULL DEFAULT NULL,
    aviso_enviado_at DATETIME NULL DEFAULT NULL,
    KEY idx_estado (estado, posicion),
    KEY idx_solicitante (solicitante_email)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS tickets_eventos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ticket_id INT NOT NULL,
    accion VARCHAR(30) NOT NULL,
    detalle TEXT NULL,
    interno TINYINT NOT NULL DEFAULT 0,
    usuario_email VARCHAR(190) NOT NULL DEFAULT '',
    usuario_nombre VARCHAR(190) NOT NULL DEFAULT '',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    aviso_enviado_at DATETIME NULL DEFAULT NULL,
    KEY idx_ticket (ticket_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS tickets_adjuntos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ticket_id INT NOT NULL,
    nombre VARCHAR(200) NOT NULL,
    mime VARCHAR(120) NOT NULL,
    tamano INT NOT NULL,
    data LONGBLOB NOT NULL,
    subido_por VARCHAR(190) NOT NULL DEFAULT '',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    KEY idx_ticket (ticket_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

/** Columnas que se sumaron después: en una base con la tabla vieja se agregan solas. */
const COLUMNAS_NUEVAS: [string, string, string][] = [
  ["tickets_panel", "prioridad_motivo", "VARCHAR(400) NOT NULL DEFAULT '' AFTER prioridad_pedida"],
  ["tickets_panel", "prioridad_origen", "VARCHAR(10) NOT NULL DEFAULT 'reglas' AFTER prioridad_motivo"],
  ["tickets_panel", "aviso_enviado_at", "DATETIME NULL DEFAULT NULL AFTER cerrado_at"],
  // Cuándo n8n le mandó al usuario el correo de este cambio (lib/tickets/avisos.ts).
  ["tickets_eventos", "aviso_enviado_at", "DATETIME NULL DEFAULT NULL AFTER created_at"],
];

let tablasListas: Promise<void> | null = null;
function ensureTablas(): Promise<void> {
  if (!tablasListas) {
    tablasListas = (async () => {
      for (const t of TABLAS) await db.execute(t);
      for (const tabla of new Set(COLUMNAS_NUEVAS.map(([t]) => t))) {
        const [f] = await db.query(`SHOW COLUMNS FROM ${tabla}`);
        const hay = new Set((f as any[]).map((c) => String(c.Field)));
        for (const [t, col, def] of COLUMNAS_NUEVAS) if (t === tabla && !hay.has(col)) await db.query(`ALTER TABLE ${tabla} ADD COLUMN ${col} ${def}`);
      }
    })().catch((e) => {
      tablasListas = null;
      throw e;
    });
  }
  return tablasListas;
}

/* ------------------------------------------------------------- quién llama */

export type UsuarioTicket = { email: string; nombre: string; rol: string; cids: number | null; permisos: PermisosTicket };

/** El de la sesión, con sus permisos. null = la sesión no trae correo. */
export async function usuarioTicket(p: any): Promise<UsuarioTicket | null> {
  const email = String(p?.email ?? "").toLowerCase().trim();
  if (!email) return null;
  await ensureTablas();
  return {
    email,
    nombre: String(p?.name || p?.email || ""),
    rol: String(p?.role ?? ""),
    cids: Number(p?.cids) || null,
    permisos: permisosDe(email),
  };
}

/** Los desarrolladores con su nombre del panel (si no, el corto de tipos.ts). */
export async function equipo(): Promise<MiembroEquipo[]> {
  const correos = DESARROLLADORES.map((d) => d.email);
  const [f] = await db.query("SELECT LOWER(TRIM(email)) AS email, MAX(name) AS name FROM users_config WHERE LOWER(TRIM(email)) IN (?) GROUP BY LOWER(TRIM(email))", [correos]);
  const nombres = new Map((f as any[]).map((r) => [r.email, r.name]));
  return DESARROLLADORES.map((d) => ({ email: d.email, nombre: nombres.get(d.email) || d.nombre }));
}

/* ------------------------------------------------------------- lectura */

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

const COLS = `id, titulo, descripcion, tipo, seccion, prioridad, prioridad_pedida, prioridad_motivo, prioridad_origen, estado, posicion, solicitante_email,
  solicitante_nombre, solicitante_rol, solicitante_cids, asignado_email, asignado_nombre, nov_solicitante, nov_soporte,
  created_at, actualizado_at, cerrado_at`;

const aTicket = (r: any): Ticket => ({
  ...r,
  tipo: tipoVigente(r.tipo),
  prioridad_motivo: r.prioridad_motivo || "",
  prioridad_origen: r.prioridad_origen || "reglas",
  posicion: Number(r.posicion) || 0,
  solicitante_cids: r.solicitante_cids == null ? null : Number(r.solicitante_cids),
  nov_solicitante: !!Number(r.nov_solicitante),
  nov_soporte: !!Number(r.nov_soporte),
  created_at: iso(r.created_at),
  actualizado_at: iso(r.actualizado_at),
  cerrado_at: iso(r.cerrado_at),
});

/** Los que abrió la persona: los abiertos primero, por su puesto en la cola. */
export async function misTickets(u: UsuarioTicket): Promise<Ticket[]> {
  const [f] = await db.query(
    `SELECT ${COLS} FROM tickets_panel WHERE solicitante_email = ? ORDER BY estado IN (?) DESC, posicion, id DESC LIMIT 300`,
    [u.email, ABIERTOS],
  );
  return (f as any[]).map(aTicket);
}

export async function cola(): Promise<Ticket[]> {
  const [f] = await db.query(`SELECT ${COLS} FROM tickets_panel WHERE estado IN (?) ORDER BY posicion, id`, [ABIERTOS]);
  return (f as any[]).map(aTicket);
}

/** Cuántos hay en la cola (quien abrió uno ve "3.º de 8"). */
export async function largoDeCola(): Promise<number> {
  const [f] = await db.query("SELECT COUNT(*) AS n FROM tickets_panel WHERE estado IN (?)", [ABIERTOS]);
  return Number((f as any[])[0]?.n) || 0;
}

/** Los cerrados de los últimos 12 meses, el más reciente primero. */
export async function cerrados(): Promise<Ticket[]> {
  const [f] = await db.query(
    `SELECT ${COLS} FROM tickets_panel WHERE estado NOT IN (?) AND cerrado_at >= DATE_SUB(NOW(), INTERVAL 12 MONTH)
      ORDER BY cerrado_at DESC, id DESC LIMIT 1000`,
    [ABIERTOS],
  );
  return (f as any[]).map(aTicket);
}

/** Los cerrados en los últimos `dias` (columna «Resueltos» del tablero). */
export async function recientes(dias = 7): Promise<Ticket[]> {
  const [f] = await db.query(
    `SELECT ${COLS} FROM tickets_panel WHERE estado NOT IN (?) AND cerrado_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
      ORDER BY cerrado_at DESC, id DESC LIMIT 60`,
    [ABIERTOS, dias],
  );
  return (f as any[]).map(aTicket);
}

/** Para la campana del header: los abiertos con algo que los desarrolladores no han visto, los más nuevos primero. */
export async function novedadesSoporte(limite = 8): Promise<Ticket[]> {
  const [f] = await db.query(
    `SELECT ${COLS} FROM tickets_panel WHERE estado IN (?) AND nov_soporte = 1 ORDER BY actualizado_at DESC, id DESC LIMIT ?`,
    [ABIERTOS, limite],
  );
  return (f as any[]).map(aTicket);
}

/** Cuántos tickets tienen algo sin ver para esta persona (contador del menú y del header). */
export async function pendientesDeVer(u: UsuarioTicket): Promise<number> {
  const [f] = await db.query(
    `SELECT COUNT(*) AS n FROM tickets_panel
      WHERE (solicitante_email = ? AND nov_solicitante = 1)${u.permisos.veTodo ? " OR (estado IN (?) AND nov_soporte = 1)" : ""}`,
    [u.email, ABIERTOS],
  );
  return Number((f as any[])[0]?.n) || 0;
}

/** Uno solo, si quien lo pide lo puede ver (null si no). */
export async function obtener(id: number, u: UsuarioTicket): Promise<Ticket | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const [f] = await db.execute(`SELECT ${COLS} FROM tickets_panel WHERE id = ?`, [id]);
  const t = (f as any[])[0] ? aTicket((f as any[])[0]) : null;
  return t && (u.permisos.veTodo || t.solicitante_email === u.email) ? t : null;
}

/** Historial; las notas internas solo las ve soporte. */
export async function eventos(id: number, conInternos: boolean): Promise<EventoTicket[]> {
  const [f] = await db.execute(
    `SELECT id, accion, detalle, interno, usuario_email, usuario_nombre, created_at FROM tickets_eventos
      WHERE ticket_id = ?${conInternos ? "" : " AND interno = 0"} ORDER BY id`,
    [id],
  );
  return (f as any[]).map((e) => ({ ...e, detalle: e.detalle || "", interno: !!Number(e.interno), created_at: iso(e.created_at) }));
}

export async function adjuntos(id: number): Promise<AdjuntoTicket[]> {
  const [f] = await db.execute("SELECT id, nombre, mime, tamano FROM tickets_adjuntos WHERE ticket_id = ? ORDER BY id", [id]);
  return f as AdjuntoTicket[];
}

/* ------------------------------------------------------------- escritura */

async function enTransaccion<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const r = await fn(c);
    await c.commit();
    return r;
  } catch (e) {
    await c.rollback().catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/**
 * Todo lo que cambia la cola pasa por aquí, de a uno: dos tickets que entran a
 * la vez, o uno que entra mientras Gabriel mueve otro, no se pisan el puesto.
 * `orden` = la cola como queda; se renumera desde 1 (vacío = no cambió).
 */
async function conCola<T>(fn: (c: PoolConnection, cola: EnCola[]) => Promise<{ orden: number[]; valor: T }>): Promise<T> {
  const c = await db.getConnection();
  let tomado = false;
  try {
    const [l] = await c.query("SELECT GET_LOCK('tickets_panel_cola', 10) AS ok");
    tomado = Number((l as any[])[0]?.ok) === 1;
    if (!tomado) throw new ErrorTicket("La cola se está actualizando. Intenta de nuevo.");
    await c.beginTransaction();
    const [f] = await c.query("SELECT id, prioridad FROM tickets_panel WHERE estado IN (?) ORDER BY posicion, id", [ABIERTOS]);
    const { orden, valor } = await fn(c, f as EnCola[]);
    if (orden.length) await c.query("UPDATE tickets_panel SET posicion = FIELD(id, ?) WHERE id IN (?)", [orden, orden]);
    await c.commit();
    return valor;
  } catch (e) {
    await c.rollback().catch(() => {});
    throw e;
  } finally {
    if (tomado) await c.query("SELECT RELEASE_LOCK('tickets_panel_cola')").catch(() => {});
    c.release();
  }
}

/** Anota un cambio en el historial; devuelve su id. */
async function evento(c: PoolConnection, id: number, accion: string, detalle: string, u: UsuarioTicket, interno = false): Promise<number> {
  const [r] = await c.query(
    "INSERT INTO tickets_eventos (ticket_id, accion, detalle, interno, usuario_email, usuario_nombre) VALUES (?,?,?,?,?,?)",
    [id, accion, detalle, interno ? 1 : 0, u.email, u.nombre],
  );
  return Number((r as any).insertId) || 0;
}

/**
 * Hay algo nuevo para el otro lado: lo que hace quien abrió el ticket es para
 * soporte y al revés. Lleva dos parámetros: el correo de quien lo hace, dos veces.
 */
const NOVEDAD = `nov_solicitante = IF(solicitante_email = ?, nov_solicitante, 1),
  nov_soporte = IF(solicitante_email = ?, 1, nov_soporte), actualizado_at = NOW()`;

/** Avisa a las pantallas abiertas que algo cambió; no dice qué (el socket llega a todos). */
function avisarPantallas() {
  (globalThis as any).io?.emit("tickets_actualizados");
}

const texto = (v: unknown, max = 4000) => String(v ?? "").trim().slice(0, max);

export async function crear(b: unknown, u: UsuarioTicket): Promise<number> {
  const v = validarTicket(b);
  if ("error" in v) throw new ErrorTicket(v.error);
  const t = v.ticket;
  // `t.prioridad` es cuánto le afecta a quien lo abre; la del ticket la ponen las
  // reglas ya mismo y la IA después (lib/tickets/prioridad.ts).
  const inicial = prioridadPorReglas({ tipo: t.tipo, prioridad_pedida: t.prioridad, titulo: t.titulo, descripcion: t.descripcion });
  const id = await conCola(async (c, enCola) => {
    const [r] = await c.query(
      `INSERT INTO tickets_panel (titulo, descripcion, tipo, seccion, prioridad, prioridad_pedida, prioridad_motivo, prioridad_origen,
         solicitante_email, solicitante_nombre, solicitante_rol, solicitante_cids) VALUES (?,?,?,?,?,?,?,'reglas',?,?,?,?)`,
      [t.titulo, t.descripcion, t.tipo, t.seccion, inicial.prioridad, t.prioridad, inicial.motivo, u.email, u.nombre, u.rol, u.cids],
    );
    const nuevo = (r as any).insertId as number;
    await evento(c, nuevo, "creado", `${TIPOS[t.tipo].etiqueta} · Le afecta: ${PRIORIDADES[t.prioridad].ayuda.toLowerCase()}`, u);
    return { orden: ubicarEnCola(enCola, { id: nuevo, prioridad: inicial.prioridad }), valor: nuevo };
  });
  avisarPantallas();
  return id;
}

/**
 * La prioridad que propuso la IA. No pisa la que puso Gabriel a mano ni toca un
 * ticket cerrado. Devuelve si cambió algo.
 */
export async function aplicarPrioridadIA(id: number, prioridad: Prioridad, motivo: string): Promise<boolean> {
  const cambio = await conCola(async (c, enCola) => {
    const [f] = await c.query("SELECT prioridad, prioridad_origen FROM tickets_panel WHERE id = ? AND estado IN (?) FOR UPDATE", [id, ABIERTOS]);
    const r = (f as any[])[0];
    if (!r || r.prioridad_origen === "manual") return { orden: [], valor: false };
    await c.query("UPDATE tickets_panel SET prioridad = ?, prioridad_motivo = ?, prioridad_origen = 'ia' WHERE id = ?", [prioridad, motivo.slice(0, 400), id]);
    if (r.prioridad === prioridad) return { orden: [], valor: true };
    return { orden: ubicarEnCola(enCola, { id, prioridad }), valor: true };
  });
  if (cambio) avisarPantallas();
  return cambio;
}

/** Lo que necesita la IA para priorizarlo. */
export async function paraPriorizar(id: number): Promise<Ticket | null> {
  const [f] = await db.execute(`SELECT ${COLS} FROM tickets_panel WHERE id = ?`, [id]);
  return (f as any[])[0] ? aTicket((f as any[])[0]) : null;
}

/** Ya abrió el detalle: se apaga el aviso de su lado. */
export async function marcarVisto(t: Ticket, u: UsuarioTicket): Promise<void> {
  const cambios = [
    t.solicitante_email === u.email && t.nov_solicitante && "nov_solicitante = 0",
    u.permisos.atiende && t.nov_soporte && "nov_soporte = 0",
  ].filter(Boolean);
  if (!cambios.length) return;
  await db.execute(`UPDATE tickets_panel SET ${cambios.join(", ")} WHERE id = ?`, [t.id]);
  avisarPantallas();
}

/**
 * Comentario. Si soporte esperaba la respuesta del usuario y el usuario
 * contesta, el ticket vuelve solo a "En proceso".
 */
export async function comentar(t: Ticket, b: any, u: UsuarioTicket): Promise<void> {
  const detalle = texto(b?.texto);
  if (!detalle) throw new ErrorTicket("Escribe el comentario.");
  const interno = !!b?.interno && u.permisos.veTodo;
  await enTransaccion(async (c) => {
    await evento(c, t.id, "comentario", detalle, u, interno);
    if (interno) return;
    await c.query(
      `UPDATE tickets_panel SET estado = IF(estado = 'esperando' AND solicitante_email = ?, 'en_proceso', estado), ${NOVEDAD} WHERE id = ?`,
      [u.email, u.email, u.email, t.id],
    );
  });
  avisarPantallas();
}

const exigeGestion = (u: UsuarioTicket) => {
  if (!u.permisos.gestiona) throw new ErrorTicket("Solo el equipo de soporte puede hacer esto.");
};

/**
 * Tomar un ticket (a sí mismo) o, quien asigna (Riccardo), dárselo a otra persona
 * del equipo. Reglas en errorAsignar de tipos.ts. Uno sin atender pasa a "En proceso".
 */
export async function asignar(t: Ticket, correo: unknown, u: UsuarioTicket): Promise<void> {
  exigeGestion(u);
  const destino = String(correo ?? "").toLowerCase().trim();
  const quien = (await equipo()).find((m) => m.email === destino);
  if (!quien) throw new ErrorTicket("Elige a alguien del equipo del panel.");
  const error = errorAsignar(u.permisos, u.email, t, destino);
  if (error) throw new ErrorTicket(error);
  const tomar = destino === u.email;
  await enTransaccion(async (c) => {
    // Quien solo toma no le gana a otro que lo tomó en el mismo momento.
    const [r] = await c.query(
      `UPDATE tickets_panel SET asignado_email = ?, asignado_nombre = ?, estado = IF(estado = 'nuevo', 'en_proceso', estado), ${NOVEDAD}
        WHERE id = ? AND estado IN (?)${u.permisos.asigna ? "" : " AND (asignado_email IS NULL OR asignado_email = ?)"}`,
      [quien.email, quien.nombre, u.email, u.email, t.id, ABIERTOS, ...(u.permisos.asigna ? [] : [u.email])],
    );
    if (!(r as any).affectedRows) {
      const [f] = await c.query("SELECT estado, asignado_nombre FROM tickets_panel WHERE id = ?", [t.id]);
      const ahora = (f as any[])[0];
      throw new ErrorTicket(ahora && ABIERTOS.includes(ahora.estado) ? `Ya lo tomó ${ahora.asignado_nombre || "otra persona"}.` : "El ticket ya está cerrado.");
    }
    await evento(c, t.id, tomar ? "tomado" : "asignado", quien.nombre, u);
  });
  avisarPantallas();
}

/** Soltar un ticket: queda sin nadie y, si estaba en proceso, vuelve a "Sin atender". */
export async function soltar(t: Ticket, u: UsuarioTicket): Promise<void> {
  exigeGestion(u);
  const error = errorSoltar(u.permisos, u.email, t);
  if (error) throw new ErrorTicket(error);
  await enTransaccion(async (c) => {
    const [r] = await c.query(
      `UPDATE tickets_panel SET asignado_email = NULL, asignado_nombre = NULL, estado = IF(estado = 'en_proceso', 'nuevo', estado), ${NOVEDAD}
        WHERE id = ? AND estado IN (?) AND asignado_email = ?`,
      [u.email, u.email, t.id, ABIERTOS, t.asignado_email],
    );
    if (!(r as any).affectedRows) throw new ErrorTicket("El ticket cambió mientras lo veías. Vuelve a abrirlo.");
    await evento(c, t.id, "soltado", t.asignado_email === u.email ? "" : t.asignado_nombre || "", u);
  });
  avisarPantallas();
}

/** Los tickets abiertos que tiene esta persona, con quién se los asignó (campana del header). */
export async function asignadosA(correo: string): Promise<{ id: number; titulo: string; prioridad: string; por: string | null }[]> {
  const [f] = await db.query(
    `SELECT t.id, t.titulo, t.prioridad,
            (SELECT e.usuario_nombre FROM tickets_eventos e
              WHERE e.ticket_id = t.id AND e.accion = 'asignado' AND e.usuario_email <> t.asignado_email
              ORDER BY e.id DESC LIMIT 1) AS por
       FROM tickets_panel t WHERE t.asignado_email = ? AND t.estado IN (?) ORDER BY t.posicion, t.id`,
    [correo, ABIERTOS],
  );
  return (f as any[]).map((r) => ({ id: Number(r.id), titulo: r.titulo, prioridad: r.prioridad, por: r.por || null }));
}

async function cerrar(t: Ticket, estado: EstadoTicket, nota: string, u: UsuarioTicket): Promise<number> {
  let eventoId = 0;
  await conCola(async (c, enCola) => {
    const [r] = await c.query(
      `UPDATE tickets_panel SET estado = ?, posicion = 0, cerrado_at = NOW(), ${NOVEDAD} WHERE id = ? AND estado IN (?)`,
      [estado, u.email, u.email, t.id, ABIERTOS],
    );
    if (!(r as any).affectedRows) throw new ErrorTicket("El ticket ya está cerrado.");
    eventoId = await evento(c, t.id, estado, nota, u);
    return { orden: enCola.map((x) => x.id).filter((x) => x !== t.id), valor: null };
  });
  return eventoId;
}

/** Cambio de estado de soporte (ESTADOS_SOPORTE), con su nota si la exige. */
export async function cambiarEstado(t: Ticket, b: any, u: UsuarioTicket): Promise<void> {
  exigeGestion(u);
  const estado = String(b?.estado) as EstadoTicket;
  const regla = Object.prototype.hasOwnProperty.call(ESTADOS_SOPORTE, estado) ? ESTADOS_SOPORTE[estado] : undefined;
  if (!regla) throw new ErrorTicket("Estado inválido.");
  const nota = texto(b?.nota);
  if (regla.nota && !nota) throw new ErrorTicket(regla.nota);
  let eventoId = 0;
  if (!estaAbierto(estado)) {
    eventoId = await cerrar(t, estado, nota, u);
  } else {
    await enTransaccion(async (c) => {
      const [r] = await c.query(`UPDATE tickets_panel SET estado = ?, ${NOVEDAD} WHERE id = ? AND estado IN (?)`, [
        estado,
        u.email,
        u.email,
        t.id,
        ABIERTOS,
      ]);
      if (!(r as any).affectedRows) throw new ErrorTicket("El ticket ya está cerrado. Reábrelo primero.");
      eventoId = await evento(c, t.id, estado, nota, u);
    });
  }
  avisarPantallas();
  // Le piden información o se lo resolvieron: le llega un correo (lib/tickets/avisos.ts).
  if (avisaAlUsuario(estado, t.solicitante_email, u.email)) avisarUsuario(eventoId);
}

/** Quien lo abrió ya no lo necesita. */
export async function retirar(t: Ticket, u: UsuarioTicket): Promise<void> {
  if (t.solicitante_email !== u.email) throw new ErrorTicket("Solo lo retira quien lo abrió.");
  await cerrar(t, "retirado", "", u);
  avisarPantallas();
}

/** Un cerrado vuelve a la cola, según su prioridad. */
export async function reabrir(t: Ticket, b: any, u: UsuarioTicket): Promise<void> {
  if (t.solicitante_email !== u.email && !u.permisos.gestiona) throw new ErrorTicket("No puedes reabrir este ticket.");
  const motivo = texto(b?.texto);
  if (!motivo) throw new ErrorTicket("Escribe por qué lo reabres.");
  await conCola(async (c, enCola) => {
    const [r] = await c.query(
      `UPDATE tickets_panel SET estado = IF(asignado_email IS NULL, 'nuevo', 'en_proceso'), cerrado_at = NULL, ${NOVEDAD}
        WHERE id = ? AND estado NOT IN (?)`,
      [u.email, u.email, t.id, ABIERTOS],
    );
    if (!(r as any).affectedRows) throw new ErrorTicket("El ticket ya está abierto.");
    await evento(c, t.id, "reabierto", motivo, u);
    return { orden: ubicarEnCola(enCola, t), valor: null };
  });
  avisarPantallas();
}

const exigeOrden = (u: UsuarioTicket) => {
  if (!u.permisos.ordena) throw new ErrorTicket("Solo Gabriel Camacho cambia el orden y la prioridad de los tickets.");
};

export async function cambiarPrioridad(t: Ticket, prioridad: Prioridad, u: UsuarioTicket): Promise<void> {
  exigeOrden(u);
  await conCola(async (c, enCola) => {
    const antes = enCola.find((x) => x.id === t.id);
    if (!antes) throw new ErrorTicket("El ticket ya está cerrado.");
    if (antes.prioridad === prioridad && t.prioridad_origen === "manual") return { orden: [], valor: null };
    await c.query(
      `UPDATE tickets_panel SET prioridad = ?, prioridad_origen = 'manual', prioridad_motivo = ?, ${NOVEDAD} WHERE id = ?`,
      [prioridad, `La puso ${u.nombre} a mano.`, u.email, u.email, t.id],
    );
    await evento(
      c,
      t.id,
      "prioridad",
      antes.prioridad === prioridad ? `Confirmó ${PRIORIDADES[prioridad].etiqueta.toLowerCase()}` : `${PRIORIDADES[antes.prioridad].etiqueta} → ${PRIORIDADES[prioridad].etiqueta}`,
      u,
    );
    return { orden: ubicarEnCola(enCola, { id: t.id, prioridad }), valor: null };
  });
  avisarPantallas();
}

/** Lo pone delante de otro (`antesDe`), o al final con null. Su puesto lo ve el usuario, no es una novedad. */
export async function mover(t: Ticket, antesDe: number | null, u: UsuarioTicket): Promise<void> {
  exigeOrden(u);
  await conCola(async (c, enCola) => {
    const ids = enCola.map((x) => x.id);
    const orden = moverEnCola(ids, t.id, antesDe);
    if (!orden) throw new ErrorTicket("La cola cambió mientras tanto. Revisa el orden y vuelve a moverlo.");
    const de = ids.indexOf(t.id) + 1;
    const a = orden.indexOf(t.id) + 1;
    if (de === a) return { orden: [], valor: null };
    await evento(c, t.id, "movido", `Del puesto ${de} al ${a}`, u);
    return { orden, valor: null };
  });
  avisarPantallas();
}

/* ------------------------------------------------------------- adjuntos */

export async function guardarAdjunto(t: Ticket, a: { nombre: string; mime: string; data: Buffer }, u: UsuarioTicket): Promise<void> {
  const nombre = a.nombre.slice(-200);
  await enTransaccion(async (c) => {
    await c.query("INSERT INTO tickets_adjuntos (ticket_id, nombre, mime, tamano, data, subido_por) VALUES (?,?,?,?,?,?)", [
      t.id,
      nombre,
      a.mime,
      a.data.length,
      a.data,
      u.email,
    ]);
    await evento(c, t.id, "adjunto", nombre, u);
    await c.query(`UPDATE tickets_panel SET ${NOVEDAD} WHERE id = ?`, [u.email, u.email, t.id]);
  });
  avisarPantallas();
}

/**
 * Un archivo que el servidor no aceptó queda en el historial del ticket: así el
 * equipo sabe que el usuario intentó mandar algo (dic-2026, el de Wilker se perdió
 * sin dejar rastro). No se guarda el archivo.
 */
export async function anotarAdjuntoRechazado(t: Ticket, nombre: string, motivo: string, u: UsuarioTicket): Promise<void> {
  await enTransaccion(async (c) => {
    await evento(c, t.id, "adjunto_rechazado", `${nombre.slice(-150) || "archivo"}: ${motivo}`, u);
    await c.query(`UPDATE tickets_panel SET ${NOVEDAD} WHERE id = ?`, [u.email, u.email, t.id]);
  });
  avisarPantallas();
}

export async function obtenerAdjunto(id: number): Promise<{ ticketId: number; nombre: string; mime: string; data: Buffer } | null> {
  const [f] = await db.execute("SELECT ticket_id, nombre, mime, data FROM tickets_adjuntos WHERE id = ?", [id]);
  const r = (f as any[])[0];
  return r ? { ticketId: Number(r.ticket_id), nombre: r.nombre, mime: r.mime, data: r.data } : null;
}

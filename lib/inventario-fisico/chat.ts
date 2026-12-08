import { db } from "@/lib/db";
import { ErrorInventario, ahoraSql, avisar, fechaCol, filas, leerJornada } from "@/lib/inventario-fisico/datos";
import {
  ESTADOS_ABIERTOS,
  errorTextoChat,
  lectorPanel,
  lectorTelefono,
  limpiarTextoChat,
  nombreResponsable,
  tituloSala,
  utcAIso,
  uuidValido,
} from "@/lib/inventario-fisico/tipos";
import type { ContextoTelefono } from "@/lib/inventario-fisico/registro";

/**
 * Chat de cada grupo con quien dirige el inventario (las reglas y el porqué
 * de la sala por número de grupo están en tipos.ts, «Chat con quien dirige»).
 *
 * - `inv_mensajes`: cada mensaje con su sala; `persona_id` = quien lo mandó
 *   desde su teléfono, NULL = quien dirige (`por`, con su correo).
 * - `inv_chat_leido`: hasta qué mensaje leyó cada uno en cada sala. Quien
 *   dirige lee como uno solo («panel»): si son dos supervisores, lo que lee
 *   uno ya no le sale nuevo al otro.
 *
 * Los mensajes no se borran. El teléfono no tiene socket: pregunta cuántos
 * tiene sin leer en cada sondeo (`estadoTelefono`) y, con el chat abierto,
 * lee la sala cada pocos segundos.
 */

export type MensajeChat = {
  id: number;
  sala: number;
  texto: string;
  at: string | null;
  /** Quien lo mandó desde su teléfono; null = quien dirige. */
  persona_id: number | null;
  nombre: string;
  rol: "contador" | "almacenista" | "responsable";
};

export type SalaChat = {
  sala: number;
  titulo: string;
  /** Quienes están hoy en ese grupo (los de «Sin grupo», los que no tienen). */
  miembros: Array<{ id: number; nombre: string; rol: "contador" | "almacenista" }>;
  ultimo: Pick<MensajeChat, "texto" | "nombre" | "at" | "persona_id"> | null;
  total: number;
  sin_leer: number;
};

const LIMITE_MENSAJES = 300;

/** Sala de una persona: el número de su grupo, o 0 si no tiene. */
export async function salaDePersona(grupoId: number | null): Promise<number> {
  if (grupoId === null) return 0;
  const g = (await filas(db, "SELECT numero FROM inv_grupos WHERE id = ?", [grupoId]))[0];
  return g ? Number(g.numero) : 0;
}

function aMensaje(f: any, personaPropia?: number): MensajeChat & { mio?: boolean } {
  const personaId = f.persona_id === null ? null : Number(f.persona_id);
  return {
    id: Number(f.id),
    sala: Number(f.sala),
    texto: String(f.texto),
    at: utcAIso(f.at),
    persona_id: personaId,
    nombre: personaId === null ? nombreResponsable(f.por) : String(f.nombre || "Sin nombre"),
    rol: personaId === null ? "responsable" : f.rol === "almacenista" ? "almacenista" : "contador",
    ...(personaPropia !== undefined ? { mio: personaId === personaPropia } : {}),
  };
}

async function mensajesDeSala(jornadaId: number, sala: number, personaPropia?: number) {
  const r = await filas(
    db,
    `SELECT m.id, m.sala, m.persona_id, m.texto, m.por, ${fechaCol("m.at", "at")}, p.nombre, p.rol
       FROM inv_mensajes m
       LEFT JOIN inv_personas p ON p.id = m.persona_id
      WHERE m.jornada_id = ? AND m.sala = ?
      ORDER BY m.id DESC
      LIMIT ${LIMITE_MENSAJES}`,
    [jornadaId, sala],
  );
  return r.reverse().map((f) => aMensaje(f, personaPropia));
}

/** Cuántos mensajes de otros hay después de lo que leyó. */
async function sinLeer(jornadaId: number, lector: string, sala: number, personaPropia: number | null): Promise<number> {
  const r = await filas(
    db,
    `SELECT COUNT(*) AS n
       FROM inv_mensajes m
       LEFT JOIN inv_chat_leido l ON l.jornada_id = m.jornada_id AND l.lector = ? AND l.sala = m.sala
      WHERE m.jornada_id = ? AND m.sala = ? AND m.id > COALESCE(l.hasta_id, 0)
        AND ${personaPropia === null ? "m.persona_id IS NOT NULL" : "(m.persona_id IS NULL OR m.persona_id <> ?)"}`,
    personaPropia === null ? [lector, jornadaId, sala] : [lector, jornadaId, sala, personaPropia],
  );
  return Number(r[0]?.n || 0);
}

async function marcarLeido(jornadaId: number, lector: string, sala: number, hastaId: number): Promise<void> {
  if (!Number.isInteger(hastaId) || hastaId <= 0) return;
  await db.execute(
    `INSERT INTO inv_chat_leido (jornada_id, lector, sala, hasta_id, at) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE hasta_id = GREATEST(hasta_id, VALUES(hasta_id)), at = VALUES(at)`,
    [jornadaId, lector, sala, hastaId, ahoraSql()],
  );
}

/**
 * Guardar un mensaje. El uuid lo pone quien escribe: si el mismo envío llega
 * dos veces (doble toque, reintento sin señal) no se duplica.
 */
async function guardar(
  jornadaId: number,
  sala: number,
  autor: { personaId: number | null; por: string | null },
  textoCrudo: unknown,
  uuid: unknown,
): Promise<{ id: number; repetido: boolean }> {
  const e = errorTextoChat(textoCrudo);
  if (e) throw new ErrorInventario(e);
  if (!uuidValido(uuid)) throw new ErrorInventario("El mensaje no trae un identificador válido");
  const previo = (await filas(db, "SELECT id, jornada_id, persona_id FROM inv_mensajes WHERE uuid = ?", [uuid]))[0];
  if (previo) {
    const mismo = Number(previo.jornada_id) === jornadaId && (previo.persona_id === null ? null : Number(previo.persona_id)) === autor.personaId;
    if (!mismo) throw new ErrorInventario("Identificador repetido", 409, "uuid_repetido");
    return { id: Number(previo.id), repetido: true };
  }
  const [r] = await db.execute(
    "INSERT INTO inv_mensajes (jornada_id, sala, persona_id, texto, uuid, por, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [jornadaId, sala, autor.personaId, limpiarTextoChat(textoCrudo), uuid, autor.por, ahoraSql()],
  );
  const id = Number((r as any).insertId);
  // Lo propio no sale como nuevo para quien lo escribió.
  await marcarLeido(jornadaId, autor.personaId === null ? lectorPanel : lectorTelefono(autor.personaId), sala, id);
  avisar({ jornada_id: jornadaId, tipo: "chat" });
  return { id, repetido: false };
}

// ─── El teléfono ─────────────────────────────────────────────────────────

/** Para el sondeo del teléfono: su sala y cuántos mensajes nuevos tiene. */
export async function resumenChatTelefono(ctx: ContextoTelefono): Promise<{ sala: number; titulo: string; sin_leer: number }> {
  const sala = await salaDePersona(ctx.persona.grupo_id);
  return { sala, titulo: tituloSala(sala), sin_leer: await sinLeer(ctx.jornada.id, lectorTelefono(ctx.persona.id), sala, ctx.persona.id) };
}

export async function chatTelefono(ctx: ContextoTelefono) {
  const sala = await salaDePersona(ctx.persona.grupo_id);
  const [mensajes, miembros] = await Promise.all([
    mensajesDeSala(ctx.jornada.id, sala, ctx.persona.id),
    miembrosDeSala(ctx.jornada.id, sala),
  ]);
  return { sala, titulo: tituloSala(sala), miembros, mensajes };
}

export async function enviarDesdeTelefono(ctx: ContextoTelefono, texto: unknown, uuid: unknown) {
  if (!ctx.persona.nombre) throw new ErrorInventario("Primero escribe tu nombre");
  const sala = await salaDePersona(ctx.persona.grupo_id);
  return guardar(ctx.jornada.id, sala, { personaId: ctx.persona.id, por: null }, texto, uuid);
}

export async function leidoTelefono(ctx: ContextoTelefono, hastaId: unknown): Promise<void> {
  const sala = await salaDePersona(ctx.persona.grupo_id);
  await marcarLeido(ctx.jornada.id, lectorTelefono(ctx.persona.id), sala, Number(hastaId));
}

// ─── Quien dirige ────────────────────────────────────────────────────────

async function miembrosDeSala(jornadaId: number, sala: number): Promise<SalaChat["miembros"]> {
  const r =
    sala > 0
      ? await filas(
          db,
          `SELECT p.id, p.nombre, p.rol FROM inv_personas p JOIN inv_grupos g ON g.id = p.grupo_id
            WHERE p.jornada_id = ? AND g.numero = ? AND p.sacada_at IS NULL AND p.nombre IS NOT NULL
            ORDER BY (p.rol = 'almacenista') DESC, p.nombre`,
          [jornadaId, sala],
        )
      : await filas(
          db,
          `SELECT id, nombre, rol FROM inv_personas
            WHERE jornada_id = ? AND grupo_id IS NULL AND sacada_at IS NULL AND nombre IS NOT NULL
            ORDER BY nombre`,
          [jornadaId],
        );
  return r.map((p) => ({ id: Number(p.id), nombre: String(p.nombre), rol: p.rol === "almacenista" ? "almacenista" : "contador" }));
}

/**
 * Las salas para la pestaña Chat: cada grupo armado y «Sin grupo» si hay
 * alguien sin grupo o mensajes de antes de armarlos. También las de grupos
 * que ya no existen (se deshicieron) si tienen mensajes.
 */
export async function salasChat(jornadaId: number): Promise<{ salas: SalaChat[]; sin_leer: number }> {
  const [grupos, personas, conteos, ultimos, noLeidos] = await Promise.all([
    filas(db, "SELECT id, numero FROM inv_grupos WHERE jornada_id = ? ORDER BY numero", [jornadaId]),
    filas(
      db,
      `SELECT p.id, p.nombre, p.rol, g.numero
         FROM inv_personas p LEFT JOIN inv_grupos g ON g.id = p.grupo_id
        WHERE p.jornada_id = ? AND p.sacada_at IS NULL AND p.nombre IS NOT NULL
        ORDER BY (p.rol = 'almacenista') DESC, p.nombre`,
      [jornadaId],
    ),
    filas(db, "SELECT sala, COUNT(*) AS n, MAX(id) AS ultimo FROM inv_mensajes WHERE jornada_id = ? GROUP BY sala", [jornadaId]),
    filas(
      db,
      `SELECT m.id, m.sala, m.persona_id, m.texto, m.por, ${fechaCol("m.at", "at")}, p.nombre, p.rol
         FROM inv_mensajes m
         JOIN (SELECT sala, MAX(id) AS id FROM inv_mensajes WHERE jornada_id = ? GROUP BY sala) u ON u.id = m.id
         LEFT JOIN inv_personas p ON p.id = m.persona_id`,
      [jornadaId],
    ),
    filas(
      db,
      `SELECT m.sala, COUNT(*) AS n
         FROM inv_mensajes m
         LEFT JOIN inv_chat_leido l ON l.jornada_id = m.jornada_id AND l.lector = ? AND l.sala = m.sala
        WHERE m.jornada_id = ? AND m.persona_id IS NOT NULL AND m.id > COALESCE(l.hasta_id, 0)
        GROUP BY m.sala`,
      [lectorPanel, jornadaId],
    ),
  ]);

  const numeros = new Set<number>(grupos.map((g) => Number(g.numero)));
  for (const c of conteos) numeros.add(Number(c.sala));
  if (personas.some((p) => p.numero === null)) numeros.add(0);

  const total = new Map(conteos.map((c) => [Number(c.sala), Number(c.n)]));
  const ultimo = new Map(ultimos.map((f) => [Number(f.sala), aMensaje(f)]));
  const nuevos = new Map(noLeidos.map((f) => [Number(f.sala), Number(f.n)]));

  const salas: SalaChat[] = [...numeros]
    .sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b))
    .map((sala) => {
      const u = ultimo.get(sala);
      return {
        sala,
        titulo: tituloSala(sala),
        miembros: personas
          .filter((p) => (p.numero === null ? 0 : Number(p.numero)) === sala)
          .map((p) => ({ id: Number(p.id), nombre: String(p.nombre), rol: p.rol === "almacenista" ? "almacenista" : "contador" })),
        ultimo: u ? { texto: u.texto, nombre: u.nombre, at: u.at, persona_id: u.persona_id } : null,
        total: total.get(sala) ?? 0,
        sin_leer: nuevos.get(sala) ?? 0,
      };
    });
  return { salas, sin_leer: salas.reduce((s, x) => s + x.sin_leer, 0) };
}

export async function mensajesPanel(jornadaId: number, sala: number): Promise<MensajeChat[]> {
  return mensajesDeSala(jornadaId, sala);
}

function salaValida(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 999) throw new ErrorInventario("Elige el grupo");
  return n;
}

/** La sala que pide la pantalla (0 = sin grupo). */
export const leerSala = salaValida;

export async function enviarDesdePanel(jornadaId: number, salaCruda: unknown, texto: unknown, uuid: unknown, por: string) {
  const sala = salaValida(salaCruda);
  const j = await leerJornada(jornadaId);
  if (!j) throw new ErrorInventario("La jornada no existe", 404);
  if (!ESTADOS_ABIERTOS.includes(j.estado)) throw new ErrorInventario("El inventario ya terminó: no se pueden mandar mensajes", 409);
  if (sala > 0) {
    const existe = await filas(db, "SELECT 1 FROM inv_grupos WHERE jornada_id = ? AND numero = ? LIMIT 1", [jornadaId, sala]);
    if (!existe.length) throw new ErrorInventario(`El Grupo ${sala} ya no existe: nadie leería el mensaje`, 409);
  }
  return guardar(jornadaId, sala, { personaId: null, por }, texto, uuid);
}

export async function leidoPanel(jornadaId: number, salaCruda: unknown, hastaId: unknown): Promise<void> {
  await marcarLeido(jornadaId, lectorPanel, salaValida(salaCruda), Number(hastaId));
  avisar({ jornada_id: jornadaId, tipo: "chat" });
}

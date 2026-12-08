import { resumenChatTelefono } from "@/lib/inventario-fisico/chat";
import crypto from "crypto";
import { db } from "@/lib/db";
import {
  BLOQUE_ENCONTRADOS,
  ESTADOS_SIN_ODOO,
  MAX_TOMADAS_POR_PERSONA,
  cuadraCierre,
  errorDecision,
  errorDescripcion,
  errorMotivo,
  errorTomar,
  esEstadoTarea,
  esRolPersona,
  grupoParaReconteo,
  necesitaReconteo,
  normalizarTexto,
  pesoProducto,
  progresoTareas,
  resolverProducto,
  revisarCierre,
  texto,
  utcAIso,
  uuidValido,
  validarEntrada,
  type EstadoProducto,
  type EstadoTarea,
  type FaltantesCierre,
  type ProductoCatalogo,
  type ProgresoTareas,
  type Seguimiento,
  type TipoTarea,
} from "@/lib/inventario-fisico/tipos";
import {
  ErrorInventario,
  ahoraSql,
  avisar,
  conTransaccion,
  exigirJornada,
  fechaCol,
  filas,
  registrarEvento,
} from "@/lib/inventario-fisico/datos";
import type { ContextoTelefono } from "@/lib/inventario-fisico/registro";

/**
 * Las tareas del conteo: cada producto que cuenta un grupo.
 *
 * Un contador toma un producto de la lista de su grupo (nadie más lo puede
 * anotar mientras lo tiene), carga lo que cuenta y dice «Listo». Si lo
 * contado no es lo de la foto de Odoo, se crea solo un reconteo para otro
 * grupo, a ciegas. Todo lo que manda el teléfono trae un uuid que genera él:
 * si una respuesta se pierde y lo reenvía, no se duplica.
 *
 * Bloqueos: tomar, cargar, «Listo» y reabrir toman la fila de la tarea con
 * FOR UPDATE y la de la jornada con FOR SHARE, así nada se cuela después de
 * terminar el conteo (que la toma con FOR UPDATE).
 */

type Conn = Parameters<typeof filas>[0];

const COLS_TAREA =
  "id, jornada_id, grupo_id, tipo, product_id, descripcion, bloque, orden, odoo_cantidad, peso, estado, persona_id, lista_persona_id, encontrada, origen_tarea_id, anulada_at";

type FilaTarea = {
  id: number;
  jornada_id: number;
  grupo_id: number;
  tipo: TipoTarea;
  product_id: number | null;
  descripcion: string | null;
  bloque: string;
  odoo: number;
  peso: number;
  estado: EstadoTarea;
  persona_id: number | null;
  lista_persona_id: number | null;
  encontrada: boolean;
  origen_tarea_id: number | null;
  anulada: boolean;
};

function aTarea(f: any): FilaTarea {
  return {
    id: Number(f.id),
    jornada_id: Number(f.jornada_id),
    grupo_id: Number(f.grupo_id),
    tipo: f.tipo === "reconteo" ? "reconteo" : "conteo",
    product_id: f.product_id === null ? null : Number(f.product_id),
    descripcion: f.descripcion ?? null,
    bloque: String(f.bloque),
    odoo: Number(f.odoo_cantidad || 0),
    peso: Number(f.peso || 1),
    estado: esEstadoTarea(f.estado) ? f.estado : "pendiente",
    persona_id: f.persona_id === null ? null : Number(f.persona_id),
    lista_persona_id: f.lista_persona_id === null ? null : Number(f.lista_persona_id),
    encontrada: Number(f.encontrada) === 1,
    origen_tarea_id: f.origen_tarea_id === null ? null : Number(f.origen_tarea_id),
    anulada: !!f.anulada_at,
  };
}

async function leerTarea(conn: Conn, jornadaId: number, tareaId: number, bloquear = true): Promise<FilaTarea> {
  const f = (
    await filas(conn, `SELECT ${COLS_TAREA} FROM inv_tareas WHERE id = ? AND jornada_id = ?${bloquear ? " FOR UPDATE" : ""}`, [
      tareaId,
      jornadaId,
    ])
  )[0];
  if (!f || f.anulada_at) throw new ErrorInventario("Ese producto ya no está en la lista", 404, "tarea_no_existe");
  return aTarea(f);
}

/** La jornada tiene que estar contando. FOR SHARE: espera si alguien la está terminando. */
async function exigirConteo(conn: Conn, jornadaId: number): Promise<void> {
  const j = (await filas(conn, "SELECT estado FROM inv_jornadas WHERE id = ? FOR SHARE", [jornadaId]))[0];
  if (!j || j.estado !== "conteo") throw new ErrorInventario("El conteo no está abierto", 409, "conteo_cerrado");
}

/** La persona del teléfono, leída de nuevo dentro de la transacción. */
async function personaActual(conn: Conn, ctx: ContextoTelefono) {
  const p = (await filas(conn, "SELECT id, nombre, rol, grupo_id, sacada_at FROM inv_personas WHERE id = ?", [ctx.persona.id]))[0];
  if (!p || p.sacada_at) throw new ErrorInventario("Te sacaron de este inventario", 403, "sacada");
  return {
    id: Number(p.id),
    nombre: p.nombre ? String(p.nombre) : null,
    rol: esRolPersona(p.rol) ? p.rol : ("contador" as const),
    grupo_id: p.grupo_id === null ? null : Number(p.grupo_id),
    activa: true,
  };
}

async function tomadasDe(conn: Conn, personaId: number): Promise<number> {
  return Number(
    (await filas(conn, "SELECT COUNT(*) AS n FROM inv_tareas WHERE persona_id = ? AND estado = 'tomada' AND anulada_at IS NULL", [personaId]))[0]
      ?.n || 0,
  );
}

async function totalDeTarea(conn: Conn, tareaId: number): Promise<number> {
  return Number(
    (await filas(conn, "SELECT COALESCE(SUM(cantidad), 0) AS t FROM inv_entradas WHERE tarea_id = ? AND anulada_at IS NULL", [tareaId]))[0]?.t || 0,
  );
}

/** Quién hizo el primer conteo de un reconteo (no lo puede recontar). */
async function contoPrimero(conn: Conn, t: FilaTarea): Promise<number | null> {
  if (t.tipo !== "reconteo" || !t.origen_tarea_id) return null;
  const o = (await filas(conn, "SELECT lista_persona_id FROM inv_tareas WHERE id = ?", [t.origen_tarea_id]))[0];
  return o?.lista_persona_id === null || o?.lista_persona_id === undefined ? null : Number(o.lista_persona_id);
}

const nombreProducto = async (conn: Conn, t: FilaTarea): Promise<string> => {
  if (t.product_id === null) return t.descripcion || "Producto sin código";
  const c = (await filas(conn, "SELECT codigo, nombre FROM inv_catalogo WHERE jornada_id = ? AND product_id = ?", [t.jornada_id, t.product_id]))[0];
  return c ? `${c.codigo ? `[${c.codigo}] ` : ""}${c.nombre}` : `Producto ${t.product_id}`;
};

/**
 * Después de que un conteo queda listo (o cambia lo que tenía): si no cuadra
 * con Odoo y todavía no tiene reconteo, se lo manda a otro grupo; si ahora
 * cuadra y el reconteo no ha empezado, se anula.
 */
async function evaluarReconteo(conn: Conn, t: FilaTarea, por: string | null, personaId: number | null): Promise<void> {
  if (t.tipo !== "conteo" || t.product_id === null) return;
  const total = await totalDeTarea(conn, t.id);
  const rec = (
    await filas(conn, "SELECT id, estado FROM inv_tareas WHERE origen_tarea_id = ? AND anulada_at IS NULL FOR UPDATE", [t.id])
  )[0];
  if (necesitaReconteo(t.odoo, total)) {
    if (rec) return;
    const grupos = await filas(
      conn,
      `SELECT g.id, COALESCE(SUM(CASE WHEN t.estado <> 'lista' AND t.anulada_at IS NULL THEN t.peso END), 0) AS pendiente
         FROM inv_grupos g LEFT JOIN inv_tareas t ON t.grupo_id = g.id
        WHERE g.jornada_id = ? GROUP BY g.id ORDER BY g.numero`,
      [t.jornada_id],
    );
    const grupo = grupoParaReconteo(
      t.grupo_id,
      grupos.map((g) => ({ grupo_id: Number(g.id), pendiente: Number(g.pendiente || 0) })),
    );
    const [r] = await conn.execute(
      `INSERT INTO inv_tareas (jornada_id, grupo_id, tipo, product_id, bloque, orden, odoo_cantidad, peso, origen_tarea_id, creada_at)
       VALUES (?, ?, 'reconteo', ?, 'Reconteos', 0, ?, ?, ?, ?)`,
      [t.jornada_id, grupo, t.product_id, t.odoo, t.peso, t.id, ahoraSql()],
    );
    await registrarEvento(
      conn,
      t.jornada_id,
      "reconteo_creado",
      { tarea_id: t.id, reconteo_id: Number((r as any).insertId), grupo_id: grupo, product_id: t.product_id },
      por,
      personaId,
    );
  } else if (rec && rec.estado === "pendiente") {
    await conn.execute(
      "UPDATE inv_tareas SET anulada_at = ?, anulada_por = ?, motivo_anulada = 'El conteo se corrigió y ya cuadra' WHERE id = ?",
      [ahoraSql(), por ?? "sistema", rec.id],
    );
    await registrarEvento(conn, t.jornada_id, "reconteo_anulado", { tarea_id: t.id, reconteo_id: Number(rec.id) }, por, personaId);
  }
}

/** Anula el reconteo de un conteo que se reabre (el reconteo se vuelve a crear si al terminar no cuadra). */
async function anularReconteoDe(conn: Conn, t: FilaTarea, motivo: string, por: string | null, personaId: number | null, soloPendiente: boolean): Promise<void> {
  if (t.tipo !== "conteo") return;
  const rec = (
    await filas(conn, "SELECT id, estado FROM inv_tareas WHERE origen_tarea_id = ? AND anulada_at IS NULL FOR UPDATE", [t.id])
  )[0];
  if (!rec) return;
  if (soloPendiente && rec.estado !== "pendiente") {
    throw new ErrorInventario(
      "Ese producto ya lo está recontando otro grupo. Avísale a quien dirige el inventario.",
      409,
      "reconteo_empezado",
    );
  }
  await conn.execute("UPDATE inv_tareas SET anulada_at = ?, anulada_por = ?, motivo_anulada = ? WHERE id = ?", [
    ahoraSql(),
    por ?? "teléfono",
    motivo.slice(0, 500),
    rec.id,
  ]);
  await registrarEvento(conn, t.jornada_id, "reconteo_anulado", { tarea_id: t.id, reconteo_id: Number(rec.id), motivo }, por, personaId);
}

// ─── Lo que ve el teléfono ───────────────────────────────────────────────

export type TareaTelefono = {
  id: number;
  tipo: TipoTarea;
  product_id: number | null;
  descripcion: string | null;
  bloque: string;
  estado: EstadoTarea;
  /** Quién lo tiene tomado (o quién lo terminó). */
  persona: string | null;
  mia: boolean;
  entradas: number;
  /** Lo contado: solo en lo que es tuyo (a ciegas para los demás). */
  total: number | null;
  encontrada: boolean;
};

export type EstadoTelefono = {
  jornada: {
    id: number;
    nombre: string;
    estado: string;
    es_prueba: boolean;
    catalogo_version: number;
    corte_at: string | null;
  };
  persona: { id: number; nombre: string | null; rol: "contador" | "almacenista" };
  grupo: {
    id: number;
    numero: number;
    almacenista: string | null;
    contadores: Array<{ id: number; nombre: string; yo: boolean }>;
  } | null;
  tareas: TareaTelefono[];
  progreso: ProgresoTareas | null;
  max_tomadas: number;
  /** Su chat (el de su grupo) y cuántos mensajes nuevos tiene. */
  chat: { sala: number; titulo: string; sin_leer: number };
};

export async function estadoTelefono(ctx: ContextoTelefono): Promise<EstadoTelefono> {
  const j = ctx.jornada;
  let grupo: EstadoTelefono["grupo"] = null;
  let tareas: TareaTelefono[] = [];
  if (ctx.persona.grupo_id !== null) {
    const g = (await filas(db, "SELECT id, numero, almacenista_id FROM inv_grupos WHERE id = ?", [ctx.persona.grupo_id]))[0];
    if (g) {
      const gente = await filas(
        db,
        "SELECT id, nombre, rol FROM inv_personas WHERE grupo_id = ? AND sacada_at IS NULL ORDER BY nombre",
        [g.id],
      );
      const alm = gente.find((p) => Number(p.id) === Number(g.almacenista_id));
      grupo = {
        id: Number(g.id),
        numero: Number(g.numero),
        almacenista: alm?.nombre ? String(alm.nombre) : null,
        contadores: gente
          .filter((p) => p.rol !== "almacenista")
          .map((p) => ({ id: Number(p.id), nombre: String(p.nombre || "Sin nombre"), yo: Number(p.id) === ctx.persona.id })),
      };
      if (["conteo", "revision"].includes(j.estado)) {
        const r = await filas(
          db,
          `SELECT t.id, t.tipo, t.product_id, t.descripcion, t.bloque, t.estado, t.persona_id, t.lista_persona_id,
                  t.encontrada, p.nombre AS persona, e.n, e.total
             FROM inv_tareas t
             LEFT JOIN inv_personas p ON p.id = COALESCE(t.persona_id, t.lista_persona_id)
             LEFT JOIN (SELECT tarea_id, COUNT(*) AS n, SUM(cantidad) AS total
                          FROM inv_entradas WHERE jornada_id = ? AND anulada_at IS NULL GROUP BY tarea_id) e ON e.tarea_id = t.id
            WHERE t.jornada_id = ? AND t.grupo_id = ? AND t.anulada_at IS NULL
            ORDER BY (t.tipo = 'reconteo') DESC, t.orden, t.id`,
          [j.id, j.id, g.id],
        );
        tareas = r.map((f) => {
          const mia =
            (f.estado === "tomada" && Number(f.persona_id) === ctx.persona.id) ||
            (f.estado === "lista" && Number(f.lista_persona_id) === ctx.persona.id);
          return {
            id: Number(f.id),
            tipo: f.tipo === "reconteo" ? "reconteo" : "conteo",
            product_id: f.product_id === null ? null : Number(f.product_id),
            descripcion: f.descripcion ?? null,
            bloque: String(f.bloque),
            estado: esEstadoTarea(f.estado) ? f.estado : "pendiente",
            persona: f.estado === "pendiente" ? null : f.persona ? String(f.persona) : null,
            mia,
            entradas: Number(f.n || 0),
            total: mia ? Number(f.total || 0) : null,
            encontrada: Number(f.encontrada) === 1,
          };
        });
      }
    }
  }
  return {
    jornada: {
      id: j.id,
      nombre: j.nombre,
      estado: j.estado,
      es_prueba: j.es_prueba,
      catalogo_version: j.catalogo_version,
      corte_at: j.corte_at,
    },
    persona: { id: ctx.persona.id, nombre: ctx.persona.nombre, rol: ctx.persona.rol },
    grupo,
    tareas,
    progreso: grupo && tareas.length ? progresoTareas(tareas) : null,
    max_tomadas: MAX_TOMADAS_POR_PERSONA,
    chat: await resumenChatTelefono(ctx),
  };
}

/** Catálogo para buscar en el teléfono: sin cantidades de Odoo, con el grupo que cuenta cada producto. */
export async function catalogoTelefono(jornadaId: number): Promise<ProductoCatalogo[]> {
  const r = await filas(
    db,
    `SELECT c.product_id, c.codigo, c.nombre, c.barras, c.seguimiento, c.activo, c.marca, u.nota, g.numero
       FROM inv_catalogo c
       LEFT JOIN inv_unidades u ON u.jornada_id = c.jornada_id AND u.product_id = c.product_id
       LEFT JOIN inv_tareas t ON t.jornada_id = c.jornada_id AND t.product_id = c.product_id AND t.tipo = 'conteo' AND t.anulada_at IS NULL
       LEFT JOIN inv_grupos g ON g.id = t.grupo_id
      WHERE c.jornada_id = ?`,
    [jornadaId],
  );
  const vistos = new Set<number>();
  const lista: ProductoCatalogo[] = [];
  for (const f of r) {
    const id = Number(f.product_id);
    if (vistos.has(id)) continue;
    vistos.add(id);
    lista.push({
      id,
      c: f.codigo ?? "",
      n: String(f.nombre),
      b: f.barras ?? "",
      t: (["serial", "lot"].includes(f.seguimiento) ? f.seguimiento : "none") as Seguimiento,
      a: Number(f.activo) === 1,
      u: f.nota ?? "",
      m: f.marca ?? "",
      g: f.numero === null || f.numero === undefined ? 0 : Number(f.numero),
    });
  }
  return lista;
}

export type EntradaVista = {
  uuid: string;
  tarea_id: number;
  cantidad: number;
  danado: boolean;
  nota: string | null;
  cajas: number | null;
  por_caja: number | null;
  sueltas: number | null;
  persona_id: number | null;
  persona: string | null;
  cargada_por: string | null;
  mia: boolean;
  contado_at: string | null;
  recibido_at: string | null;
  anulada: boolean;
  anulada_por: string | null;
  anulada_at: string | null;
  motivo_anulacion: string | null;
  fotos: number[];
};

export async function entradasDeTarea(jornadaId: number, tareaId: number, personaId: number | null): Promise<EntradaVista[]> {
  const r = await filas(
    db,
    `SELECT e.uuid, e.tarea_id, e.cantidad, e.danado, e.nota, e.cajas, e.por_caja, e.sueltas, e.persona_id, p.nombre AS persona,
            e.cargada_por, ${fechaCol("e.contado_at", "contado_at")}, ${fechaCol("e.recibido_at", "recibido_at")},
            ${fechaCol("e.anulada_at", "anulada_at")}, e.anulada_por, e.motivo_anulacion,
            (SELECT GROUP_CONCAT(f.id ORDER BY f.id) FROM inv_entrada_fotos f WHERE f.entrada_uuid = e.uuid) AS fotos
       FROM inv_entradas e LEFT JOIN inv_personas p ON p.id = e.persona_id
      WHERE e.jornada_id = ? AND e.tarea_id = ?
      ORDER BY e.id DESC`,
    [jornadaId, tareaId],
  );
  return r.map((f) => ({
    uuid: String(f.uuid),
    tarea_id: Number(f.tarea_id),
    cantidad: Number(f.cantidad),
    danado: Number(f.danado) === 1,
    nota: f.nota ?? null,
    cajas: f.cajas === null ? null : Number(f.cajas),
    por_caja: f.por_caja === null ? null : Number(f.por_caja),
    sueltas: f.sueltas === null ? null : Number(f.sueltas),
    persona_id: f.persona_id === null ? null : Number(f.persona_id),
    persona: f.persona ?? null,
    cargada_por: f.cargada_por ?? null,
    mia: personaId !== null && Number(f.persona_id) === personaId,
    contado_at: utcAIso(f.contado_at),
    recibido_at: utcAIso(f.recibido_at),
    anulada: !!f.anulada_at,
    anulada_por: f.anulada_por ?? null,
    anulada_at: utcAIso(f.anulada_at),
    motivo_anulacion: f.motivo_anulacion ?? null,
    fotos: f.fotos ? String(f.fotos).split(",").map(Number) : [],
  }));
}

/**
 * Las entradas de una tarea para el teléfono: solo la tarea que tiene
 * tomada (o que terminó) esa persona. A ciegas: no ve lo de otros.
 */
export async function entradasParaTelefono(ctx: ContextoTelefono, tareaId: number): Promise<EntradaVista[]> {
  const t = await leerTarea(db, ctx.jornada.id, tareaId, false);
  const mia =
    (t.estado === "tomada" && t.persona_id === ctx.persona.id) || (t.estado === "lista" && t.lista_persona_id === ctx.persona.id);
  if (!mia) throw new ErrorInventario("Ese producto no lo tienes tú", 403, "tarea_ajena");
  return entradasDeTarea(ctx.jornada.id, tareaId, ctx.persona.id);
}

// ─── Acciones del teléfono ───────────────────────────────────────────────

/** «Lo cuento yo»: toma el producto. Dos personas no pueden contar el mismo. */
export async function tomarTarea(ctx: ContextoTelefono, tareaId: number): Promise<void> {
  await conTransaccion(async (conn) => {
    await exigirConteo(conn, ctx.jornada.id);
    const persona = await personaActual(conn, ctx);
    const t = await leerTarea(conn, ctx.jornada.id, tareaId);
    if (t.estado === "tomada" && t.persona_id === persona.id) return;
    const e = errorTomar(t, persona, await contoPrimero(conn, t));
    if (e) throw new ErrorInventario(e, 409, "no_se_puede_tomar");
    if ((await tomadasDe(conn, persona.id)) >= MAX_TOMADAS_POR_PERSONA) {
      throw new ErrorInventario(`Ya tienes ${MAX_TOMADAS_POR_PERSONA} productos tomados: termina alguno antes`, 409, "muchas_tomadas");
    }
    await conn.execute("UPDATE inv_tareas SET estado = 'tomada', persona_id = ?, tomada_at = ? WHERE id = ? AND estado = 'pendiente'", [
      persona.id,
      ahoraSql(),
      t.id,
    ]);
    await registrarEvento(conn, ctx.jornada.id, "tarea_tomada", { tarea_id: t.id, tipo: t.tipo, product_id: t.product_id }, persona.nombre, persona.id);
  });
  avisar({ jornada_id: ctx.jornada.id, tipo: "tareas", tarea_id: tareaId });
}

/** Soltar un producto que tomó por error. Solo si no anotó nada (lo anotado se anula antes). */
export async function soltarTarea(ctx: ContextoTelefono, tareaId: number): Promise<void> {
  await conTransaccion(async (conn) => {
    await exigirConteo(conn, ctx.jornada.id);
    const persona = await personaActual(conn, ctx);
    const t = await leerTarea(conn, ctx.jornada.id, tareaId);
    if (t.estado !== "tomada" || t.persona_id !== persona.id) return;
    const mias = Number(
      (await filas(conn, "SELECT COUNT(*) AS n FROM inv_entradas WHERE tarea_id = ? AND persona_id = ? AND anulada_at IS NULL", [t.id, persona.id]))[0]
        ?.n || 0,
    );
    if (mias) throw new ErrorInventario("Ya anotaste cantidades en este producto: termínalo con «Listo» o anúlalas antes de soltarlo", 409, "con_entradas");
    await conn.execute("UPDATE inv_tareas SET estado = 'pendiente', persona_id = NULL, tomada_at = NULL WHERE id = ?", [t.id]);
    await registrarEvento(conn, ctx.jornada.id, "tarea_soltada", { tarea_id: t.id }, persona.nombre, persona.id);
  });
  avisar({ jornada_id: ctx.jornada.id, tipo: "tareas", tarea_id: tareaId });
}

export type ResultadoListo = { estado: "lista" } | { estado: "no_cuadra"; faltantes: FaltantesCierre } | { estado: "confirmar_cero" };

/**
 * «Listo»: el teléfono manda los uuid de todo lo que creó y anuló en ese
 * producto. Si al servidor le falta algo, no se cierra y le dice qué
 * reenviar. Sin nada anotado hay que confirmar que no hay ninguno (`cero`).
 */
export async function listoTarea(
  ctx: ContextoTelefono,
  tareaId: number,
  telefono: { creadas: unknown; anuladas: unknown; cero?: unknown },
): Promise<ResultadoListo> {
  const creadas = Array.isArray(telefono.creadas) ? telefono.creadas.filter(uuidValido) : null;
  const anuladas = Array.isArray(telefono.anuladas) ? telefono.anuladas.filter(uuidValido) : null;
  if (!creadas || !anuladas) throw new ErrorInventario("El teléfono no mandó su registro del producto");
  if (creadas.length > 5_000) throw new ErrorInventario("Demasiadas entradas en un producto");

  const r = await conTransaccion(async (conn): Promise<ResultadoListo> => {
    await exigirConteo(conn, ctx.jornada.id);
    const persona = await personaActual(conn, ctx);
    const t = await leerTarea(conn, ctx.jornada.id, tareaId);
    if (t.estado === "lista" && t.lista_persona_id === persona.id) return { estado: "lista" };
    if (t.estado !== "tomada" || t.persona_id !== persona.id) {
      throw new ErrorInventario("Ese producto ya no está a tu nombre (lo soltaron o lo terminó otra persona)", 409, "tarea_ajena");
    }
    const mias = await filas(conn, "SELECT uuid, anulada_at FROM inv_entradas WHERE tarea_id = ? AND persona_id = ?", [t.id, persona.id]);
    const f = revisarCierre(
      { creadas, anuladas },
      { creadas: mias.map((m) => String(m.uuid)), anuladas: mias.filter((m) => m.anulada_at).map((m) => String(m.uuid)) },
    );
    if (!cuadraCierre(f)) return { estado: "no_cuadra", faltantes: f };
    const total = await totalDeTarea(conn, t.id);
    if (total === 0 && telefono.cero !== true) return { estado: "confirmar_cero" };

    await conn.execute(
      "UPDATE inv_tareas SET estado = 'lista', lista_at = ?, lista_persona_id = ? WHERE id = ? AND estado = 'tomada'",
      [ahoraSql(), persona.id, t.id],
    );
    await registrarEvento(
      conn,
      ctx.jornada.id,
      "tarea_lista",
      { tarea_id: t.id, tipo: t.tipo, product_id: t.product_id, total, entradas: mias.length, sobrantes: f.sobran.length },
      persona.nombre,
      persona.id,
    );
    await evaluarReconteo(conn, { ...t, estado: "lista", lista_persona_id: persona.id }, persona.nombre, persona.id);
    return { estado: "lista" };
  });
  if (r.estado === "lista") avisar({ jornada_id: ctx.jornada.id, tipo: "tareas", tarea_id: tareaId });
  return r;
}

/**
 * «Encontré más»: un contador del grupo reabre un producto que ya estaba
 * listo. Si el reconteo de otro grupo ya empezó, no se puede: lo ve quien
 * dirige.
 */
export async function reabrirTareaTelefono(ctx: ContextoTelefono, tareaId: number): Promise<void> {
  await conTransaccion(async (conn) => {
    await exigirConteo(conn, ctx.jornada.id);
    const persona = await personaActual(conn, ctx);
    const t = await leerTarea(conn, ctx.jornada.id, tareaId);
    if (t.estado !== "lista") throw new ErrorInventario("Ese producto no está terminado", 409);
    const e = errorTomar({ ...t, estado: "pendiente" }, persona, await contoPrimero(conn, t));
    if (e) throw new ErrorInventario(e, 409, "no_se_puede_tomar");
    if ((await tomadasDe(conn, persona.id)) >= MAX_TOMADAS_POR_PERSONA) {
      throw new ErrorInventario(`Ya tienes ${MAX_TOMADAS_POR_PERSONA} productos tomados: termina alguno antes`, 409, "muchas_tomadas");
    }
    await anularReconteoDe(conn, t, "Se reabrió el conteo (encontraron más)", persona.nombre, persona.id, true);
    await conn.execute(
      `UPDATE inv_tareas SET estado = 'tomada', persona_id = ?, tomada_at = ?, lista_at = NULL, lista_persona_id = NULL,
              reaperturas = reaperturas + 1 WHERE id = ?`,
      [persona.id, ahoraSql(), t.id],
    );
    await registrarEvento(conn, ctx.jornada.id, "tarea_reabierta", { tarea_id: t.id, desde: "telefono" }, persona.nombre, persona.id);
  });
  avisar({ jornada_id: ctx.jornada.id, tipo: "tareas", tarea_id: tareaId });
}

export type ResultadoEncontrado =
  | { estado: "nueva"; tarea_id: number }
  | { estado: "ya_en_tu_lista"; tarea_id: number };

/**
 * Un producto que no está en la lista de su grupo. Si lo cuenta otro grupo,
 * no se cuenta aquí. Si no está en ninguna lista, entra a la lista de su
 * grupo como «encontrado», tomado por quien lo encontró. Sin código (no está
 * en el catálogo de Odoo) va con su descripción.
 */
export async function agregarEncontrado(
  ctx: ContextoTelefono,
  d: { product_id?: unknown; descripcion?: unknown },
): Promise<ResultadoEncontrado> {
  const productId = d.product_id === null || d.product_id === undefined || d.product_id === "" ? null : Number(d.product_id);
  if (productId !== null && !(Number.isInteger(productId) && productId > 0)) throw new ErrorInventario("Producto inválido");
  if (productId === null) {
    const e = errorDescripcion(d.descripcion);
    if (e) throw new ErrorInventario(e);
  }
  const r = await conTransaccion(async (conn): Promise<ResultadoEncontrado> => {
    // FOR UPDATE de la jornada: dos que encuentran el mismo producto a la vez no crean dos tareas.
    const j = (await filas(conn, "SELECT estado FROM inv_jornadas WHERE id = ? FOR UPDATE", [ctx.jornada.id]))[0];
    if (!j || j.estado !== "conteo") throw new ErrorInventario("El conteo no está abierto", 409, "conteo_cerrado");
    const persona = await personaActual(conn, ctx);
    if (persona.rol !== "contador") throw new ErrorInventario("El almacenista guía al grupo; anotan los contadores", 403);
    if (persona.grupo_id === null) throw new ErrorInventario("Todavía no tienes grupo", 409, "sin_grupo");
    if (productId === null) {
      // Un doble toque o un reintento sin señal no crea otro «sin código»: si
      // esta persona ya tiene uno abierto con la misma descripción, es ese.
      const buscada = normalizarTexto(texto(d.descripcion, 300));
      const abiertas = await filas(
        conn,
        `SELECT id, descripcion FROM inv_tareas
          WHERE jornada_id = ? AND tipo = 'conteo' AND product_id IS NULL AND anulada_at IS NULL
            AND persona_id = ? AND estado = 'tomada'`,
        [ctx.jornada.id, persona.id],
      );
      const misma = abiertas.find((t) => normalizarTexto(t.descripcion) === buscada);
      if (misma) return { estado: "ya_en_tu_lista", tarea_id: Number(misma.id) };
    }
    if ((await tomadasDe(conn, persona.id)) >= MAX_TOMADAS_POR_PERSONA) {
      throw new ErrorInventario(`Ya tienes ${MAX_TOMADAS_POR_PERSONA} productos tomados: termina alguno antes`, 409, "muchas_tomadas");
    }
    let odoo = 0;
    if (productId !== null) {
      const cat = (await filas(conn, "SELECT 1 FROM inv_catalogo WHERE jornada_id = ? AND product_id = ?", [ctx.jornada.id, productId]))[0];
      if (!cat) throw new ErrorInventario("Ese producto no está en el catálogo de este inventario", 404);
      const ya = (
        await filas(
          conn,
          `SELECT t.id, t.grupo_id, g.numero FROM inv_tareas t JOIN inv_grupos g ON g.id = t.grupo_id
            WHERE t.jornada_id = ? AND t.product_id = ? AND t.tipo = 'conteo' AND t.anulada_at IS NULL LIMIT 1`,
          [ctx.jornada.id, productId],
        )
      )[0];
      if (ya) {
        if (Number(ya.grupo_id) === persona.grupo_id) return { estado: "ya_en_tu_lista", tarea_id: Number(ya.id) };
        throw new ErrorInventario(`Ese producto lo cuenta el Grupo ${ya.numero}: no lo cuentes tú`, 409, "otro_grupo", {
          grupo: Number(ya.numero),
        });
      }
      odoo = Number(
        (await filas(conn, "SELECT COALESCE(SUM(cantidad), 0) AS c FROM inv_foto_quants WHERE jornada_id = ? AND product_id = ?", [ctx.jornada.id, productId]))[0]
          ?.c || 0,
      );
    }
    const [ins] = await conn.execute(
      `INSERT INTO inv_tareas (jornada_id, grupo_id, tipo, product_id, descripcion, bloque, orden, odoo_cantidad, peso, estado,
                               persona_id, tomada_at, encontrada, creada_at)
       VALUES (?, ?, 'conteo', ?, ?, ?, 999999, ?, ?, 'tomada', ?, ?, 1, ?)`,
      [
        ctx.jornada.id,
        persona.grupo_id,
        productId,
        productId === null ? texto(d.descripcion, 300) : null,
        BLOQUE_ENCONTRADOS,
        odoo,
        pesoProducto(Math.max(0, odoo)),
        persona.id,
        ahoraSql(),
        ahoraSql(),
      ],
    );
    const tareaId = Number((ins as any).insertId);
    if (productId !== null) {
      await conn.execute("UPDATE inv_jornadas SET catalogo_version = catalogo_version + 1 WHERE id = ?", [ctx.jornada.id]);
    }
    await registrarEvento(
      conn,
      ctx.jornada.id,
      "producto_encontrado",
      { tarea_id: tareaId, product_id: productId, descripcion: productId === null ? texto(d.descripcion, 300) : null },
      persona.nombre,
      persona.id,
    );
    return { estado: "nueva", tarea_id: tareaId };
  });
  avisar({ jornada_id: ctx.jornada.id, tipo: "tareas", tarea_id: r.tarea_id });
  return r;
}

// ─── Sincronizar lo que el teléfono tiene en cola ────────────────────────

export type ResultadoOp = {
  uuid: string;
  ok: boolean;
  /** Ya estaba (un reenvío): cuenta como hecho. */
  repetida?: boolean;
  codigo?: string;
  error?: string;
  /** No se va a poder aunque se reintente: el teléfono la saca de la cola y la muestra. */
  definitivo?: boolean;
};

const MAX_OPS = 200;

/**
 * Procesa en orden lo que el teléfono acumuló (entradas y anulaciones). Cada
 * operación va en su propia transacción: una que falla no frena a las demás.
 * Después de un error que se reintenta, lo que sigue se deja para el próximo
 * envío sin tocarlo (el orden importa: anular va después de crear).
 */
export async function sincronizar(ctx: ContextoTelefono, ops: unknown): Promise<ResultadoOp[]> {
  if (!Array.isArray(ops)) throw new ErrorInventario("No hay nada que sincronizar");
  if (ops.length > MAX_OPS) throw new ErrorInventario(`Máximo ${MAX_OPS} por envío`);
  const resultados: ResultadoOp[] = [];
  const tocadas = new Set<number>();
  let cortado = false;
  for (const op of ops as any[]) {
    const uuid = typeof op?.uuid === "string" ? op.uuid : "";
    if (cortado) {
      resultados.push({ uuid, ok: false, codigo: "en_espera", error: "Espera a la anterior", definitivo: false });
      continue;
    }
    try {
      if (op?.tipo === "entrada") {
        const r = await registrarEntrada(ctx, op);
        if (r.tareaId) tocadas.add(r.tareaId);
        resultados.push(r.resultado);
      } else if (op?.tipo === "anular") {
        const r = await anularPropia(ctx, op);
        if (r.tareaId) tocadas.add(r.tareaId);
        resultados.push(r.resultado);
      } else {
        resultados.push({ uuid, ok: false, codigo: "tipo", error: "Operación desconocida", definitivo: true });
      }
    } catch (e: any) {
      if (e instanceof ErrorInventario) {
        resultados.push({ uuid, ok: false, codigo: e.codigo, error: e.message, definitivo: e.status < 500 });
        if (e.status >= 500) cortado = true;
      } else {
        console.error("[inventario] error al sincronizar:", e?.message);
        resultados.push({ uuid, ok: false, codigo: "servidor", error: "Error del servidor, se reintenta solo", definitivo: false });
        cortado = true;
      }
    }
  }
  for (const id of tocadas) avisar({ jornada_id: ctx.jornada.id, tipo: "entradas", tarea_id: id });
  return resultados;
}

const aDatetime = (iso: string | null) => (iso ? iso.slice(0, 19).replace("T", " ") : null);

async function registrarEntrada(ctx: ContextoTelefono, op: any): Promise<{ resultado: ResultadoOp; tareaId?: number }> {
  const uuid = String(op?.uuid ?? "");
  if (!uuidValido(uuid)) return { resultado: { uuid, ok: false, codigo: "invalida", error: "La entrada no trae un identificador válido", definitivo: true } };
  const tareaId = Number(op?.tarea_id);
  if (!Number.isInteger(tareaId) || tareaId <= 0) {
    return { resultado: { uuid, ok: false, codigo: "invalida", error: "Falta el producto", definitivo: true } };
  }
  return conTransaccion(async (conn) => {
    const previa = (await filas(conn, "SELECT tarea_id, persona_id FROM inv_entradas WHERE uuid = ?", [uuid]))[0];
    if (previa) {
      if (Number(previa.tarea_id) === tareaId && Number(previa.persona_id) === ctx.persona.id) {
        return { resultado: { uuid, ok: true, repetida: true } };
      }
      throw new ErrorInventario("Identificador repetido", 409, "uuid_repetido");
    }
    await exigirConteo(conn, ctx.jornada.id);
    const persona = await personaActual(conn, ctx);
    const t = await leerTarea(conn, ctx.jornada.id, tareaId);
    if (t.estado !== "tomada" || t.persona_id !== persona.id) {
      throw new ErrorInventario("Ese producto ya no está a tu nombre: no se guardó esta cantidad", 409, "tarea_ajena");
    }
    const v = validarEntrada({ ...op, product_id: t.product_id, descripcion: t.descripcion ?? (t.product_id ? null : "sin descripción") }, new Date());
    if ("error" in v) throw new ErrorInventario(v.error, 400, "invalida");
    const e = v.entrada;
    await conn.execute(
      `INSERT INTO inv_entradas
         (uuid, jornada_id, tarea_id, grupo_id, persona_id, product_id, descripcion, cantidad, danado, nota,
          cajas, por_caja, sueltas, contado_at, recibido_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        e.uuid,
        ctx.jornada.id,
        t.id,
        t.grupo_id,
        persona.id,
        t.product_id,
        t.descripcion,
        e.cantidad,
        e.danado ? 1 : 0,
        e.nota,
        e.cajas,
        e.por_caja,
        e.sueltas,
        aDatetime(e.contado_at),
        ahoraSql(),
      ],
    );
    return { resultado: { uuid, ok: true }, tareaId: t.id };
  });
}

/** El teléfono anula una entrada suya (equivocó la cantidad). */
async function anularPropia(ctx: ContextoTelefono, op: any): Promise<{ resultado: ResultadoOp; tareaId?: number }> {
  const uuid = String(op?.uuid ?? "");
  const entradaUuid = String(op?.entrada_uuid ?? "");
  if (!uuidValido(uuid) || !uuidValido(entradaUuid)) {
    return { resultado: { uuid, ok: false, codigo: "invalida", error: "Anulación sin identificador", definitivo: true } };
  }
  const eMotivo = errorMotivo(op?.motivo);
  if (eMotivo) return { resultado: { uuid, ok: false, codigo: "invalida", error: eMotivo, definitivo: true } };

  return conTransaccion(async (conn) => {
    const ent = (await filas(conn, "SELECT tarea_id, persona_id, anulada_at, jornada_id FROM inv_entradas WHERE uuid = ?", [entradaUuid]))[0];
    if (!ent) throw new ErrorInventario("La cantidad que quieres anular no llegó", 409, "entrada_no_existe");
    if (Number(ent.jornada_id) !== ctx.jornada.id) throw new ErrorInventario("Esa cantidad no es de este inventario", 403);
    if (Number(ent.persona_id) !== ctx.persona.id) throw new ErrorInventario("Solo puedes anular lo que anotaste tú", 403, "entrada_ajena");
    const tareaId = Number(ent.tarea_id);
    if (ent.anulada_at) return { resultado: { uuid, ok: true, repetida: true }, tareaId };
    await exigirConteo(conn, ctx.jornada.id);
    const t = await leerTarea(conn, ctx.jornada.id, tareaId);
    if (t.estado !== "tomada" || t.persona_id !== ctx.persona.id) {
      throw new ErrorInventario("Ese producto ya no está a tu nombre: pídele a quien dirige que lo anule", 409, "tarea_ajena");
    }
    await conn.execute(
      `UPDATE inv_entradas SET anulada_at = ?, anulada_por = ?, anulada_persona_id = ?, motivo_anulacion = ?
        WHERE uuid = ? AND anulada_at IS NULL`,
      [ahoraSql(), ctx.persona.nombre ?? "teléfono", ctx.persona.id, texto(op.motivo, 500), entradaUuid],
    );
    return { resultado: { uuid, ok: true }, tareaId };
  });
}

// ─── Acciones de quien dirige ────────────────────────────────────────────

/** Soltar un producto tomado (el teléfono se dañó, la persona se fue). Lo anotado se queda. */
export async function liberarTarea(jornadaId: number, tareaId: number, motivo: unknown, por: string): Promise<void> {
  const e = errorMotivo(motivo);
  if (e) throw new ErrorInventario(e);
  await conTransaccion(async (conn) => {
    await exigirJornada(jornadaId, ["conteo"], conn, true);
    const t = await leerTarea(conn, jornadaId, tareaId);
    if (t.estado !== "tomada") throw new ErrorInventario("Ese producto no está tomado", 409);
    await conn.execute("UPDATE inv_tareas SET estado = 'pendiente', persona_id = NULL, tomada_at = NULL WHERE id = ?", [t.id]);
    await registrarEvento(conn, jornadaId, "tarea_liberada", { tarea_id: t.id, tenia: t.persona_id, motivo: texto(motivo, 500) }, por);
  });
  avisar({ jornada_id: jornadaId, tipo: "tareas", tarea_id: tareaId });
}

/**
 * Reabrir un producto terminado (quedó mal contado). Vuelve a la lista de su
 * grupo; si era un conteo, su reconteo se anula y se vuelve a crear al
 * terminar si sigue sin cuadrar.
 */
export async function reabrirTareaSupervisor(jornadaId: number, tareaId: number, motivo: unknown, por: string): Promise<void> {
  const e = errorMotivo(motivo);
  if (e) throw new ErrorInventario(e);
  await conTransaccion(async (conn) => {
    await exigirJornada(jornadaId, ["conteo"], conn, true);
    const t = await leerTarea(conn, jornadaId, tareaId);
    if (t.estado !== "lista") throw new ErrorInventario("Ese producto no está terminado", 409);
    await anularReconteoDe(conn, t, `Se reabrió el conteo: ${texto(motivo, 400)}`, por, null, false);
    await conn.execute(
      `UPDATE inv_tareas SET estado = 'pendiente', persona_id = NULL, tomada_at = NULL, lista_at = NULL, lista_persona_id = NULL,
              reaperturas = reaperturas + 1 WHERE id = ?`,
      [t.id],
    );
    await registrarEvento(conn, jornadaId, "tarea_reabierta", { tarea_id: t.id, desde: "monitor", motivo: texto(motivo, 500) }, por);
  });
  avisar({ jornada_id: jornadaId, tipo: "tareas", tarea_id: tareaId });
}

/**
 * Pasar productos pendientes a otro grupo (un grupo va atrasado). Solo lo
 * que nadie ha tomado. Un reconteo no vuelve al grupo que hizo el conteo
 * (salvo que haya un solo grupo).
 */
export async function moverTareas(jornadaId: number, ids: unknown, grupoId: number, por: string): Promise<number> {
  const lista = Array.isArray(ids) ? [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
  if (!lista.length) throw new ErrorInventario("Elige los productos");
  if (lista.length > 5000) throw new ErrorInventario("Demasiados productos a la vez");
  const movidas = await conTransaccion(async (conn) => {
    await exigirJornada(jornadaId, ["conteo"], conn, true);
    const g = (await filas(conn, "SELECT id, numero FROM inv_grupos WHERE id = ? AND jornada_id = ?", [grupoId, jornadaId]))[0];
    if (!g) throw new ErrorInventario("Ese grupo no existe", 404);
    const nGrupos = Number((await filas(conn, "SELECT COUNT(*) AS n FROM inv_grupos WHERE jornada_id = ?", [jornadaId]))[0]?.n || 0);
    const tareas = await filas(
      conn,
      `SELECT t.id, t.tipo, t.estado, t.grupo_id, o.grupo_id AS grupo_origen
         FROM inv_tareas t LEFT JOIN inv_tareas o ON o.id = t.origen_tarea_id
        WHERE t.jornada_id = ? AND t.anulada_at IS NULL AND t.id IN (${lista.map(() => "?").join(",")}) FOR UPDATE`,
      [jornadaId, ...lista],
    );
    const mover = tareas.filter(
      (t) =>
        t.estado === "pendiente" &&
        Number(t.grupo_id) !== grupoId &&
        !(t.tipo === "reconteo" && nGrupos > 1 && Number(t.grupo_origen) === grupoId),
    );
    if (!mover.length) return 0;
    await conn.execute(`UPDATE inv_tareas SET grupo_id = ? WHERE id IN (${mover.map(() => "?").join(",")})`, [grupoId, ...mover.map((t) => t.id)]);
    if (mover.some((t) => t.tipo === "conteo")) {
      await conn.execute("UPDATE inv_jornadas SET catalogo_version = catalogo_version + 1 WHERE id = ?", [jornadaId]);
    }
    await registrarEvento(conn, jornadaId, "tareas_movidas", { tareas: mover.map((t) => Number(t.id)), grupo: Number(g.numero) }, por);
    return mover.length;
  });
  if (movidas) avisar({ jornada_id: jornadaId, tipo: "tareas" });
  return movidas;
}

/** Quien dirige anula una entrada (de cualquiera), también con el producto terminado. */
export async function anularComoSupervisor(jornadaId: number, entradaUuid: string, motivo: unknown, por: string): Promise<void> {
  if (!uuidValido(entradaUuid)) throw new ErrorInventario("Entrada inválida");
  const e = errorMotivo(motivo);
  if (e) throw new ErrorInventario(e);
  const tareaId = await conTransaccion(async (conn) => {
    await exigirJornada(jornadaId, ["conteo", "revision"], conn, true);
    const ent = (await filas(conn, "SELECT tarea_id, jornada_id, anulada_at FROM inv_entradas WHERE uuid = ?", [entradaUuid]))[0];
    if (!ent || Number(ent.jornada_id) !== jornadaId) throw new ErrorInventario("La entrada no existe", 404);
    const t = await leerTarea(conn, jornadaId, Number(ent.tarea_id));
    if (ent.anulada_at) return t.id;
    await conn.execute(
      "UPDATE inv_entradas SET anulada_at = ?, anulada_por = ?, anulada_persona_id = NULL, motivo_anulacion = ? WHERE uuid = ? AND anulada_at IS NULL",
      [ahoraSql(), por, texto(motivo, 500), entradaUuid],
    );
    await registrarEvento(conn, jornadaId, "entrada_anulada_supervisor", { entrada: entradaUuid, tarea_id: t.id, motivo: texto(motivo, 500) }, por);
    // Si el producto ya estaba terminado, cambió su total: se revisa otra vez el reconteo.
    if (t.estado === "lista") await evaluarReconteo(conn, t, por, null);
    return t.id;
  });
  avisar({ jornada_id: jornadaId, tipo: "entradas", tarea_id: tareaId });
}

/** Lo decide quien dirige cuando conteo, reconteo y Odoo dan tres números distintos. */
export async function decidirProducto(jornadaId: number, productId: number, cantidad: unknown, motivo: unknown, por: string): Promise<void> {
  const eCant = errorDecision(cantidad);
  if (eCant) throw new ErrorInventario(eCant);
  const eMot = errorMotivo(motivo);
  if (eMot) throw new ErrorInventario(eMot);
  const n = Number(String(cantidad).replace(",", "."));
  await conTransaccion(async (conn) => {
    await exigirJornada(jornadaId, ["conteo", "revision"], conn, true);
    const res = (await resultadosJornada(jornadaId, conn)).find((r) => r.product_id === productId);
    if (!res || (res.estado !== "decidir" && res.estado !== "decidido")) {
      throw new ErrorInventario("Ese producto no está por decidir", 409, "no_por_decidir");
    }
    await conn.execute(
      `INSERT INTO inv_decisiones (jornada_id, product_id, cantidad, motivo, por, at) VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE cantidad = VALUES(cantidad), motivo = VALUES(motivo), por = VALUES(por), at = VALUES(at)`,
      [jornadaId, productId, n, texto(motivo, 500), por, ahoraSql()],
    );
    await registrarEvento(
      conn,
      jornadaId,
      "producto_decidido",
      { product_id: productId, cantidad: n, odoo: res.odoo_real, conteo: res.conteo, reconteo: res.reconteo, motivo: texto(motivo, 500) },
      por,
    );
  });
  avisar({ jornada_id: jornadaId, tipo: "decisiones" });
}

// ─── Resultado por producto ──────────────────────────────────────────────

export type ResultadoProducto = {
  /** Clave estable: p<id> o t<tarea> (sin código). */
  clave: string;
  product_id: number | null;
  descripcion: string | null;
  codigo: string | null;
  nombre: string | null;
  marca: string | null;
  bloque: string | null;
  encontrada: boolean;
  conteo_tarea_id: number | null;
  conteo_grupo: number | null;
  conteo_estado: EstadoTarea | null;
  conteo_persona: string | null;
  reconteo_tarea_id: number | null;
  reconteo_grupo: number | null;
  reconteo_estado: EstadoTarea | null;
  reconteo_persona: string | null;
  /** null mientras el producto no está resuelto (quien dirige no la ve). */
  odoo: number | null;
  /** Siempre, para uso interno del servidor (decisiones). No sale en la API. */
  odoo_real: number;
  conteo: number | null;
  reconteo: number | null;
  /** Lo anotado hasta ahora, aunque todavía no dijeron «Listo» (lo que llevan). */
  conteo_anotado: number;
  reconteo_anotado: number;
  danadas: number;
  decision: { cantidad: number; motivo: string; por: string | null; at: string | null } | null;
  estado: EstadoProducto;
  resultado: number | null;
  diferencia: number | null;
};

/** Todo lo de la jornada, producto por producto (conteo, reconteo, decisión). */
export async function resultadosJornada(jornadaId: number, ej: Conn = db): Promise<ResultadoProducto[]> {
  const [tareas, decisiones] = await Promise.all([
    filas(
      ej,
      `SELECT t.id, t.tipo, t.product_id, t.descripcion, t.bloque, t.odoo_cantidad, t.estado, t.encontrada, t.origen_tarea_id,
              g.numero AS grupo, p.nombre AS persona, c.codigo, c.nombre, c.marca, e.total, e.danadas
         FROM inv_tareas t
         JOIN inv_grupos g ON g.id = t.grupo_id
         LEFT JOIN inv_personas p ON p.id = COALESCE(t.persona_id, t.lista_persona_id)
         LEFT JOIN inv_catalogo c ON c.jornada_id = t.jornada_id AND c.product_id = t.product_id
         LEFT JOIN (SELECT tarea_id, SUM(cantidad) AS total, SUM(CASE WHEN danado = 1 THEN cantidad ELSE 0 END) AS danadas
                      FROM inv_entradas WHERE jornada_id = ? AND anulada_at IS NULL GROUP BY tarea_id) e ON e.tarea_id = t.id
        WHERE t.jornada_id = ? AND t.anulada_at IS NULL
        ORDER BY t.tipo, t.orden, t.id`,
      [jornadaId, jornadaId],
    ),
    filas(ej, `SELECT product_id, cantidad, motivo, por, ${fechaCol("at")} FROM inv_decisiones WHERE jornada_id = ?`, [jornadaId]),
  ]);
  const decision = new Map(decisiones.map((d) => [Number(d.product_id), d]));
  const reconteoDe = new Map<number, any>();
  for (const t of tareas) if (t.tipo === "reconteo" && t.origen_tarea_id) reconteoDe.set(Number(t.origen_tarea_id), t);

  const lista: ResultadoProducto[] = [];
  for (const t of tareas) {
    if (t.tipo !== "conteo") continue;
    const rec = reconteoDe.get(Number(t.id));
    const productId = t.product_id === null ? null : Number(t.product_id);
    const odoo = Number(t.odoo_cantidad || 0);
    const conteo = t.estado === "lista" ? Number(t.total || 0) : null;
    const reconteo = rec && rec.estado === "lista" ? Number(rec.total || 0) : null;
    const dec = productId !== null ? decision.get(productId) : undefined;
    let r: { estado: EstadoProducto; resultado: number | null; diferencia: number | null };
    if (productId === null) {
      r =
        conteo === null
          ? { estado: t.estado === "tomada" ? "contando" : "pendiente", resultado: null, diferencia: null }
          : { estado: "sin_codigo", resultado: conteo, diferencia: null };
    } else {
      r = resolverProducto({
        odoo,
        conteo,
        conteoEstado: esEstadoTarea(t.estado) ? t.estado : "pendiente",
        reconteo,
        decision: dec ? Number(dec.cantidad) : null,
      });
    }
    lista.push({
      clave: productId !== null ? `p${productId}` : `t${t.id}`,
      product_id: productId,
      descripcion: t.descripcion ?? null,
      codigo: t.codigo ?? null,
      nombre: t.nombre ?? null,
      marca: t.marca ?? null,
      bloque: t.bloque ?? null,
      encontrada: Number(t.encontrada) === 1,
      conteo_tarea_id: Number(t.id),
      conteo_grupo: Number(t.grupo),
      conteo_estado: esEstadoTarea(t.estado) ? t.estado : null,
      conteo_persona: t.persona ?? null,
      reconteo_tarea_id: rec ? Number(rec.id) : null,
      reconteo_grupo: rec ? Number(rec.grupo) : null,
      reconteo_estado: rec && esEstadoTarea(rec.estado) ? rec.estado : null,
      reconteo_persona: rec?.persona ?? null,
      odoo: productId === null || ESTADOS_SIN_ODOO.includes(r.estado) ? null : odoo,
      odoo_real: odoo,
      conteo,
      reconteo,
      conteo_anotado: Number(t.total || 0),
      reconteo_anotado: Number(rec?.total || 0),
      danadas: Number(t.danadas || 0) + Number(rec?.danadas || 0),
      decision: dec ? { cantidad: Number(dec.cantidad), motivo: String(dec.motivo), por: dec.por ?? null, at: utcAIso(dec.at) } : null,
      estado: r.estado,
      resultado: r.resultado,
      diferencia: r.diferencia,
    });
  }
  return lista;
}

/** Para la API: sin `odoo_real`. */
export const sinOdooReal = (l: ResultadoProducto[]) => l.map(({ odoo_real: _, ...r }) => r);

// ─── Fotos de lo dañado ──────────────────────────────────────────────────

export const MAX_FOTO_BYTES = 6 * 1024 * 1024;

/** Tipo real por los primeros bytes (no lo que diga el navegador). */
export function mimeDeImagen(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/**
 * Foto de una entrada (lo dañado). Solo la sube quien anotó la entrada. La
 * misma foto dos veces no se guarda dos veces.
 */
export async function guardarFoto(ctx: ContextoTelefono, entradaUuid: string, buf: Buffer): Promise<number> {
  if (!uuidValido(entradaUuid)) throw new ErrorInventario("Entrada inválida");
  if (buf.length > MAX_FOTO_BYTES) throw new ErrorInventario("La foto pesa demasiado (máximo 6 MB)");
  const mime = mimeDeImagen(buf);
  if (!mime) throw new ErrorInventario("Solo fotos JPG, PNG o WebP");
  const ent = (await filas(db, "SELECT jornada_id, persona_id, tarea_id FROM inv_entradas WHERE uuid = ?", [entradaUuid]))[0];
  // Todavía no llegó la entrada: el teléfono reintenta después (no es definitivo).
  if (!ent) throw new ErrorInventario("La entrada todavía no llegó", 503, "entrada_no_existe");
  if (Number(ent.jornada_id) !== ctx.jornada.id || Number(ent.persona_id) !== ctx.persona.id) {
    throw new ErrorInventario("Esa entrada no es tuya", 403);
  }
  const sha = crypto.createHash("sha256").update(buf).digest("hex");
  await db.execute(
    `INSERT IGNORE INTO inv_entrada_fotos (jornada_id, entrada_uuid, mime, datos, tamano, sha256, subida_por, subida_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [ctx.jornada.id, entradaUuid, mime, buf, buf.length, sha, (ctx.persona.nombre || "teléfono").slice(0, 200), ahoraSql()],
  );
  const r = (await filas(db, "SELECT id FROM inv_entrada_fotos WHERE entrada_uuid = ? AND sha256 = ?", [entradaUuid, sha]))[0];
  avisar({ jornada_id: ctx.jornada.id, tipo: "entradas", tarea_id: Number(ent.tarea_id) });
  return Number(r?.id);
}

/** Una foto: quien dirige ve todas; un teléfono, solo las de sus entradas. */
export async function leerFoto(jornadaId: number, fotoId: number, personaId: number | null): Promise<{ mime: string; datos: Buffer } | null> {
  const r = (
    await filas(
      db,
      `SELECT f.mime, f.datos, e.persona_id FROM inv_entrada_fotos f JOIN inv_entradas e ON e.uuid = f.entrada_uuid
        WHERE f.id = ? AND f.jornada_id = ?`,
      [fotoId, jornadaId],
    )
  )[0];
  if (!r) return null;
  if (personaId !== null && Number(r.persona_id) !== personaId) return null;
  return { mime: String(r.mime), datos: Buffer.from(r.datos) };
}

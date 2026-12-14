import type { PoolConnection } from "mysql2/promise";
import { db, getConnection } from "@/lib/db";
import {
  ESTADOS_ABIERTOS,
  aFechaOdoo,
  errorMotivo,
  esEstadoJornada,
  sedeInventario,
  texto,
  transicion,
  utcAIso,
  type AccionJornada,
  type EstadoJornada,
} from "@/lib/inventario-fisico/tipos";

/**
 * Datos del inventario físico por grupos (lib/inventario-fisico/tipos.ts
 * tiene las reglas). Tablas `inv_*` que se crean solas; DDL de referencia en
 * sql/inventario_fisico.sql.
 *
 * Todo se escribe con `db.execute` o con una conexión en transacción, no con
 * `query()`: son miles de entradas y cada una quedaría además en
 * `system_audit_log`. El historial propio está en `inv_eventos` (quién hizo
 * qué y cuándo) y las entradas no se borran nunca, se anulan con motivo.
 *
 * Las horas se guardan en UTC en columnas DATETIME ("YYYY-MM-DD HH:MM:SS")
 * y se leen con DATE_FORMAT, así no pasan por la zona horaria del proceso.
 */

export class ErrorInventario extends Error {
  status: number;
  codigo?: string;
  extra?: Record<string, unknown>;
  constructor(mensaje: string, status = 400, codigo?: string, extra?: Record<string, unknown>) {
    super(mensaje);
    this.status = status;
    this.codigo = codigo;
    this.extra = extra;
  }
}

type Ejecutor = Pick<PoolConnection, "execute">;

/** Hora UTC para columnas DATETIME. */
export const ahoraSql = () => aFechaOdoo(new Date());

/** Columna DATETIME leída como texto UTC. */
export const fechaCol = (col: string, alias?: string) =>
  `DATE_FORMAT(${col}, '%Y-%m-%d %H:%i:%s') AS ${alias ?? col.split(".").pop()}`;

export async function conTransaccion<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await getConnection();
  try {
    await conn.beginTransaction();
    const r = await fn(conn);
    await conn.commit();
    return r;
  } catch (e) {
    try {
      await conn.rollback();
    } catch {
      // la conexión ya se cayó: el error que importa es el de arriba
    }
    throw e;
  } finally {
    conn.release();
  }
}

export async function filas(ej: Ejecutor, sql: string, params: any[] = []): Promise<any[]> {
  const [r] = await ej.execute(sql, params);
  return r as any[];
}

export async function afectadas(ej: Ejecutor, sql: string, params: any[] = []): Promise<number> {
  const [r] = await ej.execute(sql, params);
  return Number((r as any).affectedRows || 0);
}

// ─── Tablas ──────────────────────────────────────────────────────────────

const TABLAS = [
  `CREATE TABLE IF NOT EXISTS inv_jornadas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    company_id INT NOT NULL,
    nombre VARCHAR(120) NOT NULL,
    estado VARCHAR(20) NOT NULL DEFAULT 'preparacion',
    es_prueba TINYINT(1) NOT NULL DEFAULT 0,
    congelar TINYINT(1) NOT NULL DEFAULT 1,
    congelar_motivo VARCHAR(500) NULL,
    congelar_por VARCHAR(200) NULL,
    congelar_at DATETIME NULL,
    ubicacion_id INT NOT NULL,
    ubicaciones_json TEXT NULL,
    notas TEXT NULL,
    abierta_company INT NULL,
    version INT NOT NULL DEFAULT 0,
    registro_token VARCHAR(64) NULL,
    registro_abierto TINYINT(1) NOT NULL DEFAULT 0,
    personas_esperadas INT NULL,
    num_grupos INT NULL,
    grupos_armados_at DATETIME NULL,
    grupos_armados_por VARCHAR(200) NULL,
    reparto_json MEDIUMTEXT NULL,
    creada_por VARCHAR(200) NULL,
    creada_at DATETIME NOT NULL,
    corte_iniciado_at DATETIME NULL,
    corte_iniciado_por VARCHAR(200) NULL,
    corte_at DATETIME NULL,
    corte_por VARCHAR(200) NULL,
    corte_intentos INT NOT NULL DEFAULT 0,
    corte_error TEXT NULL,
    corte_avisos_json TEXT NULL,
    foto_quants INT NULL,
    foto_productos INT NULL,
    foto_unidades DECIMAL(18,4) NULL,
    catalogo_version INT NOT NULL DEFAULT 0,
    terminado_at DATETIME NULL,
    terminado_por VARCHAR(200) NULL,
    cerrada_at DATETIME NULL,
    cerrada_por VARCHAR(200) NULL,
    cancelada_at DATETIME NULL,
    cancelada_por VARCHAR(200) NULL,
    motivo_cancelacion VARCHAR(500) NULL,
    UNIQUE KEY uq_inv_jornada_abierta (abierta_company),
    UNIQUE KEY uq_inv_jornada_registro (registro_token),
    KEY idx_inv_jornada_company (company_id, estado)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inv_personas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    jornada_id INT NOT NULL,
    token_hash CHAR(64) NOT NULL,
    nombre VARCHAR(80) NULL,
    rol VARCHAR(12) NOT NULL DEFAULT 'contador',
    grupo_id INT NULL,
    agente VARCHAR(300) NULL,
    entro_at DATETIME NOT NULL,
    nombre_at DATETIME NULL,
    visto_at DATETIME NULL,
    sin_senal_desde DATETIME NULL,
    reingreso_hash CHAR(64) NULL,
    reingreso_vence DATETIME NULL,
    sacada_at DATETIME NULL,
    sacada_por VARCHAR(200) NULL,
    motivo_sacada VARCHAR(500) NULL,
    UNIQUE KEY uq_inv_persona_token (token_hash),
    KEY idx_inv_persona_jornada (jornada_id, grupo_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inv_grupos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    jornada_id INT NOT NULL,
    numero INT NOT NULL,
    almacenista_id INT NULL,
    creado_at DATETIME NOT NULL,
    UNIQUE KEY uq_inv_grupo_numero (jornada_id, numero)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inv_tareas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    jornada_id INT NOT NULL,
    grupo_id INT NOT NULL,
    tipo VARCHAR(10) NOT NULL DEFAULT 'conteo',
    product_id INT NULL,
    descripcion VARCHAR(300) NULL,
    bloque VARCHAR(200) NOT NULL,
    orden INT NOT NULL DEFAULT 0,
    odoo_cantidad DECIMAL(18,4) NOT NULL DEFAULT 0,
    peso DECIMAL(10,3) NOT NULL DEFAULT 1,
    estado VARCHAR(10) NOT NULL DEFAULT 'pendiente',
    persona_id INT NULL,
    tomada_at DATETIME NULL,
    lista_at DATETIME NULL,
    lista_persona_id INT NULL,
    encontrada TINYINT(1) NOT NULL DEFAULT 0,
    origen_tarea_id INT NULL,
    reaperturas INT NOT NULL DEFAULT 0,
    creada_at DATETIME NOT NULL,
    anulada_at DATETIME NULL,
    anulada_por VARCHAR(200) NULL,
    motivo_anulada VARCHAR(500) NULL,
    KEY idx_inv_tarea_grupo (jornada_id, grupo_id, estado),
    KEY idx_inv_tarea_producto (jornada_id, product_id),
    KEY idx_inv_tarea_persona (persona_id),
    KEY idx_inv_tarea_origen (origen_tarea_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inv_entradas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    uuid CHAR(36) NOT NULL,
    jornada_id INT NOT NULL,
    tarea_id INT NOT NULL,
    grupo_id INT NOT NULL,
    persona_id INT NULL,
    cargada_por VARCHAR(200) NULL,
    product_id INT NULL,
    descripcion VARCHAR(300) NULL,
    cantidad INT NOT NULL,
    danado TINYINT(1) NOT NULL DEFAULT 0,
    nota VARCHAR(300) NULL,
    cajas INT NULL,
    por_caja INT NULL,
    sueltas INT NULL,
    contado_at DATETIME NULL,
    recibido_at DATETIME NOT NULL,
    anulada_at DATETIME NULL,
    anulada_por VARCHAR(200) NULL,
    anulada_persona_id INT NULL,
    motivo_anulacion VARCHAR(500) NULL,
    UNIQUE KEY uq_inv_entrada_uuid (uuid),
    KEY idx_inv_ent_tarea (tarea_id),
    KEY idx_inv_ent_jornada_prod (jornada_id, product_id),
    KEY idx_inv_ent_persona (persona_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inv_entrada_fotos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    jornada_id INT NOT NULL,
    entrada_uuid CHAR(36) NOT NULL,
    mime VARCHAR(40) NOT NULL,
    datos LONGBLOB NOT NULL,
    tamano INT NOT NULL,
    sha256 CHAR(64) NOT NULL,
    subida_por VARCHAR(200) NULL,
    subida_at DATETIME NOT NULL,
    UNIQUE KEY uq_inv_foto (entrada_uuid, sha256),
    KEY idx_inv_foto_jornada (jornada_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inv_foto_quants (
    jornada_id INT NOT NULL,
    quant_id INT NOT NULL,
    product_id INT NOT NULL,
    location_id INT NOT NULL,
    lot_id INT NULL,
    lote VARCHAR(150) NULL,
    cantidad DECIMAL(18,4) NOT NULL,
    reservado DECIMAL(18,4) NOT NULL DEFAULT 0,
    PRIMARY KEY (jornada_id, quant_id),
    KEY idx_inv_fq_prod (jornada_id, product_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inv_catalogo (
    jornada_id INT NOT NULL,
    product_id INT NOT NULL,
    codigo VARCHAR(100) NULL,
    nombre VARCHAR(400) NOT NULL,
    barras VARCHAR(100) NULL,
    seguimiento VARCHAR(10) NOT NULL DEFAULT 'none',
    activo TINYINT(1) NOT NULL DEFAULT 1,
    unidad VARCHAR(60) NULL,
    categoria VARCHAR(250) NULL,
    marca VARCHAR(120) NULL,
    marca_id INT NULL,
    costo DECIMAL(18,4) NULL,
    PRIMARY KEY (jornada_id, product_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inv_unidades (
    jornada_id INT NOT NULL,
    product_id INT NOT NULL,
    codigo VARCHAR(100) NULL,
    nombre VARCHAR(400) NULL,
    nota VARCHAR(120) NOT NULL,
    por VARCHAR(200) NULL,
    at DATETIME NOT NULL,
    PRIMARY KEY (jornada_id, product_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inv_decisiones (
    jornada_id INT NOT NULL,
    product_id INT NOT NULL,
    cantidad INT NOT NULL,
    motivo VARCHAR(500) NOT NULL,
    por VARCHAR(200) NULL,
    at DATETIME NOT NULL,
    PRIMARY KEY (jornada_id, product_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inv_mensajes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    jornada_id INT NOT NULL,
    sala INT NOT NULL,
    persona_id INT NULL,
    texto VARCHAR(1000) NOT NULL,
    uuid CHAR(36) NOT NULL,
    por VARCHAR(200) NULL,
    at DATETIME NOT NULL,
    UNIQUE KEY uq_inv_mensaje_uuid (uuid),
    KEY idx_inv_mensaje_sala (jornada_id, sala, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inv_chat_leido (
    jornada_id INT NOT NULL,
    lector VARCHAR(20) NOT NULL,
    sala INT NOT NULL,
    hasta_id INT NOT NULL,
    at DATETIME NOT NULL,
    PRIMARY KEY (jornada_id, lector, sala)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS inv_eventos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    jornada_id INT NOT NULL,
    tipo VARCHAR(40) NOT NULL,
    detalle TEXT NULL,
    por VARCHAR(200) NULL,
    persona_id INT NULL,
    at DATETIME NOT NULL,
    KEY idx_inv_ev_jornada (jornada_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

/**
 * Columnas agregadas después (las tablas ya existían): `sin_senal_desde`
 * (el bombillo apagado, 14-dic-2026) y el QR de «Volver a entrar».
 */
const COLUMNAS_NUEVAS: Array<[tabla: string, columna: string, definicion: string]> = [
  ["inv_personas", "sin_senal_desde", "DATETIME NULL AFTER visto_at"],
  ["inv_personas", "reingreso_hash", "CHAR(64) NULL AFTER sin_senal_desde"],
  ["inv_personas", "reingreso_vence", "DATETIME NULL AFTER reingreso_hash"],
];

async function asegurarColumnas(): Promise<void> {
  for (const [tabla, columna, definicion] of COLUMNAS_NUEVAS) {
    // SHOW COLUMNS no acepta parámetros: tabla y columna son constantes de arriba.
    const [hay] = await db.query(`SHOW COLUMNS FROM ${tabla} LIKE '${columna}'`);
    if (!(hay as any[]).length) await db.execute(`ALTER TABLE ${tabla} ADD COLUMN ${columna} ${definicion}`);
  }
}

let tablasListas: Promise<void> | null = null;
export function asegurarTablas(): Promise<void> {
  if (!tablasListas) {
    tablasListas = (async () => {
      for (const sql of TABLAS) await db.execute(sql);
      await asegurarColumnas();
    })().catch((e) => {
      tablasListas = null; // reintentar en la próxima llamada
      throw e;
    });
  }
  return tablasListas;
}

/**
 * ¿Existen ya las tablas? Para el congelamiento, que corre en cada carga de
 * recepción y cada validación de despacho: sin tablas no hay jornada, y no
 * hace falta crearlas solo para preguntar.
 */
export async function hayTablas(): Promise<boolean> {
  try {
    const r = await filas(db, "SHOW TABLES LIKE 'inv_jornadas'");
    return r.length > 0;
  } catch {
    return false;
  }
}

// ─── Eventos y avisos en vivo ────────────────────────────────────────────

export async function registrarEvento(
  ej: Ejecutor,
  jornadaId: number,
  tipo: string,
  detalle: Record<string, unknown> | null,
  por: string | null,
  personaId: number | null = null,
): Promise<void> {
  await ej.execute(
    "INSERT INTO inv_eventos (jornada_id, tipo, detalle, por, persona_id, at) VALUES (?, ?, ?, ?, ?, ?)",
    [jornadaId, tipo, detalle ? JSON.stringify(detalle).slice(0, 60_000) : null, por, personaId, ahoraSql()],
  );
}

export const EVENTO_INVENTARIO = "inventario_actualizado";

export type AvisoInventario = {
  jornada_id: number;
  tipo: "jornada" | "registro" | "personas" | "grupos" | "tareas" | "entradas" | "corte" | "unidades" | "decisiones" | "chat";
  tarea_id?: number;
};

/** De qué sede es cada jornada (no cambia nunca), para avisar solo a esa sede. */
const sedeDeJornadaId: Map<number, number> = ((globalThis as any).__inventarioSedeJornada ??= new Map<number, number>());

async function companyDeJornada(id: number): Promise<number | null> {
  const guardada = sedeDeJornadaId.get(id);
  if (guardada) return guardada;
  const r = await filas(db, "SELECT company_id FROM inv_jornadas WHERE id = ?", [id]);
  const c = r[0] ? Number(r[0].company_id) : null;
  if (c) sedeDeJornadaId.set(id, c);
  return c;
}

/**
 * Aviso en vivo (Socket.io): "algo cambió en la jornada". Quien lo recibe
 * vuelve a pedir sus datos. Va solo a la sala de la sede de la jornada: el
 * gerente de Caracas no recibe los de Valencia. Las
 * salas las arma server.js desde el JWT.
 */
export function avisar(aviso: AvisoInventario): void {
  const io = (global as any).io;
  if (!io) return;
  void (async () => {
    try {
      const c = await companyDeJornada(aviso.jornada_id);
      if (c) io.to(`inventario_${c}`).emit(EVENTO_INVENTARIO, aviso);
    } catch (e: any) {
      console.error("[inventario] no se pudo emitir el aviso:", e?.message);
    }
  })();
}

export type EventoInventario = {
  id: number;
  tipo: string;
  detalle: Record<string, unknown> | null;
  por: string | null;
  persona_id: number | null;
  at: string | null;
};

export async function listarEventos(jornadaId: number, limite = 200): Promise<EventoInventario[]> {
  const n = Math.max(1, Math.min(1000, Math.floor(limite)));
  const r = await filas(
    db,
    `SELECT id, tipo, detalle, por, persona_id, ${fechaCol("at")}
       FROM inv_eventos WHERE jornada_id = ? ORDER BY id DESC LIMIT ${n}`,
    [jornadaId],
  );
  return r.map((f) => {
    let detalle: Record<string, unknown> | null = null;
    try {
      detalle = f.detalle ? JSON.parse(f.detalle) : null;
    } catch {
      detalle = { texto: String(f.detalle) };
    }
    return {
      id: Number(f.id),
      tipo: String(f.tipo),
      detalle,
      por: f.por ?? null,
      persona_id: f.persona_id === null ? null : Number(f.persona_id),
      at: utcAIso(f.at),
    };
  });
}

// ─── Jornadas ────────────────────────────────────────────────────────────

export type Jornada = {
  id: number;
  company_id: number;
  nombre: string;
  estado: EstadoJornada;
  es_prueba: boolean;
  congelar: boolean;
  congelar_motivo: string | null;
  congelar_por: string | null;
  congelar_at: string | null;
  ubicacion_id: number;
  ubicaciones: number[];
  notas: string | null;
  version: number;
  /** Llave del QR (va en el enlace). Solo para quien dirige. */
  registro_token: string | null;
  registro_abierto: boolean;
  personas_esperadas: number | null;
  num_grupos: number | null;
  grupos_armados_at: string | null;
  grupos_armados_por: string | null;
  creada_por: string | null;
  creada_at: string | null;
  corte_iniciado_at: string | null;
  corte_iniciado_por: string | null;
  corte_at: string | null;
  corte_por: string | null;
  corte_intentos: number;
  corte_error: string | null;
  corte_avisos: string[];
  foto: { quants: number; productos: number; unidades: number } | null;
  catalogo_version: number;
  terminado_at: string | null;
  terminado_por: string | null;
  cerrada_at: string | null;
  cerrada_por: string | null;
  cancelada_at: string | null;
  cancelada_por: string | null;
  motivo_cancelacion: string | null;
};

const COLS_JORNADA = [
  "id",
  "company_id",
  "nombre",
  "estado",
  "es_prueba",
  "congelar",
  "congelar_motivo",
  "congelar_por",
  fechaCol("congelar_at"),
  "ubicacion_id",
  "ubicaciones_json",
  "notas",
  "version",
  "registro_token",
  "registro_abierto",
  "personas_esperadas",
  "num_grupos",
  fechaCol("grupos_armados_at"),
  "grupos_armados_por",
  "creada_por",
  fechaCol("creada_at"),
  fechaCol("corte_iniciado_at"),
  "corte_iniciado_por",
  fechaCol("corte_at"),
  "corte_por",
  "corte_intentos",
  "corte_error",
  "corte_avisos_json",
  "foto_quants",
  "foto_productos",
  "foto_unidades",
  "catalogo_version",
  fechaCol("terminado_at"),
  "terminado_por",
  fechaCol("cerrada_at"),
  "cerrada_por",
  fechaCol("cancelada_at"),
  "cancelada_por",
  "motivo_cancelacion",
].join(", ");

function listaJson<T>(v: unknown, filtro: (x: unknown) => x is T): T[] {
  try {
    const l = JSON.parse(String(v || "[]"));
    return Array.isArray(l) ? l.filter(filtro) : [];
  } catch {
    return [];
  }
}

function aJornada(f: any): Jornada {
  const estado = esEstadoJornada(f.estado) ? f.estado : "cancelada";
  return {
    id: Number(f.id),
    company_id: Number(f.company_id),
    nombre: String(f.nombre),
    estado,
    es_prueba: Number(f.es_prueba) === 1,
    congelar: Number(f.congelar) === 1,
    congelar_motivo: f.congelar_motivo ?? null,
    congelar_por: f.congelar_por ?? null,
    congelar_at: utcAIso(f.congelar_at),
    ubicacion_id: Number(f.ubicacion_id),
    ubicaciones: listaJson(f.ubicaciones_json, (x): x is number => typeof x === "number"),
    notas: f.notas ?? null,
    version: Number(f.version),
    registro_token: f.registro_token ?? null,
    registro_abierto: Number(f.registro_abierto) === 1,
    personas_esperadas: f.personas_esperadas === null || f.personas_esperadas === undefined ? null : Number(f.personas_esperadas),
    num_grupos: f.num_grupos === null || f.num_grupos === undefined ? null : Number(f.num_grupos),
    grupos_armados_at: utcAIso(f.grupos_armados_at),
    grupos_armados_por: f.grupos_armados_por ?? null,
    creada_por: f.creada_por ?? null,
    creada_at: utcAIso(f.creada_at),
    corte_iniciado_at: utcAIso(f.corte_iniciado_at),
    corte_iniciado_por: f.corte_iniciado_por ?? null,
    corte_at: utcAIso(f.corte_at),
    corte_por: f.corte_por ?? null,
    corte_intentos: Number(f.corte_intentos || 0),
    corte_error: f.corte_error ?? null,
    corte_avisos: listaJson(f.corte_avisos_json, (x): x is string => typeof x === "string"),
    foto:
      f.foto_quants === null || f.foto_quants === undefined
        ? null
        : {
            quants: Number(f.foto_quants),
            productos: Number(f.foto_productos || 0),
            unidades: Number(f.foto_unidades || 0),
          },
    catalogo_version: Number(f.catalogo_version || 0),
    terminado_at: utcAIso(f.terminado_at),
    terminado_por: f.terminado_por ?? null,
    cerrada_at: utcAIso(f.cerrada_at),
    cerrada_por: f.cerrada_por ?? null,
    cancelada_at: utcAIso(f.cancelada_at),
    cancelada_por: f.cancelada_por ?? null,
    motivo_cancelacion: f.motivo_cancelacion ?? null,
  };
}

export async function leerJornada(id: number, ej: Ejecutor = db, bloquear = false): Promise<Jornada | null> {
  const r = await filas(
    ej,
    `SELECT ${COLS_JORNADA} FROM inv_jornadas WHERE id = ?${bloquear ? " FOR UPDATE" : ""}`,
    [id],
  );
  return r[0] ? aJornada(r[0]) : null;
}

/** La jornada abierta de la sede (una a la vez por sede), o null. */
export async function jornadaAbierta(companyId: number): Promise<Jornada | null> {
  const r = await filas(db, `SELECT ${COLS_JORNADA} FROM inv_jornadas WHERE abierta_company = ? LIMIT 1`, [
    companyId,
  ]);
  return r[0] ? aJornada(r[0]) : null;
}

export async function listarJornadas(companyId: number, limite = 30): Promise<Jornada[]> {
  const n = Math.max(1, Math.min(200, Math.floor(limite)));
  const r = await filas(
    db,
    `SELECT ${COLS_JORNADA} FROM inv_jornadas WHERE company_id = ? ORDER BY id DESC LIMIT ${n}`,
    [companyId],
  );
  return r.map(aJornada);
}

/** La jornada tiene que existir y estar en uno de esos estados. */
export async function exigirJornada(
  id: number,
  estados: readonly EstadoJornada[],
  ej: Ejecutor = db,
  bloquear = false,
): Promise<Jornada> {
  const j = await leerJornada(id, ej, bloquear);
  if (!j) throw new ErrorInventario("La jornada no existe", 404);
  if (!estados.includes(j.estado)) {
    throw new ErrorInventario(
      `No se puede en este momento: la jornada está en «${j.estado}»`,
      409,
      "estado_jornada",
    );
  }
  return j;
}

export type NuevaJornada = {
  nombre: unknown;
  es_prueba: unknown;
  notas?: unknown;
  /** Copiar de otra jornada de la sede las notas de cómo se cuenta cada producto. */
  copiar_de?: unknown;
};

export async function crearJornada(datos: NuevaJornada, companyId: number, por: string): Promise<number> {
  const sede = sedeInventario(companyId);
  if (!sede) throw new ErrorInventario("Esa sede no tiene inventario físico", 400);
  const nombre = texto(datos.nombre, 120);
  if (!nombre || nombre.length < 3) throw new ErrorInventario("Ponle un nombre a la jornada (ej. Inventario de cierre 2026)");
  const esPrueba = datos.es_prueba === true;
  const notas = texto(datos.notas, 2000);
  const copiarDe = Number(datos.copiar_de) || null;

  return conTransaccion(async (conn) => {
    let id: number;
    try {
      const [r] = await conn.execute(
        `INSERT INTO inv_jornadas
          (company_id, nombre, estado, es_prueba, congelar, ubicacion_id, notas, abierta_company, creada_por, creada_at)
         VALUES (?, ?, 'preparacion', ?, ?, ?, ?, ?, ?, ?)`,
        [sede.company_id, nombre, esPrueba ? 1 : 0, esPrueba ? 0 : 1, sede.existencia, notas, sede.company_id, por, ahoraSql()],
      );
      id = Number((r as any).insertId);
    } catch (e: any) {
      if (e?.code === "ER_DUP_ENTRY") {
        throw new ErrorInventario(`Ya hay una jornada abierta en ${sede.nombre}: termínala o cancélala antes`, 409, "ya_abierta");
      }
      throw e;
    }

    let unidades = 0;
    if (copiarDe) {
      const origen = await leerJornada(copiarDe, conn);
      if (!origen || origen.company_id !== sede.company_id) throw new ErrorInventario("La jornada de donde copiar no existe");
      const [r] = await conn.execute(
        `INSERT INTO inv_unidades (jornada_id, product_id, codigo, nombre, nota, por, at)
         SELECT ?, product_id, codigo, nombre, nota, ?, ? FROM inv_unidades WHERE jornada_id = ?`,
        [id, por, ahoraSql(), copiarDe],
      );
      unidades = Number((r as any).affectedRows || 0);
    }

    await registrarEvento(conn, id, "jornada_creada", { nombre, sede: sede.nombre, es_prueba: esPrueba, copiar_de: copiarDe, unidades }, por);
    return id;
  });
}

/** Nombre, notas y (en preparación) si es de práctica. */
export async function editarJornada(
  id: number,
  cambios: { nombre?: unknown; notas?: unknown; es_prueba?: unknown },
  por: string,
): Promise<void> {
  await conTransaccion(async (conn) => {
    const j = await exigirJornada(id, ESTADOS_ABIERTOS, conn, true);
    const sets: string[] = [];
    const params: any[] = [];
    const detalle: Record<string, unknown> = {};
    if (cambios.nombre !== undefined) {
      const nombre = texto(cambios.nombre, 120);
      if (!nombre || nombre.length < 3) throw new ErrorInventario("El nombre es muy corto");
      sets.push("nombre = ?");
      params.push(nombre);
      detalle.nombre = nombre;
    }
    if (cambios.notas !== undefined) {
      sets.push("notas = ?");
      params.push(texto(cambios.notas, 2000));
      detalle.notas = true;
    }
    if (cambios.es_prueba !== undefined) {
      if (j.estado !== "preparacion") throw new ErrorInventario("Si es de práctica solo se cambia en la preparación", 409);
      const v = cambios.es_prueba === true;
      sets.push("es_prueba = ?", "congelar = ?");
      params.push(v ? 1 : 0, v ? 0 : 1);
      detalle.es_prueba = v;
    }
    if (!sets.length) return;
    sets.push("version = version + 1");
    await conn.execute(`UPDATE inv_jornadas SET ${sets.join(", ")} WHERE id = ?`, [...params, id]);
    await registrarEvento(conn, id, "jornada_editada", detalle, por);
  });
  avisar({ jornada_id: id, tipo: "jornada" });
}

/**
 * Terminar el conteo, reabrirlo, cerrar o cancelar. Cerrar no cambia nada en
 * Odoo (decidido el 8-dic-2026): el resultado queda en el panel.
 */
export async function accionJornada(
  id: number,
  accion: Exclude<AccionJornada, "corte">,
  por: string,
  motivo?: unknown,
): Promise<EstadoJornada> {
  const hacia = await conTransaccion(async (conn) => {
    const j = await leerJornada(id, conn, true);
    if (!j) throw new ErrorInventario("La jornada no existe", 404);
    const destino = transicion(j.estado, accion);
    if (!destino) throw new ErrorInventario("Esa acción no se puede en este momento de la jornada", 409, "estado_jornada");

    const ahora = ahoraSql();
    let sets = "estado = ?, version = version + 1";
    const params: any[] = [destino];
    const detalle: Record<string, unknown> = { desde: j.estado, hacia: destino };

    if (accion === "terminar_conteo") {
      const falta = Number(
        (
          await filas(
            conn,
            "SELECT COUNT(*) AS n FROM inv_tareas WHERE jornada_id = ? AND anulada_at IS NULL AND estado <> 'lista'",
            [id],
          )
        )[0]?.n || 0,
      );
      if (falta) {
        throw new ErrorInventario(
          `Faltan ${falta} producto${falta === 1 ? "" : "s"} por contar o recontar`,
          409,
          "faltan_tareas",
          { faltan: falta },
        );
      }
      sets += ", terminado_at = ?, terminado_por = ?, registro_abierto = 0";
      params.push(ahora, por);
    }
    if (accion === "reabrir_conteo" || accion === "cancelar") {
      const e = errorMotivo(motivo);
      if (e) throw new ErrorInventario(e);
      detalle.motivo = texto(motivo, 500);
    }
    if (accion === "cerrar") {
      // Import dinámico: tareas.ts importa de este archivo.
      const { resultadosJornada } = await import("@/lib/inventario-fisico/tareas");
      const porDecidir = (await resultadosJornada(id, conn)).filter((p) => p.estado === "decidir").length;
      if (porDecidir) {
        throw new ErrorInventario(
          `Falta${porDecidir === 1 ? "" : "n"} decidir ${porDecidir} producto${porDecidir === 1 ? "" : "s"}: conteo, reconteo y Odoo dan números distintos`,
          409,
          "faltan_decisiones",
          { faltan: porDecidir },
        );
      }
      sets += ", cerrada_at = ?, cerrada_por = ?, abierta_company = NULL, registro_abierto = 0";
      params.push(ahora, por);
    }
    if (accion === "cancelar") {
      sets += ", cancelada_at = ?, cancelada_por = ?, motivo_cancelacion = ?, abierta_company = NULL, registro_abierto = 0";
      params.push(ahora, por, texto(motivo, 500));
    }

    const n = await afectadas(conn, `UPDATE inv_jornadas SET ${sets} WHERE id = ? AND estado = ?`, [...params, id, j.estado]);
    if (n !== 1) throw new ErrorInventario("La jornada cambió mientras tanto: recarga", 409, "carrera");
    await registrarEvento(conn, id, `jornada_${accion}`, detalle, por);
    return destino;
  });
  avisar({ jornada_id: id, tipo: "jornada" });
  return hacia;
}

/**
 * Prender o apagar el congelamiento del almacén (cargas de recepción y
 * validación de despachos desde el panel). Apagarlo pide motivo: es la
 * válvula para no parar la operación si el resultado tarda.
 */
export async function cambiarCongelar(id: number, congelar: boolean, motivo: unknown, por: string): Promise<void> {
  await conTransaccion(async (conn) => {
    const j = await exigirJornada(id, ESTADOS_ABIERTOS, conn, true);
    if (j.es_prueba && congelar) throw new ErrorInventario("Una jornada de práctica no congela el almacén", 409);
    if (j.congelar === congelar) return;
    const e = errorMotivo(motivo);
    if (e) throw new ErrorInventario(e);
    await conn.execute(
      "UPDATE inv_jornadas SET congelar = ?, congelar_motivo = ?, congelar_por = ?, congelar_at = ?, version = version + 1 WHERE id = ?",
      [congelar ? 1 : 0, texto(motivo, 500), por, ahoraSql(), id],
    );
    await registrarEvento(conn, id, congelar ? "congelamiento_prendido" : "congelamiento_apagado", { motivo: texto(motivo, 500) }, por);
  });
  avisar({ jornada_id: id, tipo: "jornada" });
}

// ─── Cómo se cuenta cada producto ────────────────────────────────────────

export type NotaUnidad = {
  product_id: number;
  codigo: string | null;
  nombre: string | null;
  nota: string;
  por: string | null;
  at: string | null;
};

export async function listarUnidades(jornadaId: number, ej: Ejecutor = db): Promise<NotaUnidad[]> {
  const r = await filas(
    ej,
    `SELECT product_id, codigo, nombre, nota, por, ${fechaCol("at")} FROM inv_unidades WHERE jornada_id = ? ORDER BY codigo, product_id`,
    [jornadaId],
  );
  return r.map((f) => ({
    product_id: Number(f.product_id),
    codigo: f.codigo ?? null,
    nombre: f.nombre ?? null,
    nota: String(f.nota),
    por: f.por ?? null,
    at: utcAIso(f.at),
  }));
}

/**
 * "1 = un bulto de 10 resmas": la ve el contador al elegir el producto. Se
 * puede durante el conteo (si alguien pregunta); el teléfono vuelve a bajar
 * el catálogo porque cambia su versión.
 */
export async function guardarUnidad(
  jornadaId: number,
  d: { product_id?: unknown; codigo?: unknown; nombre?: unknown; nota?: unknown },
  por: string,
): Promise<void> {
  const productId = Number(d.product_id);
  if (!Number.isInteger(productId) || productId <= 0) throw new ErrorInventario("Elige el producto");
  const nota = texto(d.nota, 120);
  if (!nota || nota.length < 3) throw new ErrorInventario("Escribe cómo se cuenta (ej. 1 = un bulto de 10 resmas)");
  await conTransaccion(async (conn) => {
    await exigirJornada(jornadaId, ["preparacion", "conteo"], conn, true);
    await conn.execute(
      `INSERT INTO inv_unidades (jornada_id, product_id, codigo, nombre, nota, por, at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE nota = VALUES(nota), por = VALUES(por), at = VALUES(at),
         codigo = COALESCE(VALUES(codigo), codigo), nombre = COALESCE(VALUES(nombre), nombre)`,
      [jornadaId, productId, texto(d.codigo, 100), texto(d.nombre, 400), nota, por, ahoraSql()],
    );
    await conn.execute("UPDATE inv_jornadas SET catalogo_version = catalogo_version + 1 WHERE id = ?", [jornadaId]);
    await registrarEvento(conn, jornadaId, "unidad_guardada", { product_id: productId, nota }, por);
  });
  avisar({ jornada_id: jornadaId, tipo: "unidades" });
}

export async function borrarUnidad(jornadaId: number, productId: number, por: string): Promise<void> {
  await conTransaccion(async (conn) => {
    await exigirJornada(jornadaId, ["preparacion", "conteo"], conn, true);
    const n = await afectadas(conn, "DELETE FROM inv_unidades WHERE jornada_id = ? AND product_id = ?", [jornadaId, productId]);
    if (!n) return;
    await conn.execute("UPDATE inv_jornadas SET catalogo_version = catalogo_version + 1 WHERE id = ?", [jornadaId]);
    await registrarEvento(conn, jornadaId, "unidad_borrada", { product_id: productId }, por);
  });
  avisar({ jornada_id: jornadaId, tipo: "unidades" });
}

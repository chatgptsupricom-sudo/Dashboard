import { db, query } from "@/lib/db";
import { horasHabiles, sumarHorasHabiles } from "@/lib/rma/plazos";
import {
  MAX_MOTIVO,
  MAX_NOTA,
  PLAZO_RESPUESTA,
  montoSiRechaza,
  subtotal,
  totalDe,
  type EstadoPresupuesto,
  type LineaPresupuesto,
  type RenglonTabulador,
  type TipoLinea,
} from "@/lib/rma/presupuesto/tipos";

/**
 * Tablas del tabulador y del presupuesto previo de RMA (reglas en tipos.ts).
 * Se crean solas; referencia en sql/rma_presupuesto.sql.
 *
 *   rma_tabulador            precios por sede (los lleva RMA de la sede)
 *   rma_presupuestos         uno o más por caso; solo uno abierto a la vez
 *   rma_presupuesto_lineas   sus líneas, copiadas del tabulador o escritas a mano
 */

export class ErrorPresupuesto extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

let listas = false;
export async function asegurarTablas(): Promise<void> {
  if (listas) return;
  await query(
    `CREATE TABLE IF NOT EXISTS rma_tabulador (
       id INT AUTO_INCREMENT PRIMARY KEY,
       company_id INT NOT NULL,
       tipo VARCHAR(20) NOT NULL,
       concepto VARCHAR(160) NOT NULL,
       detalle VARCHAR(400) NULL,
       precio DECIMAL(12,2) NOT NULL DEFAULT 0,
       activo TINYINT(1) NOT NULL DEFAULT 1,
       creado_por VARCHAR(160) NULL,
       actualizado_por VARCHAR(160) NULL,
       created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
       updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
       KEY k_sede (company_id, activo)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );
  await query(
    `CREATE TABLE IF NOT EXISTS rma_presupuestos (
       id INT AUTO_INCREMENT PRIMARY KEY,
       case_id INT NOT NULL,
       numero INT NOT NULL DEFAULT 1,
       estado VARCHAR(12) NOT NULL DEFAULT 'borrador',
       total DECIMAL(12,2) NOT NULL DEFAULT 0,
       cobra_diagnostico TINYINT(1) NOT NULL DEFAULT 0,
       nota_cliente TEXT NULL,
       creado_por VARCHAR(160) NULL,
       created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
       updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
       enviado_at DATETIME NULL,
       enviado_por VARCHAR(160) NULL,
       recordatorio_at DATETIME NULL,
       respondido_at DATETIME NULL,
       respuesta_nombre VARCHAR(120) NULL,
       respuesta_via VARCHAR(10) NULL,
       respuesta_registrada_por VARCHAR(160) NULL,
       motivo_rechazo VARCHAR(500) NULL,
       anulado_motivo VARCHAR(300) NULL,
       anulado_por VARCHAR(160) NULL,
       UNIQUE KEY uk_caso_numero (case_id, numero),
       KEY k_estado (estado, enviado_at)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );
  await query(
    `CREATE TABLE IF NOT EXISTS rma_presupuesto_lineas (
       id INT AUTO_INCREMENT PRIMARY KEY,
       presupuesto_id INT NOT NULL,
       orden INT NOT NULL DEFAULT 0,
       tipo VARCHAR(20) NOT NULL,
       concepto VARCHAR(160) NOT NULL,
       cantidad DECIMAL(10,2) NOT NULL DEFAULT 1,
       precio DECIMAL(12,2) NOT NULL DEFAULT 0,
       subtotal DECIMAL(12,2) NOT NULL DEFAULT 0,
       item_id INT NULL,
       tabulador_id INT NULL,
       KEY k_presupuesto (presupuesto_id)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );
  listas = true;
}

/** Para las consultas de plazos: sin la tabla, no hay esperas. */
let hayTabla: boolean | null = null;
export async function hayTablaPresupuestos(): Promise<boolean> {
  if (hayTabla) return true;
  try {
    hayTabla = ((await query("SHOW TABLES LIKE 'rma_presupuestos'")).rows as any[]).length > 0;
  } catch {
    hayTabla = false;
  }
  return !!hayTabla;
}

const n = (v: unknown) => Number(v) || 0;
const iso = (v: unknown): string | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

// ---------------------------------------------------------------------------
// Tabulador
// ---------------------------------------------------------------------------

export type RenglonGuardado = RenglonTabulador & { id: number; company_id: number; actualizado_por: string | null; updated_at: string | null };

export async function listarTabulador(companyId: number | null, soloActivos = false): Promise<RenglonGuardado[]> {
  await asegurarTablas();
  const where: string[] = [];
  const params: unknown[] = [];
  if (companyId) {
    where.push("company_id = ?");
    params.push(companyId);
  }
  if (soloActivos) where.push("activo = 1");
  const r = await query(
    `SELECT id, company_id, tipo, concepto, detalle, precio, activo, actualizado_por, creado_por, updated_at
       FROM rma_tabulador ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY company_id, FIELD(tipo, 'diagnostico', 'mano_obra', 'repuesto', 'otro'), concepto`,
    params,
  );
  return (r.rows as any[]).map((x) => ({
    id: x.id,
    company_id: n(x.company_id),
    tipo: x.tipo as TipoLinea,
    concepto: x.concepto,
    detalle: x.detalle || null,
    precio: n(x.precio),
    activo: n(x.activo) === 1,
    actualizado_por: x.actualizado_por || x.creado_por || null,
    updated_at: iso(x.updated_at),
  }));
}

export async function guardarRenglon(companyId: number, id: number | null, r: RenglonTabulador, usuario: string): Promise<number> {
  await asegurarTablas();
  if (id) {
    const res = await query(
      `UPDATE rma_tabulador SET tipo = ?, concepto = ?, detalle = ?, precio = ?, activo = ?, actualizado_por = ?
        WHERE id = ? AND company_id = ?`,
      [r.tipo, r.concepto, r.detalle, r.precio, r.activo ? 1 : 0, usuario, id, companyId],
    );
    if (!n((res.rows as any)?.affectedRows)) throw new ErrorPresupuesto("No encontramos ese renglón del tabulador.", 404);
    return id;
  }
  const res = await query(
    `INSERT INTO rma_tabulador (company_id, tipo, concepto, detalle, precio, activo, creado_por, actualizado_por)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [companyId, r.tipo, r.concepto, r.detalle, r.precio, r.activo ? 1 : 0, usuario, usuario],
  );
  return n((res.rows as any)?.insertId);
}

// ---------------------------------------------------------------------------
// Presupuestos
// ---------------------------------------------------------------------------

export type Presupuesto = {
  id: number;
  case_id: number;
  numero: number;
  estado: EstadoPresupuesto;
  total: number;
  cobra_diagnostico: boolean;
  /** Lo que paga el cliente si lo rechaza (diagnóstico, si se cobra). */
  monto_si_rechaza: number;
  nota_cliente: string | null;
  creado_por: string | null;
  created_at: string | null;
  enviado_at: string | null;
  enviado_por: string | null;
  recordatorio_at: string | null;
  respondido_at: string | null;
  respuesta_nombre: string | null;
  respuesta_via: "enlace" | "rma" | null;
  respuesta_registrada_por: string | null;
  motivo_rechazo: string | null;
  anulado_motivo: string | null;
  anulado_por: string | null;
  lineas: (LineaPresupuesto & { subtotal: number })[];
};

function aPresupuesto(x: any, lineas: any[]): Presupuesto {
  const ls = lineas
    .filter((l) => l.presupuesto_id === x.id)
    .sort((a, b) => a.orden - b.orden || a.id - b.id)
    .map((l) => ({
      tipo: l.tipo as TipoLinea,
      concepto: l.concepto,
      cantidad: n(l.cantidad),
      precio: n(l.precio),
      subtotal: n(l.subtotal),
      item_id: l.item_id ?? null,
      tabulador_id: l.tabulador_id ?? null,
    }));
  const cobra = n(x.cobra_diagnostico) === 1;
  return {
    id: x.id,
    case_id: x.case_id,
    numero: n(x.numero),
    estado: x.estado,
    total: n(x.total),
    cobra_diagnostico: cobra,
    monto_si_rechaza: montoSiRechaza(ls, cobra),
    nota_cliente: x.nota_cliente || null,
    creado_por: x.creado_por || null,
    created_at: iso(x.created_at),
    enviado_at: iso(x.enviado_at),
    enviado_por: x.enviado_por || null,
    recordatorio_at: iso(x.recordatorio_at),
    respondido_at: iso(x.respondido_at),
    respuesta_nombre: x.respuesta_nombre || null,
    respuesta_via: x.respuesta_via || null,
    respuesta_registrada_por: x.respuesta_registrada_por || null,
    motivo_rechazo: x.motivo_rechazo || null,
    anulado_motivo: x.anulado_motivo || null,
    anulado_por: x.anulado_por || null,
    lineas: ls,
  };
}

/** Los presupuestos del caso, el más nuevo primero. */
export async function presupuestosDelCaso(caseId: number): Promise<Presupuesto[]> {
  await asegurarTablas();
  const r = await query(`SELECT * FROM rma_presupuestos WHERE case_id = ? ORDER BY numero DESC`, [caseId]);
  const filas = r.rows as any[];
  if (!filas.length) return [];
  const ids = filas.map((f) => f.id);
  const l = await query(`SELECT * FROM rma_presupuesto_lineas WHERE presupuesto_id IN (${ids.map(() => "?").join(",")})`, ids);
  return filas.map((f) => aPresupuesto(f, l.rows as any[]));
}

/** El estado que manda sobre el caso: el del último presupuesto que no está anulado. */
export async function estadoPresupuestoDelCaso(caseId: number): Promise<EstadoPresupuesto | null> {
  if (!(await hayTablaPresupuestos())) return null;
  const r = await query(
    `SELECT estado FROM rma_presupuestos WHERE case_id = ? AND estado <> 'anulado' ORDER BY numero DESC LIMIT 1`,
    [caseId],
  );
  return ((r.rows as any[])[0]?.estado as EstadoPresupuesto) ?? null;
}

export async function itemsDelCaso(caseId: number): Promise<number[]> {
  try {
    const r = await query(`SELECT id FROM rma_case_items WHERE case_id = ?`, [caseId]);
    return (r.rows as any[]).map((x) => x.id);
  } catch {
    return [];
  }
}

/**
 * Crea o reescribe el borrador del caso. Solo hay un presupuesto abierto
 * (borrador o enviado) a la vez; uno enviado no se edita: se anula y se hace otro.
 */
export async function guardarBorrador(
  caseId: number,
  datos: { id?: number | null; lineas: LineaPresupuesto[]; cobra_diagnostico: boolean; nota_cliente: string | null },
  usuario: string,
): Promise<number> {
  await asegurarTablas();
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [abiertos] = (await conn.execute(
      `SELECT id, estado, numero FROM rma_presupuestos WHERE case_id = ? AND estado IN ('borrador','enviado') FOR UPDATE`,
      [caseId],
    )) as any;
    const abierto = (abiertos as any[])[0];
    if (abierto?.estado === "enviado") {
      throw new ErrorPresupuesto("Ya hay un presupuesto enviado al cliente. Anúlalo si necesitas cambiarlo.", 409);
    }
    if (datos.id && (!abierto || abierto.id !== datos.id)) {
      throw new ErrorPresupuesto("Ese presupuesto ya no es un borrador. Recarga la página.", 409);
    }
    const total = totalDe(datos.lineas);
    const nota = datos.nota_cliente ? datos.nota_cliente.slice(0, MAX_NOTA) : null;
    let id: number;
    if (abierto) {
      id = abierto.id;
      await conn.execute(`UPDATE rma_presupuestos SET total = ?, cobra_diagnostico = ?, nota_cliente = ? WHERE id = ?`, [
        total,
        datos.cobra_diagnostico ? 1 : 0,
        nota,
        id,
      ]);
      await conn.execute(`DELETE FROM rma_presupuesto_lineas WHERE presupuesto_id = ?`, [id]);
    } else {
      const [mx] = (await conn.execute(`SELECT COALESCE(MAX(numero), 0) AS m FROM rma_presupuestos WHERE case_id = ?`, [caseId])) as any;
      const numero = n((mx as any[])[0]?.m) + 1;
      const [ins] = (await conn.execute(
        `INSERT INTO rma_presupuestos (case_id, numero, estado, total, cobra_diagnostico, nota_cliente, creado_por)
         VALUES (?, ?, 'borrador', ?, ?, ?, ?)`,
        [caseId, numero, total, datos.cobra_diagnostico ? 1 : 0, nota, usuario],
      )) as any;
      id = n(ins.insertId);
    }
    let orden = 0;
    for (const l of datos.lineas) {
      await conn.execute(
        `INSERT INTO rma_presupuesto_lineas (presupuesto_id, orden, tipo, concepto, cantidad, precio, subtotal, item_id, tabulador_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, orden++, l.tipo, l.concepto, l.cantidad, l.precio, subtotal(l), l.item_id, l.tabulador_id],
      );
    }
    await conn.commit();
    return id;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

async function cambiar(sql: string, params: unknown[], error: string): Promise<void> {
  const r = await query(sql, params);
  if (!n((r.rows as any)?.affectedRows)) throw new ErrorPresupuesto(error, 409);
}

/** Borrador → enviado. */
export async function enviarPresupuesto(caseId: number, id: number, usuario: string): Promise<void> {
  await asegurarTablas();
  await cambiar(
    `UPDATE rma_presupuestos SET estado = 'enviado', enviado_at = NOW(), enviado_por = ?
      WHERE id = ? AND case_id = ? AND estado = 'borrador' AND total > 0`,
    [usuario, id, caseId],
    "Solo se envía un borrador con total mayor que cero. Recarga la página.",
  );
}

/** Enviado → aceptado/rechazado, por el enlace del cliente o anotado por RMA. */
export async function responderPresupuesto(
  caseId: number,
  id: number,
  r: { respuesta: "aceptado" | "rechazado"; nombre: string; motivo: string | null; via: "enlace" | "rma"; registradoPor?: string | null },
): Promise<void> {
  await asegurarTablas();
  await cambiar(
    `UPDATE rma_presupuestos
        SET estado = ?, respondido_at = NOW(), respuesta_nombre = ?, respuesta_via = ?,
            respuesta_registrada_por = ?, motivo_rechazo = ?
      WHERE id = ? AND case_id = ? AND estado = 'enviado'`,
    [
      r.respuesta,
      r.nombre,
      r.via,
      r.registradoPor || null,
      r.respuesta === "rechazado" && r.motivo ? r.motivo.slice(0, MAX_MOTIVO) : null,
      id,
      caseId,
    ],
    "Este presupuesto ya fue respondido o ya no está vigente.",
  );
}

export async function anularPresupuesto(caseId: number, id: number, motivo: string, usuario: string): Promise<void> {
  await asegurarTablas();
  await cambiar(
    `UPDATE rma_presupuestos SET estado = 'anulado', anulado_motivo = ?, anulado_por = ?
      WHERE id = ? AND case_id = ? AND estado <> 'anulado'`,
    [motivo.slice(0, 300), usuario, id, caseId],
    "Ese presupuesto ya estaba anulado.",
  );
}

// ---------------------------------------------------------------------------
// Para el cliente (enlace de seguimiento)
// ---------------------------------------------------------------------------

/** Caso del portal por su enlace de seguimiento. */
export async function casoPorToken(token: string): Promise<{ id: number; company_id: number | null; case_number: string } | null> {
  const r = await query(
    `SELECT id, company_id, case_number FROM rma_cases WHERE tracking_token = ? AND origen = 'portal' LIMIT 1`,
    [token],
  );
  const c = (r.rows as any[])[0];
  return c ? { id: c.id, company_id: c.company_id ?? null, case_number: c.case_number } : null;
}

export type PresupuestoPublico = {
  id: number;
  numero: number;
  estado: "enviado" | "aceptado" | "rechazado";
  moneda: string;
  total: number;
  cobra_diagnostico: boolean;
  monto_si_rechaza: number;
  nota: string | null;
  enviado_at: string | null;
  /** Hasta cuándo se espera la respuesta (días hábiles). */
  responder_antes: string | null;
  respondido_at: string | null;
  respuesta_nombre: string | null;
  lineas: { tipo: TipoLinea; concepto: string; producto: string | null; cantidad: number; precio: number; subtotal: number }[];
};

/**
 * El último presupuesto que se le mostró al cliente (enviado o respondido).
 * Un borrador o uno anulado no se ve. Sin datos internos: quién lo hizo,
 * notas de RMA ni el motivo del rechazo.
 */
export async function presupuestoPublico(caseId: number): Promise<PresupuestoPublico | null> {
  if (!(await hayTablaPresupuestos())) return null;
  const lista = (await presupuestosDelCaso(caseId)).filter((p) => ["enviado", "aceptado", "rechazado"].includes(p.estado));
  const p = lista[0];
  if (!p) return null;
  const productos = new Map<number, string>();
  try {
    const r = await query(`SELECT id, model, hardware FROM rma_case_items WHERE case_id = ?`, [caseId]);
    for (const x of r.rows as any[]) productos.set(x.id, x.model || x.hardware || "");
  } catch {
    /* sin la tabla de productos */
  }
  return {
    id: p.id,
    numero: p.numero,
    estado: p.estado as PresupuestoPublico["estado"],
    moneda: "USD",
    total: p.total,
    cobra_diagnostico: p.cobra_diagnostico,
    monto_si_rechaza: p.monto_si_rechaza,
    nota: p.nota_cliente,
    enviado_at: p.enviado_at,
    responder_antes:
      p.estado === "enviado" && p.enviado_at
        ? sumarHorasHabiles(new Date(p.enviado_at), PLAZO_RESPUESTA.limite * 24).toISOString()
        : null,
    respondido_at: p.respondido_at,
    respuesta_nombre: p.respuesta_nombre,
    lineas: p.lineas.map((l) => ({
      tipo: l.tipo,
      concepto: l.concepto,
      producto: l.item_id ? productos.get(l.item_id) || null : null,
      cantidad: l.cantidad,
      precio: l.precio,
      subtotal: l.subtotal,
    })),
  };
}

// ---------------------------------------------------------------------------
// Recordatorios
// ---------------------------------------------------------------------------

/** Presupuestos enviados sin respuesta que ya cumplieron los días del recordatorio y no lo tienen. */
export async function presupuestosParaRecordar(ahora = new Date()): Promise<{ id: number; case_id: number; enviado_at: string }[]> {
  if (!(await hayTablaPresupuestos())) return [];
  const r = await query(
    `SELECT p.id, p.case_id, p.enviado_at
       FROM rma_presupuestos p
       JOIN rma_cases c ON c.id = p.case_id
      WHERE p.estado = 'enviado' AND p.recordatorio_at IS NULL AND p.enviado_at IS NOT NULL
        AND p.enviado_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        AND c.despachado_at IS NULL`,
  );
  return (r.rows as any[])
    .map((x) => ({ id: x.id, case_id: x.case_id, enviado_at: iso(x.enviado_at)! }))
    .filter((x) => x.enviado_at && horasHabiles(new Date(x.enviado_at), ahora) >= PLAZO_RESPUESTA.aviso * 24);
}

/** Anota el recordatorio; false si otro proceso ya lo anotó. */
export async function marcarRecordatorio(id: number): Promise<boolean> {
  const r = await query(`UPDATE rma_presupuestos SET recordatorio_at = NOW() WHERE id = ? AND recordatorio_at IS NULL`, [id]);
  return n((r.rows as any)?.affectedRows) > 0;
}

export async function desmarcarRecordatorio(id: number): Promise<void> {
  await query(`UPDATE rma_presupuestos SET recordatorio_at = NULL WHERE id = ?`, [id]).catch(() => {});
}


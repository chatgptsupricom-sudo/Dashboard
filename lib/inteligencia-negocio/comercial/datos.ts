import { promisify } from "util";
import { gunzip, gzip } from "zlib";
import { createHash } from "crypto";
import { db } from "@/lib/db";
import { conPuente, type Coleccion } from "./puente";

/**
 * Lo que guarda la Inteligencia Comercial en la MySQL del panel (se crea solo):
 * - `bi_comercial_versiones`: el HTML del tablero, comprimido. Va en la base y
 *   no en el repositorio porque trae adentro costos, márgenes y clientes.
 * - `bi_comercial_docs`: la data compartida del tablero (listas cargadas,
 *   cruces revisados a mano, tasas y cortes diarios), un JSON por documento.
 */

const comprimir = promisify(gzip);
const descomprimir = promisify(gunzip);

/** Tope del HTML ya descomprimido: el tablero pesa 9,4 MB. */
export const MAX_HTML = 40 * 1024 * 1024;
const VERSIONES_GUARDADAS = 5;

let tablas: Promise<void> | null = null;
function ensureTablas(): Promise<void> {
  tablas ??= (async () => {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS bi_comercial_versiones (
        id INT AUTO_INCREMENT PRIMARY KEY,
        archivo VARCHAR(255) NOT NULL DEFAULT '',
        nota VARCHAR(300) NOT NULL DEFAULT '',
        sha CHAR(64) NOT NULL,
        bytes INT NOT NULL,
        html LONGBLOB NOT NULL,
        activa TINYINT(1) NOT NULL DEFAULT 0,
        creado_por VARCHAR(190) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS bi_comercial_docs (
        coleccion VARCHAR(40) NOT NULL,
        id VARCHAR(190) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
        datos LONGTEXT NOT NULL,
        updated_by VARCHAR(190) NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (coleccion, id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  })().catch((e) => {
    tablas = null;
    throw e;
  });
  return tablas;
}

export interface Version {
  id: number;
  archivo: string;
  nota: string;
  bytes: number;
  activa: boolean;
  creado_por: string | null;
  created_at: string;
}

export async function listarVersiones(): Promise<Version[]> {
  await ensureTablas();
  const [filas] = await db.execute<any[]>(
    "SELECT id, archivo, nota, bytes, activa, creado_por, created_at FROM bi_comercial_versiones ORDER BY id DESC",
  );
  return filas.map((f) => ({ ...f, activa: !!f.activa }));
}

/** Abre el .gz que manda la pantalla, sin pasar de MAX_HTML (un archivo armado para inflarse se corta ahí). */
export async function abrirSubida(cuerpo: Buffer): Promise<string | null> {
  try {
    return (await descomprimir(cuerpo, { maxOutputLength: MAX_HTML })).toString("utf8");
  } catch {
    return null;
  }
}

/** Guarda una versión y la deja como la que se ve. Conserva las últimas cinco. */
export async function guardarVersion(html: string, archivo: string, nota: string, email?: string): Promise<number> {
  await ensureTablas();
  const gz = await comprimir(Buffer.from(html, "utf8"));
  const sha = createHash("sha256").update(html).digest("hex");
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    await c.execute("UPDATE bi_comercial_versiones SET activa = 0 WHERE activa = 1");
    const [r] = await c.execute<any>(
      "INSERT INTO bi_comercial_versiones (archivo, nota, sha, bytes, html, activa, creado_por) VALUES (?, ?, ?, ?, ?, 1, ?)",
      [archivo.slice(0, 255), nota.slice(0, 300), sha, Buffer.byteLength(html), gz, email || null],
    );
    const [ids] = await c.execute<any[]>("SELECT id FROM bi_comercial_versiones ORDER BY id DESC");
    for (const { id } of ids.slice(VERSIONES_GUARDADAS)) await c.execute("DELETE FROM bi_comercial_versiones WHERE id = ?", [id]);
    await c.commit();
    return r.insertId;
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

/** Vuelve a una versión anterior. */
export async function activarVersion(id: number): Promise<boolean> {
  await ensureTablas();
  const [[v]] = await db.execute<any[]>("SELECT id FROM bi_comercial_versiones WHERE id = ?", [id]);
  if (!v) return false;
  await db.execute("UPDATE bi_comercial_versiones SET activa = (id = ?)", [id]);
  return true;
}

let servida: { id: number; gz: Buffer } | null = null;

/** El tablero activo con el puente puesto, comprimido (la última versión servida queda en memoria). */
export async function tableroActivo(): Promise<{ id: number; gz: Buffer } | null> {
  await ensureTablas();
  const [[v]] = await db.execute<any[]>("SELECT id FROM bi_comercial_versiones WHERE activa = 1 ORDER BY id DESC LIMIT 1");
  if (!v) return null;
  if (servida?.id === v.id) return servida;
  const [[f]] = await db.execute<any[]>("SELECT html FROM bi_comercial_versiones WHERE id = ?", [v.id]);
  if (!f) return null;
  const html = (await descomprimir(f.html, { maxOutputLength: MAX_HTML })).toString("utf8");
  servida = { id: v.id, gz: await comprimir(Buffer.from(conPuente(html), "utf8")) };
  return servida;
}

// ── Data compartida ───────────────────────────────────────────────────────────

export async function leerDocs(coleccion: Coleccion): Promise<{ id: string; datos: any }[]> {
  await ensureTablas();
  const [filas] = await db.execute<any[]>("SELECT id, datos FROM bi_comercial_docs WHERE coleccion = ? ORDER BY id", [coleccion]);
  return filas.flatMap((f) => {
    try {
      return [{ id: f.id, datos: JSON.parse(f.datos) }];
    } catch {
      return [];
    }
  });
}

export async function guardarDoc(coleccion: Coleccion, id: string, datos: unknown, email?: string) {
  await ensureTablas();
  await db.execute(
    "INSERT INTO bi_comercial_docs (coleccion, id, datos, updated_by) VALUES (?, ?, ?, ?) AS n ON DUPLICATE KEY UPDATE datos = n.datos, updated_by = n.updated_by",
    [coleccion, id, JSON.stringify(datos), email || null],
  );
}

export async function borrarDoc(coleccion: Coleccion, id: string) {
  await ensureTablas();
  await db.execute("DELETE FROM bi_comercial_docs WHERE coleccion = ? AND id = ?", [coleccion, id]);
}

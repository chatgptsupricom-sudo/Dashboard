/**
 * Competencia en redes (/adminleads/competencia): nuestra cuenta de Instagram
 * frente a las de los competidores, con sus datos públicos de
 * `business_discovery` (lib/instagram.ts, desde la cuenta de Venezuela).
 *
 * - `competencia_cuentas`: las cuentas que se siguen (marca_propia = 1 la nuestra).
 * - `competencia_snapshots`: una foto por cuenta y día (seguidores, publicaciones
 *   y las últimas 25). La toma el cron de server.js a las 6:15 y, si falta la de
 *   hoy, la pantalla al abrirse. Una cuenta a la vez, para no chocar con el
 *   límite de la API.
 * Las tablas se crean solas. Los cálculos están en competenciaTipos.ts.
 */
import { db, query } from "@/lib/db";
import { cuentaCompetencia, getIgAccounts } from "@/lib/instagram";
import { filterByCids, getAdAccounts } from "@/lib/meta";
import {
  inicioPeriodo,
  metricasCuenta,
  normalizarUsuario,
  puesto,
  type FotoCuenta,
  type MetricasCuenta,
  type PublicacionIg,
} from "./competenciaTipos";

const hoyCaracas = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Caracas" });

let cuentaIg: Promise<{ id: string; usuario: string } | null> | null = null;
function cuentaIgPropia() {
  cuentaIg ??= getIgAccounts(filterByCids(getAdAccounts(), 9))
    .then((c) => {
      const v = c.find((x) => x.pais === "Venezuela") ?? c[0];
      return v ? { id: v.ig_user_id, usuario: v.username } : null;
    })
    .catch(() => {
      cuentaIg = null;
      return null;
    });
  return cuentaIg;
}

let tablas: Promise<void> | null = null;
function asegurarTablas(): Promise<void> {
  tablas ??= (async () => {
    await db.execute(`CREATE TABLE IF NOT EXISTS competencia_cuentas (
      id INT AUTO_INCREMENT PRIMARY KEY,
      username VARCHAR(60) NOT NULL,
      nombre VARCHAR(255) NULL,
      marca_propia TINYINT(1) NOT NULL DEFAULT 0,
      activo TINYINT(1) NOT NULL DEFAULT 1,
      cids INT NULL,
      creado_por VARCHAR(255) NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_username (username)
    )`);
    await db.execute(`CREATE TABLE IF NOT EXISTS competencia_snapshots (
      cuenta_id INT NOT NULL,
      fecha DATE NOT NULL,
      followers_count INT NOT NULL DEFAULT 0,
      media_count INT NOT NULL DEFAULT 0,
      profile_picture_url TEXT NULL,
      publicaciones JSON NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (cuenta_id, fecha)
    )`);
    const [filas] = await db.execute(`SELECT COUNT(*) AS n FROM competencia_cuentas`);
    if (Number((filas as any[])[0]?.n) === 0) {
      const propia = await cuentaIgPropia();
      await db.execute(
        `INSERT IGNORE INTO competencia_cuentas (username, marca_propia, creado_por) VALUES (?, 1, 'sistema')`,
        [normalizarUsuario(propia?.usuario || "") || "supricom"],
      );
    }
  })().catch((e) => {
    tablas = null;
    throw e;
  });
  return tablas;
}

type Cuenta = { id: number; username: string; nombre: string | null; marca_propia: number };

async function cuentasActivas(): Promise<Cuenta[]> {
  const [filas] = await db.execute(
    `SELECT id, username, nombre, marca_propia FROM competencia_cuentas WHERE activo = 1 ORDER BY marca_propia DESC, username`,
  );
  return filas as Cuenta[];
}

/** Último motivo por el que no se pudo leer cada cuenta (en memoria: se vuelve a intentar al abrir la pantalla). */
const errores = new Map<number, string>();

function publicacionesDe(media: any[]): PublicacionIg[] {
  return media.map((p) => ({
    id: String(p.id),
    timestamp: String(p.timestamp || ""),
    media_type: String(p.media_type || ""),
    like_count: p.like_count == null ? null : Number(p.like_count),
    comments_count: Number(p.comments_count) || 0,
    permalink: String(p.permalink || ""),
    caption: String(p.caption || "").slice(0, 200),
    media_url: p.media_url ? String(p.media_url) : null,
    thumbnail_url: p.thumbnail_url ? String(p.thumbnail_url) : null,
  }));
}

/** Toma la foto de hoy de una cuenta. Devuelve el motivo si no se pudo. */
async function fotografiar(c: Cuenta, igPropia: string): Promise<string | null> {
  const { cuenta, motivo } = await cuentaCompetencia(igPropia, c.username);
  if (!cuenta) {
    errores.set(c.id, motivo);
    return motivo;
  }
  errores.delete(c.id);
  await db.execute(
    `INSERT INTO competencia_snapshots (cuenta_id, fecha, followers_count, media_count, profile_picture_url, publicaciones)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE followers_count = VALUES(followers_count), media_count = VALUES(media_count),
       profile_picture_url = VALUES(profile_picture_url), publicaciones = VALUES(publicaciones)`,
    [c.id, hoyCaracas(), cuenta.seguidores, cuenta.publicaciones, cuenta.foto, JSON.stringify(publicacionesDe(cuenta.media))],
  );
  if (cuenta.nombre && cuenta.nombre !== c.nombre) {
    await db.execute(`UPDATE competencia_cuentas SET nombre = ? WHERE id = ?`, [cuenta.nombre.slice(0, 255), c.id]);
  }
  return null;
}

let enCurso: Promise<{ fotos: number; errores: { usuario: string; motivo: string }[] }> | null = null;

/** Foto de hoy de cada cuenta activa (solo las que no la tienen si `soloFaltantes`), una a la vez. */
export function fotografiarCuentas(soloFaltantes: boolean) {
  enCurso ??= (async () => {
    await asegurarTablas();
    const ig = await cuentaIgPropia();
    if (!ig) throw new Error("No se encontró la cuenta de Instagram de Supricom Venezuela (META_ACCESS_TOKEN / META_IG_ACCOUNTS)");
    let cuentas = await cuentasActivas();
    if (soloFaltantes) {
      const [hechas] = await db.execute(`SELECT cuenta_id FROM competencia_snapshots WHERE fecha = ?`, [hoyCaracas()]);
      const ya = new Set((hechas as any[]).map((r) => Number(r.cuenta_id)));
      cuentas = cuentas.filter((c) => !ya.has(c.id));
    }
    const fallas: { usuario: string; motivo: string }[] = [];
    let fotos = 0;
    for (const c of cuentas) {
      const motivo = await fotografiar(c, ig.id);
      if (motivo) fallas.push({ usuario: c.username, motivo });
      else fotos++;
    }
    return { fotos, errores: fallas };
  })().finally(() => {
    enCurso = null;
  });
  return enCurso;
}

export type CuentaCompetencia = {
  id: number;
  usuario: string;
  nombre: string;
  propia: boolean;
  foto: string | null;
  publicacionesTotales: number | null;
  /** Fecha de la última foto (YYYY-MM-DD). */
  ultimaFoto: string | null;
  error: string | null;
  metricas: MetricasCuenta;
  puestos: Record<"seguidores" | "ganados" | "porSemana" | "interaccion", { puesto: number; de: number } | null>;
};

export async function resumenCompetencia(dias: number): Promise<{ desde: string; hasta: string; cuentas: CuentaCompetencia[] }> {
  await asegurarTablas();
  try {
    await fotografiarCuentas(true);
  } catch (e: any) {
    console.error("[competencia] fotos de hoy:", e?.message);
  }

  const hasta = hoyCaracas();
  const desde = inicioPeriodo(hasta, dias);
  const cuentas = await cuentasActivas();
  const [filas] = await db.execute(
    `SELECT cuenta_id, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, followers_count, media_count, profile_picture_url, publicaciones
     FROM competencia_snapshots WHERE fecha >= ? ORDER BY fecha`,
    [desde],
  );
  const fotosPor = new Map<number, FotoCuenta[]>();
  for (const r of filas as any[]) {
    const media = typeof r.publicaciones === "string" ? JSON.parse(r.publicaciones) : r.publicaciones || [];
    const lista = fotosPor.get(Number(r.cuenta_id)) ?? [];
    lista.push({ fecha: r.fecha, seguidores: Number(r.followers_count), publicaciones: Number(r.media_count), foto: r.profile_picture_url, media });
    fotosPor.set(Number(r.cuenta_id), lista);
  }

  const base = cuentas.map((c) => {
    const fotos = fotosPor.get(c.id) ?? [];
    const ultima = fotos[fotos.length - 1] ?? null;
    return {
      id: c.id,
      usuario: c.username,
      nombre: c.nombre || "",
      propia: !!c.marca_propia,
      foto: ultima?.foto ?? null,
      publicacionesTotales: ultima?.publicaciones ?? null,
      ultimaFoto: ultima?.fecha ?? null,
      error: errores.get(c.id) ?? null,
      metricas: metricasCuenta(fotos, desde, hasta, dias),
    };
  });
  const col = (k: "seguidores" | "ganados" | "porSemana" | "interaccion") =>
    base.map((b) => (k === "porSemana" && b.ultimaFoto == null ? null : b.metricas[k]));
  const columnas = { seguidores: col("seguidores"), ganados: col("ganados"), porSemana: col("porSemana"), interaccion: col("interaccion") };
  return {
    desde,
    hasta,
    cuentas: base.map((b, i) => ({
      ...b,
      puestos: {
        seguidores: puesto(columnas.seguidores, i),
        ganados: puesto(columnas.ganados, i),
        porSemana: puesto(columnas.porSemana, i),
        interaccion: puesto(columnas.interaccion, i),
      },
    })),
  };
}

/** Agrega (o reactiva) una cuenta si Instagram la deja leer. */
export async function agregarCuenta(texto: string, creadoPor: string, cids: number | null): Promise<{ error?: string }> {
  await asegurarTablas();
  const usuario = normalizarUsuario(texto);
  if (!usuario) return { error: "Escribe el @usuario de Instagram (letras, números, punto o guion bajo)." };
  const ig = await cuentaIgPropia();
  if (!ig) return { error: "No se encontró la cuenta de Instagram de Supricom Venezuela para consultar." };
  const { cuenta, motivo } = await cuentaCompetencia(ig.id, usuario);
  if (!cuenta) return { error: `Instagram no deja leer @${usuario}: solo funcionan cuentas de empresa o creador. (${motivo})` };

  await query(
    `INSERT INTO competencia_cuentas (username, nombre, cids, creado_por) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE activo = 1, nombre = VALUES(nombre)`,
    [usuario, cuenta.nombre.slice(0, 255) || null, cids, creadoPor.slice(0, 255)],
  );
  const [filas] = await db.execute(`SELECT id, username, nombre, marca_propia FROM competencia_cuentas WHERE username = ?`, [usuario]);
  const c = (filas as Cuenta[])[0];
  if (c) await fotografiar(c, ig.id);
  return {};
}

/** Deja de seguir una cuenta (no borra sus fotos). La nuestra no se quita. */
export async function quitarCuenta(id: number): Promise<boolean> {
  await asegurarTablas();
  const { rows } = await query(`UPDATE competencia_cuentas SET activo = 0 WHERE id = ? AND marca_propia = 0`, [id]);
  return Number((rows as any).affectedRows) > 0;
}

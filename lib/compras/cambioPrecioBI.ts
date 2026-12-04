/**
 * Cambio de precio pedido por Inteligencia de Negocio (Wilker), dic-2026.
 *
 * El comprador lo aplica en Actualización de precios con el botón «Cambio de
 * precio / Wilker»: el precio va a las mismas listas que con el Excel
 * (`aplicarPrecio`), pero con motivo obligatorio, y a Presidencia (Hercilio
 * Camacho) le llega un correo con qué cambió, de cuánto a cuánto, por qué y
 * quién lo hizo. Así, cuando un producto se vende más barato, se sabe que fue
 * una decisión y de quién.
 *
 * Cada cambio queda en `compras_cambios_precio_bi` (se crea sola), que además
 * es el historial que muestra la pantalla. El correo lo manda el flujo de n8n
 * «Compras - Cambio de precio» (webhook `cambio-precio`, en
 * `N8N_CAMBIO_PRECIO_WEBHOOK_URL`; importable desde
 * `scripts/n8n-compras-cambio-precio.json`; sin ella se guarda sin avisar).
 * Como en los demás avisos, el webhook es público: el panel solo manda
 * `{evento, aviso_id}` y n8n lee la fila (solo si no se mandó y tiene menos de
 * un día) y marca `enviado_at`. El destinatario está fijo en el nodo
 * «Armar correo» del flujo.
 */
import { db } from "@/lib/db";
import type { PaisPrecios } from "@/lib/compras/actualizacionPrecios";

/** Quién pide estos cambios (sale en el botón, la nota de Odoo y el correo). */
export const SOLICITANTE_BI = "Wilker (Inteligencia de Negocio)";

export const MOTIVO_MIN = 10;
export const MOTIVO_MAX = 1000;
/** Por cambio: es una decisión puntual, no una lista de precios entera. */
export const MAX_PRODUCTOS_BI = 100;

export interface PrecioAnterior {
  sede: string;
  precio: number | null;
}

export interface ProductoCambiado {
  codigo: string;
  nombre: string;
  precio: number;
  antes: PrecioAnterior[];
}

export interface CambioBI {
  id: number;
  pais: PaisPrecios;
  solicitadoPor: string;
  motivo: string;
  /** Excel guardado del que salió (factura de `compras_precios_facturas`); null = escrito a mano. */
  excel: string | null;
  productos: ProductoCambiado[];
  aplicadoPor: string;
  aplicadoPorEmail: string;
  creado: string;
  /** null = el correo todavía no salió (o no hay webhook). */
  enviado: string | null;
}

let tablaLista: Promise<void> | null = null;

function asegurarTabla(): Promise<void> {
  if (!tablaLista) {
    tablaLista = db
      .query(
        `CREATE TABLE IF NOT EXISTS compras_cambios_precio_bi (
          id INT AUTO_INCREMENT PRIMARY KEY,
          pais VARCHAR(2) NOT NULL DEFAULT 've',
          solicitado_por VARCHAR(150) NOT NULL,
          motivo TEXT NOT NULL,
          excel VARCHAR(60) NULL,
          productos_json MEDIUMTEXT NOT NULL,
          aplicado_por VARCHAR(255) NULL,
          aplicado_por_email VARCHAR(255) NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          enviado_at DATETIME NULL,
          INDEX idx_created (created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      )
      .then(() => undefined)
      .catch((e) => {
        tablaLista = null;
        throw e;
      });
  }
  return tablaLista;
}

/** Motivo limpio o el error para la pantalla. */
export function leerMotivo(v: unknown): { motivo: string } | { error: string } {
  const motivo = String(v ?? "").replace(/\s+/g, " ").trim();
  if (motivo.length < MOTIVO_MIN) return { error: `Escribe por qué se cambia el precio (mínimo ${MOTIVO_MIN} caracteres)` };
  if (motivo.length > MOTIVO_MAX) return { error: `El motivo puede tener hasta ${MOTIVO_MAX} caracteres` };
  return { motivo };
}

/**
 * Guarda el cambio y avisa a n8n. Lo de Odoo ya se hizo: si la MySQL o n8n
 * fallan, el precio queda cambiado igual y se responde `guardado: false` para
 * que la pantalla lo diga.
 */
export async function registrarCambioBI(datos: {
  pais: PaisPrecios;
  motivo: string;
  excel?: string | null;
  productos: ProductoCambiado[];
  autor: { nombre: string; email: string };
}): Promise<{ id: number | null; guardado: boolean; avisado: boolean }> {
  let id: number | null = null;
  try {
    await asegurarTabla();
    const [res]: any = await db.execute(
      `INSERT INTO compras_cambios_precio_bi
        (pais, solicitado_por, motivo, excel, productos_json, aplicado_por, aplicado_por_email)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        datos.pais,
        SOLICITANTE_BI,
        datos.motivo,
        datos.excel || null,
        JSON.stringify(datos.productos),
        datos.autor.nombre || datos.autor.email || null,
        datos.autor.email || null,
      ],
    );
    id = Number(res?.insertId) || null;
  } catch (e: any) {
    console.error("[compras/cambioPrecioBI] no se pudo guardar:", e?.message);
    return { id: null, guardado: false, avisado: false };
  }

  const url = process.env.N8N_CAMBIO_PRECIO_WEBHOOK_URL;
  if (!url || !id) return { id, guardado: true, avisado: false };
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ evento: "cambio_precio_bi", aviso_id: id }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) {
      console.error(`[compras/cambioPrecioBI] aviso ${id}: n8n respondió ${r.status}`);
      return { id, guardado: true, avisado: false };
    }
    return { id, guardado: true, avisado: true };
  } catch (e: any) {
    console.error(`[compras/cambioPrecioBI] aviso ${id}:`, e?.message);
    return { id, guardado: true, avisado: false };
  }
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

/** Los últimos cambios, del más nuevo al más viejo. */
export async function listarCambiosBI(limite = 50): Promise<CambioBI[]> {
  await asegurarTabla();
  const n = Math.max(1, Math.min(200, Math.trunc(limite)));
  const [filas]: any = await db.query(
    `SELECT id, pais, solicitado_por, motivo, excel, productos_json, aplicado_por, aplicado_por_email, created_at, enviado_at
       FROM compras_cambios_precio_bi
      ORDER BY id DESC
      LIMIT ${n}`,
  );
  return (filas as any[]).map((f) => {
    let productos: ProductoCambiado[] = [];
    try {
      productos = JSON.parse(f.productos_json || "[]");
    } catch {
      productos = [];
    }
    return {
      id: Number(f.id),
      pais: f.pais === "pa" ? "pa" : "ve",
      solicitadoPor: String(f.solicitado_por || ""),
      motivo: String(f.motivo || ""),
      excel: f.excel ? String(f.excel) : null,
      productos: Array.isArray(productos) ? productos : [],
      aplicadoPor: String(f.aplicado_por || ""),
      aplicadoPorEmail: String(f.aplicado_por_email || ""),
      creado: iso(f.created_at) || "",
      enviado: iso(f.enviado_at),
    };
  });
}

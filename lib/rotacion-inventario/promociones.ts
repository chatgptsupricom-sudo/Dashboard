import * as XLSX from "xlsx";
import { db } from "@/lib/db";
import { cachear, costos, leerTodo } from "@/lib/compras/datosOdoo";
import { SIN_MARCA } from "@/lib/metas-marca/marcas";
import { ArchivoIlegible, hayIA, leerConIA } from "@/lib/administracion/binance";
import { datosSede, fichasDeSede } from "@/lib/rotacion-inventario/datos";
import {
  MAX_RENGLONES_PROMO,
  estadoPromo,
  metricasPromo,
  normalizarSku,
  renglonEnSede,
  renglonesDeHoja,
  unirRenglones,
  type PrecioSede,
  type LineaPromo,
  type Promocion,
  type RenglonArchivo,
} from "@/lib/rotacion-inventario/promocionesTipos";

/**
 * Promociones de la Rotación de inventario (reglas en promocionesTipos.ts).
 * Tablas en la MySQL del panel (se crean solas; referencia
 * sql/rotacion_inventario.sql):
 * - `rotacion_promociones`: una por sede (nombre, vigencia, si los precios
 *   traen impuesto, quién la cargó y, si se anuló, quién y por qué).
 * - `rotacion_promocion_lineas`: cada SKU del archivo con su producto de Odoo
 *   (NULL = no está en Odoo) y su precio promocional.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
const filas = async (sql: string, params: any[] = []) => ((await db.query(sql, params))[0] as any[]);
const dia = (v: any): string | null => {
  if (!v) return null;
  if (v instanceof Date) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  }
  return String(v).slice(0, 10);
};
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export class ErrorPromocion extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Tablas
// ---------------------------------------------------------------------------

let tablas: Promise<void> | null = null;

export function asegurarTablasPromo(): Promise<void> {
  if (!tablas) {
    tablas = (async () => {
      await db.query(`CREATE TABLE IF NOT EXISTS rotacion_promociones (
        id INT AUTO_INCREMENT PRIMARY KEY,
        company_id INT NOT NULL,
        nombre VARCHAR(255) NOT NULL,
        desde DATE NOT NULL,
        hasta DATE NULL,
        con_impuesto TINYINT(1) NOT NULL DEFAULT 0,
        archivo VARCHAR(255) NULL,
        anulada TINYINT(1) NOT NULL DEFAULT 0,
        anulada_por VARCHAR(255) NULL,
        anulada_el DATETIME NULL,
        motivo_anulacion VARCHAR(500) NULL,
        creado_por VARCHAR(255) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_sede (company_id, anulada, desde)
      )`);
      await db.query(`CREATE TABLE IF NOT EXISTS rotacion_promocion_lineas (
        id INT AUTO_INCREMENT PRIMARY KEY,
        promocion_id INT NOT NULL,
        codigo VARCHAR(120) NOT NULL,
        descripcion VARCHAR(500) NULL,
        product_id INT NULL,
        nombre VARCHAR(500) NULL,
        marca VARCHAR(255) NULL,
        categoria VARCHAR(255) NULL,
        precio DECIMAL(14,2) NULL,
        precio_normal DECIMAL(14,2) NULL,
        descuento DECIMAL(8,4) NULL,
        INDEX idx_promo (promocion_id),
        INDEX idx_producto (product_id)
      )`);
      // Precio normal y descuento (archivos con «DESC VAL %» / «DESC CCS %»), dic-2026.
      const [cols]: any = await db.query(`SHOW COLUMNS FROM rotacion_promocion_lineas LIKE 'descuento'`);
      if (!cols.length) {
        await db.query(
          `ALTER TABLE rotacion_promocion_lineas ADD COLUMN precio_normal DECIMAL(14,2) NULL AFTER precio, ADD COLUMN descuento DECIMAL(8,4) NULL AFTER precio_normal`,
        );
      }
    })();
    tablas.catch(() => {
      tablas = null;
    });
  }
  return tablas;
}

// ---------------------------------------------------------------------------
// Productos de Odoo por SKU
// ---------------------------------------------------------------------------

export interface ProductoSku {
  productoId: number;
  codigo: string;
  nombre: string;
  marca: string;
  categoria: string;
  activo: boolean;
}

/** Todos los productos con código, por SKU normalizado (10 min en memoria). */
function catalogoSku(): Promise<Map<string, ProductoSku[]>> {
  return cachear("rotacion-promo-skus", async () => {
    const productos = await leerTodo(
      "product.product",
      [["default_code", "!=", false], ["type", "!=", "service"]],
      ["id", "default_code", "name", "categ_id", "spiff_brand_id", "active"],
      { context: { active_test: false } },
    );
    const mapa = new Map<string, ProductoSku[]>();
    for (const p of productos) {
      const k = normalizarSku(p.default_code);
      if (!k) continue;
      const lista = mapa.get(k) ?? [];
      lista.push({
        productoId: p.id,
        codigo: String(p.default_code).trim(),
        nombre: String(p.name || "").trim(),
        marca: p.spiff_brand_id ? String(p.spiff_brand_id[1] || "").trim() : SIN_MARCA,
        categoria: (p.categ_id && String(p.categ_id[1]).trim()) || "Sin categoría",
        activo: p.active !== false,
      });
      mapa.set(k, lista);
    }
    return mapa;
  });
}

/**
 * El producto de cada SKU: el de código igual (sin mayúsculas, espacios ni
 * guiones); si hay varios, el que tiene el código exacto, si no el activo.
 * null = no está en Odoo o no se puede saber cuál es.
 */
export async function productosPorSku(codigos: string[]): Promise<Map<string, ProductoSku | null>> {
  const catalogo = await catalogoSku();
  const r = new Map<string, ProductoSku | null>();
  for (const codigo of codigos) {
    const lista = catalogo.get(normalizarSku(codigo)) ?? [];
    const exacto = lista.filter((p) => p.codigo.toUpperCase() === codigo.trim().toUpperCase());
    const activos = (exacto.length ? exacto : lista).filter((p) => p.activo);
    const elegidos = activos.length ? activos : exacto.length ? exacto : lista;
    r.set(codigo, elegidos.length === 1 ? elegidos[0] : null);
  }
  return r;
}

// ---------------------------------------------------------------------------
// Lectura del archivo
// ---------------------------------------------------------------------------

export interface Lectura {
  renglones: (RenglonArchivo & { producto: ProductoSku | null })[];
  /** Lo que la IA vio en el archivo (vacío si no lo dice o si fue un Excel). */
  sugerido: { nombre: string; desde: string; hasta: string };
  leidoCon: "excel" | "ia";
  /** Sedes con columna de descuento en el archivo (vacío = el archivo no trae descuento por sede). */
  sedesArchivo: number[];
  /** Cosas raras del archivo para revisar antes de guardar. */
  avisos: string[];
}

const INSTRUCCIONES =
  "Te dan la lista de productos de una promoción de una empresa que vende equipos de computación, oficina y " +
  "electrodomésticos. Puede ser un PDF, una foto, un flyer o una tabla. Devuelve SOLO lo que está en el documento, " +
  "sin inventar nada. renglones: un renglón por producto con su codigo (SKU, código, part number o modelo, tal cual), " +
  "su descripcion tal cual y precio = el precio promocional u oferta (si trae precio normal y precio promo, el promo; " +
  "0 si no trae precio). No incluyas totales, títulos ni condiciones. nombre: el nombre o título de la promoción si " +
  "lo dice. desde y hasta: la vigencia en formato AAAA-MM-DD si la dice (vacío si no).";

const ESQUEMA = {
  type: "object",
  additionalProperties: false,
  required: ["nombre", "desde", "hasta", "renglones"],
  properties: {
    nombre: { type: "string" },
    desde: { type: "string" },
    hasta: { type: "string" },
    renglones: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["codigo", "descripcion", "precio"],
        properties: { codigo: { type: "string" }, descripcion: { type: "string" }, precio: { type: "number" } },
      },
    },
  },
} as const;

const TIPOS_IA: Record<string, string> = {
  "application/pdf": "application/pdf",
  "image/jpeg": "image/jpeg",
  "image/png": "image/png",
  "image/webp": "image/webp",
};

async function leerConLaIA(archivos: { mime: string; data: string }[], pedido: string) {
  if (!hayIA()) throw new ErrorPromocion("No hay IA configurada para leer el archivo (OPENAI_API_KEY o ANTHROPIC_API_KEY).", 503);
  let r: any;
  try {
    r = await leerConIA(INSTRUCCIONES, ESQUEMA, archivos, pedido, 16000);
  } catch (e: any) {
    if (e instanceof ArchivoIlegible) throw new ErrorPromocion(e.message);
    throw e;
  }
  if (!r) throw new ErrorPromocion("No se pudo leer el archivo. Prueba con un Excel.");
  const renglones: RenglonArchivo[] = (Array.isArray(r.renglones) ? r.renglones : []).map((x: any) => ({
    codigo: String(x?.codigo ?? "").trim().slice(0, 80),
    descripcion: String(x?.descripcion ?? "").trim().slice(0, 300),
    precio: Number(x?.precio) > 0 ? r2(Number(x.precio)) : null,
  }));
  const fecha = (v: any) => (FECHA.test(String(v ?? "")) ? String(v) : "");
  return { renglones, sugerido: { nombre: String(r.nombre ?? "").trim().slice(0, 255), desde: fecha(r.desde), hasta: fecha(r.hasta) } };
}

/** Lee el Excel/CSV (sin IA si encuentra la columna de SKU) o el PDF/foto (con IA). Nada se guarda. */
export async function leerArchivoPromo(nombre: string, mime: string, datos: Buffer): Promise<Lectura> {
  const ext = nombre.toLowerCase().split(".").pop() || "";
  let renglones: RenglonArchivo[] = [];
  let sugerido = { nombre: "", desde: "", hasta: "" };
  let leidoCon: Lectura["leidoCon"] = "excel";

  if (["xlsx", "xls", "xlsm", "csv", "ods", "txt"].includes(ext)) {
    const libro = XLSX.read(datos, { type: "buffer", cellDates: false });
    let texto = "";
    for (const hoja of libro.SheetNames) {
      const tabla = XLSX.utils.sheet_to_json<unknown[]>(libro.Sheets[hoja], { header: 1, raw: true, defval: "" });
      const leidos = renglonesDeHoja(tabla);
      if (leidos) renglones.push(...leidos);
      else if (texto.length < 60000) texto += `Hoja ${hoja}:\n${XLSX.utils.sheet_to_csv(libro.Sheets[hoja]).slice(0, 60000)}\n`;
    }
    // Ninguna hoja con una columna de SKU reconocible: que la lea la IA.
    if (!renglones.length && texto.trim()) {
      const ia = await leerConLaIA([], `Esta es la tabla de la promoción, en CSV:\n${texto.slice(0, 60000)}`);
      renglones = ia.renglones;
      sugerido = ia.sugerido;
      leidoCon = "ia";
    }
  } else if (TIPOS_IA[mime] || ext === "pdf") {
    const ia = await leerConLaIA([{ mime: TIPOS_IA[mime] || "application/pdf", data: datos.toString("base64") }], "Lee todos los productos de esta promoción.");
    renglones = ia.renglones;
    sugerido = ia.sugerido;
    leidoCon = "ia";
  } else {
    throw new ErrorPromocion("Sube un Excel, CSV, PDF o una foto (JPG, PNG o WEBP).", 415);
  }

  const unidos = unirRenglones(renglones);
  if (!unidos.length) throw new ErrorPromocion("No encontré productos con SKU en el archivo.");
  if (!sugerido.nombre) sugerido.nombre = nombre.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 255);
  const productos = await productosPorSku(unidos.map((r) => r.codigo));
  const sedesArchivo = [...new Set(unidos.flatMap((r) => Object.keys(r.porSede ?? {}).map(Number)))].sort((a, b) => a - b);
  const avisos: string[] = [];
  const suben = unidos.filter((r) => Object.values(r.porSede ?? {}).some((ps) => ps.descuento > 0));
  if (suben.length) {
    avisos.push(
      `${suben.length === 1 ? "Un producto tiene" : `${suben.length} productos tienen`} el descuento en positivo, o sea que el precio sube: ` +
        suben
          .slice(0, 10)
          .map((r) => r.codigo)
          .join(", ") +
        (suben.length > 10 ? "…" : "") +
        ". Revísalo en el archivo.",
    );
  }
  const sinPrecio = unidos.filter((r) => r.porSede && r.precioNormal == null).length;
  if (sinPrecio) avisos.push(`${sinPrecio} con descuento pero sin precio normal: no se les puede calcular el precio ni el margen.`);
  return { renglones: unidos.map((r) => ({ ...r, producto: productos.get(r.codigo) ?? null })), sugerido, leidoCon, sedesArchivo, avisos };
}

// ---------------------------------------------------------------------------
// Guardar, editar, anular
// ---------------------------------------------------------------------------

export interface NuevaPromocion {
  sedes: number[];
  nombre: string;
  desde: string;
  hasta: string | null;
  conImpuesto: boolean;
  archivo: string | null;
  renglones: RenglonArchivo[];
}

function validarFechas(desde: unknown, hasta: unknown) {
  if (!FECHA.test(String(desde ?? ""))) throw new ErrorPromocion("Indica desde cuándo vale la promoción.");
  const h = hasta ? String(hasta) : null;
  if (h && !FECHA.test(h)) throw new ErrorPromocion("La fecha «hasta» no es válida.");
  if (h && h < String(desde)) throw new ErrorPromocion("La promoción termina antes de empezar.");
  return { desde: String(desde), hasta: h };
}

/** El descuento por sede que manda la pantalla, validado (sedes 9/10/7 o 0 = todas, |descuento| < 1). */
function limpiarPorSede(v: unknown): Record<string, PrecioSede> | null {
  if (!v || typeof v !== "object") return null;
  const r: Record<string, PrecioSede> = {};
  for (const [sede, ps] of Object.entries(v as Record<string, any>)) {
    const descuento = Number(ps?.descuento);
    if (!["0", "7", "9", "10"].includes(sede) || !Number.isFinite(descuento) || !descuento || Math.abs(descuento) >= 1) continue;
    r[sede] = { descuento: Math.round(descuento * 10000) / 10000, precio: Number(ps?.precio) > 0 ? r2(Number(ps.precio)) : null };
  }
  return Object.keys(r).length ? r : null;
}

export async function crearPromocion(p: NuevaPromocion, usuario: string): Promise<number[]> {
  const nombre = String(p.nombre ?? "").trim().slice(0, 255);
  if (!nombre) throw new ErrorPromocion("Ponle un nombre a la promoción.");
  const { desde, hasta } = validarFechas(p.desde, p.hasta);
  if (!p.sedes.length) throw new ErrorPromocion("Elige la sede de la promoción.");
  const renglones = unirRenglones(
    (Array.isArray(p.renglones) ? p.renglones : []).map((r) => ({
      codigo: String(r?.codigo ?? "").trim().slice(0, 80),
      descripcion: String(r?.descripcion ?? "").trim().slice(0, 300),
      precio: Number(r?.precio) > 0 ? r2(Number(r.precio)) : null,
      precioNormal: Number(r?.precioNormal) > 0 ? r2(Number(r.precioNormal)) : null,
      porSede: limpiarPorSede(r?.porSede),
    })),
  );
  if (!renglones.length) throw new ErrorPromocion("La promoción no tiene productos.");
  if (renglones.length > MAX_RENGLONES_PROMO) throw new ErrorPromocion(`Son más de ${MAX_RENGLONES_PROMO} productos.`);
  const productos = await productosPorSku(renglones.map((r) => r.codigo));
  await asegurarTablasPromo();

  // Con descuento por sede, cada sede lleva solo sus productos y a su precio.
  const porSedeElegida = p.sedes
    .map((sede) => ({
      sede,
      lineas: renglones.flatMap((r) => {
        const v = renglonEnSede(r, sede);
        return v ? [{ ...r, precio: v.precio, descuento: v.descuento }] : [];
      }),
    }))
    .filter((x) => x.lineas.length);
  if (!porSedeElegida.length) throw new ErrorPromocion("Ningún producto del archivo tiene descuento en la sede elegida.");

  const ids: number[] = [];
  const conexion = await db.getConnection();
  try {
    await conexion.beginTransaction();
    for (const { sede, lineas } of porSedeElegida) {
      const [res]: any = await conexion.query(
        `INSERT INTO rotacion_promociones (company_id, nombre, desde, hasta, con_impuesto, archivo, creado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [sede, nombre, desde, hasta, p.conImpuesto ? 1 : 0, p.archivo ? String(p.archivo).slice(0, 255) : null, usuario],
      );
      const id = Number(res.insertId);
      ids.push(id);
      const valores = lineas.map((r) => {
        const prod = productos.get(r.codigo) ?? null;
        return [
          id,
          r.codigo,
          r.descripcion || null,
          prod?.productoId ?? null,
          prod?.nombre.slice(0, 500) ?? null,
          prod?.marca.slice(0, 255) ?? null,
          prod?.categoria.slice(0, 255) ?? null,
          r.precio,
          r.precioNormal ?? null,
          r.descuento,
        ];
      });
      for (let i = 0; i < valores.length; i += 500) {
        await conexion.query(
          `INSERT INTO rotacion_promocion_lineas (promocion_id, codigo, descripcion, product_id, nombre, marca, categoria, precio, precio_normal, descuento) VALUES ?`,
          [valores.slice(i, i + 500)],
        );
      }
    }
    await conexion.commit();
  } catch (e) {
    await conexion.rollback().catch(() => {});
    throw e;
  } finally {
    conexion.release();
  }
  return ids;
}

/** Cambia nombre/vigencia o la anula (con motivo). */
export async function editarPromocion(
  id: number,
  cambios: { nombre?: unknown; desde?: unknown; hasta?: unknown; conImpuesto?: unknown; anular?: unknown },
  usuario: string,
  sedesPermitidas: number[],
) {
  await asegurarTablasPromo();
  const [previa] = await filas(`SELECT id, company_id, desde, hasta, anulada FROM rotacion_promociones WHERE id = ?`, [id]);
  if (!previa || !sedesPermitidas.includes(Number(previa.company_id))) throw new ErrorPromocion("No existe esa promoción.", 404);
  if (Number(previa.anulada)) throw new ErrorPromocion("La promoción está anulada.");

  if (cambios.anular !== undefined) {
    const motivo = String(cambios.anular ?? "").trim();
    if (!motivo) throw new ErrorPromocion("Escribe por qué se anula.");
    await db.query(
      `UPDATE rotacion_promociones SET anulada = 1, anulada_por = ?, anulada_el = NOW(), motivo_anulacion = ? WHERE id = ?`,
      [usuario, motivo.slice(0, 500), id],
    );
    return;
  }
  const { desde, hasta } = validarFechas(cambios.desde ?? dia(previa.desde), cambios.hasta === undefined ? dia(previa.hasta) : cambios.hasta);
  const sets = ["desde = ?", "hasta = ?"];
  const params: any[] = [desde, hasta];
  if (cambios.nombre !== undefined) {
    const nombre = String(cambios.nombre ?? "").trim().slice(0, 255);
    if (!nombre) throw new ErrorPromocion("Ponle un nombre a la promoción.");
    sets.push("nombre = ?");
    params.push(nombre);
  }
  if (cambios.conImpuesto !== undefined) {
    sets.push("con_impuesto = ?");
    params.push(cambios.conImpuesto ? 1 : 0);
  }
  await db.query(`UPDATE rotacion_promociones SET ${sets.join(", ")} WHERE id = ?`, [...params, id]);
}

// ---------------------------------------------------------------------------
// Lista con las métricas
// ---------------------------------------------------------------------------

export async function promocionesDeSedes(sedes: number[]): Promise<{ hoy: string; promociones: Promocion[]; lineas: LineaPromo[]; avisos: string[] }> {
  await asegurarTablasPromo();
  const cabeceras = await filas(
    `SELECT * FROM rotacion_promociones WHERE company_id IN (?) ORDER BY desde DESC, id DESC`,
    [sedes],
  );
  const ids = cabeceras.map((c) => Number(c.id));
  const todas = ids.length
    ? await filas(`SELECT * FROM rotacion_promocion_lineas WHERE promocion_id IN (?) ORDER BY id`, [ids])
    : [];
  const porPromo = new Map<number, any[]>();
  for (const l of todas) porPromo.set(Number(l.promocion_id), [...(porPromo.get(Number(l.promocion_id)) ?? []), l]);

  // Odoo solo de las sedes que tienen promociones.
  const sedesUsadas = [...new Set(cabeceras.map((c) => Number(c.company_id)))];
  const avisos: string[] = [];
  const porSede = new Map<number, { d: Awaited<ReturnType<typeof datosSede>>; fichas: Awaited<ReturnType<typeof fichasDeSede>>; costo: Map<number, number> }>();
  await Promise.all(
    sedesUsadas.map(async (s) => {
      const [d, f, costo] = await Promise.all([datosSede(s), fichasDeSede(s), costos(s)]);
      avisos.push(...f.avisos);
      porSede.set(s, { d, fichas: f, costo });
    }),
  );
  const hoy = porSede.values().next().value?.d.hoy ?? new Date().toISOString().slice(0, 10);

  const promociones: Promocion[] = [];
  const lineas: LineaPromo[] = [];
  for (const c of cabeceras) {
    const id = Number(c.id);
    const companyId = Number(c.company_id);
    const desde = dia(c.desde)!;
    const hasta = dia(c.hasta);
    const anulada = !!Number(c.anulada);
    const conImpuesto = !!Number(c.con_impuesto);
    const sede = porSede.get(companyId);
    const fichaDe = new Map((sede?.fichas.fichas ?? []).map((f) => [f.productoId, f]));
    const sinOdoo: Promocion["sinOdoo"] = [];
    let vendidas = 0;
    let valorDisponible = 0;
    let productos = 0;
    for (const l of porPromo.get(id) ?? []) {
      const productoId = l.product_id === null ? null : Number(l.product_id);
      if (productoId === null) {
        sinOdoo.push({ codigo: l.codigo, descripcion: l.descripcion || "" });
        continue;
      }
      productos++;
      const ficha = fichaDe.get(productoId);
      const disponible = ficha?.disponible ?? 0;
      const costo = ficha?.costo ?? r2(sede?.costo.get(productoId) ?? 0);
      const precio = l.precio === null ? null : Number(l.precio);
      const precioNormal = l.precio_normal == null ? null : Number(l.precio_normal);
      const descuento = l.descuento == null ? null : Math.round(Number(l.descuento) * 1000) / 10;
      const m = metricasPromo({
        desde,
        hasta,
        anulada,
        hoy,
        ventas: sede?.d.ventas.get(productoId),
        disponible,
        costo,
        precio,
        conImpuesto,
        companyId,
      });
      vendidas += m.vendidasPromo;
      valorDisponible += disponible * costo;
      lineas.push({
        ...m,
        lineaId: Number(l.id),
        promocionId: id,
        promocion: c.nombre,
        companyId,
        codigo: ficha?.codigo || l.codigo,
        descripcion: l.descripcion || "",
        productoId,
        nombre: ficha?.nombre || l.nombre || l.descripcion || l.codigo,
        marca: ficha?.marca || l.marca || SIN_MARCA,
        categoria: ficha?.categoria || l.categoria || "Sin categoría",
        precio,
        precioNormal,
        descuento,
        existencia: ficha?.existencia ?? 0,
        disponible,
        costo,
        valorCosto: r2(disponible * costo),
        color: ficha?.color ?? null,
        diasSinVenta: ficha?.diasSinVenta ?? null,
        avancePlan: ficha?.plan.avancePlan ?? null,
      });
    }
    promociones.push({
      id,
      companyId,
      nombre: c.nombre,
      desde,
      hasta,
      conImpuesto,
      estado: estadoPromo(desde, hasta, anulada, hoy),
      archivo: c.archivo ?? null,
      creadoPor: c.creado_por ?? null,
      creadoEl: dia(c.created_at),
      anuladaPor: c.anulada_por ?? null,
      motivoAnulacion: c.motivo_anulacion ?? null,
      productos,
      sinOdoo,
      vendidas: r2(vendidas),
      valorDisponible: r2(valorDisponible),
    });
  }
  return { hoy, promociones, lineas, avisos: [...new Set(avisos)] };
}

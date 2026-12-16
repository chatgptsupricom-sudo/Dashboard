/**
 * Datos del catálogo de Ventas (PDF y Excel): productos con disponible en el almacén principal de la sede, su
 * precio de la lista principal de la sede y la foto de Odoo lista para el PDF. Solo lee Odoo. Reglas en
 * `catalogoTipos.ts`.
 *
 * Las fotos de Odoo vienen en JPEG, PNG y WebP (dic-2026, Valencia: 871 / 60 / 29) y en cualquier proporción:
 * se pasan todas a JPEG cuadrado sobre blanco con sharp (el Excel no entiende WebP y antes las estiraba a
 * 120×105). Quedan 30 min en memoria.
 */
import { almacenSede, cachear } from "@/lib/compras/datosOdoo";
import { callOdooRPCEstricto } from "@/lib/odoo";
import { listasDeSede, preciosDeLaLista } from "@/lib/tienda-web/clientes/precios";
import { entraAlCatalogo, marcaVisible, nombreCategoria, type OpcionesCatalogo, type ProductoCatalogo } from "./catalogoTipos";

export const NOMBRE_SEDE: Record<number, string> = { 9: "Valencia", 10: "Caracas", 7: "Panamá" };

const ctx = (cid: number) => ({ allowed_company_ids: [cid], lang: "es_VE" });
const m2o = (v: unknown): [number, string] | null => (Array.isArray(v) && v.length >= 2 ? [Number(v[0]), String(v[1])] : null);

/** Todo lo que puede ir al catálogo de la sede (10 min en memoria), sin filtrar por las opciones. */
function productosDeSede(cid: number): Promise<{ productos: ProductoCatalogo[]; moneda: string }> {
  return cachear(`catalogo-ventas|${cid}`, async () => {
    const { stock } = await almacenSede(cid);
    const ids = [...stock].filter(([, s]) => s.fisico - s.reservado > 0).map(([id]) => id);
    const [principal] = await listasDeSede(cid);
    const rma = await productosEnRma(cid);
    const { moneda, precios } = principal ? await preciosDeLaLista(principal.id, cid) : { moneda: "USD", precios: {} as Record<number, number> };

    const filas: any[] = [];
    for (let i = 0; i < ids.length; i += 1000) {
      const parte = await callOdooRPCEstricto<any[]>(
        "product.product",
        "search_read",
        [[["id", "in", ids.slice(i, i + 1000)], ["sale_ok", "=", true], ["type", "=", "product"]]],
        { fields: ["id", "name", "default_code", "categ_id", "product_tmpl_id", "spiff_brand_id", "x_studio_marca"], context: ctx(cid) },
      );
      if (!Array.isArray(parte)) throw new Error("Odoo no respondió los productos");
      filas.push(...parte);
    }

    const productos = filas.map((f): ProductoCatalogo => {
      const s = stock.get(f.id)!;
      const plantilla = m2o(f.product_tmpl_id)?.[0] ?? 0;
      const marca = marcaVisible(m2o(f.spiff_brand_id)?.[1] || m2o(f.x_studio_marca)?.[1] || "");
      return {
        id: f.id,
        plantilla,
        codigo: String(f.default_code || "").trim(),
        nombre: String(f.name || "").replace(/\s+/g, " ").trim(),
        marca: marca.trim(),
        categoria: nombreCategoria(m2o(f.categ_id)?.[1]),
        existencia: s.fisico,
        reservado: s.reservado,
        disponible: Math.max(0, s.fisico - s.reservado),
        precio: precios[plantilla] ?? null,
        enRma: rma.has(f.id),
      };
    });
    return { productos, moneda };
  });
}

/**
 * Productos con alguna unidad en una ubicación de RMA de la sede (interna, «RMA» en el nombre completo; dic-2026
 * solo Valencia tiene, RMA/Existencias). Ventas no quiere en el catálogo un producto que está en RMA, aunque
 * tenga otras unidades buenas en el almacén principal.
 */
async function productosEnRma(cid: number): Promise<Set<number>> {
  const locs = await callOdooRPCEstricto<any[]>(
    "stock.location",
    "search_read",
    [[["company_id", "=", cid], ["usage", "=", "internal"], ["complete_name", "ilike", "rma"]]],
    { fields: ["id"], context: ctx(cid) },
  );
  if (!Array.isArray(locs)) throw new Error("Odoo no respondió las ubicaciones de RMA");
  if (!locs.length) return new Set();
  const grupos = await callOdooRPCEstricto<any[]>(
    "stock.quant",
    "read_group",
    [[["location_id", "child_of", locs.map((l) => l.id)], ["quantity", ">", 0]], ["quantity:sum"], ["product_id"]],
    { lazy: false, context: ctx(cid) },
  );
  if (!Array.isArray(grupos)) throw new Error("Odoo no respondió lo que está en RMA");
  return new Set(grupos.map((g) => m2o(g.product_id)?.[0]).filter((id): id is number => !!id));
}

/** Lo que va en el catálogo con las opciones elegidas. */
export async function productosCatalogo(cid: number, op: OpcionesCatalogo) {
  const { productos, moneda } = await productosDeSede(cid);
  return { productos: productos.filter((p) => entraAlCatalogo(p, op)), moneda };
}

/** Categorías y marcas que tienen algo disponible en la sede (para los filtros de la pantalla). */
export async function filtrosCatalogo(cid: number) {
  const { productos } = await productosDeSede(cid);
  const uno = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));
  const todo: OpcionesCatalogo = { categoria: "", marca: "", ids: [], precios: true, cantidades: false };
  const con = productos.filter((p) => entraAlCatalogo(p, todo));
  return { categorias: uno(con.map((p) => p.categoria)), marcas: uno(con.map((p) => p.marca)) };
}

/* ------------------------------------------------------------------ fotos */

const LADO = 320;
const fotos = new Map<number, { jpeg: Buffer | null; vence: number }>();
const MS_FOTO = 30 * 60 * 1000;

async function aJpeg(base64: string): Promise<Buffer | null> {
  try {
    const sharp = (await import("sharp")).default;
    return await sharp(Buffer.from(base64, "base64"))
      .resize(LADO, LADO, { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 1 } })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer();
  } catch {
    return null;
  }
}

/** La foto de cada producto como JPEG cuadrado de 320 px sobre blanco (null = no tiene foto en Odoo). */
export async function fotosCatalogo(cid: number, ids: number[]): Promise<Map<number, Buffer | null>> {
  const ahora = Date.now();
  const faltan = ids.filter((id) => !((fotos.get(id)?.vence ?? 0) > ahora));
  const lotes: number[][] = [];
  for (let i = 0; i < faltan.length; i += 60) lotes.push(faltan.slice(i, i + 60));
  // De a 3 lotes a la vez: Odoo devuelve cada foto en base64 dentro de la respuesta.
  for (let i = 0; i < lotes.length; i += 3) {
    await Promise.all(
      lotes.slice(i, i + 3).map(async (lote) => {
        const filas = await callOdooRPCEstricto<any[]>("product.product", "read", [lote, ["image_512"]], { context: ctx(cid) });
        if (!Array.isArray(filas)) throw new Error("Odoo no respondió las fotos");
        await Promise.all(
          filas.map(async (f) => fotos.set(f.id, { jpeg: f.image_512 ? await aJpeg(f.image_512) : null, vence: ahora + MS_FOTO })),
        );
      }),
    );
  }
  return new Map(ids.map((id) => [id, fotos.get(id)?.jpeg ?? null]));
}

/* ------------------------------------------------------------------ quién lo manda */

export interface Asesor {
  nombre: string;
  correo: string;
  telefono: string;
}

/** Nombre, correo y teléfono de quien descarga el catálogo (su usuario de Odoo; si no, lo del panel). */
export async function asesorDe(uid: number, nombre: string, correo: string): Promise<Asesor> {
  let telefono = "";
  try {
    const [u] = (await callOdooRPCEstricto<any[]>("res.users", "read", [[uid], ["name", "mobile", "phone"]])) || [];
    telefono = String(u?.mobile || u?.phone || "").trim();
    if (u?.name) nombre = nombre || String(u.name);
  } catch {
    /* sin teléfono */
  }
  return { nombre: nombre.trim(), correo: correo.trim(), telefono };
}

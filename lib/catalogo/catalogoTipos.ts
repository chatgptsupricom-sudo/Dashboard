/**
 * Catálogo de productos para Ventas (PDF para el cliente y Excel): reglas puras, sin Odoo ni servidor, para
 * probarlas con `node scripts/check-catalogo-ventas.cjs`. Los datos los lee `catalogoVentas.ts` y el PDF lo
 * dibuja `catalogoPdf.ts`.
 *
 * Qué entra (pedido de Ventas, ticket 4, dic-2026): lo que se vende (`sale_ok`, almacenable) con unidades
 * **disponibles** en el almacén principal de la sede (existencia − reservado; sin RMA, uso interno, exhibición
 * ni mal estado, que son otros almacenes). Precio = el de la lista principal de la sede (la de la tienda); sin
 * precio, «Precio a consultar».
 */

export interface ProductoCatalogo {
  id: number;
  plantilla: number;
  codigo: string;
  nombre: string;
  marca: string;
  categoria: string;
  /** Existencia del almacén principal (físico). */
  existencia: number;
  reservado: number;
  /** existencia − reservado. */
  disponible: number;
  /** Tiene unidades en una ubicación de RMA de la sede en Odoo (Valencia: RMA/Existencias). */
  enRma?: boolean;
  /** Precio de la lista principal de la sede; null = a consultar. */
  precio: number | null;
}

export interface OpcionesCatalogo {
  /** Nombre de la categoría de Odoo ("" = todas). */
  categoria: string;
  /** Marca ("" = todas). */
  marca: string;
  /** Solo estos productos (selección en la pantalla). */
  ids: number[];
  /** Mostrar precios (por defecto sí). */
  precios: boolean;
  /** Mostrar la cantidad disponible; si no, solo «Disponible» (por defecto no: lo pidió así Ventas). */
  cantidades: boolean;
}

/** Categorías que no van al catálogo. */
export const CATEGORIAS_OCULTAS = ["juguetes"];

/** Primero lo que más vende Ventas; el resto por nombre y «Otros productos» al final. */
export const ORDEN_CATEGORIAS = ["LAPTOP", "IMPRESORA", "MONITORES", "PC CORPORATIVA", "MINI PC", "TABLET"];

export const OTROS = "Otros productos";

/** La categoría como sale en el catálogo: la última parte del nombre de Odoo; la raíz ("All") = Otros productos. */
export function nombreCategoria(categ: string | null | undefined): string {
  const ultima = String(categ || "").split("/").pop()!.trim();
  if (!ultima || /^(all|todos|todas)$/i.test(ultima)) return OTROS;
  return ultima;
}

export const categoriaOculta = (c: string) => CATEGORIAS_OCULTAS.includes(c.trim().toLowerCase());

export function leerOpciones(p: URLSearchParams): OpcionesCatalogo {
  const ids = (p.get("ids") || "")
    .split(",")
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0)
    .slice(0, 5000);
  const cat = (p.get("categoria") || "").trim();
  return {
    categoria: ids.length || !cat || cat === "todas" ? "" : cat.slice(0, 120),
    marca: ids.length ? "" : (p.get("marca") || "").trim().slice(0, 120),
    ids,
    precios: p.get("precios") !== "0",
    cantidades: p.get("cantidades") === "1",
  };
}

/**
 * Lo que está en el almacén principal y se puede vender en Odoo pero no es para el cliente (dic-2026): la
 * «LAPTOP USO INTENO» de Valencia, los switches «- DEMO» de Hikvision en Caracas, una EPSON «… RMA» y las
 * regalías (polos Canon) de Panamá. Se reconoce por el nombre o el código, palabra entera.
 */
const USO_INTERNO = /(^|[^a-z0-9])(uso\s*inte?r?no|uso\s*interno|consumo\s*interno|demo|rma|regal[ií]as?)([^a-z0-9]|$)/i;
export function esDeUsoInterno(p: Pick<ProductoCatalogo, "nombre" | "codigo">): boolean {
  return USO_INTERNO.test(p.nombre) || USO_INTERNO.test(p.codigo.replace(/[-_.]/g, " ")) || /usointe?r?no/i.test(p.codigo);
}

/** La marca como sale al cliente: «No Asignado» de Odoo es que no tiene. */
export function marcaVisible(marca: string | null | undefined): string {
  const m = String(marca || "").trim();
  return /^(no\s*asignad[oa]|sin\s*marca|n\/?a)$/i.test(m) ? "" : m;
}

/**
 * Unidades disponibles mínimas para salir en el catálogo (dic-2026, a pedido de Ventas): con una sola, el
 * cliente la pide y ya no está.
 */
export const MIN_DISPONIBLE = 2;

/** ¿Entra al catálogo? (lo que ya trae el filtro de Odoo: se vende y es almacenable). Fuera también lo que está en RMA. */
export function entraAlCatalogo(p: ProductoCatalogo, op: OpcionesCatalogo): boolean {
  if (!(p.disponible >= MIN_DISPONIBLE)) return false;
  if (p.enRma) return false;
  if (categoriaOculta(p.categoria)) return false;
  if (esDeUsoInterno(p)) return false;
  if (op.ids.length) return op.ids.includes(p.id);
  if (op.categoria && p.categoria.toLowerCase() !== nombreCategoria(op.categoria).toLowerCase()) return false;
  if (op.marca && p.marca.toLowerCase() !== op.marca.toLowerCase()) return false;
  return true;
}

const rangoCategoria = (c: string) => {
  if (c === OTROS) return ORDEN_CATEGORIAS.length + 2;
  const i = ORDEN_CATEGORIAS.indexOf(c.toUpperCase());
  return i === -1 ? ORDEN_CATEGORIAS.length : i;
};

export interface GrupoCatalogo {
  categoria: string;
  productos: ProductoCatalogo[];
}

/** Por categoría (en el orden de Ventas) y, dentro, por marca y nombre. */
export function agruparCatalogo(productos: ProductoCatalogo[]): GrupoCatalogo[] {
  const grupos = new Map<string, ProductoCatalogo[]>();
  for (const p of productos) {
    const lista = grupos.get(p.categoria) ?? [];
    lista.push(p);
    grupos.set(p.categoria, lista);
  }
  const cmp = (a: string, b: string) => a.localeCompare(b, "es", { sensitivity: "base" });
  return [...grupos.entries()]
    .sort(([a], [b]) => rangoCategoria(a) - rangoCategoria(b) || cmp(a, b))
    .map(([categoria, ps]) => ({
      categoria,
      // Sin marca, al final de su categoría.
      productos: ps.sort((a, b) => Number(!a.marca) - Number(!b.marca) || cmp(a.marca, b.marca) || cmp(a.nombre, b.nombre)),
    }));
}

/**
 * Texto para las fuentes estándar del PDF (WinAnsi): las comillas tipográficas, el símbolo de pulgadas, guiones
 * largos y demás se cambian por su equivalente; lo que no tiene, se quita (si no, jsPDF dibuja basura).
 */
export function textoPdf(s: string): string {
  return String(s ?? "")
    .replace(/[‘’′´`]/g, "'")
    .replace(/[“”″„]/g, '"')
    .replace(/[–—−]/g, "-")
    .replace(/…/g, "...")
    .replace(/×/g, "x")
    .replace(/[≤]/g, "<=")
    .replace(/[≥]/g, ">=")
    .replace(/[   ]/g, " ")
    .replace(/[^\x20-\x7e¡-ÿ\n]/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

/** El nombre sin la marca adelante (la marca ya va arriba en la tarjeta): «BROTHER HLL5215DW…» → «HLL5215DW…». */
export function nombreSinMarca(nombre: string, marca: string): string {
  const n = nombre.trim();
  const m = marca.trim();
  if (!m || n.length <= m.length + 3) return n;
  if (n.slice(0, m.length).toLowerCase() === m.toLowerCase() && /[\s\-:,]/.test(n[m.length])) {
    return n.slice(m.length).replace(/^[\s\-:,]+/, "") || n;
  }
  return n;
}

/** «$ 1.234,50» (como se escribe en Venezuela y Panamá). */
export function formatoPrecio(n: number, moneda = "USD"): string {
  const s = n.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return moneda === "USD" ? `$ ${s}` : `${s} ${moneda}`;
}

/** Lo que dice la pastilla de existencia de cada producto. */
export function textoDisponible(disponible: number, cantidades: boolean): string {
  if (!cantidades) return "Disponible";
  const n = Math.floor(disponible);
  return n === 1 ? "1 disponible" : `${n.toLocaleString("es-VE")} disponibles`;
}

/** Nota de precios del pie de cada página. */
export function notaPrecios(sede: number, fecha: string): string {
  const impuesto = sede === 7 ? "ITBMS" : "IVA";
  return `Precios en dólares (USD), no incluyen ${impuesto}. Sujetos a cambio sin previo aviso y a disponibilidad. Válidos al ${fecha}.`;
}

/** catalogo-supricom-valencia-impresora-2026-12-16.pdf */
export function nombreArchivo(sede: string, op: OpcionesCatalogo, fechaIso: string, ext: "pdf" | "xlsx"): string {
  const limpiar = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
  const partes = ["catalogo-supricom", limpiar(sede)];
  if (op.ids.length) partes.push("seleccion");
  else {
    if (op.categoria) partes.push(limpiar(nombreCategoria(op.categoria)));
    if (op.marca) partes.push(limpiar(op.marca));
  }
  partes.push(fechaIso);
  return `${partes.filter(Boolean).join("-")}.${ext}`;
}

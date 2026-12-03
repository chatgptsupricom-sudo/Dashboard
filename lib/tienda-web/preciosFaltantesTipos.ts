import { esRolBI, ROL_BI } from "@/lib/auth/inteligenciaNegocio";

/** Igual que `PRECIO_SIMBOLICO` de clientes/tipos.ts (aquí sin importarlo: este archivo lo usa el middleware). */
const PRECIO_SIMBOLICO = 0.01;

/**
 * Precios faltantes de la tienda web (/precios-tienda): los productos publicados en la tienda de una sede que no
 * tienen precio en la lista de precios de esa sede, para que alguien los cargue en Odoo. Un cliente con sesión ve
 * el precio de su lista (lib/tienda-web/clientes/precios.ts); sin precio, el producto solo se cotiza.
 *
 * Sin dependencias de servidor: lo importan el middleware, el sidebar, la API y la pantalla.
 *
 * Quién entra (dic-2026):
 * - SuperAdmin, Compras e Inteligencia de Negocio (y Marketing y Electrodomésticos, que cuenta como BI): eligen
 *   sede y ven el costo.
 * - Gerencia de Ventas: su sede (`cids`), sin costo.
 */
export const ROL_COMPRAS = "compras";
export const ROL_GERENCIA_VENTAS = "gerencia de ventas";
export const ROLES_PRECIOS_FALTANTES = [ROL_COMPRAS, ROL_GERENCIA_VENTAS, ROL_BI];

const normalizar = (v: unknown) => String(v ?? "").toLowerCase().trim();

export function puedeVerPreciosFaltantes(rol: unknown): boolean {
  const r = normalizar(rol);
  return r === "superadmin" || r === ROL_COMPRAS || r === ROL_GERENCIA_VENTAS || esRolBI(r);
}

/** Elige la sede y ve el costo: todos menos Gerencia de Ventas. */
export function eligeSedePrecios(rol: unknown): boolean {
  const r = normalizar(rol);
  return r === "superadmin" || r === ROL_COMPRAS || esRolBI(r);
}

/* ------------------------------------------------------------------ Por qué no tiene precio */
/**
 * - `en_cero`: tiene su renglón en la lista, pero con precio 0 (o no es de precio fijo). Es casi todo (dic-2026:
 *   1.258 de los 1.393 de Valencia).
 * - `sin_renglon`: el producto no está en la lista.
 * - `vencido`: tiene precio, pero fuera de las fechas del renglón (todavía no empieza o ya terminó).
 * - `por_cantidad`: tiene precio solo desde una cantidad mínima mayor que 1.
 * - `simbolico`: su precio es de 0,01 o menos (de relleno): la tienda no lo muestra.
 */
export type MotivoSinPrecio = "en_cero" | "simbolico" | "sin_renglon" | "vencido" | "por_cantidad";
export const NOMBRE_MOTIVO: Record<MotivoSinPrecio, string> = {
  en_cero: "Precio en 0",
  simbolico: "Precio de 0,01",
  sin_renglon: "No está en la lista",
  vencido: "Precio vencido",
  por_cantidad: "Solo por cantidad",
};

/** Renglón de `product.pricelist.item` como se lee de Odoo (todos, no solo los de precio fijo). */
export interface RenglonLista {
  applied_on: string;
  compute_price: string;
  product_tmpl_id: [number, string] | false;
  product_id: [number, string] | false;
  fixed_price: number;
  min_quantity: number;
  date_start: string | false;
  date_end: string | false;
}

/**
 * Por qué un producto (plantilla) no tiene precio en la lista, mirando sus renglones (los de la plantilla y los de
 * sus variantes). Mismas reglas que `preciosDeLista` de clientes/tipos.ts: precio fijo > 0,01, cantidad mínima ≤ 1 y
 * dentro de sus fechas. null = sí tiene precio.
 */
export function motivoSinPrecio(renglones: RenglonLista[], hoy: string): MotivoSinPrecio | null {
  if (!renglones.length) return "sin_renglon";
  const fijos = renglones.filter((r) => r.compute_price === "fixed" && Number(r.fixed_price) > 0);
  if (!fijos.length) return "en_cero";
  const conPrecio = fijos.filter((r) => Number(r.fixed_price) > PRECIO_SIMBOLICO);
  if (!conPrecio.length) return "simbolico";
  const enFecha = conPrecio.filter(
    (r) => !(r.date_start && String(r.date_start).slice(0, 10) > hoy) && !(r.date_end && String(r.date_end).slice(0, 10) < hoy),
  );
  if (!enFecha.length) return "vencido";
  if (enFecha.every((r) => Number(r.min_quantity) > 1)) return "por_cantidad";
  return null;
}

/* ------------------------------------------------------------------ Lo que devuelve la API */
export interface ListaSede {
  id: number;
  nombre: string;
  moneda: string;
  /** Renglones de la lista. La principal es la de más renglones (la que tienen casi todos los clientes). */
  renglones: number;
}

export interface ProductoSinPrecio {
  /** product.template. */
  id: number;
  codigo: string;
  nombre: string;
  marca: string;
  categoria: string;
  motivo: MotivoSinPrecio;
  /** No se ve en la tienda: no tiene existencia ni precio en la lista principal de la sede (`visiblesEnTienda`). */
  oculto: boolean;
  /** Unidades disponibles (físico − reservado) en el almacén principal de la sede. */
  disponible: number;
  /** Unidades vendidas en la sede en los últimos 90 días (Odoo, y Smartbit antes del corte). */
  vendidas90: number;
  /** Última venta en la sede (AAAA-MM-DD) o null. */
  ultimaVenta: string | null;
  /** Costo unitario en la sede; null = no se muestra (Gerencia de Ventas) o no hay. */
  costo: number | null;
  /** Precio de la ficha de Odoo (`list_price`), de referencia. */
  precioFicha: number;
  /** Precio del mismo producto en la lista principal de las otras sedes (por id de sede), de referencia. */
  otrasSedes: Record<string, number | null>;
}

export interface ResumenPrecios {
  /** Todo lo publicado, se vea o no en la tienda. */
  publicados: number;
  /** Publicados que no se ven en la tienda por no tener existencia ni precio. */
  ocultos: number;
  /** Sin precio y se ven en la tienda: lo que el cliente ve sin precio. */
  sinPrecioVisibles: number;
  conPrecio: number;
  sinPrecio: number;
  /** Sin precio y con existencia: lo primero que conviene cargar. */
  sinPrecioConExistencia: number;
  /** Sin precio y vendidos en 90 días. */
  sinPrecioVendidos: number;
  porMotivo: Record<MotivoSinPrecio, number>;
}

export function resumirPrecios(publicados: number, productos: ProductoSinPrecio[]): ResumenPrecios {
  const porMotivo: Record<MotivoSinPrecio, number> = { en_cero: 0, simbolico: 0, sin_renglon: 0, vencido: 0, por_cantidad: 0 };
  for (const p of productos) porMotivo[p.motivo]++;
  const ocultos = productos.filter((p) => p.oculto).length;
  return {
    publicados,
    ocultos,
    sinPrecioVisibles: productos.length - ocultos,
    conPrecio: publicados - productos.length,
    sinPrecio: productos.length,
    sinPrecioConExistencia: productos.filter((p) => p.disponible > 0).length,
    sinPrecioVendidos: productos.filter((p) => p.vendidas90 > 0).length,
    porMotivo,
  };
}

/** Orden de la lista: lo que se puede vender ya primero (con existencia), después lo que más se vende. */
export function ordenarSinPrecio(a: ProductoSinPrecio, b: ProductoSinPrecio): number {
  return Number(b.disponible > 0) - Number(a.disponible > 0) || b.vendidas90 - a.vendidas90 || b.disponible - a.disponible || a.codigo.localeCompare(b.codigo);
}

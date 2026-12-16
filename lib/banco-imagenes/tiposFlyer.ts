/**
 * Banco de Flyers en los dos países (dic-2026): tipos de flyer y de solicitud,
 * país de cada sede y la validación de un flyer promocional. Puro (lo usan el
 * servidor y las pantallas; chequeo `node scripts/check-banco-flyers.cjs`).
 */

/** Qué se pide: productos, una categoría o una marca completas, un flyer de marca o un producto que no está en Odoo. */
export type TipoSolicitud = "productos" | "categoria" | "marca" | "flyer_marca" | "producto_nuevo";
export const TIPOS_SOLICITUD: TipoSolicitud[] = ["productos", "categoria", "marca", "flyer_marca", "producto_nuevo"];

/** Genérico = el flyer del producto; promocional = con precio de oferta y vigencia. */
export type TipoFlyer = "generico" | "promocional";
/** En el banco, además, el flyer de marca (una pieza para varios productos o una marca). */
export type TipoFlyerBanco = TipoFlyer | "marca";
export type Pais = "VE" | "PA";
/** Un flyer del banco puede servir en los dos países (los de marca sin precio, y los de antes de esto). */
export type PaisBanco = Pais | "AMBOS";

export const ETIQUETA_TIPO_SOLICITUD: Record<TipoSolicitud, string> = {
  productos: "Productos",
  categoria: "Categoría",
  marca: "Marca",
  flyer_marca: "Flyer de marca",
  producto_nuevo: "Producto nuevo",
};

export const ETIQUETA_TIPO_FLYER: Record<TipoFlyerBanco, string> = {
  generico: "Genérico",
  promocional: "Promocional",
  marca: "De marca",
};

/** Etapas como las ve la gente (en la tabla siguen pendiente/en_desarrollo/completada). */
export const ETIQUETA_ESTADO: Record<string, string> = {
  pendiente: "Por aprobar",
  en_desarrollo: "En diseño",
  completada: "Publicada",
  rechazada: "Rechazada",
  cancelada: "Cancelada",
};

/** País de una sede: Panamá es 7, Valencia y Caracas Venezuela. */
export function paisDeCids(cids: unknown): Pais {
  return Number(cids) === 7 ? "PA" : "VE";
}

export const esPais = (v: unknown): v is Pais => v === "VE" || v === "PA";
export const esPaisBanco = (v: unknown): v is PaisBanco => esPais(v) || v === "AMBOS";

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export type DatosPromo = {
  precio: string;
  desde: string | null;
  hasta: string | null;
  condiciones: string;
};

/**
 * Un pedido promocional necesita precio de oferta y hasta cuándo vale; «desde»
 * es opcional (vacío = desde que se publique). Devuelve el error o null.
 */
export function errorPromo(p: DatosPromo | null | undefined): string | null {
  if (!p) return "Faltan los datos de la promoción";
  if (!p.precio.trim()) return "Indica el precio de oferta";
  if (!p.hasta || !FECHA.test(p.hasta)) return "Indica hasta cuándo vale la promoción";
  if (p.desde && !FECHA.test(p.desde)) return "La fecha de inicio no es válida";
  if (p.desde && p.desde > p.hasta) return "La promoción termina antes de empezar";
  return null;
}

/** Un flyer promocional ya vencido no sale en el banco (queda en el historial). */
export function promoVencida(vigenteHasta: string | null | undefined, hoy: string): boolean {
  return !!vigenteHasta && vigenteHasta < hoy;
}

/** Lo que ve un vendedor de un país: los de su país y los de los dos. */
export function visibleEnPais(paisFlyer: string | null | undefined, pais: Pais): boolean {
  return !paisFlyer || paisFlyer === "AMBOS" || paisFlyer === pais;
}

/**
 * Orden de lo que diseña Diseño: manda la existencia, pero el precio de venta
 * también pesa (2 unidades caras no caen al fondo; 100 de casi nada no suben
 * arriba). Raíces 0,6 / 0,4 de (1 + x): la existencia pesa más que el precio.
 */
export function pesoFlyer(existencia: number, precio: number): number {
  return Math.pow(1 + Math.max(0, existencia || 0), 0.6) * Math.pow(1 + Math.max(0, precio || 0), 0.4);
}

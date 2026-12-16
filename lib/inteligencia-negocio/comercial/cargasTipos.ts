/**
 * Historial de lo que se carga en el tablero de Inteligencia Comercial (sin
 * base ni servidor: lo usa también scripts/check-inteligencia-comercial.cjs).
 */

/** Next corta los cuerpos de más de 12 MB (proxyClientMaxBodySize); el tablero manda sin el original lo que pese más que esto. */
export const MAX_ARCHIVO = 10 * 1024 * 1024;
export const MAX_RENGLONES = 60_000;

/**
 * - carga: la lista de un competidor para un corte.
 * - maestra: un Excel con varios mayoristas y fechas (el tablero la usa solo mientras quien la subió lo tenga abierto).
 * - eliminacion: datos de mercado que alguien quitó; los renglones son lo que había.
 */
export const TIPOS_CARGA = ["carga", "maestra", "eliminacion"] as const;
export type TipoCarga = (typeof TIPOS_CARGA)[number];

/** [código, marca, descripción, precio sin IVA, inventario, competidor, corte] */
export type Renglon = [string, string, string, number, number | string | null, string, string];

export interface DatosCarga {
  tipo: TipoCarga;
  competidor: string;
  corte: string | null;
  archivo: string;
  iva: boolean;
  reemplaza: boolean;
  renglones: Renglon[];
}

export interface Carga extends Omit<DatosCarga, "renglones"> {
  id: number;
  productos: number;
  /** Tamaño del archivo original; 0 = no se guardó. */
  bytes: number;
  creado_por: string | null;
  created_at: string;
}

const texto = (v: unknown, max: number) => String(v ?? "").replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);
const fecha = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)) ? v : null);

function renglon(r: unknown): Renglon | null {
  if (!Array.isArray(r)) return null;
  const precio = Number(r[3]);
  if (!Number.isFinite(precio) || precio < 0) return null;
  const inv = r[4] == null || r[4] === "" ? null : typeof r[4] === "number" && Number.isFinite(r[4]) ? r[4] : texto(r[4], 40);
  return [texto(r[0], 120), texto(r[1], 80), texto(r[2], 300), precio, inv, texto(r[5], 80), fecha(r[6]) ?? ""];
}

/** Lo que manda el tablero, revisado. Devuelve el motivo si no sirve. */
export function validarCarga(b: any): DatosCarga | string {
  if (!b || typeof b !== "object" || Array.isArray(b)) return "Faltan los datos de la carga.";
  if (!TIPOS_CARGA.includes(b.tipo)) return "Tipo de carga inválido.";
  const corte = fecha(b.corte);
  if (b.tipo !== "maestra" && !corte) return "Falta la fecha del corte.";
  const competidor = texto(b.competidor, 80);
  if (b.tipo === "carga" && !competidor) return "Falta el competidor.";
  if (!Array.isArray(b.renglones)) return "Faltan los productos de la carga.";
  if (b.renglones.length > MAX_RENGLONES) return `La lista pasa de ${MAX_RENGLONES} productos.`;
  return {
    tipo: b.tipo,
    competidor,
    corte,
    archivo: texto(b.archivo, 255),
    iva: b.iva === true,
    reemplaza: b.reemplaza === true,
    renglones: b.renglones.map(renglon).filter((r: Renglon | null): r is Renglon => r !== null),
  };
}

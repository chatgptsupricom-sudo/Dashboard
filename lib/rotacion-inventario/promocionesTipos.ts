import { HORIZONTE_DIAS, diasEntre, sumarDias, vendidasEntre, type Color, type VentasDia } from "@/lib/rotacion-inventario/tipos";

/**
 * Rotación de productos en promoción (segundo módulo de la Rotación de
 * inventario, dic-2026). Lo puro: lo usan el servidor
 * (lib/rotacion-inventario/promociones.ts), la pantalla y
 * `scripts/check-rotacion-inventario.cjs`.
 *
 * Una promoción se carga desde un Excel/CSV o un PDF/foto con el SKU de cada
 * producto (y, si lo trae, su precio promocional). Odoo no tiene promociones
 * (ni programas de descuento, ni listas con vigencia, ni etiquetas): la lista
 * vive en el panel. Cada producto se cruza con Odoo por `default_code`.
 *
 * Reglas:
 * - Vigencia: desde → hasta (sin «hasta», 90 días desde que arranca).
 * - Vendidas en la promo = ventas netas de la sede entre «desde» y hoy (o
 *   «hasta» si ya terminó). Ritmo = vendidas ÷ días transcurridos.
 * - Ritmo antes = lo vendido en los 30 días previos a «desde» ÷ 30;
 *   variación = ritmo en promo contra ese.
 * - Semáforo de la promo: verde = al ritmo de la promo se agota antes de que
 *   termine (o ya se agotó); amarillo = vende, pero le van a sobrar unidades;
 *   rojo = no ha vendido nada desde que arrancó (pasados 3 días). Por iniciar
 *   = todavía no empieza.
 */

export const DIAS_ANTES = 30;
/** Los primeros días sin ventas todavía no son rojo. */
export const DIAS_GRACIA = 3;
export const MAX_RENGLONES_PROMO = 1500;
/** IVA (Venezuela) e ITBMS (Panamá), para sacar el precio sin impuesto si el archivo lo trae con impuesto. */
export const IMPUESTO_SEDE: Record<number, number> = { 9: 0.16, 10: 0.16, 7: 0.07 };

export type EstadoPromo = "programada" | "vigente" | "terminada" | "anulada";

export const ESTADOS_PROMO: Record<EstadoPromo, { label: string; color: string }> = {
  programada: { label: "Por iniciar", color: "bg-slate-100 text-slate-700" },
  vigente: { label: "Vigente", color: "bg-blue-100 text-blue-800" },
  terminada: { label: "Terminada", color: "bg-violet-100 text-violet-800" },
  anulada: { label: "Anulada", color: "bg-red-100 text-red-700" },
};

/** Semáforo de la promo: verde/amarillo/rojo como el del inventario, más «por iniciar». */
export type ColorPromo = Color | "por_iniciar";
export const COLORES_PROMO: ColorPromo[] = ["verde", "amarillo", "rojo", "por_iniciar"];
export const COLOR_PROMO: Record<ColorPromo, { label: string; detalle: string; hex: string; fondo: string; texto: string }> = {
  verde: {
    label: "Se agota en la promo",
    detalle: "al ritmo de la promo se vende todo antes de que termine",
    hex: "#16a34a",
    fondo: "bg-emerald-50 border-emerald-200",
    texto: "text-emerald-700",
  },
  amarillo: {
    label: "Vende lento",
    detalle: "vende, pero al terminar le van a sobrar unidades",
    hex: "#f59e0b",
    fondo: "bg-amber-50 border-amber-200",
    texto: "text-amber-700",
  },
  rojo: {
    label: "Sin ventas",
    detalle: `no ha vendido nada en la promo (después de ${DIAS_GRACIA} días)`,
    hex: "#dc2626",
    fondo: "bg-red-50 border-red-200",
    texto: "text-red-700",
  },
  por_iniciar: {
    label: "Por iniciar",
    detalle: "la promoción todavía no empieza",
    hex: "#94a3b8",
    fondo: "bg-slate-50 border-slate-200",
    texto: "text-slate-600",
  },
};

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Último día que cuenta: «hasta» o, sin él, 90 días desde el inicio. */
export const finPromo = (desde: string, hasta: string | null) => hasta || sumarDias(desde, HORIZONTE_DIAS - 1);

export function estadoPromo(desde: string, hasta: string | null, anulada: boolean, hoy: string): EstadoPromo {
  if (anulada) return "anulada";
  if (hoy < desde) return "programada";
  if (hoy > finPromo(desde, hasta)) return "terminada";
  return "vigente";
}

/** SKU para comparar: sin mayúsculas, espacios, guiones, puntos ni barras. */
export const normalizarSku = (s: unknown) =>
  String(s ?? "")
    .toUpperCase()
    .replace(/[\s\-_./\\]+/g, "")
    .trim();

/** "$1.234,56", "1,234.56", "Bs 12" → número; null si no hay. */
export function aNumero(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v ?? "").replace(/[^\d.,-]/g, "");
  if (!s || !/\d/.test(s)) return null;
  const coma = s.lastIndexOf(",");
  const punto = s.lastIndexOf(".");
  if (coma > -1 && punto > -1) {
    // El último separador es el decimal.
    s = coma > punto ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (coma > -1) {
    // "1,234" o "1,234,567" = miles; "12,50" = decimal.
    s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if ((s.match(/\./g) || []).length > 1) {
    s = s.replace(/\./g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------------------
// Lectura de la tabla del archivo (Excel/CSV)
// ---------------------------------------------------------------------------

export interface RenglonArchivo {
  codigo: string;
  descripcion: string;
  /** Precio promocional del archivo; null si no trae. */
  precio: number | null;
}

const RE_SKU = /^(sku|c[oó]d(igo|\.)?(\s+(de\s+)?(producto|art[ií]culo|item))?|cod|ref(\.|erencia)?|part\s*(number|no\.?|#)|n[uú]mero\s+de\s+parte|p\/?n|modelo|model|item(\s+code)?)$/i;
const RE_DESC = /(descrip|producto|nombre|art[ií]culo|detalle|description|product)/i;
const RE_PRECIO_PROMO = /(promo|oferta|especial|liquid|remate|offer)/i;
const RE_PRECIO = /(precio|price|pvp|p\.?\s*v\.?\s*p|usd|\$)/i;

const celda = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();

/** Prioridad de la columna de SKU: SKU > código > part number > modelo > item. */
function puntajeSku(titulo: string): number {
  const t = titulo.toLowerCase();
  if (!RE_SKU.test(titulo)) return 0;
  if (t.startsWith("sku")) return 5;
  if (t.startsWith("c")) return 4;
  if (t.startsWith("part") || t.includes("parte") || t.startsWith("p")) return 3;
  if (t.startsWith("model")) return 2;
  return 1;
}

/**
 * Busca el encabezado en las primeras filas de la hoja y saca los renglones.
 * null = no encontró una columna de SKU (la pantalla le pasa la hoja a la IA).
 */
export function renglonesDeHoja(filas: unknown[][]): RenglonArchivo[] | null {
  for (let i = 0; i < Math.min(filas.length, 40); i++) {
    const titulos = (filas[i] || []).map(celda);
    let colSku = -1;
    let mejor = 0;
    titulos.forEach((t, j) => {
      const p = puntajeSku(t);
      if (p > mejor) {
        mejor = p;
        colSku = j;
      }
    });
    if (colSku < 0) continue;
    const colDesc = titulos.findIndex((t, j) => j !== colSku && RE_DESC.test(t) && !RE_PRECIO.test(t));
    const precios = titulos
      .map((t, j) => ({ t, j }))
      .filter(({ t, j }) => j !== colSku && j !== colDesc && (RE_PRECIO.test(t) || RE_PRECIO_PROMO.test(t)) && !/%/.test(t));
    const colPrecio = (precios.find((p) => RE_PRECIO_PROMO.test(p.t)) ?? precios[precios.length - 1])?.j ?? -1;
    const renglones: RenglonArchivo[] = [];
    for (const fila of filas.slice(i + 1)) {
      const codigo = celda(fila?.[colSku]);
      if (!codigo || codigo.length > 80 || /^total/i.test(codigo)) continue;
      const precio = colPrecio >= 0 ? aNumero(fila?.[colPrecio]) : null;
      renglones.push({
        codigo,
        descripcion: colDesc >= 0 ? celda(fila?.[colDesc]).slice(0, 300) : "",
        precio: precio !== null && precio > 0 ? r2(precio) : null,
      });
    }
    return renglones;
  }
  return null;
}

/** Un renglón por SKU (el mismo repetido se queda con el precio más bajo). */
export function unirRenglones(renglones: RenglonArchivo[]): RenglonArchivo[] {
  const porSku = new Map<string, RenglonArchivo>();
  for (const r of renglones) {
    const k = normalizarSku(r.codigo);
    if (!k) continue;
    const previo = porSku.get(k);
    if (!previo) porSku.set(k, { ...r, codigo: r.codigo.trim() });
    else {
      if (!previo.descripcion && r.descripcion) previo.descripcion = r.descripcion;
      if (r.precio !== null && (previo.precio === null || r.precio < previo.precio)) previo.precio = r.precio;
    }
  }
  return [...porSku.values()].slice(0, MAX_RENGLONES_PROMO);
}

// ---------------------------------------------------------------------------
// Métricas de cada producto en la promo
// ---------------------------------------------------------------------------

export interface MetricasPromo {
  estado: EstadoPromo;
  colorPromo: ColorPromo;
  fin: string;
  diasTotales: number;
  diasTranscurridos: number;
  diasRestantes: number;
  vendidasPromo: number;
  /** Unidades por día en la promo. */
  ritmoPromo: number;
  /** Unidades por día en los 30 días antes. */
  ritmoAntes: number;
  /** ritmoPromo contra ritmoAntes, en %; null si antes no vendía. */
  variacion: number | null;
  /** vendidas ÷ (vendidas + disponible hoy), en %. */
  avanceVenta: number | null;
  /** Lo que se vendería en lo que queda de promo al ritmo de la promo. */
  proyeccion: number;
  /** Unidades que quedarían al terminar. */
  sobrante: number;
  /** Disponible ÷ ritmo de la promo. */
  diasParaAgotar: number | null;
  /** Precio promo sin impuesto. */
  precioSinImpuesto: number | null;
  /** (precio sin impuesto − costo) ÷ precio sin impuesto, en %. */
  margenPromo: number | null;
}

export function metricasPromo(p: {
  desde: string;
  hasta: string | null;
  anulada: boolean;
  hoy: string;
  ventas: VentasDia | undefined;
  disponible: number;
  costo: number;
  precio: number | null;
  conImpuesto: boolean;
  companyId: number;
}): MetricasPromo {
  const estado = estadoPromo(p.desde, p.hasta, p.anulada, p.hoy);
  const fin = finPromo(p.desde, p.hasta);
  const diasTotales = Math.max(1, diasEntre(p.desde, fin) + 1);
  const hastaHoy = p.hoy < fin ? p.hoy : fin;
  const diasTranscurridos = p.hoy < p.desde ? 0 : Math.max(1, diasEntre(p.desde, hastaHoy) + 1);
  const diasRestantes = p.hoy > fin ? 0 : p.hoy < p.desde ? diasTotales : diasEntre(p.hoy, fin) + 1;
  const vendidasPromo = diasTranscurridos ? vendidasEntre(p.ventas, p.desde, hastaHoy) : 0;
  const ritmoPromo = diasTranscurridos ? vendidasPromo / diasTranscurridos : 0;
  const ritmoAntes = vendidasEntre(p.ventas, sumarDias(p.desde, -DIAS_ANTES), sumarDias(p.desde, -1)) / DIAS_ANTES;
  const disponible = Math.max(0, p.disponible);
  const proyeccion = ritmoPromo * diasRestantes;
  const sobrante = Math.max(0, disponible - proyeccion);
  let colorPromo: ColorPromo;
  if (estado === "programada") colorPromo = "por_iniciar";
  else if (disponible <= 0 && vendidasPromo > 0) colorPromo = "verde";
  else if (vendidasPromo <= 0) colorPromo = diasTranscurridos >= DIAS_GRACIA || estado !== "vigente" ? "rojo" : "amarillo";
  else colorPromo = sobrante <= 0 ? "verde" : "amarillo";
  const impuesto = p.conImpuesto ? IMPUESTO_SEDE[p.companyId] ?? 0 : 0;
  const precioSinImpuesto = p.precio && p.precio > 0 ? r2(p.precio / (1 + impuesto)) : null;
  return {
    estado,
    colorPromo,
    fin,
    diasTotales,
    diasTranscurridos,
    diasRestantes,
    vendidasPromo,
    ritmoPromo: r2(ritmoPromo),
    ritmoAntes: r2(ritmoAntes),
    variacion: ritmoAntes > 0 ? r1((ritmoPromo / ritmoAntes - 1) * 100) : null,
    avanceVenta: vendidasPromo + disponible > 0 ? r1((vendidasPromo / (vendidasPromo + disponible)) * 100) : null,
    proyeccion: r1(proyeccion),
    sobrante: r1(sobrante),
    diasParaAgotar: ritmoPromo > 0 ? r1(disponible / ritmoPromo) : null,
    precioSinImpuesto,
    margenPromo: precioSinImpuesto && p.costo > 0 ? r1(((precioSinImpuesto - p.costo) / precioSinImpuesto) * 100) : null,
  };
}

// ---------------------------------------------------------------------------
// Respuesta de la API
// ---------------------------------------------------------------------------

export interface LineaPromo extends MetricasPromo {
  lineaId: number;
  promocionId: number;
  promocion: string;
  companyId: number;
  codigo: string;
  descripcion: string;
  productoId: number | null;
  nombre: string;
  marca: string;
  categoria: string;
  precio: number | null;
  existencia: number;
  disponible: number;
  costo: number;
  valorCosto: number;
  /** Semáforo del inventario (días sin venta); null = sin unidades disponibles. */
  color: Color | null;
  diasSinVenta: number | null;
  /** Avance del plan de 90 días del inventario. */
  avancePlan: number | null;
}

export interface Promocion {
  id: number;
  companyId: number;
  nombre: string;
  desde: string;
  hasta: string | null;
  conImpuesto: boolean;
  estado: EstadoPromo;
  archivo: string | null;
  creadoPor: string | null;
  creadoEl: string | null;
  anuladaPor: string | null;
  motivoAnulacion: string | null;
  productos: number;
  /** SKU del archivo que no están en Odoo. */
  sinOdoo: { codigo: string; descripcion: string }[];
  vendidas: number;
  valorDisponible: number;
}

export interface RespuestaPromociones {
  hoy: string;
  sedes: number[];
  promociones: Promocion[];
  lineas: LineaPromo[];
  puedeEditar: boolean;
  eligeSede: boolean;
  sedesPermitidas: number[];
  avisos: string[];
}

export interface CeldaPromo {
  referencias: number;
  unidades: number;
  valor: number;
}

/** Unidades disponibles y valor a costo por color de la promo. */
export function resumirPromo(lineas: Pick<LineaPromo, "colorPromo" | "disponible" | "valorCosto">[]): Record<ColorPromo, CeldaPromo> {
  const r = Object.fromEntries(COLORES_PROMO.map((c) => [c, { referencias: 0, unidades: 0, valor: 0 }])) as Record<ColorPromo, CeldaPromo>;
  for (const l of lineas) {
    const c = r[l.colorPromo];
    c.referencias++;
    c.unidades += l.disponible;
    c.valor += l.valorCosto;
  }
  for (const c of Object.values(r)) {
    c.unidades = r2(c.unidades);
    c.valor = r2(c.valor);
  }
  return r;
}

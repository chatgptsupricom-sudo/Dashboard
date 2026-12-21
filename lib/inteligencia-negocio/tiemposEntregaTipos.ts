/**
 * Tiempos de entrega de los proveedores (pestaña de Por llegar, solo rol
 * Inteligencia de Negocio). Reglas puras: no lee Odoo ni la MySQL, así se
 * prueban con `node scripts/check-tiempos-entrega.cjs`.
 *
 * Cada entrega es un documento con su fecha de inicio y su llegada:
 * - `odoo`: orden de compra de Panamá. Inicio = confirmación de la orden
 *   (`date_approve`, si no `date_order`), llegada = primera recepción hecha
 *   (`effective_date`), prevista = `date_planned`. En Valencia y Caracas la
 *   orden se carga en Odoo cuando la mercancía ya llegó (sale en 0 días), por
 *   eso esas sedes no se miden con Odoo.
 * - `packing`: packing list del panel. Inicio = el día que Compras lo cargó,
 *   llegada = el día que Almacén registró la llegada, prevista = la fecha
 *   estimada que puso Compras. No mide desde el pedido al proveedor: mide
 *   desde que se cargó el embarque hasta que llegó.
 *
 * Días = días de calendario entre los dos días (0 = el mismo día). Atraso =
 * llegada − prevista: positivo = llegó tarde, 0 o negativo = a tiempo.
 * Entran también las empresas del grupo (Supricom USA, Supricom LLC…), a pedido.
 */

export type FuenteEntrega = "odoo" | "packing";

export interface Entrega {
  fuente: FuenteEntrega;
  sede: number;
  documento: string;
  /** Id de la orden de compra en Odoo (solo `odoo`). */
  odooId: number | null;
  proveedor: string;
  inicio: string;
  prevista: string | null;
  /** null = todavía no llega. */
  llegada: string | null;
  dias: number | null;
  atraso: number | null;
  /** Días que lleva en camino hasta hoy (solo sin llegada). */
  enCaminoDias: number | null;
  /** Solo `odoo`: la orden ya se recibió completa. */
  completa: boolean | null;
}

export interface ResumenProveedor {
  clave: string;
  fuente: FuenteEntrega;
  proveedor: string;
  sedes: number[];
  /** Entregas que ya llegaron (las que cuentan para los días). */
  entregas: number;
  enCamino: number;
  mediana: number | null;
  promedio: number | null;
  minimo: number | null;
  maximo: number | null;
  /** Entregas con fecha prevista (las que cuentan para "a tiempo"). */
  conPrevista: number;
  aTiempo: number;
  pctATiempo: number | null;
  /** Promedio de días de atraso de las que llegaron tarde. */
  atrasoPromedio: number | null;
  ultimaLlegada: string | null;
}

const DIA = /^\d{4}-\d{2}-\d{2}$/;

/** Días de calendario de `desde` a `hasta` (YYYY-MM-DD). */
export function diasEntre(desde: string, hasta: string): number {
  return Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000);
}

const dia = (v: unknown): string | null => {
  const s = String(v ?? "").slice(0, 10);
  return DIA.test(s) ? s : null;
};

/** Mismo proveedor aunque cambien mayúsculas, espacios o puntos. */
export const claveProveedor = (nombre: string) =>
  nombre
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[.,]/g, "")
    .replace(/\s+/g, " ")
    .trim();

export function armarEntrega(
  e: {
    fuente: FuenteEntrega;
    sede: number;
    documento: string;
    odooId?: number | null;
    proveedor: string;
    inicio: string;
    prevista?: string | null;
    llegada?: string | null;
    completa?: boolean | null;
  },
  hoy: string,
): Entrega | null {
  const inicio = dia(e.inicio);
  if (!inicio) return null;
  const prevista = dia(e.prevista);
  let llegada = dia(e.llegada);
  // Una llegada anterior al inicio es un dato mal cargado (o el packing list
  // se cargó después de que llegó): cuenta como el mismo día.
  if (llegada && llegada < inicio) llegada = inicio;
  const proveedor = String(e.proveedor || "").trim() || "Sin proveedor";
  return {
    fuente: e.fuente,
    sede: e.sede,
    documento: e.documento,
    odooId: e.odooId ?? null,
    proveedor,
    inicio,
    prevista,
    llegada,
    dias: llegada ? diasEntre(inicio, llegada) : null,
    atraso: llegada && prevista ? diasEntre(prevista, llegada) : null,
    enCaminoDias: llegada ? null : Math.max(0, diasEntre(inicio, hoy)),
    completa: e.completa ?? null,
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function mediana(valores: number[]): number | null {
  if (!valores.length) return null;
  const v = [...valores].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : r1((v[m - 1] + v[m]) / 2);
}

/** Un renglón por proveedor y fuente (Odoo y packing list miden cosas distintas). */
export function porProveedor(entregas: Entrega[]): ResumenProveedor[] {
  const grupos = new Map<string, Entrega[]>();
  for (const e of entregas) {
    const clave = `${e.fuente}|${claveProveedor(e.proveedor)}`;
    const lista = grupos.get(clave) ?? [];
    lista.push(e);
    grupos.set(clave, lista);
  }
  const out: ResumenProveedor[] = [];
  for (const [clave, lista] of grupos) {
    const llegaron = lista.filter((e) => e.dias != null);
    const dias = llegaron.map((e) => e.dias as number);
    const conPrevista = llegaron.filter((e) => e.atraso != null);
    const tarde = conPrevista.filter((e) => (e.atraso as number) > 0);
    // El nombre más usado (con sus mayúsculas) representa al proveedor.
    const nombres = new Map<string, number>();
    for (const e of lista) nombres.set(e.proveedor, (nombres.get(e.proveedor) ?? 0) + 1);
    const proveedor = [...nombres.entries()].sort((a, b) => b[1] - a[1])[0][0];
    out.push({
      clave,
      fuente: lista[0].fuente,
      proveedor,
      sedes: [...new Set(lista.map((e) => e.sede))].sort((a, b) => a - b),
      entregas: llegaron.length,
      enCamino: lista.length - llegaron.length,
      mediana: mediana(dias),
      promedio: dias.length ? r1(dias.reduce((s, d) => s + d, 0) / dias.length) : null,
      minimo: dias.length ? Math.min(...dias) : null,
      maximo: dias.length ? Math.max(...dias) : null,
      conPrevista: conPrevista.length,
      aTiempo: conPrevista.length - tarde.length,
      pctATiempo: conPrevista.length ? r1(((conPrevista.length - tarde.length) / conPrevista.length) * 100) : null,
      atrasoPromedio: tarde.length ? r1(tarde.reduce((s, e) => s + (e.atraso as number), 0) / tarde.length) : null,
      ultimaLlegada: llegaron.map((e) => e.llegada as string).sort().pop() ?? null,
    });
  }
  return out.sort((a, b) => b.entregas - a.entregas || a.proveedor.localeCompare(b.proveedor));
}

/** Períodos del selector: meses hacia atrás desde hoy, o todo. */
export const PERIODOS_ENTREGA = ["3", "6", "12", "24", "todo"] as const;
export type PeriodoEntrega = (typeof PERIODOS_ENTREGA)[number];

/** Día desde el que se cuentan las entregas (por su inicio); null = todo. */
export function desdePeriodo(periodo: string, hoy: string): string | null {
  const meses = Number(periodo);
  if (!Number.isInteger(meses) || meses <= 0) return null;
  const d = new Date(`${hoy}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - meses);
  return d.toISOString().slice(0, 10);
}

/**
 * Movimiento de las ventas de un SKU mes a mes, para decidir la compra en
 * Sugeridos (ticket #22 del panel, Compras, dic-2026): las unidades netas de
 * cada uno de los últimos 12 meses (el mes en curso, hasta hoy, y los 11
 * anteriores), su acumulado y si viene subiendo o bajando.
 *
 * Puro: lo usan la API y la pantalla. Las unidades las lee
 * `ventasMensualesSede` de lib/compras/sugeridosDatos.ts: desde el corte, lo
 * mismo que el «Análisis de ventas» de Odoo (pedidos confirmados por la fecha
 * del pedido, con las ventas a otras sedes); antes, lo facturado en Smartbit.
 */

export const MESES_VENTAS = 12;

const NOMBRES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** "YYYY-MM" movido `n` meses. */
export function moverMes(mes: string, n: number): string {
  const [a, m] = mes.split("-").map(Number);
  const t = a * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** Último día ("YYYY-MM-DD") del mes "YYYY-MM". */
export function finDeMes(mes: string): string {
  const [a, m] = mes.split("-").map(Number);
  const dias = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${mes}-${String(dias).padStart(2, "0")}`;
}

/** Los `n` meses que terminan en el de `hoy` ("YYYY-MM-DD"), del más viejo al más nuevo. */
export function ultimosMeses(hoy: string, n = MESES_VENTAS): string[] {
  const actual = hoy.slice(0, 7);
  return Array.from({ length: n }, (_, i) => moverMes(actual, i - (n - 1)));
}

/** Rango de días de cada mes; el último llega hasta hoy. */
export function rangosDeMeses(meses: string[], hoy: string): { mes: string; desde: string; hasta: string }[] {
  return meses.map((mes) => {
    const fin = finDeMes(mes);
    return { mes, desde: `${mes}-01`, hasta: fin > hoy ? hoy : fin };
  });
}

/** "dic 26". */
export function etiquetaMes(mes: string): string {
  const [a, m] = mes.split("-");
  return `${NOMBRES[Number(m) - 1] ?? m} ${a.slice(2)}`;
}

export type ResumenVentasMes = {
  /** Suma de los meses (el en curso, hasta hoy). */
  total: number;
  /** Acumulado mes a mes, mismo largo que las ventas. */
  acumulado: number[];
  /** Promedio de los meses cerrados (sin el en curso). */
  promedioMensual: number;
  /** Promedio de los 3 últimos meses cerrados. */
  promedio3: number;
  /** Promedio de los 3 meses cerrados anteriores a esos. */
  promedio3Anterior: number;
  /**
   * Variación de los 3 últimos meses cerrados contra los 3 anteriores, en %.
   * null si antes no vendió nada (no hay contra qué comparar).
   */
  tendencia: number | null;
  /** Meses cerrados con alguna venta. */
  mesesConVenta: number;
  /** El mes cerrado que más vendió (índice en `ventas`), o null sin ventas. */
  mejorMes: number | null;
};

const redondear = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * Resumen de las ventas mes a mes (`ventas[i]` = mes i, el último es el mes
 * en curso, incompleto: no entra en promedios ni en la tendencia).
 */
export function resumirVentasMes(ventas: number[]): ResumenVentasMes {
  const acumulado: number[] = [];
  let suma = 0;
  for (const v of ventas) acumulado.push((suma += v));
  const cerrados = ventas.slice(0, -1);
  const prom = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const ult3 = cerrados.slice(-3);
  const ant3 = cerrados.slice(-6, -3);
  const p3 = prom(ult3);
  const pa = prom(ant3);
  let mejorMes: number | null = null;
  cerrados.forEach((v, i) => {
    if (v > 0 && (mejorMes === null || v > cerrados[mejorMes])) mejorMes = i;
  });
  return {
    total: suma,
    acumulado,
    promedioMensual: redondear(prom(cerrados)),
    promedio3: redondear(p3),
    promedio3Anterior: redondear(pa),
    tendencia: pa > 0 ? Math.round(((p3 - pa) / pa) * 100) : null,
    mesesConVenta: cerrados.filter((v) => v > 0).length,
    mejorMes,
  };
}

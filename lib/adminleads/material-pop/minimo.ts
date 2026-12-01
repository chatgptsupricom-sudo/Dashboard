/**
 * Stock mínimo y «alcanza para» del Material POP (puro, sin base: lo usa la
 * API de productos y lo prueba scripts/check-material-pop-minimo.cjs).
 *
 * - Consumo semanal = salidas de las últimas 12 semanas ÷ 12.
 * - Mínimo = el que se guardó en el producto (`pop_products.min_stock`) o, si
 *   no tiene, 4 semanas de consumo con un piso de 5.
 * - Alcanza para = stock libre (existencia − reservado) ÷ consumo semanal.
 * - Alerta = agotado, stock libre por debajo del mínimo o alcanza para 4
 *   semanas o menos.
 */

export const SEMANAS_CONSUMO = 12;
export const SEMANAS_MINIMO = 4;
export const PISO_MINIMO = 5;

export type NivelMinimo = {
  consumoSemanal: number;
  minimo: number;
  /** Semanas que dura el stock libre; null = sin salidas en 12 semanas. */
  alcanzaSemanas: number | null;
  alerta: boolean;
};

export function nivelMinimo(opts: {
  stockTotal: number;
  stockLibre: number;
  salidas12Semanas: number;
  minimoGuardado: number | null;
}): NivelMinimo {
  const consumoSemanal = Math.max(0, opts.salidas12Semanas) / SEMANAS_CONSUMO;
  const guardado = opts.minimoGuardado != null && Number.isFinite(opts.minimoGuardado) && opts.minimoGuardado >= 0;
  const minimo = guardado ? Number(opts.minimoGuardado) : Math.max(PISO_MINIMO, Math.ceil(consumoSemanal * SEMANAS_MINIMO));
  const alcanzaSemanas = consumoSemanal > 0 ? Math.max(0, opts.stockLibre) / consumoSemanal : null;
  const alerta =
    opts.stockTotal <= 0 ||
    opts.stockLibre < minimo ||
    (alcanzaSemanas !== null && alcanzaSemanas <= SEMANAS_MINIMO);
  return {
    consumoSemanal: Math.round(consumoSemanal * 100) / 100,
    minimo,
    alcanzaSemanas: alcanzaSemanas === null ? null : Math.round(alcanzaSemanas * 10) / 10,
    alerta,
  };
}

/**
 * Reglas puras de los Sugeridos de Material POP (a quién darle material y por
 * qué) y del Efecto del POP. Sin base ni Odoo: las usa
 * lib/adminleads/material-pop/sugeridos.ts y las prueba
 * scripts/check-material-pop-sugeridos.cjs.
 */

/** Puntaje mínimo para salir en la lista. */
export const PUNTAJE_MINIMO = 50;
/** Con POP recibido hace menos de esto, el cliente no se sugiere. */
export const DIAS_POP_RECIENTE = 30;
/** Días de un descarte («Descartar 30 días»). */
export const DIAS_DESCARTE = 30;

export type Tendencia = "creciendo" | "estable" | "bajando" | "sin_historia";
export type Motivo = "compra_fuerte" | "reactivar" | "creciendo" | "tiempo" | "buen_cliente";

/**
 * Ritmo de los últimos 90 días contra su promedio de 90 días en el año
 * (monto12 × 90 ÷ días con datos). `diasHistoria` = días del año que tienen
 * ventas en Odoo (desde el corte de Smartbit son menos de 365: sin esto, todos
 * salían «creciendo»). null = no compró en el año.
 */
export function ratioTendencia(monto90: number, monto12: number, diasHistoria = 365): number | null {
  if (!(monto12 > 0)) return null;
  const dias = Math.min(365, Math.max(90, diasHistoria));
  return Math.max(0, monto90) / ((monto12 * 90) / dias);
}

/** ±15 %, como los segmentos de clientes de la guía. */
export function tendenciaDe(ratio: number | null): Tendencia {
  if (ratio === null) return "sin_historia";
  if (ratio >= 1.15) return "creciendo";
  if (ratio < 0.85) return "bajando";
  return "estable";
}

/**
 * Percentil de cada valor entre los de la misma marca: la parte de los
 * clientes que compró igual o menos (0 a 1). Los que no compraron no cuentan.
 */
export function percentiles(valores: number[]): (v: number) => number {
  const orden = valores.filter((v) => v > 0).sort((a, b) => a - b);
  return (v: number) => {
    if (!(v > 0) || orden.length === 0) return 0;
    let lo = 0;
    let hi = orden.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (orden[mid] <= v) lo = mid + 1;
      else hi = mid;
    }
    return lo / orden.length;
  };
}

export type EntradaPuntaje = {
  /** Percentil del monto de la marca en 90 días (0 a 1). */
  percentil90: number;
  /** Percentil del monto de la marca en 12 meses (0 a 1). */
  percentil12: number;
  /** Días desde el último POP de esa marca; null = nunca recibió. */
  diasSinPop: number | null;
  ratio: number | null;
  /** Facturas en 90 días. */
  facturas90: number;
};

/**
 * Prioridad de 0 a 100:
 * - 40 × percentil del monto de 90 días;
 * - 25 si nunca recibió POP de la marca, si no 25 × min(días, 180) ÷ 180;
 * - tendencia: creciendo 20, estable 10, bajando pero en el 25 % superior a 12
 *   meses 12, bajando sin historial fuerte 0;
 * - constancia: 15 × min(facturas de 90 días, 12) ÷ 12.
 */
export function puntaje(e: EntradaPuntaje): number {
  const monto = 40 * Math.min(1, Math.max(0, e.percentil90));
  const tiempo = e.diasSinPop === null ? 25 : (25 * Math.min(Math.max(0, e.diasSinPop), 180)) / 180;
  const t = tendenciaDe(e.ratio);
  const tend = t === "creciendo" ? 20 : t === "estable" ? 10 : t === "bajando" && e.percentil12 >= 0.75 ? 12 : 0;
  const constancia = (15 * Math.min(Math.max(0, e.facturas90), 12)) / 12;
  return Math.round(monto + tiempo + tend + constancia);
}

/** El primero que se cumple. */
export function motivo(e: EntradaPuntaje): Motivo {
  if (e.percentil90 >= 0.75 && e.diasSinPop === null) return "compra_fuerte";
  if (tendenciaDe(e.ratio) === "bajando" && e.percentil12 >= 0.75) return "reactivar";
  if (e.ratio !== null && e.ratio >= 1.25) return "creciendo";
  if (e.diasSinPop !== null && e.diasSinPop >= 120) return "tiempo";
  return "buen_cliente";
}

export const ETIQUETA_MOTIVO: Record<Motivo, string> = {
  compra_fuerte: "Compra fuerte y nunca recibió POP",
  reactivar: "Para reactivar",
  creciendo: "Está creciendo",
  tiempo: "Mucho tiempo sin POP",
  buen_cliente: "Buen cliente de la marca",
};

const pct = (r: number) => `${r >= 1 ? "+" : ""}${Math.round((r - 1) * 100)} %`;

/** La frase «por qué», armada con plantillas (sin IA). */
export function porQue(m: Motivo, marca: string, e: EntradaPuntaje): string {
  const top = Math.max(1, Math.round((1 - e.percentil90) * 100));
  switch (m) {
    case "compra_fuerte":
      return `Está en el ${top} % que más compra ${marca} y nunca ha recibido material de la marca.`;
    case "reactivar":
      return `Fue de los que más compró ${marca} en el año, pero en los últimos 90 días bajó (${pct(e.ratio ?? 0)} frente a su promedio).`;
    case "creciendo":
      return `Sus compras de ${marca} de los últimos 90 días van ${pct(e.ratio ?? 1)} frente a su promedio del año.`;
    case "tiempo":
      return `Lleva ${e.diasSinPop} días sin recibir material de ${marca} y sigue comprando.`;
    default:
      return `Compra ${marca} con regularidad (${e.facturas90} facturas en 90 días).`;
  }
}

// ─── Efecto del POP ──────────────────────────────────────────────────────────

/** Días antes y después de la entrega que se comparan. */
export const VENTANA_EFECTO = 90;

/** Variación de las compras después de la entrega; null = antes no compró. */
export function variacion(antes: number, despues: number): number | null {
  if (!(antes > 0)) return null;
  return despues / antes - 1;
}

export type EntregaMedida = { material: string; antes: number; despues: number };

/**
 * Resumen de las entregas ya medidas (con sus 90 días cumplidos): cuántas,
 * cuántos clientes compraron más, variación promedio (de las que tenían
 * compras antes) y el material con mejor variación promedio, con al menos
 * `minimo` entregas.
 */
export function resumenEfecto(entregas: EntregaMedida[], minimo = 3) {
  const conBase = entregas.filter((e) => e.antes > 0);
  const variaciones = conBase.map((e) => e.despues / e.antes - 1);
  const porMaterial = new Map<string, number[]>();
  conBase.forEach((e, i) => porMaterial.set(e.material, [...(porMaterial.get(e.material) || []), variaciones[i]]));
  let mejor: { material: string; variacion: number; entregas: number } | null = null;
  for (const [material, vs] of porMaterial) {
    if (vs.length < minimo) continue;
    const prom = vs.reduce((s, v) => s + v, 0) / vs.length;
    if (!mejor || prom > mejor.variacion) mejor = { material, variacion: prom, entregas: vs.length };
  }
  return {
    medidas: entregas.length,
    compraronMas: entregas.filter((e) => e.despues > e.antes).length,
    variacionPromedio: variaciones.length ? variaciones.reduce((s, v) => s + v, 0) / variaciones.length : null,
    mejorMaterial: mejor,
  };
}

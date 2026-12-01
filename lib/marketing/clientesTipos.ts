/**
 * Clientes de Marketing (/adminleads/clientes): reglas puras de segmento y
 * acciones sugeridas. Sin Odoo ni MySQL, para que el chequeo
 * `node scripts/check-clientes-marketing.cjs` las pruebe y la pantalla diga lo
 * mismo que el servidor.
 *
 * Segmentos (guía de Marketing y Contenido, 10.3). No son los colores del
 * Semáforo de clientes: aquí se compara lo de 90 días con su promedio
 * trimestral de 12 meses, como en los Sugeridos de Material POP.
 */

export type Pais = "VE" | "PA";
/** Venezuela = Valencia + Caracas; Panamá = Panamá. */
export const SEDES_PAIS: Record<Pais, number[]> = { VE: [9, 10], PA: [7] };
export const paisValido = (v: unknown): Pais => (String(v ?? "").toUpperCase() === "PA" ? "PA" : "VE");

export type Segmento = "creciendo" | "estable" | "impulso" | "riesgo" | "nuevo";

export const SEGMENTOS: { value: Segmento; label: string; clase: string }[] = [
  { value: "creciendo", label: "Creciendo", clase: "bg-sky-50 text-sky-800 border-sky-200" },
  { value: "estable", label: "Estable", clase: "bg-slate-50 text-slate-700 border-slate-200" },
  { value: "impulso", label: "Necesita impulso", clase: "bg-amber-50 text-amber-800 border-amber-200" },
  { value: "riesgo", label: "En riesgo", clase: "bg-red-50 text-red-700 border-red-200" },
  { value: "nuevo", label: "Nuevo", clase: "bg-blue-50 text-blue-800 border-blue-200" },
];

/** Primera compra hace menos de esto = Nuevo (6 meses). */
export const DIAS_NUEVO = 183;
/** Sin comprar más del doble de su frecuencia, pero nunca antes de estos días (uno que compra a diario no está en riesgo por 3 días). */
export const MIN_DIAS_RIESGO = 30;

const MS_DIA = 86_400_000;
export const diasEntre = (desde: string, hasta: string) =>
  Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / MS_DIA);

/** 90 días contra su promedio trimestral de 12 meses (+0,2 = +20 %); null sin compras en 12 meses. */
export function variacion(venta90: number, venta12: number): number | null {
  const trimestre = venta12 / 4;
  // Redondeado: 1150 ÷ 1000 − 1 da 0,1499… y no llegaba a «Creciendo».
  return trimestre > 0 ? Math.round((venta90 / trimestre - 1) * 10000) / 10000 : null;
}

export interface DatosSegmento {
  venta90: number;
  venta12: number;
  primeraCompra: string | null;
  diasSinComprar: number | null;
  /** Mediana de días entre compras (Semáforo de clientes). */
  frecuencia: number | null;
}

export function segmento(c: DatosSegmento, hoy: string): Segmento {
  if (c.primeraCompra && diasEntre(c.primeraCompra, hoy) < DIAS_NUEVO) return "nuevo";
  if (c.frecuencia && c.diasSinComprar != null && c.diasSinComprar > Math.max(2 * c.frecuencia, MIN_DIAS_RIESGO)) return "riesgo";
  const v = variacion(c.venta90, c.venta12);
  if (v === null) return "estable";
  if (v < -0.4) return "riesgo";
  if (v < -0.15) return "impulso";
  if (v >= 0.15) return "creciendo";
  return "estable";
}

/** Los 12 meses que terminan en el de `hoy` ("YYYY-MM"), del más viejo al actual. */
export function ultimos12Meses(hoy: string): string[] {
  const [a, m] = hoy.split("-").map(Number);
  const out: string[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(a, m - 1 - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

// ─── Acciones sugeridas (10.5) ──────────────────────────────────────────────

export type TipoAccion = "pop" | "impulso" | "riesgo" | "cobranza" | "redes";

export interface Accion {
  tipo: TipoAccion;
  texto: string;
  marca?: string;
  materialId?: number | null;
}

export interface PopSugerido {
  marca: string;
  puntaje: number;
  materialId: number | null;
}

/**
 * Acciones de un cliente. `pop` ya viene filtrado por la regla de Sugeridos
 * de Material POP (50 puntos o más). Orden: lo que más vende primero.
 */
export function accionesDe(c: { segmento: Segmento; pop: PopSugerido[]; conRedes: boolean; vencido: number }): Accion[] {
  const out: Accion[] = [...c.pop]
    .sort((a, b) => b.puntaje - a.puntaje)
    .map((p) => ({ tipo: "pop" as const, texto: `Armar pedido de material POP ${p.marca}`, marca: p.marca, materialId: p.materialId }));
  if (c.segmento === "riesgo") out.push({ tipo: "riesgo", texto: "En riesgo: plan para recuperarlo" });
  if (c.segmento === "impulso") out.push({ tipo: "impulso", texto: "Necesita impulso: plan con su vendedor" });
  if (c.vencido > 0) out.push({ tipo: "cobranza", texto: "Avisar a Cobranzas: tiene saldo vencido" });
  if (!c.conRedes) out.push({ tipo: "redes", texto: "Cargar sus redes" });
  return out;
}

/** «A quién atacar esta semana»: POP e impulso/riesgo, por facturación de 12 meses. */
export function aQuienAtacar<T extends { venta12: number; acciones: Accion[] }>(filas: T[], n = 8): { fila: T; accion: Accion }[] {
  const out: { fila: T; accion: Accion }[] = [];
  for (const f of filas) for (const a of f.acciones) if (a.tipo === "pop" || a.tipo === "impulso" || a.tipo === "riesgo") out.push({ fila: f, accion: a });
  return out.sort((x, y) => y.fila.venta12 - x.fila.venta12).slice(0, n);
}

// ─── Redes ──────────────────────────────────────────────────────────────────

export interface Redes {
  instagram: string;
  facebook: string;
  tiktok: string;
  web: string;
}

export const REDES_VACIAS: Redes = { instagram: "", facebook: "", tiktok: "", web: "" };
const TOPE: Record<keyof Redes, number> = { instagram: 100, facebook: 200, tiktok: 100, web: 200 };

/** Lo que se guarda: texto recortado al largo de la columna; el Instagram sin @ ni enlace. */
export function limpiarRedes(v: Partial<Record<keyof Redes, unknown>> | null | undefined): Redes {
  const t = (k: keyof Redes) => String(v?.[k] ?? "").trim().slice(0, TOPE[k]);
  const ig = t("instagram")
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
    .replace(/^@/, "")
    .split(/[/?#]/)[0];
  return { instagram: ig, facebook: t("facebook"), tiktok: t("tiktok").replace(/^@/, ""), web: t("web") };
}

export const tieneRedes = (r: Redes) => Boolean(r.instagram || r.facebook || r.tiktok || r.web);

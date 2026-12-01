/**
 * KPI de contenido (/adminleads/kpi-contenido): cálculos puros, sin base ni
 * Instagram. Chequeo: node scripts/check-kpi-contenido.cjs
 */

export type Formato = "REELS" | "FEED" | "STORY" | "OTRO";

export interface PublicacionKpi {
  id: string;
  formato: Formato;
  timestamp: string;
  permalink: string | null;
  portada: string | null;
  /** Insights de la publicación; null si Meta no los entregó. */
  reach: number | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  saved: number | null;
  shares: number | null;
  /** Solo Reels, en milisegundos. */
  avg_watch_time: number | null;
}

const DIA = 86400000;
const fecha = (s: string) => new Date(`${s}T00:00:00Z`).getTime();
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** REELS, FEED (imagen o carrusel) o STORY, con los campos que da la Graph API. */
export function formatoDe(mediaProductType?: string | null, mediaType?: string | null): Formato {
  if (mediaProductType === "REELS") return "REELS";
  if (mediaProductType === "STORY") return "STORY";
  if (mediaProductType === "FEED" || mediaProductType === "AD") return "FEED";
  if (mediaType === "IMAGE" || mediaType === "CAROUSEL_ALBUM") return "FEED";
  return "OTRO";
}

const interacciones = (p: PublicacionKpi) => (p.likes ?? 0) + (p.comments ?? 0) + (p.saved ?? 0) + (p.shares ?? 0);

/** (me gusta + comentarios + guardados + compartidos) ÷ alcance × 100; null sin alcance. */
export function tasaInteraccion(p: PublicacionKpi): number | null {
  return p.reach && p.reach > 0 ? (interacciones(p) / p.reach) * 100 : null;
}

/** Tasa del período: promedio de las tasas ponderado por alcance (= Σ interacciones ÷ Σ alcance). */
export function tasaPeriodo(pubs: PublicacionKpi[]): number | null {
  const con = pubs.filter((p) => p.reach && p.reach > 0);
  const alcance = con.reduce((a, p) => a + (p.reach ?? 0), 0);
  return alcance > 0 ? (con.reduce((a, p) => a + interacciones(p), 0) / alcance) * 100 : null;
}

/** % de cambio contra el período anterior; null si no hay con qué comparar. */
export function variacion(actual: number | null, anterior: number | null): number | null {
  if (actual == null || anterior == null || anterior === 0) return null;
  return ((actual - anterior) / Math.abs(anterior)) * 100;
}

/** El período de igual largo justo antes de [desde, hasta] (fechas YYYY-MM-DD, inclusive). */
export function periodoAnterior(desde: string, hasta: string): { desde: string; hasta: string } {
  const largo = Math.round((fecha(hasta) - fecha(desde)) / DIA) + 1;
  return { desde: iso(fecha(desde) - largo * DIA), hasta: iso(fecha(desde) - DIA) };
}

/** Días del período, inclusive. */
export function diasPeriodo(desde: string, hasta: string): number {
  return Math.round((fecha(hasta) - fecha(desde)) / DIA) + 1;
}

/** La hora con más seguidores en línea (el promedio por hora lo da fetchIgHorarios); null si no hay datos. */
export function mejorHora(porHora: Array<{ hora: number; seguidores: number }>): number | null {
  let mejor: { hora: number; seguidores: number } | null = null;
  for (const h of porHora) if (h.seguidores > 0 && (!mejor || h.seguidores > mejor.seguidores)) mejor = h;
  return mejor ? mejor.hora : null;
}

/** Cantidad, alcance y tasa por formato (para la dona). */
export function repartoFormatos(pubs: PublicacionKpi[]) {
  return (["REELS", "FEED", "STORY", "OTRO"] as Formato[])
    .map((formato) => {
      const del = pubs.filter((p) => p.formato === formato);
      return {
        formato,
        cantidad: del.length,
        alcance: del.reduce((a, p) => a + (p.reach ?? 0), 0),
        tasa: tasaPeriodo(del),
      };
    })
    .filter((f) => f.cantidad > 0);
}

/** Las mejores publicaciones: por tasa de interacción (y alcance para desempatar); sin insights, las más recientes. */
export function mejoresPublicaciones(pubs: PublicacionKpi[], n = 8) {
  return pubs
    .map((p) => ({ ...p, tasa: tasaInteraccion(p) }))
    .sort((a, b) => (b.tasa ?? -1) - (a.tasa ?? -1) || (b.reach ?? 0) - (a.reach ?? 0) || b.timestamp.localeCompare(a.timestamp))
    .slice(0, n);
}

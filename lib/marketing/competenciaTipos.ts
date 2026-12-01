/**
 * Competencia en redes: cálculos puros sobre las fotos diarias de cada cuenta
 * de Instagram (lib/marketing/competencia.ts). Sin dependencias de servidor:
 * lo usan la API, la pantalla y `node scripts/check-competencia.cjs`.
 */

export type PublicacionIg = {
  id: string;
  timestamp: string;
  media_type: string;
  /** null = la cuenta oculta los me gusta. */
  like_count: number | null;
  comments_count: number;
  permalink: string;
  caption: string;
  media_url?: string | null;
  thumbnail_url?: string | null;
};

export type FotoCuenta = {
  /** YYYY-MM-DD */
  fecha: string;
  seguidores: number;
  publicaciones: number;
  foto: string | null;
  media: PublicacionIg[];
};

export type MetricasCuenta = {
  seguidores: number | null;
  ganados: number | null;
  porSemana: number;
  /** null = no hay publicaciones en el período o todas ocultan los me gusta y no tienen comentarios que contar. */
  interaccion: number | null;
  publicacionesPeriodo: number;
  top: PublicacionIg[];
};

/** «@Supricom_Venezuela», «instagram.com/supricom_venezuela/» → «supricom_venezuela». null si no es un usuario válido. */
export function normalizarUsuario(texto: string): string | null {
  let t = String(texto ?? "").trim();
  const enlace = t.match(/instagram\.com\/([^/?#\s]+)/i);
  if (enlace) t = enlace[1];
  t = t.replace(/^@/, "").toLowerCase();
  return /^[a-z0-9._]{1,30}$/.test(t) ? t : null;
}

const interacciones = (p: PublicacionIg) => (p.like_count ?? 0) + (p.comments_count ?? 0);

/**
 * Métricas de una cuenta entre `desde` y `hasta` (YYYY-MM-DD, incluidos) en un período de `dias` días.
 * Las publicaciones salen de todas las fotos del período (una foto trae solo las últimas ~25), sin repetir,
 * con los números de la foto más nueva.
 */
export function metricasCuenta(fotos: FotoCuenta[], desde: string, hasta: string, dias: number): MetricasCuenta {
  const enRango = fotos.filter((f) => f.fecha >= desde && f.fecha <= hasta).sort((a, b) => a.fecha.localeCompare(b.fecha));
  const ultima = enRango[enRango.length - 1] ?? null;
  const ganados = enRango.length >= 2 ? ultima!.seguidores - enRango[0].seguidores : null;

  const porId = new Map<string, PublicacionIg>();
  for (const f of enRango) for (const p of f.media || []) porId.set(p.id, p); // la más nueva pisa
  const delPeriodo = [...porId.values()].filter((p) => {
    const dia = String(p.timestamp || "").slice(0, 10);
    return dia >= desde && dia <= hasta;
  });

  const conDato = delPeriodo.filter((p) => p.like_count != null || (p.comments_count ?? 0) > 0);
  const interaccion = conDato.length ? conDato.reduce((s, p) => s + interacciones(p), 0) / conDato.length : null;

  return {
    seguidores: ultima ? ultima.seguidores : null,
    ganados,
    porSemana: dias > 0 ? delPeriodo.length / (dias / 7) : 0,
    interaccion,
    publicacionesPeriodo: delPeriodo.length,
    top: [...delPeriodo].sort((a, b) => interacciones(b) - interacciones(a)).slice(0, 5),
  };
}

/** Puesto de `valores[i]` entre los que tienen dato (mayor = 1.º). null si ese no tiene dato. */
export function puesto(valores: (number | null)[], i: number): { puesto: number; de: number } | null {
  const v = valores[i];
  if (v == null) return null;
  const conDato = valores.filter((x): x is number => x != null);
  return { puesto: 1 + conDato.filter((x) => x > v).length, de: conDato.length };
}

/** YYYY-MM-DD de hace `dias - 1` días respecto de `hasta` (el período incluye `hasta`). */
export function inicioPeriodo(hasta: string, dias: number): string {
  const d = new Date(`${hasta}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (dias - 1));
  return d.toISOString().slice(0, 10);
}

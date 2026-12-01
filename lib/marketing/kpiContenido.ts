/**
 * KPI de contenido (/adminleads/kpi-contenido): Instagram de Venezuela + campañas
 * de Meta del período, contra el período anterior de igual largo.
 *
 * Todo lo de Insights necesita `instagram_manage_insights` (el token de hoy no lo
 * tiene): cada bloque va como { available, reason, data } y la pantalla muestra
 * el motivo en vez de fallar. Cuando Meta dé el permiso se llena solo.
 *
 * `ig_media_insights_diario` (se crea sola): una foto por publicación y día que
 * guarda el cron (GET /api/cron/kpi-contenido). Hace falta porque las historias
 * desaparecen de la API a las 24 h: las del período salen de aquí.
 * Cálculos puros en kpiContenidoTipos.ts.
 */
import { db } from "@/lib/db";
import { fetchIgAccountInsights, fetchIgFollowerGains, fetchIgHorarios, getIgAccounts, IG_INSIGHTS_PERMISSION, type IgBlock } from "@/lib/instagram";
import { filterByCids, getAdAccounts } from "@/lib/meta";
import { getCampaignMetrics } from "@/lib/campanas-meta";
import {
  diasPeriodo,
  formatoDe,
  mejorHora,
  mejoresPublicaciones,
  periodoAnterior,
  repartoFormatos,
  tasaPeriodo,
  variacion,
  type PublicacionKpi,
} from "./kpiContenidoTipos";

const GRAPH = `https://graph.facebook.com/${process.env.META_GRAPH_VERSION || "v21.0"}`;
const DIA = 86400000;
const hoyCaracas = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Caracas" });
const sumarDias = (d: string, n: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * DIA).toISOString().slice(0, 10);

// lib/instagram.ts no exporta su graphGet; este es el mismo, corto.
async function graph(path: string, params: Record<string, string>): Promise<any> {
  const token = process.env.META_ACCESS_TOKEN;
  if (!token) throw new Error("META_ACCESS_TOKEN no configurado");
  const r = await fetch(`${GRAPH}/${path}?${new URLSearchParams({ ...params, access_token: token })}`);
  const j = await r.json();
  if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code, sub: j.error.error_subcode });
  return j;
}

function motivo(e: any): string {
  const permiso = [10, 200, 299].includes(e?.code) || (e?.code === 100 && e?.sub === 33);
  return permiso ? `Falta el permiso de Meta ${IG_INSIGHTS_PERMISSION}` : e?.message || "No se pudo leer Instagram";
}

let cuentaIg: Promise<{ id: string; usuario: string } | null> | null = null;
function cuentaIgPropia() {
  cuentaIg ??= getIgAccounts(filterByCids(getAdAccounts(), 9))
    .then((c) => {
      const v = c.find((x) => x.pais === "Venezuela") ?? c[0];
      return v ? { id: v.ig_user_id, usuario: v.username } : null;
    })
    .catch(() => {
      cuentaIg = null;
      return null;
    });
  return cuentaIg;
}

let tabla: Promise<void> | null = null;
function asegurarTabla(): Promise<void> {
  tabla ??= db
    .execute(`CREATE TABLE IF NOT EXISTS ig_media_insights_diario (
      media_id VARCHAR(40) NOT NULL,
      fecha DATE NOT NULL,
      media_type VARCHAR(20) NULL,
      media_product_type VARCHAR(20) NULL,
      timestamp VARCHAR(30) NULL,
      permalink TEXT NULL,
      thumbnail TEXT NULL,
      reach INT NULL,
      views INT NULL,
      likes INT NULL,
      comments INT NULL,
      saved INT NULL,
      shares INT NULL,
      avg_watch_time INT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (media_id, fecha)
    )`)
    .then(() => undefined)
    .catch((e) => {
      tabla = null;
      throw e;
    });
  return tabla;
}

type MediaCruda = { id: string; media_type?: string; media_product_type?: string; timestamp: string; permalink?: string; thumbnail_url?: string; media_url?: string };
const CAMPOS_MEDIA = "id,media_type,media_product_type,timestamp,permalink,thumbnail_url,media_url";

/** Publicaciones del feed y Reels desde `desde` (paginando de la más nueva hacia atrás). */
async function listarMedia(ig: string, desde: string): Promise<MediaCruda[]> {
  const corte = new Date(`${desde}T00:00:00Z`).getTime();
  const out: MediaCruda[] = [];
  let after: string | null = null;
  for (let pag = 0; pag < 10; pag++) {
    const j: any = await graph(`${ig}/media`, { fields: CAMPOS_MEDIA, limit: "100", ...(after ? { after } : {}) });
    const lote: MediaCruda[] = j.data || [];
    out.push(...lote.filter((m) => new Date(m.timestamp).getTime() >= corte));
    after = j.paging?.cursors?.after || null;
    if (!lote.length || lote.some((m) => new Date(m.timestamp).getTime() < corte) || !j.paging?.next || !after) break;
  }
  return out;
}

const METRICAS: Record<string, string> = {
  REELS: "reach,views,likes,comments,saved,shares,ig_reels_avg_watch_time",
  STORY: "reach,views,shares",
  FEED: "reach,views,likes,comments,saved,shares",
  OTRO: "reach,views,likes,comments,saved,shares",
};

/**
 * Insights de cada publicación, de 8 en 8. Si la primera respuesta es de permiso,
 * no se pregunta por las demás (serían cientos de llamadas que fallan igual).
 */
async function conInsights(media: MediaCruda[]): Promise<{ pubs: PublicacionKpi[]; reason: string | null }> {
  let reason: string | null = null;
  const pubs: PublicacionKpi[] = media.map((m) => ({
    id: m.id,
    formato: formatoDe(m.media_product_type, m.media_type),
    timestamp: m.timestamp,
    permalink: m.permalink ?? null,
    portada: m.thumbnail_url || m.media_url || null,
    reach: null, views: null, likes: null, comments: null, saved: null, shares: null, avg_watch_time: null,
  }));
  for (let i = 0; i < pubs.length && !reason; i += 8) {
    await Promise.all(
      pubs.slice(i, i + 8).map(async (p) => {
        for (const metric of [METRICAS[p.formato], "reach"]) {
          try {
            const j = await graph(`${p.id}/insights`, { metric });
            for (const x of j.data || []) {
              const v = Number(x.values?.[0]?.value ?? x.total_value?.value);
              const n = Number.isFinite(v) ? v : null;
              if (x.name === "ig_reels_avg_watch_time") p.avg_watch_time = n;
              else if (x.name in p) (p as any)[x.name] = n;
            }
            return;
          } catch (e: any) {
            if (motivo(e).startsWith("Falta el permiso")) {
              reason = motivo(e);
              return;
            }
          }
        }
      }),
    );
  }
  return { pubs, reason };
}

/** Historias guardadas por el cron (la API las borra a las 24 h): la última foto de cada una. */
async function historiasGuardadas(desde: string, hasta: string): Promise<PublicacionKpi[]> {
  await asegurarTabla();
  const [filas] = await db.execute(
    `SELECT d.* FROM ig_media_insights_diario d
       JOIN (SELECT media_id, MAX(fecha) AS fecha FROM ig_media_insights_diario
              WHERE media_product_type = 'STORY' AND timestamp >= ? AND timestamp < ? GROUP BY media_id) u
         ON u.media_id = d.media_id AND u.fecha = d.fecha`,
    [desde, sumarDias(hasta, 1)],
  );
  return (filas as any[]).map((f) => ({
    id: f.media_id,
    formato: "STORY" as const,
    timestamp: f.timestamp,
    permalink: f.permalink,
    portada: f.thumbnail,
    reach: f.reach, views: f.views, likes: f.likes, comments: f.comments, saved: f.saved, shares: f.shares, avg_watch_time: f.avg_watch_time,
  }));
}

/** Alcance de la cuenta día por día (la API da hasta 30 días hacia atrás). */
async function alcanceDiario(ig: string, desde: string, hasta: string): Promise<IgBlock<Array<{ fecha: string; alcance: number }>>> {
  try {
    const j = await graph(`${ig}/insights`, { metric: "reach", period: "day", since: desde, until: sumarDias(hasta, 1) });
    const data = (j.data?.[0]?.values || []).map((v: any) => ({ fecha: sumarDias(String(v.end_time).slice(0, 10), -1), alcance: Number(v.value) || 0 }));
    return { available: data.length > 0, reason: data.length ? null : "Sin datos de alcance en el período", data };
  } catch (e) {
    return { available: false, reason: motivo(e), data: [] };
  }
}

const bloque = <T,>(b: IgBlock<T>): IgBlock<T> => (b.available ? b : { ...b, reason: b.reason?.includes(IG_INSIGHTS_PERMISSION) ? `Falta el permiso de Meta ${IG_INSIGHTS_PERMISSION}` : b.reason });

async function campanas(desde: string, hasta: string) {
  const r = await getCampaignMetrics({ userCids: 9, fechaInicio: desde, fechaFin: hasta });
  return {
    inversion: r.summary.total_spend,
    leads: r.summary.total_leads,
    filas: r.campaigns.map((c) => ({
      nombre: c.campaign_name,
      inversion: c.spend_usd,
      alcance: c.reach,
      frecuencia: c.frequency,
      ctr: c.impressions > 0 ? (c.clicks / c.impressions) * 100 : null,
      cpm: c.cpm,
      leads: c.total_leads,
      costoPorLead: c.total_leads > 0 ? c.costo_por_lead : null,
      ventas: c.ventas_cerradas,
    })),
  };
}

async function sinFallar<T>(p: Promise<T>, vacio: T): Promise<IgBlock<T>> {
  try {
    return { available: true, reason: null, data: await p };
  } catch (e: any) {
    return { available: false, reason: e?.message || "No se pudo leer", data: vacio };
  }
}

const cache = new Map<string, { t: number; v: any }>();

/** Todo lo de la pantalla. 1 hora en memoria por período. */
export async function kpiContenido(desde: string, hasta: string) {
  const clave = `${desde}|${hasta}`;
  const c = cache.get(clave);
  if (c && Date.now() - c.t < 3600000) return c.v;

  const ant = periodoAnterior(desde, hasta);
  const cuenta = await cuentaIgPropia();
  const ig = cuenta?.id;
  const sinCuenta = { available: false, reason: "No se encontró la cuenta de Instagram de Venezuela", data: null as any };
  const hace30 = sumarDias(hoyCaracas(), -29);
  const vacioCamp = { inversion: 0, leads: 0, filas: [] as Awaited<ReturnType<typeof campanas>>["filas"] };

  const [metricas, metricasAnt, ganados, horarios, serie, media, historias, camp, campAnt] = await Promise.all([
    ig ? fetchIgAccountInsights(ig, desde, hasta).then(bloque) : sinCuenta,
    ig ? fetchIgAccountInsights(ig, ant.desde, ant.hasta).then(bloque) : sinCuenta,
    ig ? fetchIgFollowerGains(ig, desde, hasta).then(bloque) : sinCuenta,
    ig ? fetchIgHorarios(ig, hace30, hoyCaracas()).then(bloque) : sinCuenta,
    ig ? alcanceDiario(ig, hace30, hoyCaracas()) : sinCuenta,
    ig ? sinFallar(listarMedia(ig, ant.desde), [] as MediaCruda[]) : sinCuenta,
    sinFallar(historiasGuardadas(ant.desde, hasta), [] as PublicacionKpi[]),
    sinFallar(campanas(desde, hasta), vacioCamp),
    sinFallar(campanas(ant.desde, ant.hasta), vacioCamp),
  ]);

  const { pubs, reason } = media.available ? await conInsights(media.data) : { pubs: [], reason: media.reason };
  const vistos = new Set(pubs.map((p) => p.id));
  const todas = [...pubs, ...(historias.data || []).filter((h: PublicacionKpi) => !vistos.has(h.id))];
  const enRango = (p: PublicacionKpi, d: string, h: string) => {
    const f = new Date(p.timestamp).toLocaleDateString("en-CA", { timeZone: "America/Caracas" });
    return f >= d && f <= h;
  };
  const actuales = todas.filter((p) => enRango(p, desde, hasta));
  const anteriores = todas.filter((p) => enRango(p, ant.desde, ant.hasta));
  const hayInsights = actuales.some((p) => p.reach != null);
  const tasa = tasaPeriodo(actuales);
  const tasaAnt = tasaPeriodo(anteriores);

  const v = {
    desde,
    hasta,
    anterior: ant,
    dias: diasPeriodo(desde, hasta),
    cuenta: cuenta?.usuario ?? null,
    metricas: { ...metricas, anterior: metricasAnt.available ? metricasAnt.data : null },
    seguidoresGanados: ganados,
    alcanceDiario: serie,
    horarios: { ...horarios, mejorHora: horarios.available ? mejorHora(horarios.data.por_hora) : null },
    publicaciones: {
      available: media.available && hayInsights,
      reason: media.available ? (hayInsights ? null : reason || "Sin insights de publicaciones en el período") : media.reason,
      cantidad: actuales.length,
      tasa,
      tasaAnterior: tasaAnt,
      variacionTasa: variacion(tasa, tasaAnt),
      mejores: mejoresPublicaciones(actuales),
      formatos: repartoFormatos(actuales),
    },
    campanas: {
      ...camp,
      inversionAnterior: campAnt.available ? campAnt.data.inversion : null,
    },
  };
  cache.set(clave, { t: Date.now(), v });
  return v;
}

/**
 * Cron diario: guarda los insights de hoy de las publicaciones de los últimos 7
 * días y de las historias vivas. Sin el permiso no guarda nada (no hay qué).
 */
export async function guardarInsightsDelDia(): Promise<{ guardadas: number; motivo: string | null }> {
  const cuenta = await cuentaIgPropia();
  if (!cuenta) return { guardadas: 0, motivo: "No se encontró la cuenta de Instagram de Venezuela" };
  const hoy = hoyCaracas();
  const [media, historias] = await Promise.all([
    listarMedia(cuenta.id, sumarDias(hoy, -7)),
    graph(`${cuenta.id}/stories`, { fields: CAMPOS_MEDIA }).then((j) => (j.data || []) as MediaCruda[]).catch(() => [] as MediaCruda[]),
  ]);
  const crudas = new Map([...media, ...historias.map((h) => ({ ...h, media_product_type: h.media_product_type || "STORY" }))].map((m) => [m.id, m]));
  const { pubs, reason } = await conInsights([...crudas.values()]);
  const conDatos = pubs.filter((p) => p.reach != null);
  if (!conDatos.length) return { guardadas: 0, motivo: reason || "Sin insights" };

  await asegurarTabla();
  for (const p of conDatos) {
    const m = crudas.get(p.id)!;
    await db.execute(
      `INSERT INTO ig_media_insights_diario
         (media_id, fecha, media_type, media_product_type, timestamp, permalink, thumbnail, reach, views, likes, comments, saved, shares, avg_watch_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE reach = VALUES(reach), views = VALUES(views), likes = VALUES(likes), comments = VALUES(comments),
         saved = VALUES(saved), shares = VALUES(shares), avg_watch_time = VALUES(avg_watch_time), thumbnail = VALUES(thumbnail)`,
      [p.id, hoy, m.media_type ?? null, m.media_product_type ?? null, p.timestamp, p.permalink, p.portada, p.reach, p.views, p.likes, p.comments, p.saved, p.shares, p.avg_watch_time],
    );
  }
  return { guardadas: conDatos.length, motivo: null };
}

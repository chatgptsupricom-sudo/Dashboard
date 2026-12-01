"use client";

/**
 * KPI de contenido (/adminleads/kpi-contenido): Instagram y campañas de Meta del
 * período contra el anterior. Datos en lib/marketing/kpiContenido.ts; API
 * /api/marketing/kpi-contenido. Cada bloque sin datos dice por qué (casi
 * siempre falta el permiso de Meta instagram_manage_insights).
 */
import { useCallback, useEffect, useState } from "react";
import { Area, AreaChart, Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, BarChart3, ExternalLink, FileText, Heart, Link2, Loader2, MousePointerClick, UserRound, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/lib/stores/auth.store";
import { esRolMarketingContenido } from "@/lib/auth/marketingContenido";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Bloque<T> = { available: boolean; reason: string | null; data: T };
type Pub = {
  id: string; formato: string; timestamp: string; permalink: string | null; portada: string | null;
  reach: number | null; saved: number | null; tasa: number | null;
};
type Metricas = { views: number; reach: number; profile_views: number; website_clicks: number; total_interactions: number };
type Datos = {
  desde: string; hasta: string; dias: number; cuenta: string | null;
  metricas: Bloque<Metricas> & { anterior: Metricas | null };
  seguidoresGanados: Bloque<number | null>;
  alcanceDiario: Bloque<Array<{ fecha: string; alcance: number }>>;
  horarios: Bloque<{ por_hora: Array<{ hora: number; seguidores: number }> }> & { mejorHora: number | null };
  publicaciones: {
    available: boolean; reason: string | null; cantidad: number; tasa: number | null; variacionTasa: number | null;
    mejores: Pub[]; formatos: Array<{ formato: string; cantidad: number; alcance: number; tasa: number | null }>;
  };
  campanas: Bloque<{ inversion: number; leads: number; filas: Array<{ nombre: string; inversion: number; alcance: number; frecuencia: number; ctr: number | null; cpm: number; leads: number; costoPorLead: number | null; ventas: number }> }> & { inversionAnterior: number | null };
};

const fmt = (n: number | null | undefined, dec = 0) =>
  n == null ? "—" : n.toLocaleString("es-VE", { minimumFractionDigits: dec, maximumFractionDigits: dec });
const usd = (n: number | null | undefined) => (n == null ? "—" : `$${fmt(n, 2)}`);
const pct = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null || b === 0 ? null : ((a - b) / Math.abs(b)) * 100);
const FORMATO: Record<string, string> = { REELS: "Reels", FEED: "Feed", STORY: "Historias", OTRO: "Otros" };
const COLORES = ["#1e3a8a", "#2563eb", "#38bdf8", "#93c5fd"];

function Cambio({ v }: { v: number | null }) {
  if (v == null) return null;
  return <span className={`text-xs font-medium ${v >= 0 ? "text-sky-600" : "text-red-600"}`}>{v > 0 ? "+" : ""}{fmt(v, 1)} % vs. período anterior</span>;
}

function SinDatos({ reason }: { reason: string | null }) {
  return (
    <p className="flex items-start gap-2 rounded-md bg-sky-50 p-3 text-sm text-blue-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      {reason || "Sin datos en el período"}
    </p>
  );
}

function Tarjeta({ icono: Icono, titulo, valor, cambio, reason }: { icono: any; titulo: string; valor: string; cambio: number | null; reason?: string | null }) {
  return (
    <Card>
      <CardContent className="flex items-start gap-3 p-4">
        <span className="rounded-lg bg-blue-50 p-2 text-blue-700"><Icono className="h-5 w-5" /></span>
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{titulo}</p>
          {reason ? <p className="text-xs text-blue-900">{reason}</p> : <p className="text-2xl font-semibold">{valor}</p>}
          {!reason && <Cambio v={cambio} />}
        </div>
      </CardContent>
    </Card>
  );
}

function Portada({ p }: { p: Pub }) {
  const [rota, setRota] = useState(false);
  return p.portada && !rota ? (
    // La URL la firma Instagram y vence: si falla, se muestra el formato.
    <img src={p.portada} alt="" className="h-full w-full object-cover" onError={() => setRota(true)} />
  ) : (
    <span className="flex h-full w-full items-center justify-center text-sm text-blue-900">{FORMATO[p.formato] ?? p.formato}</span>
  );
}

export default function KpiContenido() {
  const [dias, setDias] = useState("30");
  const [datos, setDatos] = useState<Datos | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");

  const cargar = useCallback(async () => {
    setCargando(true);
    setError("");
    try {
      const hasta = new Date().toLocaleDateString("en-CA", { timeZone: "America/Caracas" });
      const desde = new Date(new Date(`${hasta}T00:00:00Z`).getTime() - (Number(dias) - 1) * 86400000).toISOString().slice(0, 10);
      const r = await fetch(`/api/marketing/kpi-contenido?desde=${desde}&hasta=${hasta}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo cargar");
      setDatos(j);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  }, [dias]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  // El informe mensual es de Leads: Marketing y Contenido no lo tiene.
  const { user } = useAuthStore();
  const veInforme = !esRolMarketingContenido((user as any)?.role);

  const abrirInforme = () => {
    if (!datos) return;
    const base = window.location.pathname.replace(/\/kpi-contenido\/?$/, "");
    window.open(`${base}/informe?fecha_inicio=${datos.desde}&fecha_fin=${datos.hasta}`, "_blank", "noopener");
  };

  const m = datos?.metricas;
  const ant = m?.anterior;

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">KPI de contenido</h1>
          <p className="text-sm text-muted-foreground">
            Instagram {datos?.cuenta ? `@${datos.cuenta}` : ""} y campañas de Meta, contra el período anterior de igual largo.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={dias} onValueChange={setDias}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="7">Últimos 7 días</SelectItem>
              <SelectItem value="30">Últimos 30 días</SelectItem>
              <SelectItem value="90">Últimos 90 días</SelectItem>
            </SelectContent>
          </Select>
          {veInforme && (
            <Button variant="outline" onClick={abrirInforme} disabled={!datos}>
              <FileText className="mr-2 h-4 w-4" /> Informe mensual
            </Button>
          )}
        </div>
      </div>

      {cargando && (
        <div className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Leyendo Instagram y Meta…</div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}

      {datos && !cargando && (
        <>
          {/* Héroe */}
          <div className="grid gap-4 rounded-xl bg-blue-950 p-5 text-white lg:grid-cols-[1fr_1.4fr]">
            <div className="space-y-4">
              <div>
                <p className="text-sm text-sky-200">Alcance del período</p>
                {m?.available ? (
                  <>
                    <p className="text-5xl font-bold">{fmt(m.data.reach)}</p>
                    {pct(m.data.reach, ant?.reach) != null && (
                      <p className="text-sm text-sky-300">{pct(m.data.reach, ant?.reach)! > 0 ? "+" : ""}{fmt(pct(m.data.reach, ant?.reach), 1)} % vs. período anterior</p>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-sky-100">{m?.reason}</p>
                )}
              </div>
              <div className="grid grid-cols-3 gap-3">
                {[
                  { n: "Visualizaciones", v: m?.available ? fmt(m.data.views) : "—" },
                  { n: "Interacciones", v: m?.available ? fmt(m.data.total_interactions) : "—" },
                  { n: "Seguidores ganados", v: datos.seguidoresGanados.available ? fmt(datos.seguidoresGanados.data) : "—" },
                ].map((x) => (
                  <div key={x.n}>
                    <p className="text-xl font-semibold">{x.v}</p>
                    <p className="text-xs text-sky-200">{x.n}</p>
                  </div>
                ))}
              </div>
            </div>
            <div className="min-h-[160px]">
              <p className="mb-1 text-xs text-sky-200">Alcance diario, últimos 30 días</p>
              {datos.alcanceDiario.available ? (
                <ResponsiveContainer width="100%" height={160}>
                  <AreaChart data={datos.alcanceDiario.data}>
                    <defs>
                      <linearGradient id="kpiAlcance" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.6} />
                        <stop offset="100%" stopColor="#38bdf8" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <XAxis dataKey="fecha" tickFormatter={(f) => f.slice(8)} tick={{ fill: "#bae6fd", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(v: number) => [fmt(v), "Alcance"]} labelStyle={{ color: "#172554" }} />
                    <Area type="monotone" dataKey="alcance" stroke="#38bdf8" fill="url(#kpiAlcance)" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <p className="text-sm text-sky-100">{datos.alcanceDiario.reason}</p>
              )}
            </div>
          </div>

          {/* Tarjetas */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tarjeta icono={Heart} titulo="Tasa de interacción" valor={datos.publicaciones.tasa == null ? "—" : `${fmt(datos.publicaciones.tasa, 2)} %`} cambio={datos.publicaciones.variacionTasa} reason={datos.publicaciones.available ? null : datos.publicaciones.reason} />
            <Tarjeta icono={UserRound} titulo="Visitas al perfil" valor={fmt(m?.data?.profile_views)} cambio={pct(m?.data?.profile_views, ant?.profile_views)} reason={m?.available ? null : m?.reason} />
            <Tarjeta icono={MousePointerClick} titulo="Clics al enlace" valor={fmt(m?.data?.website_clicks)} cambio={pct(m?.data?.website_clicks, ant?.website_clicks)} reason={m?.available ? null : m?.reason} />
            <Tarjeta icono={Wallet} titulo="Inversión en campañas" valor={usd(datos.campanas.data.inversion)} cambio={pct(datos.campanas.data.inversion, datos.campanas.inversionAnterior)} reason={datos.campanas.available ? null : datos.campanas.reason} />
          </div>

          {/* Mejores publicaciones */}
          <Card>
            <CardHeader><CardTitle className="text-base">Tus mejores publicaciones</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {!datos.publicaciones.available && <SinDatos reason={datos.publicaciones.reason} />}
              {datos.publicaciones.mejores.length === 0 ? (
                <p className="text-sm text-muted-foreground">No hay publicaciones en el período.</p>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {datos.publicaciones.mejores.map((p, i) => (
                    <a key={p.id} href={p.permalink ?? undefined} target="_blank" rel="noopener noreferrer" className="group overflow-hidden rounded-lg border">
                      <div className="relative aspect-square bg-sky-50">
                        <Portada p={p} />
                        <span className="absolute left-2 top-2 rounded-full bg-blue-950 px-2 py-0.5 text-xs font-semibold text-white">#{i + 1}</span>
                        <span className="absolute right-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-xs text-blue-900">{FORMATO[p.formato] ?? p.formato}</span>
                      </div>
                      <div className="space-y-0.5 p-2 text-xs">
                        <p className="font-semibold text-blue-900">{p.tasa == null ? "—" : `${fmt(p.tasa, 2)} %`} de interacción</p>
                        <p className="text-muted-foreground">Alcance {fmt(p.reach)} · Guardados {fmt(p.saved)}</p>
                        <p className="flex items-center gap-1 text-muted-foreground">
                          {new Date(p.timestamp).toLocaleDateString("es-VE")}
                          {p.permalink && <ExternalLink className="h-3 w-3" />}
                        </p>
                      </div>
                    </a>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Formatos */}
            <Card>
              <CardHeader><CardTitle className="text-base">Formatos ({fmt(datos.publicaciones.cantidad)} publicaciones)</CardTitle></CardHeader>
              <CardContent>
                {datos.publicaciones.formatos.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Sin publicaciones en el período.</p>
                ) : (
                  <div className="flex flex-wrap items-center gap-4">
                    <ResponsiveContainer width={180} height={180}>
                      <PieChart>
                        <Pie data={datos.publicaciones.formatos} dataKey="cantidad" nameKey="formato" innerRadius={50} outerRadius={80}>
                          {datos.publicaciones.formatos.map((f, i) => <Cell key={f.formato} fill={COLORES[i % COLORES.length]} />)}
                        </Pie>
                        <Tooltip formatter={(v: number, n: string) => [fmt(v), FORMATO[n] ?? n]} />
                      </PieChart>
                    </ResponsiveContainer>
                    <ul className="space-y-2 text-sm">
                      {datos.publicaciones.formatos.map((f, i) => (
                        <li key={f.formato} className="flex items-center gap-2">
                          <span className="h-3 w-3 rounded-sm" style={{ background: COLORES[i % COLORES.length] }} />
                          <span className="font-medium">{FORMATO[f.formato] ?? f.formato}</span>
                          <span className="text-muted-foreground">
                            {fmt(f.cantidad)} · {f.tasa == null ? "sin tasa" : `${fmt(f.tasa, 2)} %`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Mejor hora */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Mejor hora para publicar{datos.horarios.mejorHora != null ? `: ${datos.horarios.mejorHora}:00` : ""}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {datos.horarios.available ? (
                  <ResponsiveContainer width="100%" height={180}>
                    <BarChart data={datos.horarios.data.por_hora}>
                      <XAxis dataKey="hora" tick={{ fontSize: 11 }} />
                      <YAxis hide />
                      <Tooltip formatter={(v: number) => [fmt(v), "Seguidores en línea"]} labelFormatter={(h) => `${h}:00`} />
                      <Bar dataKey="seguidores">
                        {datos.horarios.data.por_hora.map((h) => (
                          <Cell key={h.hora} fill={h.hora === datos.horarios.mejorHora ? "#1e3a8a" : "#7dd3fc"} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <SinDatos reason={datos.horarios.reason} />
                )}
                <p className="mt-1 text-xs text-muted-foreground">Promedio de seguidores en línea por hora, últimos 30 días.</p>
              </CardContent>
            </Card>
          </div>

          {/* Campañas */}
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2 text-base"><BarChart3 className="h-4 w-4" /> Campañas de Meta</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              {!datos.campanas.available ? (
                <SinDatos reason={datos.campanas.reason} />
              ) : datos.campanas.data.filas.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sin campañas en el período.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Campaña</TableHead>
                      <TableHead className="text-right">Inversión</TableHead>
                      <TableHead className="text-right">Alcance</TableHead>
                      <TableHead className="text-right">Frecuencia</TableHead>
                      <TableHead className="text-right">CTR</TableHead>
                      <TableHead className="text-right">CPM</TableHead>
                      <TableHead className="text-right">Leads</TableHead>
                      <TableHead className="text-right">Costo por lead</TableHead>
                      <TableHead className="text-right">Ventas</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {datos.campanas.data.filas.map((c) => (
                      <TableRow key={c.nombre}>
                        <TableCell className="max-w-[260px] truncate" title={c.nombre}>{c.nombre}</TableCell>
                        <TableCell className="text-right">{usd(c.inversion)}</TableCell>
                        <TableCell className="text-right">{fmt(c.alcance)}</TableCell>
                        <TableCell className="text-right">{fmt(c.frecuencia, 2)}</TableCell>
                        <TableCell className="text-right">{c.ctr == null ? "—" : `${fmt(c.ctr, 2)} %`}</TableCell>
                        <TableCell className="text-right">{usd(c.cpm)}</TableCell>
                        <TableCell className="text-right">{fmt(c.leads)}</TableCell>
                        <TableCell className="text-right">{usd(c.costoPorLead)}</TableCell>
                        <TableCell className="text-right">{fmt(c.ventas)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground"><Link2 className="h-3 w-3" /> Leads y ventas por campaña, del panel (Venezuela).</p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

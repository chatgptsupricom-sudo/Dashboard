"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle, Award, ChevronDown, ChevronLeft, ChevronRight, Download, FileText, HelpCircle, Layers, Package, Printer, Tag, Target, Trophy,
} from "lucide-react";
import { usePresentationMode } from "@/components/presentacion/presentation-mode-context";
import AyudaSpiff, { useAyudaSpiff } from "@/components/spiff/AyudaSpiff";
import { TablaFacturas } from "@/components/spiff/SoporteVendedor";
import {
  avance, enModo, etiquetaMes, etiquetaTipo, explicacion, fraseRegla, mesActual, moverMes, nombreDeRegla, nombreSede, usd, vigenciaRegla,
  type DetalleSpiff, type SpiffVendedor,
} from "@/lib/spiff/presentacion";
import type { ReglaSpiff } from "@/lib/spiff/calculo";
import { excelSoporte, imprimirSoporte } from "@/lib/spiff/soporte";

interface Respuesta {
  mes: string;
  companyId: number;
  reglas: ReglaSpiff[];
  yo: SpiffVendedor | null;
  posicion: number;
  vendedores: number;
}

const MESES = Array.from({ length: 24 }, (_, i) => moverMes(mesActual(), -i));

function Barra({ valor }: { valor: number }) {
  return (
    <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
      <div className="h-full rounded-full bg-amber-500 transition-all" style={{ width: `${Math.min(100, Math.max(0, valor * 100))}%` }} />
    </div>
  );
}

/**
 * El spiff del vendedor: cuánto lleva en el mes, cada regla dicha en palabras
 * con lo que le falta para la próxima meta, y sus facturas como soporte.
 */
export default function MiSpiff() {
  const { isPresentationMode } = usePresentationMode();
  const oculto = (s: string) => (isPresentationMode ? "$•••" : s);
  const [mes, setMes] = useState(mesActual);
  const [resp, setResp] = useState<Respuesta | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [recarga, setRecarga] = useState(0);
  const [abierta, setAbierta] = useState<number | null>(null);
  const { ayuda, abrirAyuda, cerrarAyuda } = useAyudaSpiff();

  useEffect(() => {
    let cancelado = false;
    setCargando(true);
    setError("");
    setAbierta(null);
    fetch(`/api/vendedores/spiff?${new URLSearchParams({ mes })}`, { credentials: "include" })
      .then(async (r) => {
        const json = await r.json().catch(() => null);
        if (cancelado) return;
        if (r.ok && json?.success) setResp(json);
        else { setResp(null); setError(json?.error || "No se pudo calcular tu spiff."); }
      })
      .catch(() => { if (!cancelado) { setResp(null); setError("No se pudo calcular tu spiff."); } })
      .finally(() => { if (!cancelado) setCargando(false); });
    return () => { cancelado = true; };
  }, [mes, recarga]);

  // Cada regla del mes con lo que lleva el vendedor (o nada), ganadas primero y luego las más cerca.
  const reglas = useMemo(() => {
    const mio = new Map<number, DetalleSpiff>((resp?.yo?.detalle || []).map((d) => [d.reglaId, d]));
    return (resp?.reglas || [])
      .map((r) => ({ regla: r, d: mio.get(r.id) || null }))
      .sort((a, b) =>
        (b.d?.spiff || 0) - (a.d?.spiff || 0)
        || (b.d ? avance(b.d).parte : -1) - (a.d ? avance(a.d).parte : -1)
        || a.regla.brand_name.localeCompare(b.regla.brand_name));
  }, [resp]);

  const yo = resp?.yo || null;
  const total = yo?.totalSpiff || 0;
  // La regla donde está más cerca de ganar otra meta.
  const masCerca = reglas
    .filter((x) => x.d && x.d.vendido > 0)
    .sort((a, b) => avance(b.d!).parte - avance(a.d!).parte)[0];
  const mesAbierto = mes >= mesActual();
  const ctx = { mes, companyId: resp?.companyId ?? null };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-amber-50 rounded-2xl"><Award size={26} className="text-amber-600" /></div>
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">Mi spiff</h1>
            <p className="text-sm text-slate-500">Lo que ganas por cada meta de venta que completas en las marcas y productos con regla.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {resp?.companyId ? (
            <span className="h-10 inline-flex items-center px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm font-medium text-slate-700">{nombreSede(resp.companyId)}</span>
          ) : null}
          <div className="flex items-center h-10 rounded-xl border border-slate-200 bg-white">
            <button onClick={() => setMes((m) => moverMes(m, -1))} className="h-full px-2 hover:bg-slate-50 rounded-l-xl" aria-label="Mes anterior"><ChevronLeft size={16} /></button>
            <select value={mes} onChange={(e) => setMes(e.target.value)} className="h-full bg-transparent px-1 text-sm font-semibold text-slate-700 outline-none cursor-pointer" aria-label="Mes">
              {(MESES.includes(mes) ? MESES : [mes, ...MESES]).map((m) => <option key={m} value={m}>{etiquetaMes(m)}</option>)}
            </select>
            <button onClick={() => setMes((m) => moverMes(m, 1))} disabled={mes >= mesActual()} className="h-full px-2 hover:bg-slate-50 rounded-r-xl disabled:opacity-30" aria-label="Mes siguiente"><ChevronRight size={16} /></button>
          </div>
          {!ayuda && (
            <button onClick={abrirAyuda} className="h-10 inline-flex items-center gap-1.5 px-3 rounded-xl border border-slate-200 bg-white text-sm text-slate-600 hover:bg-slate-50">
              <HelpCircle size={15} /> ¿Cómo funciona?
            </button>
          )}
        </div>
      </div>

      {ayuda && <AyudaSpiff onCerrar={cerrarAyuda} />}

      {cargando && !resp ? (
        <div className="space-y-3 animate-pulse">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">{[0, 1, 2].map((i) => <div key={i} className="h-24 rounded-2xl bg-slate-100" />)}</div>
          <div className="h-48 rounded-2xl bg-slate-100" />
          <p className="text-center text-xs text-slate-400">Calculando con tus facturas de Odoo del mes…</p>
        </div>
      ) : error ? (
        <div className="flex flex-col items-center gap-3 py-14 text-center rounded-2xl border border-slate-200 bg-white">
          <AlertTriangle className="text-amber-500" size={26} />
          <p className="text-sm text-slate-600">{error}</p>
          <button onClick={() => setRecarga((n) => n + 1)} className="h-8 px-3 rounded-lg border border-slate-200 text-sm hover:bg-slate-50">Reintentar</button>
        </div>
      ) : resp ? (
        <div className={`space-y-5 ${cargando ? "opacity-60 pointer-events-none" : ""}`}>
          {mesAbierto && (
            <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-800">
              {etiquetaMes(mes)} todavía no cierra: lo que llevas sube con cada factura nueva y baja con cada nota de crédito, hasta el último día del mes.
            </div>
          )}

          {resp.reglas.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white px-4 py-12 text-center text-sm text-slate-500">
              No hay reglas de spiff en {etiquetaMes(mes).toLowerCase()}. Cuando Gerencia publique una, aquí verás cuánto te falta para ganarla.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
                  <p className="flex items-center gap-2 text-xs font-medium text-emerald-800"><Award size={14} /> {mesAbierto ? "Llevas ganado" : "Ganaste"} en {etiquetaMes(mes).toLowerCase()}</p>
                  <p className="mt-1 text-3xl font-bold tabular-nums text-emerald-700">{oculto(usd(total))}</p>
                  <p className="text-xs text-emerald-800/80">{yo ? `${yo.detalle.filter((d) => d.spiff > 0).length} de ${resp.reglas.length} regla(s) con meta completa` : "Sin ventas en las reglas del mes"}</p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <p className="flex items-center gap-2 text-xs font-medium text-slate-500"><Trophy size={14} className="text-violet-500" /> Tu posición en la sede</p>
                  <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900">
                    {resp.posicion > 0 ? <>#{resp.posicion}<span className="text-base font-medium text-slate-400"> de {resp.vendedores}</span></> : "–"}
                  </p>
                  <p className="text-xs text-slate-500">Por spiff ganado en el mes</p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4 min-w-0">
                  <p className="flex items-center gap-2 text-xs font-medium text-slate-500"><Target size={14} className="text-rose-500" /> Lo más cerca de ganar</p>
                  {masCerca?.d ? (
                    <>
                      <p className="mt-1 text-lg font-bold text-slate-900 truncate">{nombreDeRegla(masCerca.regla)}</p>
                      <p className="text-xs text-slate-600">
                        Te faltan <b>{isPresentationMode ? "•••" : enModo(masCerca.d.modo, avance(masCerca.d).falta, 0)}</b> para ganar {oculto(usd(masCerca.d.spiffPorMeta, 0))} más.
                      </p>
                    </>
                  ) : (
                    <p className="mt-1 text-sm text-slate-500">Vende de alguna marca o producto con regla para empezar a sumar.</p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">Reglas del mes</h2>
                {yo && yo.detalle.length > 0 && !isPresentationMode && (
                  <div className="flex flex-wrap gap-2">
                    <button onClick={() => excelSoporte([yo], ctx, yo.nombre)} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50">
                      <Download size={15} /> Mi soporte en Excel
                    </button>
                    <button onClick={() => imprimirSoporte([yo], ctx)} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50">
                      <Printer size={15} /> Imprimir o PDF
                    </button>
                  </div>
                )}
              </div>

              <div className="grid gap-3 lg:grid-cols-2">
                {reglas.map(({ regla: r, d }) => {
                  const modo = r.modo === "cantidad" ? "cantidad" : "monto";
                  const a = d ? avance(d) : { parte: 0, falta: r.target_amount };
                  const expandida = abierta === r.id;
                  const facturas = d?.facturas?.length || 0;
                  return (
                    <article key={r.id} className={`rounded-2xl border bg-white ${expandida ? "lg:col-span-2" : ""} ${d && d.spiff > 0 ? "border-emerald-200" : "border-slate-200"}`}>
                      <div className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                              {r.tipo === "producto" ? <Package size={12} /> : r.tipo === "categoria" ? <Layers size={12} /> : <Tag size={12} />} {etiquetaTipo(r.tipo)}
                            </p>
                            <h3 className="font-semibold text-slate-900 truncate" title={nombreDeRegla(r)}>{nombreDeRegla(r)}</h3>
                            <p className="text-sm text-slate-700">{isPresentationMode ? "Regla del mes" : `${fraseRegla(r)}.`}</p>
                            <p className="text-xs text-slate-400">{vigenciaRegla(r)}.</p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-[11px] text-slate-500">Ganado</p>
                            <p className={`text-xl font-bold tabular-nums ${d && d.spiff > 0 ? "text-emerald-700" : "text-slate-300"}`}>{oculto(usd(d?.spiff || 0, 0))}</p>
                          </div>
                        </div>

                        {!isPresentationMode && (
                          <p className="text-xs text-slate-600">
                            {d ? explicacion(d) : `Todavía no vendes de esta regla este mes. La primera meta es ${enModo(modo, r.target_amount, 0)} y paga ${usd(r.spiff_amount, 0)}.`}
                          </p>
                        )}

                        <div className="space-y-1">
                          <Barra valor={a.parte} />
                          <div className="flex justify-between gap-2 text-[11px] text-slate-500">
                            <span>{d ? `${d.metasCumplidas} meta(s) completa(s)` : "Sin ventas aún"}</span>
                            {!isPresentationMode && <span>Faltan {enModo(modo, a.falta, 0)} para +{usd(r.spiff_amount, 0)}</span>}
                          </div>
                        </div>

                        {facturas > 0 && !isPresentationMode && (
                          <button onClick={() => setAbierta(expandida ? null : r.id)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 hover:underline">
                            <FileText size={13} /> {expandida ? "Ocultar mis facturas" : `Ver mis facturas (${facturas})`}
                            <ChevronDown size={13} className={`transition-transform ${expandida ? "rotate-180" : ""}`} />
                          </button>
                        )}
                      </div>
                      {expandida && d && <div className="px-4 pb-4"><TablaFacturas d={d} /></div>}
                    </article>
                  );
                })}
              </div>

              <p className="text-[11px] leading-relaxed text-slate-400">
                Solo cuentan tus facturas de Odoo dentro de las fechas de cada regla, y solo las líneas de esa marca o producto; las notas de crédito restan. Es el mismo cálculo con el que Administración paga el spiff.
              </p>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

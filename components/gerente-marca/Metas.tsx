"use client";

import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Flag, Gauge, History, Target, TrendingUp } from "lucide-react";
import { descargarExcel } from "@/lib/excel";
import { variacion } from "@/lib/gerente-marca/comparacion";
import { ESTADOS_META, etiquetaAsignacion, nombreSedeGerente, type DatosMetas } from "@/lib/gerente-marca/tipos";
import {
  Aviso, BotonExcel, BotonRecargar, Cargando, dinero, dineroCorto, Encabezado, MarcasEnVista, nombreMes, porcentaje,
  SelectorGerente, SelectorSede, Tarjeta, textoRangoAnterior, useDatos, useFiltros, Variacion,
} from "./comunes";

/**
 * Meta del mes del Gerente de Marca: la meta que pone el SuperAdmin en Metas
 * por marca, lo vendido, cuánto va al día, la proyección y lo que falta, y el
 * mismo período del año anterior. Datos: /api/gerente-marca/metas.
 */

const MIN_MES = "2026-04";
const MES_VALIDO = /^\d{4}-(0[1-9]|1[0-2])$/;
const mesHoy = () => new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 7);
const moverMes = (mes: string, delta: number) => {
  const [y, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

/** Barra de cumplimiento: llena hasta 100 % y marca dónde debería ir al día. */
function Barra({ pct, alDia }: { pct: number | null; alDia?: number | null }) {
  const color = pct == null ? "bg-slate-300" : pct >= 100 ? "bg-emerald-500" : pct >= 70 ? "bg-amber-500" : "bg-red-500";
  return (
    <div className="relative h-2 w-full rounded-full bg-slate-100 overflow-hidden">
      <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.min(100, Math.max(0, pct ?? 0))}%` }} />
      {alDia != null && alDia > 0 && alDia < 100 && (
        <div className="absolute top-0 h-full w-0.5 bg-slate-700" style={{ left: `${alDia}%` }} title="Donde debería ir hoy" />
      )}
    </div>
  );
}

export function Metas() {
  const f = useFiltros();
  const [mes, setMes] = useState(mesHoy);
  const { data, cargando, error, recargar } = useDatos<DatosMetas>(`/api/gerente-marca/metas?${f.query}&mes=${mes}`);

  const actual = mesHoy();
  const t = data?.totales;
  const sinMetas = data && t!.marcasConMeta === 0;
  const variasSedes = (data?.sedes.length ?? 0) > 1;
  const enCurso = data?.periodo.estado === "en_curso";

  const exportar = () => {
    if (!data) return;
    descargarExcel(`meta-del-mes-${data.mes}`, [
      {
        nombre: "Meta del mes",
        filas: data.marcas.map((m) => ({
          Marca: etiquetaAsignacion(m),
          Estado: ESTADOS_META[m.estado].etiqueta,
          "Meta USD": m.meta ?? "",
          "Vendido USD": m.vendido,
          ...(m.linea === "computo" ? { "De eso, Cómputo Corporativo USD": m.vendidoLinea ?? 0 } : { "De eso, Cómputo Corporativo USD": "" }),
          "% cumplimiento": m.cumplimiento ?? "",
          "% al día": m.cumplimientoAlDia ?? "",
          "Proyección USD": m.proyeccion ?? "",
          "Falta USD": m.falta ?? "",
          "Ritmo necesario por día hábil USD": m.ritmoNecesario ?? "",
          Unidades: m.unidades,
          ...Object.fromEntries(m.porSede.flatMap((s) => [
            [`Meta ${nombreSedeGerente(s.companyId)} USD`, s.meta ?? ""],
            [`Vendido ${nombreSedeGerente(s.companyId)} USD`, s.vendido],
          ])),
          ...(data.anioAnterior ? {
            [`Año anterior USD (${data.anioAnterior.desde} a ${data.anioAnterior.hasta})`]: m.anioAnterior ?? 0,
            "Variación vs año anterior %": variacion(m.vendido, m.anioAnterior) ?? "",
          } : {}),
        })),
      },
    ]);
  };

  return (
    <div className="space-y-6">
      <Encabezado icono={Target} titulo="Meta del mes" subtitulo="Cuánto llevan vendido mis marcas contra su meta">
        {f.esSuper && <SelectorGerente gerente={f.gerente} setGerente={f.setGerente} />}
        <SelectorSede sede={f.sede} setSede={f.setSede} />
        <div className="bg-white border rounded-xl p-1 flex items-center shadow-sm">
          <button onClick={() => setMes(moverMes(mes, -1))} disabled={mes <= MIN_MES} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 disabled:opacity-30" aria-label="Mes anterior"><ChevronLeft size={16} /></button>
          <label className="flex items-center gap-2 px-2 text-sm font-bold text-slate-700 cursor-pointer">
            <CalendarDays size={15} className="text-slate-400" />
            <input
              type="month"
              value={mes}
              min={MIN_MES}
              max={actual}
              aria-label="Mes"
              onChange={(e) => { const v = e.target.value; if (MES_VALIDO.test(v) && v >= MIN_MES && v <= actual) setMes(v); }}
              className="bg-transparent outline-none cursor-pointer"
            />
          </label>
          <button onClick={() => setMes(moverMes(mes, 1))} disabled={mes >= actual} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 disabled:opacity-30" aria-label="Mes siguiente"><ChevronRight size={16} /></button>
        </div>
        <BotonRecargar onClick={recargar} cargando={cargando} />
        <BotonExcel onClick={exportar} disabled={!data || cargando} />
      </Encabezado>

      {error && <Aviso error={error} onReintentar={recargar} />}

      {cargando && !data ? (
        <Cargando texto="Leyendo las ventas del mes de Odoo…" />
      ) : data && t ? (
        <div className={`space-y-6 transition-opacity ${cargando ? "opacity-60 pointer-events-none" : ""}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <MarcasEnVista asignaciones={data.asignaciones} sedes={data.sedes} esSuper={f.esSuper} />
            <p className="text-xs font-semibold text-slate-600">
              {nombreMes(data.mes)}
              {enCurso && ` · ${data.periodo.diasTranscurridos} de ${data.periodo.diasHabiles} días hábiles`}
            </p>
          </div>

          {sinMetas && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              {f.esSuper
                ? <>Las metas de {nombreMes(data.mes).toLowerCase()} para estas marcas todavía no están cargadas. Cárgalas en <b>Ventas › Metas por marca</b> y aquí sale el cumplimiento.</>
                : <>Las metas de {nombreMes(data.mes).toLowerCase()} todavía no están cargadas. Cuando la Dirección las cargue, aquí ves cuánto llevas contra ellas. Mientras, ves lo vendido y la comparación con el año anterior.</>}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <Tarjeta
              icono={Target}
              titulo="Meta del mes"
              valor={t.marcasConMeta > 0 ? dineroCorto(t.meta) : "Sin meta"}
              pie={t.marcasConMeta > 0 ? `${t.marcasConMeta} de ${data.marcas.length} marcas con meta` : "Todavía no cargada"}
              acento="bg-blue-50 text-blue-600"
            />
            <Tarjeta
              icono={Gauge}
              titulo="Cumplimiento"
              valor={porcentaje(t.cumplimiento)}
              pie={t.marcasConMeta > 0
                ? <>{dineroCorto(t.vendidoConMeta)} vendido{enCurso && t.cumplimientoAlDia != null ? <> · al día {porcentaje(t.cumplimientoAlDia)}</> : null}</>
                : `${dineroCorto(t.vendido)} vendido en el mes`}
              acento="bg-emerald-50 text-emerald-600"
            />
            <Tarjeta
              icono={Flag}
              titulo={enCurso ? "Falta" : "Quedó faltando"}
              valor={t.falta != null ? dineroCorto(t.falta) : "—"}
              pie={enCurso && t.ritmoNecesario != null
                ? `${dineroCorto(t.ritmoNecesario)} por día hábil para llegar`
                : enCurso && t.proyeccion != null ? `Proyección: ${dineroCorto(t.proyeccion)}` : "De las marcas con meta"}
              acento="bg-amber-50 text-amber-600"
            />
            <Tarjeta
              icono={History}
              titulo="Año anterior"
              valor={t.anioAnterior != null ? dineroCorto(t.anioAnterior) : "—"}
              pie={data.anioAnterior && t.anioAnterior != null
                ? <><Variacion v={variacion(t.vendido, t.anioAnterior)} /> {textoRangoAnterior(data.anioAnterior)}</>
                : "No se pudo leer"}
              acento="bg-violet-50 text-violet-600"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2">
              <TrendingUp size={16} className="text-blue-600" />
              <h2 className="text-sm font-bold text-slate-800">Por marca</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50">
                  <tr className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    <th className="px-3 py-2.5 text-left">Marca</th>
                    <th className="px-3 py-2.5 text-left">Estado</th>
                    <th className="px-3 py-2.5 text-right">Meta</th>
                    <th className="px-3 py-2.5 text-right">Vendido</th>
                    <th className="px-3 py-2.5 text-left min-w-[170px]">Cumplimiento</th>
                    {enCurso && <th className="px-3 py-2.5 text-right" title="Vendido ÷ lo que debería llevar a hoy según los días hábiles">Al día</th>}
                    {enCurso && <th className="px-3 py-2.5 text-right" title="Si sigue al mismo ritmo hasta fin de mes">Proyección</th>}
                    <th className="px-3 py-2.5 text-right">Falta</th>
                    {enCurso && <th className="px-3 py-2.5 text-right" title="Lo que falta ÷ los días hábiles que quedan">Por día hábil</th>}
                    {data.anioAnterior && <th className="px-3 py-2.5 text-right" title={`Lo vendido ${textoRangoAnterior(data.anioAnterior)}`}>Año anterior</th>}
                    {data.anioAnterior && <th className="px-3 py-2.5 text-right">Variación</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.marcas.map((m) => {
                    const estado = ESTADOS_META[m.estado];
                    return (
                      <tr key={m.marcaId} className="tabular-nums align-top">
                        <td className="px-3 py-2.5 min-w-[180px]">
                          <p className="font-semibold text-slate-800 whitespace-nowrap">{etiquetaAsignacion(m)}</p>
                          {m.linea === "computo" && m.vendidoLinea != null && (
                            <p className="text-[11px] text-slate-500" title="La meta es de toda la marca; esto es lo de tu línea">
                              Tu línea Cómputo: {dinero(m.vendidoLinea)}
                            </p>
                          )}
                          {variasSedes && (
                            <p className="text-[11px] text-slate-400">
                              {m.porSede.map((s) => `${nombreSedeGerente(s.companyId)} ${s.meta ? porcentaje(s.cumplimiento) : dineroCorto(s.vendido)}`).join(" · ")}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5"><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${estado.clase}`}>{estado.etiqueta}</span></td>
                        <td className="px-3 py-2.5 text-right">{m.meta != null ? dinero(m.meta) : <span className="text-slate-400">—</span>}</td>
                        <td className="px-3 py-2.5 text-right font-semibold">{dinero(m.vendido)}</td>
                        <td className="px-3 py-2.5">
                          {m.meta != null ? (
                            <div className="flex items-center gap-2">
                              <div className="flex-1"><Barra pct={m.cumplimiento} alDia={enCurso ? data.periodo.avance : null} /></div>
                              <span className="text-xs text-slate-600 w-12 text-right">{porcentaje(m.cumplimiento)}</span>
                            </div>
                          ) : <span className="text-xs text-slate-400">Sin meta</span>}
                        </td>
                        {enCurso && <td className="px-3 py-2.5 text-right">{porcentaje(m.cumplimientoAlDia)}</td>}
                        {enCurso && <td className="px-3 py-2.5 text-right text-slate-600">{m.proyeccion != null ? dinero(m.proyeccion) : "—"}</td>}
                        <td className="px-3 py-2.5 text-right">{m.falta != null ? dinero(m.falta) : "—"}</td>
                        {enCurso && <td className="px-3 py-2.5 text-right text-slate-600">{m.ritmoNecesario != null ? dinero(m.ritmoNecesario) : "—"}</td>}
                        {data.anioAnterior && <td className="px-3 py-2.5 text-right text-slate-500">{m.anioAnterior != null ? dinero(m.anioAnterior) : "—"}</td>}
                        {data.anioAnterior && <td className="px-3 py-2.5 text-right"><Variacion v={variacion(m.vendido, m.anioAnterior)} /></td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="text-xs text-slate-500 space-y-1">
            <p>La meta es la que pone la Dirección en Metas por marca, por sede y por marca entera. Lo vendido es sin IVA y sin las ventas entre sedes; las notas de crédito restan.</p>
            {enCurso && <p>«Al día» compara lo vendido con la parte de la meta que corresponde a los días hábiles que ya pasaron; la rayita en la barra marca dónde debería ir hoy.</p>}
            {data.anioAnterior && (
              <p>
                El año anterior es lo vendido {textoRangoAnterior(data.anioAnterior)}.
                {data.anioAnterior.conSmartbit && ` Antes de abril de 2026 sale del histórico de Smartbit${data.sedes.includes(10) ? " (en Caracas, el monto por producto es estimado)" : ""}.`}
              </p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

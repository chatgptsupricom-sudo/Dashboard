"use client";

import { useMemo, useState } from "react";
import { ArrowRight, Award, Download, FileText, Printer, Search, Target, Users } from "lucide-react";
import {
  UMBRAL_CERCA, documentosDe, enModo, etiquetaMes, mesActual, nombreRegla, usd,
  type SpiffVendedor,
} from "@/lib/spiff/presentacion";
import { excelSoporte, imprimirSoporte } from "@/lib/spiff/soporte";

function Tarjeta({ icono, titulo, valor, detalle }: { icono: React.ReactNode; titulo: string; valor: React.ReactNode; detalle?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 min-w-0">
      <div className="flex items-center gap-2 text-xs font-medium text-slate-500">{icono} {titulo}</div>
      <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums truncate">{valor}</p>
      {detalle && <p className="text-xs text-slate-500 truncate">{detalle}</p>}
    </div>
  );
}

/**
 * Quién cobra spiff en el mes y cuánto, con el soporte de cada uno (las
 * facturas) a un clic, y el soporte de todos en Excel o para imprimir.
 */
export default function PagosDelMes({
  vendedores, reglasDelMes, mes, companyId, onVerSoporte,
}: {
  vendedores: SpiffVendedor[];
  reglasDelMes: number;
  mes: string;
  companyId: number | null;
  onVerSoporte: (nombre: string) => void;
}) {
  const [busqueda, setBusqueda] = useState("");
  const [verTodos, setVerTodos] = useState(false);
  const [verAsistentes, setVerAsistentes] = useState(false);

  const base = useMemo(() => vendedores.filter((v) => verAsistentes || !v.excluido), [vendedores, verAsistentes]);
  const conSpiff = base.filter((v) => v.totalSpiff > 0);
  const conVentaEnReglas = base.filter((v) => v.detalle.length > 0);
  const cerca = conVentaEnReglas.filter((v) => v.totalSpiff <= 0 && v.detalle.some((d) => d.vendido >= d.meta * UMBRAL_CERCA));
  const total = conSpiff.reduce((s, v) => s + v.totalSpiff, 0);
  const reglasQuePagaron = new Set(conSpiff.flatMap((v) => v.detalle.filter((d) => d.spiff > 0).map((d) => d.reglaId))).size;

  const lista = (verTodos ? conVentaEnReglas : conSpiff)
    .filter((v) => !busqueda.trim() || v.nombre.toLowerCase().includes(busqueda.trim().toLowerCase()));
  const ctx = { mes, companyId };
  const mesAbierto = mes >= mesActual();

  return (
    <div className="space-y-5">
      {mesAbierto && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-800">
          {etiquetaMes(mes)} todavía no cierra: los montos cambian con cada factura o nota de crédito nueva hasta el último día del mes.
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tarjeta icono={<Award size={14} className="text-amber-500" />} titulo="Total a pagar" valor={usd(total)} detalle={`${reglasQuePagaron} de ${reglasDelMes} regla(s) del mes pagaron`} />
        <Tarjeta
          icono={<Users size={14} className="text-emerald-500" />}
          titulo="Vendedores que cobran"
          valor={<>{conSpiff.length}<span className="text-base font-medium text-slate-400"> / {conVentaEnReglas.length}</span></>}
          detalle="de los que vendieron algo con regla"
        />
        <Tarjeta icono={<FileText size={14} className="text-sky-500" />} titulo="Facturas de soporte" valor={documentosDe(conSpiff)} detalle="facturas y NC detrás de lo que se paga" />
        <Tarjeta icono={<Target size={14} className="text-rose-500" />} titulo="Cerca de cobrar" valor={cerca.length} detalle={`sin spiff, pero con ${UMBRAL_CERCA * 100}% o más de una meta`} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-64">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar vendedor"
            className="h-9 w-full rounded-xl border border-slate-200 bg-white pl-8 pr-3 text-sm outline-none focus:border-amber-400"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => excelSoporte(lista, ctx)}
            disabled={lista.length === 0}
            className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download size={15} /> Soporte en Excel
          </button>
          <button
            onClick={() => imprimirSoporte(lista, ctx)}
            disabled={lista.length === 0}
            className="inline-flex items-center gap-2 h-9 px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Printer size={15} /> Imprimir o PDF
          </button>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        {lista.length === 0 ? (
          <div className="px-4 py-12 text-center text-sm text-slate-500">
            {busqueda.trim()
              ? "Ningún vendedor con ese nombre."
              : verTodos
                ? "Nadie vendió de las marcas o productos con regla este mes."
                : "Nadie completó una meta de spiff este mes."}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {lista.map((v) => {
              const ganadas = v.detalle.filter((d) => d.spiff > 0);
              const facturas = documentosDe([v]);
              return (
                <li key={v.nombre}>
                  <button onClick={() => onVerSoporte(v.nombre)} className="w-full text-left px-4 py-3 hover:bg-amber-50/40 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-slate-900">
                        {v.nombre}
                        {v.excluido && <span className="ml-2 text-[10px] font-semibold uppercase text-slate-400">asistente</span>}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {ganadas.map((d) => (
                          <span key={d.reglaId} className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-600/20">
                            {nombreRegla(d.marca, d.producto)}
                            <span className="text-amber-600">{d.metasCumplidas}× = {usd(d.spiff, 0)}</span>
                          </span>
                        ))}
                        {ganadas.length === 0 && (
                          <span className="text-xs text-slate-500">
                            Sin meta completa · lo más cerca: {(() => {
                              const d = [...v.detalle].sort((a, b) => b.vendido / b.meta - a.vendido / a.meta)[0];
                              return d ? `${nombreRegla(d.marca, d.producto)}, ${enModo(d.modo, d.vendido, 0)} de ${enModo(d.modo, d.meta, 0)}` : "—";
                            })()}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                      <span className="text-xs text-slate-500">{facturas} {facturas === 1 ? "factura" : "facturas"}</span>
                      <span className={`w-28 text-right text-lg font-bold tabular-nums ${v.totalSpiff > 0 ? "text-emerald-700" : "text-slate-400"}`}>{usd(v.totalSpiff)}</span>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">Soporte <ArrowRight size={13} /></span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={verTodos} onChange={(e) => setVerTodos(e.target.checked)} className="rounded" />
          Ver también a quienes vendieron pero no completaron una meta
        </label>
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={verAsistentes} onChange={(e) => setVerAsistentes(e.target.checked)} className="rounded" />
          Incluir asistentes y cuentas internas
        </label>
      </div>
    </div>
  );
}

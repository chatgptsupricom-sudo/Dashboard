"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Award, ChevronLeft, ChevronRight, HelpCircle, Loader2 } from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import PagosDelMes from "@/components/spiff/PagosDelMes";
import ReglasSpiff from "@/components/spiff/ReglasSpiff";
import SoporteVendedor from "@/components/spiff/SoporteVendedor";
import AyudaSpiff, { useAyudaSpiff } from "@/components/spiff/AyudaSpiff";
import {
  SEDES, estadoRegla, etiquetaMes, mesActual, moverMes, nombreSede, usd,
  type ReglaSede, type SpiffVendedor,
} from "@/lib/spiff/presentacion";
import type { ResumenSpiff } from "@/lib/spiff/calculo";

interface Respuesta {
  data: ResumenSpiff;
  reglas: ReglaSede[];
  companyId: number;
  eligeSede: boolean;
  puedeEditar: boolean;
}

const MESES = Array.from({ length: 24 }, (_, i) => moverMes(mesActual(), -i));

/**
 * Sección Spiff: lo que se paga en el mes (con el soporte de facturas de cada
 * vendedor) y las reglas. La misma para SuperAdmin, BI, Gerencia de Ventas,
 * Asistente de Ventas, Gerente de Operaciones y Administración: la API decide
 * la sede (quién la elige, quién queda en la suya) y si se editan reglas.
 */
export default function SpiffSeccion({ readonly = false }: { readonly?: boolean }) {
  const [mes, setMes] = useState(mesActual);
  const [sede, setSede] = useState<number | null>(null);
  const [resp, setResp] = useState<Respuesta | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [recarga, setRecarga] = useState(0);
  const [pestana, setPestana] = useState<"pagos" | "reglas">("pagos");
  const [soporteDe, setSoporteDe] = useState<string | null>(null);
  const { ayuda, abrirAyuda, cerrarAyuda } = useAyudaSpiff();

  useEffect(() => {
    let cancelado = false;
    setCargando(true);
    setError("");
    const params = new URLSearchParams({ mes });
    if (sede) params.set("company_id", String(sede));
    fetch(`/api/gerente_venta/spiff/resumen?${params}`, { credentials: "include" })
      .then(async (r) => {
        const json = await r.json().catch(() => null);
        if (cancelado) return;
        if (r.ok && json?.success) {
          setResp(json);
          if (!sede && json.companyId) setSede(Number(json.companyId));
        } else {
          setResp(null);
          setError(json?.error || "No se pudo calcular el spiff del mes.");
        }
      })
      .catch(() => { if (!cancelado) { setResp(null); setError("No se pudo calcular el spiff del mes."); } })
      .finally(() => { if (!cancelado) setCargando(false); });
    return () => { cancelado = true; };
    // `sede` se completa con la respuesta: no vuelve a pedir si es la misma.
  }, [mes, sede, recarga]); // eslint-disable-line react-hooks/exhaustive-deps

  const recargar = useCallback(() => setRecarga((n) => n + 1), []);
  const vendedores = resp?.data.vendedores || [];
  const soporte = soporteDe ? vendedores.find((v) => v.nombre === soporteDe) || null : null;
  const totalPagar = vendedores.filter((v) => !v.excluido).reduce((s, v) => s + v.totalSpiff, 0);
  const puedeEditar = !readonly && !!resp?.puedeEditar;
  const reglasVigentes = (resp?.reglas || []).filter((r) => estadoRegla(r) === "vigente").length;

  return (
    <div className="space-y-5">
      {/* Encabezado */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-amber-50 rounded-2xl"><Award size={26} className="text-amber-600" /></div>
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">Spiff</h1>
            <p className="text-sm text-slate-500">Bono que gana cada vendedor por cada meta de venta que completa en una marca o producto.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {resp?.eligeSede ? (
            <select
              value={sede ?? ""}
              onChange={(e) => { setSede(Number(e.target.value) || null); setSoporteDe(null); }}
              className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700"
              aria-label="Sede"
            >
              {SEDES.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            </select>
          ) : sede ? (
            <span className="h-10 inline-flex items-center px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm font-medium text-slate-700">{nombreSede(sede)}</span>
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

      {/* Pestañas */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200">
        {([
          ["pagos", "Pagos del mes", resp ? usd(totalPagar, 0) : null],
          ["reglas", "Reglas", resp ? `${reglasVigentes} vigente${reglasVigentes === 1 ? "" : "s"}` : null],
        ] as const).map(([id, label, extra]) => (
          <button
            key={id}
            onClick={() => setPestana(id)}
            className={`-mb-px inline-flex items-center gap-2 px-4 h-10 border-b-2 text-sm font-semibold transition-colors ${pestana === id ? "border-amber-600 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-700"}`}
          >
            {label}
            {extra && <span className={`rounded-md px-1.5 py-0.5 text-[11px] tabular-nums ${pestana === id ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-500"}`}>{extra}</span>}
          </button>
        ))}
        {readonly && <span className="ml-auto pb-1 text-xs text-slate-400">Solo lectura</span>}
      </div>

      {cargando && !resp ? (
        <div className="space-y-3 animate-pulse">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[0, 1, 2, 3].map((i) => <div key={i} className="h-20 rounded-2xl bg-slate-100" />)}</div>
          <div className="h-64 rounded-2xl bg-slate-100" />
          <p className="text-center text-xs text-slate-400">Calculando con las facturas de Odoo del mes…</p>
        </div>
      ) : error ? (
        <div className="flex flex-col items-center gap-3 py-14 text-center rounded-2xl border border-slate-200 bg-white">
          <AlertTriangle className="text-amber-500" size={26} />
          <p className="text-sm text-slate-600">{error}</p>
          <button onClick={recargar} className="h-8 px-3 rounded-lg border border-slate-200 text-sm hover:bg-slate-50">Reintentar</button>
        </div>
      ) : resp ? (
        <div className={`relative ${cargando ? "opacity-60 pointer-events-none" : ""}`}>
          {cargando && (
            <div className="absolute inset-x-0 top-2 z-10 flex justify-center">
              <span className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-xs text-slate-600 shadow"><Loader2 size={13} className="animate-spin" /> Actualizando…</span>
            </div>
          )}
          {pestana === "pagos" ? (
            resp.data.reglas === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-12 text-center text-sm text-slate-500">
                No hubo reglas de spiff vigentes en {etiquetaMes(mes).toLowerCase()} en {nombreSede(sede)}, así que no hay nada que pagar.
                {puedeEditar && <> <button onClick={() => setPestana("reglas")} className="font-semibold text-amber-700 hover:underline">Ir a Reglas</button></>}
              </div>
            ) : (
              <PagosDelMes vendedores={vendedores} reglasDelMes={resp.data.reglas} mes={mes} companyId={sede} onVerSoporte={setSoporteDe} />
            )
          ) : (
            <ReglasSpiff
              key={sede ?? 0}
              reglas={resp.reglas}
              vendedores={vendedores}
              mes={mes}
              companyId={sede}
              puedeEditar={puedeEditar}
              onCambio={recargar}
              onVerSoporte={setSoporteDe}
            />
          )}
        </div>
      ) : null}

      <Sheet open={!!soporte} onOpenChange={(o) => !o && setSoporteDe(null)}>
        <SheetContent side="right" className="w-full sm:max-w-4xl p-0 gap-0">
          <SheetTitle className="sr-only">Soporte del spiff</SheetTitle>
          {soporte && <SoporteVendedor key={`${soporte.nombre}-${mes}`} vendedor={soporte} mes={mes} companyId={sede} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}

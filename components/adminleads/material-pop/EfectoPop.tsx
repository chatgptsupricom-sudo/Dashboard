"use client";

import { useEffect, useState } from "react";
import { ChevronDown, Loader2, TrendingUp } from "lucide-react";
import type { EntregaEfecto } from "@/lib/adminleads/material-pop/sugeridos";
import { cn } from "@/lib/utils";
import { leerJson } from "@/lib/adminleads/material-pop/respuesta";

type Resumen = {
  medidas: number;
  compraronMas: number;
  variacionPromedio: number | null;
  mejorMaterial: { material: string; variacion: number; entregas: number } | null;
};

const usd = (n: number) => `$${n.toLocaleString("es-VE", { maximumFractionDigits: 0 })}`;
const pct = (v: number) => `${v >= 0 ? "+" : ""}${Math.round(v * 100)} %`;
const fecha = (s: string) => s.split("-").reverse().join("/");

/**
 * Efecto del POP, arriba del Historial: por cada entrega a cliente de los
 * últimos 12 meses, sus compras de la marca 90 días antes y 90 después
 * (GET /api/adminleads/material-pop/efecto, se calcula una vez por día).
 */
export function EfectoPop() {
  const [datos, setDatos] = useState<{ entregas: EntregaEfecto[]; resumen: Resumen } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [abierto, setAbierto] = useState(false);

  useEffect(() => {
    fetch("/api/adminleads/material-pop/efecto")
      .then(async (r) => {
        const j = await leerJson(r);
        if (!r.ok) throw new Error(j?.error || "No se pudo calcular el efecto del POP");
        setDatos(j);
      })
      .catch((e) => setError(e?.message || "No se pudo calcular el efecto del POP"));
  }, []);

  const r = datos?.resumen;
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-3">
        <TrendingUp className="h-5 w-5 text-blue-600" />
        <div className="mr-auto">
          <h3 className="text-sm font-semibold text-slate-900">Efecto del POP</h3>
          <p className="text-xs text-slate-500">
            Compras de la marca del material 90 días antes y 90 días después de cada entrega (últimos 12 meses). Para
            material SUPRICOM, las compras totales del cliente.
          </p>
        </div>
        {datos && datos.entregas.length > 0 && (
          <button
            type="button"
            onClick={() => setAbierto((v) => !v)}
            className="inline-flex items-center gap-1 text-sm font-semibold text-blue-700"
          >
            {abierto ? "Ocultar entregas" : "Ver entregas"}
            <ChevronDown className={cn("h-4 w-4 transition-transform", abierto && "rotate-180")} />
          </button>
        )}
      </div>

      {error ? (
        <p className="mt-3 text-sm text-red-600">{error}</p>
      ) : !datos ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Calculando con las facturas de Odoo…
        </p>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Cifra etiqueta="Entregas medidas" valor={String(r?.medidas ?? 0)} />
            <Cifra etiqueta="Clientes que compraron más" valor={r ? `${r.compraronMas} de ${r.medidas}` : "—"} />
            <Cifra
              etiqueta="Variación promedio"
              valor={r?.variacionPromedio == null ? "—" : pct(r.variacionPromedio)}
              tono={r?.variacionPromedio == null ? undefined : r.variacionPromedio >= 0 ? "bien" : "mal"}
            />
            <Cifra
              etiqueta="Material con mejor efecto"
              valor={r?.mejorMaterial ? r.mejorMaterial.material : "Aún sin 3 entregas"}
              nota={r?.mejorMaterial ? `${pct(r.mejorMaterial.variacion)} en ${r.mejorMaterial.entregas} entregas` : undefined}
            />
          </div>
          {abierto && (
            <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Entrega</th>
                    <th className="px-3 py-2">Cliente</th>
                    <th className="px-3 py-2">Marca y material</th>
                    <th className="px-3 py-2 text-right">90 días antes</th>
                    <th className="px-3 py-2 text-right">90 días después</th>
                    <th className="px-3 py-2 text-right">Variación</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.entregas.map((e, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600">{fecha(e.fecha)}</td>
                      <td className="px-3 py-2 text-slate-900">{e.cliente}</td>
                      <td className="px-3 py-2 text-slate-600">
                        <b className="text-slate-800">{e.marca}</b> · {e.material}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{usd(e.antes)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{e.despues === null ? "—" : usd(e.despues)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        {e.pendiente ? (
                          <span className="text-xs text-slate-400">Aún no cumple 90 días</span>
                        ) : e.sinDatosAntes ? (
                          <span className="text-xs text-slate-400">Sin ventas en Odoo antes</span>
                        ) : e.variacion === null ? (
                          <span className="text-xs text-slate-400">Antes no compraba</span>
                        ) : (
                          <span className={cn("tabular-nums font-semibold", e.variacion >= 0 ? "text-emerald-700" : "text-red-700")}>
                            {pct(e.variacion)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Cifra({ etiqueta, valor, nota, tono }: { etiqueta: string; valor: string; nota?: string; tono?: "bien" | "mal" }) {
  return (
    <div className="rounded-xl border border-slate-200 px-3 py-2">
      <div
        className={cn(
          "truncate text-lg font-bold tabular-nums",
          tono === "bien" ? "text-emerald-700" : tono === "mal" ? "text-red-700" : "text-slate-900",
        )}
        title={valor}
      >
        {valor}
      </div>
      <div className="text-[11px] uppercase tracking-wide text-slate-400">{etiqueta}</div>
      {nota && <div className="text-xs text-slate-500">{nota}</div>}
    </div>
  );
}

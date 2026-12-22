"use client";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { etiquetaMes, resumirVentasMes } from "@/lib/compras/ventasMensuales";
import { TrendingDown, TrendingUp } from "lucide-react";
import { useMemo } from "react";

/**
 * Movimiento de la venta de un SKU en los últimos 12 meses (ticket #22):
 * barritas en la tabla de Sugeridos y, al tocarlas, el detalle mes a mes con
 * el acumulado. El último mes es el en curso (hasta hoy). Los números son los
 * del «Análisis de ventas» de Odoo (pedidos confirmados por la fecha del
 * pedido, con las ventas a otras sedes), para que Compras los compare tal
 * cual; lo que fue a otras sedes sale aparte.
 */

const fmt = (n: number, dec = 0) =>
  n.toLocaleString("es-VE", { minimumFractionDigits: dec, maximumFractionDigits: dec });

/** Barritas de los 12 meses; el mes en curso, más claro. */
export function BarrasVentasMes({
  ventas,
  meses,
  onAbrir,
}: {
  ventas: number[];
  meses: string[];
  onAbrir: () => void;
}) {
  if (!meses.length) return <span className="text-gray-400">—</span>;
  const max = Math.max(1, ...ventas);
  const sinVentas = ventas.every((v) => v <= 0);
  return (
    <button
      type="button"
      onClick={onAbrir}
      className="flex h-8 items-end gap-[2px] rounded px-1 hover:bg-slate-100"
      title="Ver las ventas mes a mes"
    >
      {ventas.map((v, i) => (
        <span
          key={meses[i]}
          className={`w-[5px] rounded-sm ${i === ventas.length - 1 ? "bg-blue-300" : "bg-blue-600"} ${sinVentas ? "bg-slate-200" : ""}`}
          style={{ height: `${v > 0 ? Math.max(8, (v / max) * 100) : 6}%` }}
        />
      ))}
    </button>
  );
}

export function DetalleVentasMes({
  abierto,
  onCerrar,
  codigo,
  nombre,
  ventas,
  otrasSedes,
  meses,
  ventas365d,
}: {
  abierto: boolean;
  onCerrar: () => void;
  codigo: string;
  nombre: string;
  ventas: number[];
  /** De `ventas`, lo vendido a otras sedes. */
  otrasSedes: number[];
  meses: string[];
  ventas365d: number;
}) {
  const r = useMemo(() => resumirVentasMes(ventas), [ventas]);
  const max = Math.max(1, ...ventas);
  const ultimo = meses.length - 1;
  const conSedes = otrasSedes.some((v) => v !== 0);
  const totalSedes = otrasSedes.reduce((a, b) => a + b, 0);

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Ventas mes a mes · {codigo}</DialogTitle>
          <DialogDescription className="truncate" title={nombre}>
            {nombre}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Dato titulo="Promedio mensual" valor={fmt(r.promedioMensual, 1)} nota="meses cerrados" />
          <Dato titulo="Últimos 3 meses" valor={fmt(r.promedio3, 1)} nota="promedio por mes" />
          <Dato
            titulo="Tendencia"
            valor={
              r.tendencia === null ? (
                "—"
              ) : (
                <span className={`inline-flex items-center gap-1 ${r.tendencia >= 0 ? "text-emerald-700" : "text-red-600"}`}>
                  {r.tendencia >= 0 ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
                  {r.tendencia > 0 ? "+" : ""}
                  {r.tendencia}%
                </span>
              )
            }
            nota={r.tendencia === null ? "sin ventas antes" : `vs. los 3 meses anteriores (${fmt(r.promedio3Anterior, 1)}/mes)`}
          />
          <Dato titulo="Meses con venta" valor={`${r.mesesConVenta} de ${Math.max(0, meses.length - 1)}`} nota="meses cerrados" />
        </div>

        <div className="max-h-[50vh] overflow-y-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 text-xs text-gray-500">
              <tr>
                <th className="px-3 py-2 text-left">Mes</th>
                <th className="px-3 py-2 text-right">Unidades</th>
                {conSedes && <th className="px-3 py-2 text-right">A otras sedes</th>}
                <th className="w-[40%] px-3 py-2" />
                <th className="px-3 py-2 text-right">Acumulado</th>
              </tr>
            </thead>
            <tbody>
              {meses
                .map((m, i) => ({ m, i }))
                .reverse()
                .map(({ m, i }) => (
                  <tr key={m} className={`border-t ${i === r.mejorMes ? "bg-emerald-50/60" : ""}`}>
                    <td className="px-3 py-1.5 capitalize">
                      {etiquetaMes(m)}
                      {i === ultimo && <span className="ml-1 text-[11px] text-gray-400">(en curso)</span>}
                    </td>
                    <td className={`px-3 py-1.5 text-right tabular-nums ${ventas[i] < 0 ? "text-red-600" : ""}`}>
                      {fmt(ventas[i])}
                    </td>
                    {conSedes && (
                      <td className="px-3 py-1.5 text-right tabular-nums text-gray-500">
                        {otrasSedes[i] ? fmt(otrasSedes[i]) : "—"}
                      </td>
                    )}
                    <td className="px-3 py-1.5">
                      <div className="h-2 rounded-full bg-slate-100">
                        <div
                          className={`h-2 rounded-full ${i === ultimo ? "bg-blue-300" : "bg-blue-600"}`}
                          style={{ width: `${ventas[i] > 0 ? Math.max(2, (ventas[i] / max) * 100) : 0}%` }}
                        />
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-gray-600">{fmt(r.acumulado[i])}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        <p className="text-xs text-gray-500">
          Igual que el «Análisis de ventas» de Odoo: unidades de los pedidos confirmados en la sede, por la fecha del
          pedido, incluidas las ventas a otras sedes (antes de abril 2026, lo facturado en Smartbit). Total de los{" "}
          {meses.length} meses: <b>{fmt(r.total)}</b>
          {conSedes && <>, de ellas <b>{fmt(totalSedes)}</b> a otras sedes</>}. «V. 365d» de la tabla es lo facturado en
          los últimos 365 días menos notas de crédito ({fmt(ventas365d)}), por eso puede no ser igual.
          {r.mejorMes !== null && " En verde, el mes que más vendió."}
        </p>
      </DialogContent>
    </Dialog>
  );
}

function Dato({ titulo, valor, nota }: { titulo: string; valor: React.ReactNode; nota: string }) {
  return (
    <div className="rounded-lg border bg-white p-3">
      <p className="text-[11px] font-medium uppercase tracking-wide text-gray-500">{titulo}</p>
      <p className="mt-1 text-lg font-bold tabular-nums">{valor}</p>
      <p className="text-[11px] text-gray-400">{nota}</p>
    </div>
  );
}

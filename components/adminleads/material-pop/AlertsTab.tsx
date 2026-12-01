"use client";

import { AlertTriangle } from "lucide-react";
import type { PopProduct } from "@/lib/adminleads/material-pop/types";
import { Button } from "@/components/ui/button";

const n = (v: number) => v.toLocaleString("es-VE");

/** Agotados primero, después lo que se acaba antes. */
const orden = (p: PopProduct) => (p.stock_total <= 0 ? -1 : p.alcanza_semanas ?? Number.POSITIVE_INFINITY);

export function AlertsTab({
  products,
  onGoToCatalog,
}: {
  products: PopProduct[];
  onGoToCatalog: () => void;
}) {
  const alerts = products.filter((product) => product.has_alert).sort((a, b) => orden(a) - orden(b));

  if (alerts.length === 0) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-8 text-center">
        <p className="text-sm font-semibold text-emerald-800">Nada por reponer</p>
        <p className="mt-1 text-xs text-emerald-700">
          Todos los productos están sobre su stock mínimo y alcanzan para más de 4 semanas.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {alerts.map((p) => {
        const agotado = p.stock_total <= 0;
        return (
          <div
            key={p.id}
            className={`flex flex-col gap-3 rounded-xl border bg-white p-4 sm:flex-row sm:items-center sm:justify-between ${agotado ? "border-red-200" : "border-amber-200"}`}
          >
            <div>
              <p className="font-semibold text-slate-900">{p.name}</p>
              <p className="font-mono text-xs text-slate-500">{p.code}</p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs font-medium">
              {agotado ? (
                <span className="rounded-md bg-red-50 px-2 py-1 text-red-700">Sin existencia en Oficina ni Almacén</span>
              ) : (
                <span className="rounded-md bg-amber-50 px-2 py-1 text-amber-800">
                  Libre {n(p.stock_available)}
                  {p.min_stock_efectivo !== undefined && ` · mínimo ${n(p.min_stock_efectivo)}`}
                </span>
              )}
              {p.alcanza_semanas != null && !agotado && (
                <span className="rounded-md bg-slate-100 px-2 py-1 text-slate-700">
                  Alcanza para {n(p.alcanza_semanas)} {p.alcanza_semanas === 1 ? "semana" : "semanas"}
                </span>
              )}
              {p.consumo_semanal ? (
                <span className="rounded-md bg-slate-100 px-2 py-1 text-slate-500">
                  Salen {n(p.consumo_semanal)} por semana
                </span>
              ) : null}
            </div>
          </div>
        );
      })}
      <div className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        Sale aquí lo agotado, lo que tiene stock libre bajo su mínimo y lo que alcanza para 4 semanas o menos al ritmo
        de las últimas 12. El mínimo se cambia al editar el producto.
        <Button type="button" variant="link" size="sm" className="ml-auto h-auto p-0" onClick={onGoToCatalog}>
          Ver catálogo
        </Button>
      </div>
    </div>
  );
}

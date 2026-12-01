"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Sparkles } from "lucide-react";
import type { Sugerido } from "@/lib/adminleads/material-pop/sugeridos";
import { BrandClientDetailDialog } from "./BrandClientDetailDialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { leerJson } from "@/lib/adminleads/material-pop/respuesta";

const usd = (n: number) => `$${n.toLocaleString("es-VE", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const fecha = (s: string) => s.split("-").reverse().join("/");
const hoy = () => new Date().toISOString().slice(0, 10);
const haceUnAnio = () => new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);

const COLOR_MOTIVO: Record<Sugerido["motivo"], string> = {
  compra_fuerte: "bg-blue-50 text-blue-700 ring-blue-200",
  reactivar: "bg-amber-50 text-amber-800 ring-amber-200",
  creciendo: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  tiempo: "bg-slate-100 text-slate-700 ring-slate-200",
  buen_cliente: "bg-slate-100 text-slate-700 ring-slate-200",
};

/**
 * Pestaña Sugeridos de Material POP: a quién darle material de qué marca
 * (lib/adminleads/material-pop/sugeridos.ts). «Preparar entrega» abre la
 * Salida con el cliente y el material ya cargados.
 */
export function SugeridosTab({
  puedeEscribir,
  onPrepararEntrega,
}: {
  puedeEscribir: boolean;
  onPrepararEntrega: (s: Sugerido) => void;
}) {
  const [datos, setDatos] = useState<{ sugeridos: Sugerido[]; marcas: string[]; ciudades: string[] } | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [marca, setMarca] = useState("");
  const [ciudad, setCiudad] = useState("");
  const [detalle, setDetalle] = useState<Sugerido | null>(null);
  const [descartando, setDescartando] = useState<string | null>(null);

  async function cargar(refrescar = false) {
    setCargando(true);
    setError(null);
    try {
      const res = await fetch(`/api/adminleads/material-pop/sugeridos${refrescar ? "?refrescar=1" : ""}`, { cache: "no-store" });
      const j = await leerJson(res);
      if (!res.ok) throw new Error(j?.error || "No se pudieron calcular los sugeridos");
      setDatos(j);
    } catch (e: any) {
      setError(e?.message || "No se pudieron calcular los sugeridos");
    } finally {
      setCargando(false);
    }
  }
  useEffect(() => {
    cargar();
  }, []);

  const lista = useMemo(
    () => (datos?.sugeridos || []).filter((s) => (!marca || s.marca === marca) && (!ciudad || s.ciudad === ciudad)),
    [datos, marca, ciudad],
  );

  async function descartar(s: Sugerido) {
    const clave = `${s.partnerId}|${s.marca}`;
    setDescartando(clave);
    try {
      const res = await fetch("/api/adminleads/material-pop/sugeridos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: s.partnerId, marca: s.marca }),
      });
      const j = await leerJson(res);
      if (!res.ok) throw new Error(j?.error || "No se pudo descartar");
      setDatos((d) => (d ? { ...d, sugeridos: d.sugeridos.filter((x) => `${x.partnerId}|${x.marca}` !== clave) } : d));
    } catch (e: any) {
      setError(e?.message || "No se pudo descartar");
    } finally {
      setDescartando(null);
    }
  }

  const select = "h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <Sparkles className="h-4 w-4 text-blue-600" /> A quién darle material
          </h2>
          <p className="text-xs text-slate-500">
            Clientes que compran las marcas del catálogo, ordenados por prioridad (50 puntos o más). No salen los que
            tienen una solicitud abierta, recibieron material hace menos de 30 días o se descartaron.
          </p>
        </div>
        <select value={marca} onChange={(e) => setMarca(e.target.value)} className={select}>
          <option value="">Todas las marcas</option>
          {datos?.marcas.map((m) => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>
        <select value={ciudad} onChange={(e) => setCiudad(e.target.value)} className={select}>
          <option value="">Todas las ciudades</option>
          {datos?.ciudades.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <Button type="button" variant="outline" size="sm" onClick={() => cargar(true)} disabled={cargando}>
          <RefreshCw className={cn("h-4 w-4", cargando && "animate-spin")} /> Recalcular
        </Button>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {cargando && !datos ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Cruzando las compras de Odoo con el material entregado…
        </div>
      ) : lista.length === 0 ? (
        <p className="rounded-2xl border border-slate-200 bg-white py-12 text-center text-sm text-slate-400">
          No hay clientes sugeridos con estos filtros.
        </p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {lista.map((s) => {
            const clave = `${s.partnerId}|${s.marca}`;
            return (
              <article key={clave} className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex items-start gap-3">
                  <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-[#0F172A] text-sm font-bold text-white tabular-nums">
                    {s.puntaje}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold leading-snug text-slate-900">{s.cliente}</p>
                    <p className="text-xs text-slate-500">
                      {[s.marca, s.ciudad, s.vendedor].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset", COLOR_MOTIVO[s.motivo])}>
                    {s.motivoTexto}
                  </span>
                </div>
                <p className="text-sm text-slate-700">{s.porQue}</p>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
                  <div><dt className="text-slate-400">90 días</dt><dd className="font-semibold tabular-nums text-slate-900">{usd(s.monto90)}</dd></div>
                  <div><dt className="text-slate-400">12 meses</dt><dd className="tabular-nums text-slate-700">{usd(s.monto12)}</dd></div>
                  <div>
                    <dt className="text-slate-400">Tendencia</dt>
                    <dd className={cn("tabular-nums", s.variacion !== null && s.variacion < 0 ? "text-red-700" : "text-emerald-700")}>
                      {s.variacion === null ? "—" : `${s.variacion >= 0 ? "+" : ""}${Math.round(s.variacion * 100)} %`}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Último POP</dt>
                    <dd className="text-slate-700">{s.ultimoPop ? fecha(s.ultimoPop) : "Nunca"}</dd>
                  </div>
                </dl>
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  {s.material ? (
                    <>Material sugerido: <b className="text-slate-900">{s.material.nombre}</b> ({s.material.libre} libres)</>
                  ) : (
                    "No hay material de esta marca con stock libre."
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  {puedeEscribir && (
                    <Button type="button" size="sm" onClick={() => onPrepararEntrega(s)}>
                      Preparar entrega
                    </Button>
                  )}
                  <Button type="button" size="sm" variant="outline" onClick={() => setDetalle(s)}>
                    Ver compras
                  </Button>
                  {puedeEscribir && (
                    <Button type="button" size="sm" variant="ghost" disabled={descartando === clave} onClick={() => descartar(s)}>
                      {descartando === clave ? <Loader2 className="h-4 w-4 animate-spin" /> : "Descartar 30 días"}
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <BrandClientDetailDialog
        partnerId={detalle?.partnerId ?? null}
        cliente={detalle?.cliente ?? ""}
        foco="productos"
        desde={haceUnAnio()}
        hasta={hoy()}
        marca={detalle?.marca ?? ""}
        onClose={() => setDetalle(null)}
      />
    </div>
  );
}

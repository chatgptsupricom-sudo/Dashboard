"use client";

import { useEffect, useState } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import { SOMBRA } from "@/components/banco-imagenes/GaleriaFlyers";
import type { TrabajoDiseno } from "@/lib/banco-imagenes/solicitudes";
import { ETIQUETA_TIPO_FLYER, ETIQUETA_TIPO_SOLICITUD } from "@/lib/banco-imagenes/tiposFlyer";
import { cn } from "@/lib/utils";

const fecha = (s: string | null) => (s ? s.slice(0, 10).split("-").reverse().join("-") : "");
const PAIS: Record<string, string> = { VE: "Venezuela", PA: "Panamá" };

/** Cola de Diseño: lo aprobado y sin hacer, primero lo urgente. */
export function PorDisenar({ recarga, onSubir }: { recarga: number; onSubir: (t: TrabajoDiseno) => void }) {
  const [trabajos, setTrabajos] = useState<TrabajoDiseno[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCargando(true);
    setError(null);
    fetch("/api/adminleads/banco-imagenes/solicitudes?vista=por_disenar")
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d?.error || "No se pudo cargar lo por diseñar");
        setTrabajos(d.trabajos || []);
      })
      .catch((e) => setError(e.message))
      .finally(() => setCargando(false));
  }, [recarga]);

  if (cargando)
    return (
      <div className="flex justify-center py-10">
        <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
      </div>
    );
  if (error) return <p className="rounded-xl bg-red-50 px-3 py-2 text-[13px] text-red-700">{error}</p>;
  if (trabajos.length === 0)
    return (
      <p className="rounded-[22px] border-2 border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-400">
        No hay flyers por diseñar
      </p>
    );

  const tarjeta = (t: TrabajoDiseno) => {
        const promo = t.tipoFlyer === "promocional";
        return (
          <article key={t.itemId ?? `p${t.pendienteId}`} className={cn("grid min-w-0 gap-2.5 rounded-[22px] bg-white p-4", SOMBRA)}>
            <div className="flex flex-wrap items-start justify-between gap-2.5">
              <div className="min-w-0">
                <b className="text-[15px] text-slate-900">{t.nombre}</b>
                <small className="block text-xs text-slate-500">
                  {[t.productCode, t.marca, ETIQUETA_TIPO_SOLICITUD[t.tipo]].filter(Boolean).join(" · ")}
                </small>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {t.urgencia === "alta" && <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-600">Urgente</span>}
                <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", promo ? "bg-amber-50 text-amber-700" : "bg-blue-50 text-blue-600")}>
                  {ETIQUETA_TIPO_FLYER[t.tipoFlyer]}
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">{PAIS[t.pais] || t.pais}</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-3.5 text-xs text-slate-500">
              {promo && (
                <span>
                  Oferta <b className="font-semibold text-slate-900">{t.precioPromo}</b>
                  {t.vigenteDesde && ` desde ${fecha(t.vigenteDesde)}`}
                  {t.vigenteHasta && ` hasta ${fecha(t.vigenteHasta)}`}
                </span>
              )}
              {t.existencia != null && (
                <span>
                  <b className="font-semibold text-slate-900">{t.existencia}</b> en existencia
                </span>
              )}
              {t.precio != null && (
                <span>
                  Precio <b className="font-semibold text-slate-900">{t.precio.toLocaleString("es-VE", { maximumFractionDigits: 2 })}</b>
                </span>
              )}
              {t.paraCuando && (
                <span>
                  Para el <b className="font-semibold text-slate-900">{fecha(t.paraCuando)}</b>
                </span>
              )}
              <span>
                Lo pide{t.solicitudes.length > 1 ? "n" : ""}{" "}
                <b className="font-semibold text-slate-900">{t.solicitudes.map((s) => `${s.vendedor} (${s.codigo})`).join(", ")}</b>
              </span>
            </div>
            {promo && t.condiciones && <p className="rounded-xl bg-slate-50 px-3 py-2 text-[13px] text-slate-600">Condiciones: {t.condiciones}</p>}
            {t.referencia && <p className="rounded-xl bg-slate-50 px-3 py-2 text-[13px] text-slate-600">Referencia: {t.referencia}</p>}
            <div>
              <button
                type="button"
                onClick={() => onSubir(t)}
                className="h-9 rounded-full bg-[#0F172A] px-3.5 text-[13px] font-semibold text-white"
              >
                Subir flyer
              </button>
            </div>
          </article>
        );
  };

  // Los productos de una marca o categoría completa vienen juntos (ya ordenados): un grupo plegable.
  const bloques: TrabajoDiseno[][] = [];
  for (const t of trabajos) {
    const ultimo = bloques[bloques.length - 1];
    if (t.grupo && ultimo?.[0].grupo?.solicitudId === t.grupo.solicitudId) ultimo.push(t);
    else bloques.push([t]);
  }

  return (
    <div className="grid gap-3">
      {bloques.map((b) => {
        const g = b[0].grupo;
        if (!g || b.length === 1) return tarjeta(b[0]);
        const s = b[0].solicitudes.find((x) => x.id === g.solicitudId);
        return (
          <details key={`g${g.solicitudId}`} className={cn("group min-w-0 rounded-[22px] bg-white", SOMBRA)}>
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2.5 p-4 [&::-webkit-details-marker]:hidden">
              <ChevronRight className="h-5 w-5 flex-none text-slate-400 transition-transform group-open:rotate-90" />
              <div className="min-w-0 flex-1">
                <b className="text-[15px] text-slate-900">{g.titulo}</b>
                <small className="block text-xs text-slate-500">
                  {[g.codigo, s?.vendedor && `lo pide ${s.vendedor}`, b[0].paraCuando && `para el ${fecha(b[0].paraCuando)}`]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {b.some((t) => t.urgencia === "alta") && (
                  <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-600">Urgente</span>
                )}
                <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-600">{b.length} productos</span>
              </div>
            </summary>
            <div className="grid gap-2.5 bg-slate-50/60 px-3 pb-3 pt-1">{b.map(tarjeta)}</div>
          </details>
        );
      })}
    </div>
  );
}

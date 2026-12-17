"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Copy, Layers, Package, Pause, Pencil, Play, Plus, Tag, Trash2 } from "lucide-react";
import FormReglaSpiff, { type ModoForm } from "@/components/spiff/FormReglaSpiff";
import {
  ETIQUETA_ESTADO, enModo, estadoRegla, etiquetaMes, etiquetaTipo, fraseRegla, nombreDeRegla, reglaAplicaEnMes, usd, vigenciaRegla,
  type EstadoRegla, type ReglaSede, type SpiffVendedor,
} from "@/lib/spiff/presentacion";

const CHIP: Record<EstadoRegla, string> = {
  vigente: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  proxima: "bg-sky-50 text-sky-700 ring-sky-600/20",
  inactiva: "bg-slate-100 text-slate-500 ring-slate-500/20",
  vencida: "bg-slate-100 text-slate-500 ring-slate-500/20",
};
const ORDEN: EstadoRegla[] = ["vigente", "proxima", "inactiva", "vencida"];
const FILTRO: Record<EstadoRegla, string> = { vigente: "Vigentes", proxima: "Empiezan pronto", inactiva: "Pausadas", vencida: "Vencidas" };

/**
 * Las reglas de la sede, cada una dicha en palabras, con lo que pagó en el
 * mes elegido y quién la ganó. Crear/editar solo si `puedeEditar`.
 */
export default function ReglasSpiff({
  reglas, vendedores, mes, companyId, puedeEditar, onCambio, onVerSoporte,
}: {
  reglas: ReglaSede[];
  vendedores: SpiffVendedor[];
  mes: string;
  companyId: number | null;
  puedeEditar: boolean;
  onCambio: () => void;
  onVerSoporte: (nombre: string) => void;
}) {
  const conteo = useMemo(() => {
    const c: Record<EstadoRegla, number> = { vigente: 0, proxima: 0, inactiva: 0, vencida: 0 };
    reglas.forEach((r) => c[estadoRegla(r)]++);
    return c;
  }, [reglas]);
  // Por defecto, las que aplican en el mes elegido arriba (lo que se está pagando).
  const [filtro, setFiltro] = useState<EstadoRegla | "todas" | "mes">("mes");
  const delMes = reglas.filter((r) => !!r.active && reglaAplicaEnMes(r, mes)).length;
  const [abierta, setAbierta] = useState<number | null>(null);
  const [form, setForm] = useState<ModoForm | null>(null);
  const [error, setError] = useState("");

  // Resultado de cada regla en el mes con los vendedores (sin asistentes).
  const resultado = useMemo(() => {
    const m = new Map<number, { spiff: number; vendido: number; filas: { nombre: string; vendido: number; metas: number; spiff: number; modo: string }[] }>();
    vendedores.filter((v) => !v.excluido).forEach((v) => v.detalle.forEach((d) => {
      const r = m.get(d.reglaId) ?? { spiff: 0, vendido: 0, filas: [] };
      r.spiff += d.spiff;
      r.vendido += d.vendido;
      r.filas.push({ nombre: v.nombre, vendido: d.vendido, metas: d.metasCumplidas, spiff: d.spiff, modo: d.modo });
      m.set(d.reglaId, r);
    }));
    m.forEach((r) => r.filas.sort((a, b) => b.spiff - a.spiff || b.vendido - a.vendido));
    return m;
  }, [vendedores]);

  const visibles = reglas
    .filter((r) => filtro === "todas" || (filtro === "mes" ? !!r.active && reglaAplicaEnMes(r, mes) : estadoRegla(r) === filtro))
    .sort((a, b) => ORDEN.indexOf(estadoRegla(a)) - ORDEN.indexOf(estadoRegla(b))
      || String(b.fecha_inicio || "").localeCompare(String(a.fecha_inicio || ""))
      || a.brand_name.localeCompare(b.brand_name));

  const llamar = async (metodo: "PATCH" | "DELETE", cuerpo: object) => {
    setError("");
    const r = await fetch("/api/spiff/rules", { method: metodo, headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify(cuerpo) });
    if (!r.ok) {
      const j = await r.json().catch(() => null);
      setError(j?.error || "No se pudo hacer el cambio.");
      return;
    }
    onCambio();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {(["mes", "todas", ...ORDEN] as const).filter((f) => f === "todas" || f === "mes" || conteo[f] > 0).map((f) => (
            <button
              key={f}
              onClick={() => setFiltro(f)}
              className={`h-8 px-3 rounded-lg text-xs font-semibold transition-colors ${filtro === f ? "bg-slate-900 text-white" : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"}`}
            >
              {f === "mes" ? `Aplican en ${etiquetaMes(mes).toLowerCase()}` : f === "todas" ? "Todas" : FILTRO[f]} · {f === "mes" ? delMes : f === "todas" ? reglas.length : conteo[f]}
            </button>
          ))}
        </div>
        {puedeEditar && (
          <button onClick={() => setForm({ tipo: "nueva" })} className="inline-flex items-center gap-2 h-9 px-4 rounded-xl bg-amber-600 text-sm font-semibold text-white hover:bg-amber-700">
            <Plus size={16} /> Nueva regla
          </button>
        )}
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}

      {reglas.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-12 text-center text-sm text-slate-500">
          Esta sede todavía no tiene reglas de spiff.{puedeEditar ? " Crea la primera con «Nueva regla»." : ""}
        </div>
      ) : visibles.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500">
          {filtro === "mes" ? `Ninguna regla activa aplica en ${etiquetaMes(mes).toLowerCase()}.` : "No hay reglas con ese filtro."}
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {visibles.map((r) => {
            const estado = estadoRegla(r);
            const res = resultado.get(r.id);
            const aplica = reglaAplicaEnMes(r, mes) && !!r.active;
            const expandida = abierta === r.id;
            const modo = r.modo === "cantidad" ? "cantidad" : "monto";
            return (
              <article key={r.id} className={`rounded-2xl border border-slate-200 bg-white ${estado === "vencida" || estado === "inactiva" ? "opacity-75" : ""}`}>
                <div className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        {r.tipo === "producto" ? <Package size={12} /> : r.tipo === "categoria" ? <Layers size={12} /> : <Tag size={12} />} {etiquetaTipo(r.tipo)}
                      </p>
                      <h3 className="font-semibold text-slate-900 truncate" title={nombreDeRegla(r)}>{nombreDeRegla(r)}</h3>
                    </div>
                    <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${CHIP[estado]}`}>{ETIQUETA_ESTADO[estado]}</span>
                  </div>
                  <p className="text-sm text-slate-800">{fraseRegla(r)}.</p>
                  <p className="text-xs text-slate-500">{vigenciaRegla(r)}.</p>

                  <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    {!aplica ? (
                      <>No aplica en {etiquetaMes(mes).toLowerCase()}.</>
                    ) : !res ? (
                      <>En {etiquetaMes(mes).toLowerCase()} nadie ha vendido de esta regla.</>
                    ) : (
                      <button onClick={() => setAbierta(expandida ? null : r.id)} className="w-full flex items-center justify-between gap-2 text-left">
                        <span>
                          En {etiquetaMes(mes).toLowerCase()}: <b className="text-slate-900">{usd(res.spiff, 0)}</b> para {res.filas.filter((f) => f.spiff > 0).length} de {res.filas.length} vendedor(es) · vendido {enModo(modo, res.vendido, 0)}
                        </span>
                        <ChevronDown size={14} className={`shrink-0 transition-transform ${expandida ? "rotate-180" : ""}`} />
                      </button>
                    )}
                  </div>

                  {expandida && res && (
                    <ul className="divide-y divide-slate-100 rounded-xl border border-slate-100">
                      {res.filas.map((f) => (
                        <li key={f.nombre}>
                          <button onClick={() => onVerSoporte(f.nombre)} className="w-full flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-amber-50/50 text-left">
                            <span className="min-w-0 truncate font-medium text-slate-700">{f.nombre}</span>
                            <span className="shrink-0 tabular-nums text-slate-500">{enModo(f.modo, f.vendido, 0)} · {f.metas} meta(s)</span>
                            <span className={`shrink-0 w-16 text-right tabular-nums font-semibold ${f.spiff > 0 ? "text-emerald-700" : "text-slate-400"}`}>{usd(f.spiff, 0)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {puedeEditar && (
                  <div className="flex flex-wrap items-center gap-1 border-t border-slate-100 px-3 py-2">
                    <button onClick={() => setForm({ tipo: "editar", regla: r })} className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100"><Pencil size={13} /> Editar</button>
                    <button onClick={() => setForm({ tipo: "duplicar", regla: r })} className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100" title="Copia la regla para otro mes"><Copy size={13} /> Copiar a otro mes</button>
                    {estado !== "vencida" && (
                      <button onClick={() => llamar("PATCH", { id: r.id, active: r.active ? 0 : 1 })} className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100">
                        {r.active ? <><Pause size={13} /> Pausar</> : <><Play size={13} /> Reactivar</>}
                      </button>
                    )}
                    <button
                      onClick={() => { if (confirm(`¿Eliminar la regla ${nombreDeRegla(r)}? Los meses en que aplicó dejarían de mostrar su spiff.`)) llamar("DELETE", { id: r.id }); }}
                      className="ml-auto inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium text-red-600 hover:bg-red-50"
                    >
                      <Trash2 size={13} /> Eliminar
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <FormReglaSpiff
        modo={form}
        companyId={companyId}
        reglas={reglas}
        onCerrar={() => setForm(null)}
        onGuardado={() => { setForm(null); onCambio(); }}
      />
    </div>
  );
}

"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { conSede, useSedeRma } from "@/components/rma/SedeRma";
import { useAuthStore } from "@/lib/stores/auth.store";
import { ETIQUETA_TIPO, MONEDA, TIPOS_LINEA, type TipoLinea } from "@/lib/rma/presupuesto/tipos";
import { NOMBRES_SUCURSAL } from "@/lib/servicio-tecnico/sucursales";
import { Calculator, Loader2, Pencil, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

/**
 * Tabulador de RMA (lib/rma/presupuesto): los precios por sede con que se
 * arma el presupuesto previo de un servicio con costo. Cada RMA lleva el de
 * su sede; el SuperAdmin elige la sede arriba. Un renglón no se borra: se
 * desactiva (los presupuestos ya hechos guardan su propia copia).
 */

type Renglon = {
  id: number;
  company_id: number;
  tipo: TipoLinea;
  concepto: string;
  detalle: string | null;
  precio: number;
  activo: boolean;
  actualizado_por: string | null;
  updated_at: string | null;
};

type Formulario = { id: number | null; tipo: TipoLinea; concepto: string; detalle: string; precio: string; activo: boolean };

const dinero = (n: number) => `${MONEDA} ${n.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const vacio = (): Formulario => ({ id: null, tipo: "mano_obra", concepto: "", detalle: "", precio: "", activo: true });

export default function TabuladorRmaPage() {
  const sedeElegida = useSedeRma();
  const { user } = useAuthStore();
  const esSuper = String(user?.role || "").toLowerCase().trim() === "superadmin";
  // RMA trabaja con la sede de su usuario; el SuperAdmin con la que eligió arriba.
  const sede = esSuper ? sedeElegida : Number((user as any)?.cids) || null;

  const [renglones, setRenglones] = useState<Renglon[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [verInactivos, setVerInactivos] = useState(false);
  const [form, setForm] = useState<Formulario | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [errorForm, setErrorForm] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      const r = await fetch(conSede("/api/rma/tabulador", sedeElegida));
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo leer el tabulador");
      setRenglones(j.renglones || []);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  }, [sedeElegida]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const visibles = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return renglones.filter(
      (r) => (verInactivos || r.activo) && (!q || `${r.concepto} ${r.detalle || ""}`.toLowerCase().includes(q)),
    );
  }, [renglones, busqueda, verInactivos]);

  const grupos = useMemo(() => {
    const porSede = new Map<number, Renglon[]>();
    for (const r of visibles) porSede.set(r.company_id, [...(porSede.get(r.company_id) || []), r]);
    return [...porSede.entries()].map(([companyId, lista]) => ({
      companyId,
      tipos: TIPOS_LINEA.map((t) => ({ t, lista: lista.filter((r) => r.tipo === t) })).filter((g) => g.lista.length),
    }));
  }, [visibles]);

  async function guardar() {
    if (!form) return;
    setGuardando(true);
    setErrorForm(null);
    try {
      const companyId = form.id ? renglones.find((r) => r.id === form.id)?.company_id : sede;
      const r = await fetch("/api/rma/tabulador", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, company_id: companyId }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo guardar");
      setForm(null);
      await cargar();
    } catch (e: any) {
      setErrorForm(e.message);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="p-4 sm:p-8 space-y-6 bg-slate-50/30 min-h-screen">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-indigo-100 text-indigo-600">
            <Calculator className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Tabulador</h1>
            <p className="text-sm text-slate-500">
              Precios del servicio técnico con costo{sede ? ` en ${NOMBRES_SUCURSAL[sede] || "tu sede"}` : ""}. Con ellos se arma el presupuesto previo de cada caso.
            </p>
          </div>
        </div>
        <Button
          className="rounded-xl"
          disabled={!sede}
          title={sede ? undefined : "Elige una sede arriba para agregar"}
          onClick={() => {
            setErrorForm(null);
            setForm(vacio());
          }}
        >
          <Plus className="mr-1.5 h-4 w-4" /> Agregar precio
        </Button>
      </div>

      {esSuper && !sede && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Estás viendo todas las sedes. Elige una arriba para agregar precios.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input className="pl-9 rounded-xl bg-white" placeholder="Buscar concepto…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" className="h-4 w-4" checked={verInactivos} onChange={(e) => setVerInactivos(e.target.checked)} />
          Ver los desactivados
        </label>
      </div>

      {error && <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {cargando ? (
        <div className="flex justify-center py-16 text-slate-400">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : !grupos.length ? (
        <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          {renglones.length
            ? "Nada coincide con la búsqueda."
            : "El tabulador está vacío. Agrega el diagnóstico, la mano de obra por tipo de trabajo y los repuestos que más usas."}
        </div>
      ) : (
        grupos.map((g) => (
          <div key={g.companyId} className="space-y-4">
            {grupos.length > 1 || esSuper ? <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">{NOMBRES_SUCURSAL[g.companyId] || `Sede ${g.companyId}`}</h2> : null}
            {g.tipos.map(({ t, lista }) => (
              <div key={t} className="overflow-hidden rounded-3xl bg-white shadow-sm">
                <p className="border-b border-slate-100 px-5 py-3 text-sm font-semibold text-slate-700">{ETIQUETA_TIPO[t]}</p>
                <ul>
                  {lista.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-3 border-b border-slate-50 px-5 py-3 last:border-0">
                      <div className="min-w-0 flex-1">
                        <p className={`font-medium ${r.activo ? "text-slate-900" : "text-slate-400 line-through"}`}>{r.concepto}</p>
                        {r.detalle && <p className="text-xs text-slate-500">{r.detalle}</p>}
                      </div>
                      {!r.activo && <Badge variant="outline" className="text-[11px] text-slate-500">Desactivado</Badge>}
                      <p className="w-32 text-right font-semibold tabular-nums text-slate-900">{dinero(r.precio)}</p>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`Editar ${r.concepto}`}
                        onClick={() => {
                          setErrorForm(null);
                          setForm({ id: r.id, tipo: r.tipo, concepto: r.concepto, detalle: r.detalle || "", precio: String(r.precio), activo: r.activo });
                        }}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ))
      )}

      <Dialog open={!!form} onOpenChange={(o) => !o && !guardando && setForm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{form?.id ? "Editar precio" : "Agregar precio"}</DialogTitle>
            <DialogDescription>
              Cambiar un precio no cambia los presupuestos ya hechos.
            </DialogDescription>
          </DialogHeader>
          {form && (
            <div className="space-y-3">
              <div>
                <Label>Tipo</Label>
                <select
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                  value={form.tipo}
                  onChange={(e) => setForm({ ...form, tipo: e.target.value as TipoLinea })}
                >
                  {TIPOS_LINEA.map((t) => (
                    <option key={t} value={t}>{ETIQUETA_TIPO[t]}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label>Concepto</Label>
                <Input value={form.concepto} maxLength={160} placeholder="Ej.: Cambio de pantalla laptop 15,6″" onChange={(e) => setForm({ ...form, concepto: e.target.value })} />
              </div>
              <div>
                <Label>Detalle (opcional)</Label>
                <Textarea rows={2} maxLength={400} value={form.detalle} onChange={(e) => setForm({ ...form, detalle: e.target.value })} />
              </div>
              <div>
                <Label>Precio ({MONEDA})</Label>
                <Input inputMode="decimal" value={form.precio} onChange={(e) => setForm({ ...form, precio: e.target.value })} />
              </div>
              {form.id && (
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" className="h-4 w-4" checked={form.activo} onChange={(e) => setForm({ ...form, activo: e.target.checked })} />
                  Se usa en los presupuestos (desmárcalo para desactivarlo)
                </label>
              )}
              {errorForm && <p className="text-sm text-red-600">{errorForm}</p>}
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" disabled={guardando} onClick={() => setForm(null)}>Cancelar</Button>
            <Button disabled={guardando} onClick={guardar}>
              {guardando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

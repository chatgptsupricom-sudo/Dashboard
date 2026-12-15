"use client";

import { inputCls } from "@/components/rrhh/seleccion/comunes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PRIORIDADES, TIPOS, validarTicket, type Prioridad, type TipoTicket } from "@/lib/tickets/tipos";
import { describirRol } from "@/lib/usuarios/descripcionRol";
import { Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { archivosPegados, CampoArchivos, enviar, subirArchivos } from "./comunes";

const VACIO = { titulo: "", descripcion: "", tipo: "falla" as TipoTicket, seccion: "", prioridad: "" as Prioridad | "" };

export function FormTicket({
  abierto,
  rol,
  onCerrar,
  onCreado,
}: {
  abierto: boolean;
  rol: string;
  onCerrar: () => void;
  /** `fallos` = archivos que no se pudieron subir (el ticket igual quedó creado). */
  onCreado: (id: number, fallos: string[]) => void;
}) {
  const [f, setF] = useState(VACIO);
  const [archivos, setArchivos] = useState<File[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Las secciones del menú de su rol, con los nombres del correo de bienvenida.
  const grupos = useMemo(() => describirRol(rol).grupos, [rol]);

  useEffect(() => {
    if (!abierto) return;
    setF(VACIO);
    setArchivos([]);
    setError(null);
  }, [abierto]);

  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const guardar = async () => {
    const v = validarTicket(f);
    if ("error" in v) return setError(v.error);
    setGuardando(true);
    setError(null);
    try {
      const { id } = await enviar("/api/tickets", "POST", f);
      onCreado(id, await subirArchivos(id, archivos));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && !guardando && onCerrar()}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"
        onPaste={(e) => {
          const nuevos = archivosPegados(e);
          if (!nuevos.length) return;
          e.preventDefault();
          setArchivos((a) => [...a, ...nuevos]);
        }}
      >
        <DialogHeader>
          <DialogTitle>Nuevo ticket</DialogTitle>
          <DialogDescription>Para fallas, dudas o mejoras del panel. Mientras más claro, más rápido se resuelve.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-600">¿Qué necesitas?</span>
            <select className={inputCls} value={f.tipo} onChange={(e) => set("tipo", e.target.value as TipoTicket)}>
              {(Object.keys(TIPOS) as TipoTicket[]).map((t) => (
                <option key={t} value={t}>
                  {TIPOS[t]}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-600">¿En qué sección del panel?</span>
            <select className={inputCls} value={f.seccion} onChange={(e) => set("seccion", e.target.value)}>
              <option value="">Todo el panel u otra</option>
              {grupos.map((g) => (
                <optgroup key={g.area} label={g.area}>
                  {g.secciones.map((s) => (
                    <option key={s.nombre} value={`${g.area} · ${s.nombre}`}>
                      {s.nombre}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>

          <label className="block space-y-1 sm:col-span-2">
            <span className="text-xs font-semibold text-slate-600">¿Qué pasa, en pocas palabras?</span>
            <input
              className={inputCls}
              value={f.titulo}
              onChange={(e) => set("titulo", e.target.value)}
              maxLength={160}
              placeholder="Ej.: El reporte de ventas no carga noviembre"
            />
          </label>
          <label className="block space-y-1 sm:col-span-2">
            <span className="text-xs font-semibold text-slate-600">Cuéntanos el detalle</span>
            <textarea
              className={`${inputCls} min-h-28`}
              value={f.descripcion}
              onChange={(e) => set("descripcion", e.target.value)}
              maxLength={6000}
              placeholder="Qué hiciste, qué salió y qué esperabas. Si es un dato, cuál factura, cliente o producto."
            />
          </label>

          <fieldset className="space-y-1 sm:col-span-2">
            <legend className="text-xs font-semibold text-slate-600">¿Cuánto te afecta?</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(Object.keys(PRIORIDADES) as Prioridad[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={f.prioridad === p}
                  onClick={() => set("prioridad", p)}
                  className={`rounded-lg border px-3 py-2 text-left text-sm ${
                    f.prioridad === p ? "border-blue-600 bg-blue-50 ring-1 ring-blue-600" : "border-slate-200 bg-white hover:bg-slate-50"
                  }`}
                >
                  <span className="font-semibold text-slate-800">{PRIORIDADES[p].ayuda}</span>
                  <span className="block text-xs text-slate-500">Prioridad {PRIORIDADES[p].etiqueta.toLowerCase()}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <div className="space-y-1 sm:col-span-2">
            <CampoArchivos archivos={archivos} onCambio={setArchivos} />
            <p className="text-xs text-slate-500">También puedes pegar una captura aquí con Ctrl+V.</p>
          </div>
        </div>

        {error && (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
            {error}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onCerrar} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={guardar} disabled={guardando}>
            {guardando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Enviar ticket
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

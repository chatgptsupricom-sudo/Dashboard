"use client";

import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PRIORIDADES, TIPOS, validarTicket, type Prioridad, type TipoTicket } from "@/lib/tickets/tipos";
import { describirRol } from "@/lib/usuarios/descripcionRol";
import { Bug, Loader2, MessageSquarePlus, Rocket, Send, Wand2, X, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { archivosPegados, CampoArchivos, enviar, subirArchivos } from "./comunes";

// Mismo estilo que la tarjeta oscura de arriba del tablero (PantallaTickets).
const ICONO_TIPO: Record<TipoTicket, { icono: LucideIcon; activo: string; color: string }> = {
  falla: { icono: Bug, activo: "border-red-400/70 bg-red-500/15 ring-red-400/60", color: "text-red-300" },
  mejora: { icono: Wand2, activo: "border-amber-400/70 bg-amber-500/15 ring-amber-400/60", color: "text-amber-300" },
  implementacion: { icono: Rocket, activo: "border-violet-400/70 bg-violet-500/15 ring-violet-400/60", color: "text-violet-300" },
};

const COLOR_PRIORIDAD: Record<Prioridad, { punto: string; activo: string }> = {
  critica: { punto: "bg-red-400", activo: "border-red-400/70 bg-red-500/15 ring-red-400/60" },
  alta: { punto: "bg-amber-400", activo: "border-amber-400/70 bg-amber-500/15 ring-amber-400/60" },
  media: { punto: "bg-sky-400", activo: "border-sky-400/70 bg-sky-500/15 ring-sky-400/60" },
  baja: { punto: "bg-slate-400", activo: "border-slate-300/60 bg-white/10 ring-slate-300/50" },
};

const campo =
  "w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 transition focus:border-indigo-400/70 focus:bg-white/10 focus:outline-none focus:ring-2 focus:ring-indigo-500/30";
const etiqueta = "text-[11px] font-semibold uppercase tracking-wider text-slate-400";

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
        showCloseButton={false}
        className="overflow-hidden border-white/10 bg-slate-950 p-0 text-white shadow-2xl shadow-indigo-950/50 sm:max-w-2xl sm:rounded-3xl"
        onPaste={(e) => {
          const nuevos = archivosPegados(e);
          if (!nuevos.length) return;
          e.preventDefault();
          setArchivos((a) => [...a, ...nuevos]);
        }}
      >
        {/* El fondo va en su propia capa recortada: si las manchas de color se salieran del recuadro,
            el modal se podría correr al enfocar un botón. */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
          <div className="absolute inset-0 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950" />
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgba(255,255,255,.08)_1px,transparent_0)] [background-size:14px_14px]" />
          <div className="absolute -left-20 -top-20 h-64 w-64 rounded-full bg-indigo-500/30 blur-3xl" />
          <div className="absolute -bottom-24 right-0 h-64 w-64 rounded-full bg-fuchsia-500/20 blur-3xl" />
        </div>

        <div className="relative max-h-[90vh] overflow-y-auto p-6 [color-scheme:dark] sm:p-7">
          <div className="flex items-start gap-3 pr-8">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/10 ring-1 ring-white/20">
              <MessageSquarePlus className="h-6 w-6" aria-hidden />
            </span>
            <div>
              <DialogTitle className="text-xl font-bold text-white">Reportar al equipo del panel</DialogTitle>
              <DialogDescription className="mt-0.5 text-sm text-slate-300">
                Le llega a los desarrolladores del panel, que lo priorizan. Mientras más claro, más rápido se resuelve.
              </DialogDescription>
            </div>
          </div>
          <DialogClose
            disabled={guardando}
            className="absolute right-5 top-5 rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white focus:outline-none focus:ring-2 focus:ring-indigo-400 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
            <span className="sr-only">Cerrar</span>
          </DialogClose>

          <div className="mt-6 grid gap-5">
            <fieldset className="space-y-2">
              <legend className={etiqueta}>¿Qué es?</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {(Object.keys(TIPOS) as TipoTicket[]).map((t) => {
                  const { icono: Icono, activo, color } = ICONO_TIPO[t];
                  const elegido = f.tipo === t;
                  return (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={elegido}
                      onClick={() => set("tipo", t)}
                      className={`flex items-start gap-3 rounded-2xl border px-3 py-3 text-left transition ${
                        elegido ? `${activo} ring-1` : "border-white/10 bg-white/5 hover:border-white/20 hover:bg-white/10"
                      }`}
                    >
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${elegido ? "bg-white/10" : "bg-white/5"}`}>
                        <Icono className={`h-5 w-5 ${elegido ? color : "text-slate-400"}`} aria-hidden />
                      </span>
                      <span>
                        <span className="block text-sm font-bold text-white">{TIPOS[t].etiqueta}</span>
                        <span className="block text-xs leading-snug text-slate-400">{TIPOS[t].ayuda}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <label className="block space-y-2">
              <span className={etiqueta}>¿En qué sección del panel?</span>
              <select
                className={`${campo} [color-scheme:dark] [&_optgroup]:bg-slate-900 [&_option]:bg-slate-900`}
                value={f.seccion}
                onChange={(e) => set("seccion", e.target.value)}
              >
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

            <label className="block space-y-2">
              <span className={etiqueta}>¿Qué pasa, en pocas palabras?</span>
              <input
                className={campo}
                value={f.titulo}
                onChange={(e) => set("titulo", e.target.value)}
                maxLength={160}
                placeholder="Ej.: El reporte de ventas no carga noviembre"
              />
            </label>
            <label className="block space-y-2">
              <span className={etiqueta}>Cuéntanos el detalle</span>
              <textarea
                className={`${campo} min-h-28`}
                value={f.descripcion}
                onChange={(e) => set("descripcion", e.target.value)}
                maxLength={6000}
                placeholder="Qué hiciste, qué salió y qué esperabas. Si es un dato, cuál factura, cliente o producto."
              />
            </label>

            <fieldset className="space-y-2">
              <legend className={etiqueta}>¿Cuánto te afecta?</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {(Object.keys(PRIORIDADES) as Prioridad[]).map((p) => {
                  const elegido = f.prioridad === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      aria-pressed={elegido}
                      onClick={() => set("prioridad", p)}
                      className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-sm transition ${
                        elegido ? `${COLOR_PRIORIDAD[p].activo} ring-1` : "border-white/10 bg-white/5 hover:border-white/20 hover:bg-white/10"
                      }`}
                    >
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${COLOR_PRIORIDAD[p].punto} ${elegido ? "" : "opacity-60"}`} aria-hidden />
                      <span className={`font-semibold ${elegido ? "text-white" : "text-slate-200"}`}>{PRIORIDADES[p].ayuda}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div className="space-y-1.5">
              <CampoArchivos archivos={archivos} onCambio={setArchivos} oscuro />
              <p className="text-xs text-slate-400">También puedes pegar una captura aquí con Ctrl+V.</p>
            </div>
          </div>

          {error && (
            <p role="alert" className="mt-5 rounded-xl bg-red-500/15 p-3 text-sm text-red-200 ring-1 ring-red-400/30">
              {error}
            </p>
          )}

          <div className="mt-6 flex flex-col-reverse gap-2 border-t border-white/10 pt-5 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onCerrar}
              disabled={guardando}
              className="rounded-xl bg-white/5 px-4 py-2.5 text-sm font-semibold text-slate-200 ring-1 ring-white/15 transition hover:bg-white/10 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={guardar}
              disabled={guardando}
              className="flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-500 to-fuchsia-500 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-900/40 transition hover:from-indigo-400 hover:to-fuchsia-400 disabled:opacity-60"
            >
              {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" aria-hidden />}
              Enviar ticket
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

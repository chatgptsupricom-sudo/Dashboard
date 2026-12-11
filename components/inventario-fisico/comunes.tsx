"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { getSocket } from "@/lib/socket-client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  ETIQUETA_ESTADO,
  ETIQUETA_PRODUCTO,
  ETIQUETA_TAREA,
  type EstadoJornada,
  type EstadoProducto,
  type EstadoTarea,
} from "@/lib/inventario-fisico/tipos";

/** Error de la API con su código (ej. "confirmar_avisos") y lo que trae aparte. */
export class ErrorApi extends Error {
  codigo?: string;
  datos: any;
  status: number;
  constructor(mensaje: string, status: number, datos: any) {
    super(mensaje);
    this.status = status;
    this.codigo = datos?.codigo;
    this.datos = datos;
  }
}

export async function pedir<T = any>(url: string, opciones: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...resto } = opciones;
  const r = await fetch(url, {
    cache: "no-store",
    ...resto,
    headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(headers || {}) },
    body: json !== undefined ? JSON.stringify(json) : resto.body,
  });
  const datos = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErrorApi(datos?.error || `Error ${r.status}`, r.status, datos);
  return datos as T;
}

/**
 * Correr una acción con aviso: marca cuál está en curso (para el spinner del
 * botón) y muestra el error en un toast. Devuelve si salió bien.
 */
export function useAccion() {
  const { toast } = useToast();
  const [ocupado, setOcupado] = useState<string | null>(null);
  const correr = async (clave: string, fn: () => Promise<unknown>, exito?: string) => {
    setOcupado(clave);
    try {
      await fn();
      if (exito) toast({ title: exito });
      return true;
    } catch (e: any) {
      toast({ title: "No se pudo", description: e?.message, variant: "destructive" });
      return false;
    } finally {
      setOcupado(null);
    }
  };
  return { ocupado, correr };
}

export type AvisoEnVivo = { jornada_id: number; tipo: string; tarea_id?: number };

/**
 * Avisos en vivo del inventario (Socket.io, sala por sede desde el JWT). El
 * aviso solo dice "algo cambió"; quien lo recibe vuelve a pedir sus datos.
 * Se agrupan los que llegan juntos (`esperaMs`): llega el último y la lista
 * de todos los del grupo.
 */
export function useInventarioEnVivo(alAvisar: (aviso: AvisoEnVivo, todos: AvisoEnVivo[]) => void, esperaMs = 800) {
  const ref = useRef(alAvisar);
  ref.current = alAvisar;
  useEffect(() => {
    let socket: ReturnType<typeof getSocket> | null = null;
    let reloj: ReturnType<typeof setTimeout> | null = null;
    let juntos: AvisoEnVivo[] = [];
    const handler = (aviso: any) => {
      juntos.push(aviso);
      if (reloj) return;
      reloj = setTimeout(() => {
        reloj = null;
        const lista = juntos;
        juntos = [];
        ref.current(lista[lista.length - 1], lista);
      }, esperaMs);
    };
    try {
      socket = getSocket();
      if (!socket.connected) socket.connect();
      socket.on("inventario_actualizado", handler);
    } catch {
      // sin socket la pantalla sigue; se actualiza con el sondeo
    }
    return () => {
      if (reloj) clearTimeout(reloj);
      socket?.off("inventario_actualizado", handler);
    };
  }, [esperaMs]);
}

/**
 * Zona horaria de las horas que se muestran: la de la sede que se está
 * mirando (Panamá va una hora detrás de Venezuela). La fija la pantalla
 * principal al cargar la sede (`fijarZonaInventario`).
 */
let zonaInventario = "America/Caracas";
export function fijarZonaInventario(zona: string): void {
  zonaInventario = zona || "America/Caracas";
}

/** Hora de la sede, corta. */
export function fechaHora(iso: string | null | undefined, conFecha = true): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("es-VE", {
    timeZone: zonaInventario,
    ...(conFecha ? { day: "2-digit", month: "2-digit" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

export function haceCuanto(iso: string | null | undefined, ahora = Date.now()): string {
  if (!iso) return "nunca";
  const min = Math.floor((ahora - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "ahora";
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  return `hace ${h} h ${min % 60} min`;
}

export const numero = (n: number) => n.toLocaleString("es-VE", { maximumFractionDigits: 2 });

/** "1 carga", "3 cargas": el número con la palabra en singular o plural. */
export const cuantos = (n: number, uno: string, varios: string) => `${numero(n)} ${n === 1 ? uno : varios}`;

const COLOR_ESTADO: Record<EstadoJornada, string> = {
  preparacion: "bg-slate-100 text-slate-700 border-slate-200",
  corte: "bg-amber-100 text-amber-800 border-amber-200",
  conteo: "bg-blue-100 text-blue-800 border-blue-200",
  revision: "bg-emerald-100 text-emerald-800 border-emerald-200",
  cerrada: "bg-slate-100 text-slate-600 border-slate-200",
  cancelada: "bg-red-50 text-red-700 border-red-200",
};

export function EstadoJornadaBadge({ estado }: { estado: EstadoJornada }) {
  return <span className={`text-xs font-medium px-2 py-0.5 rounded-full border ${COLOR_ESTADO[estado]}`}>{ETIQUETA_ESTADO[estado]}</span>;
}

export const COLOR_TAREA: Record<EstadoTarea, string> = {
  pendiente: "bg-white border-slate-200 text-slate-600",
  tomada: "bg-blue-50 border-blue-300 text-blue-800",
  lista: "bg-emerald-50 border-emerald-300 text-emerald-800",
};

export function EstadoTareaBadge({ estado }: { estado: EstadoTarea }) {
  return <span className={`text-[11px] font-medium px-1.5 py-0.5 rounded border ${COLOR_TAREA[estado]}`}>{ETIQUETA_TAREA[estado]}</span>;
}

export const COLOR_PRODUCTO: Record<EstadoProducto, string> = {
  pendiente: "bg-white border-slate-200 text-slate-600",
  contando: "bg-blue-50 border-blue-300 text-blue-800",
  cuadra: "bg-emerald-50 border-emerald-300 text-emerald-800",
  en_reconteo: "bg-amber-50 border-amber-300 text-amber-800",
  confirmado: "bg-orange-50 border-orange-300 text-orange-800",
  corregido: "bg-teal-50 border-teal-300 text-teal-800",
  decidir: "bg-red-50 border-red-300 text-red-700",
  decidido: "bg-violet-50 border-violet-300 text-violet-800",
  sin_codigo: "bg-slate-100 border-slate-300 text-slate-700",
};

export function EstadoProductoBadge({ estado }: { estado: EstadoProducto }) {
  return (
    <span className={`text-[11px] font-medium px-1.5 py-0.5 rounded border whitespace-nowrap ${COLOR_PRODUCTO[estado]}`}>
      {ETIQUETA_PRODUCTO[estado]}
    </span>
  );
}

export function Cargando({ texto = "Cargando..." }: { texto?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-gray-500 text-sm">
      <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
      {texto}
    </div>
  );
}

/**
 * Confirmar una acción que pide motivo (cancelar, forzar el cierre, anular…).
 * El motivo queda en el historial de la jornada.
 */
export function DialogoMotivo({
  abierto,
  titulo,
  descripcion,
  accion,
  peligro = false,
  sinMotivo = false,
  onConfirmar,
  onCerrar,
  children,
}: {
  abierto: boolean;
  titulo: string;
  descripcion?: ReactNode;
  accion: string;
  peligro?: boolean;
  sinMotivo?: boolean;
  onConfirmar: (motivo: string) => Promise<void>;
  onCerrar: () => void;
  children?: ReactNode;
}) {
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (abierto) {
      setMotivo("");
      setError(null);
    }
  }, [abierto]);
  const confirmar = async () => {
    if (!sinMotivo && motivo.trim().length < 3) {
      setError("Escribe el motivo");
      return;
    }
    setEnviando(true);
    setError(null);
    try {
      await onConfirmar(motivo.trim());
      onCerrar();
    } catch (e: any) {
      setError(e?.message || "No se pudo");
    } finally {
      setEnviando(false);
    }
  };
  return (
    <Dialog open={abierto} onOpenChange={(v) => !v && !enviando && onCerrar()}>
      <DialogContent className="sm:max-w-md" {...(descripcion ? {} : { "aria-describedby": undefined })}>
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          {descripcion && <DialogDescription asChild><div>{descripcion}</div></DialogDescription>}
        </DialogHeader>
        {children}
        {!sinMotivo && (
          <Textarea
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder="Motivo (queda en el historial)"
            rows={3}
            maxLength={500}
            autoFocus
          />
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar} disabled={enviando}>
            Volver
          </Button>
          <Button variant={peligro ? "destructive" : "default"} onClick={confirmar} disabled={enviando}>
            {enviando && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {accion}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Barra({ valor, total, color = "bg-blue-600" }: { valor: number; total: number; color?: string }) {
  const pct = total > 0 ? Math.min(100, Math.round((valor / total) * 100)) : 0;
  return (
    <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full ${color} transition-all`} style={{ width: `${pct}%` }} />
    </div>
  );
}

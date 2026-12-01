"use client";

/**
 * Comentarios e historial de una actividad (tabla `activity_events`, API
 * `/api/activities/panel/[id]/eventos`). Va dentro del formulario.
 */
import { Loader2, Send } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import type { EventoActividad } from "@/lib/actividades/tipos";

const PRIORIDAD: Record<string, string> = { alta: "Alta", media: "Media", baja: "Baja" };

function frase(e: EventoActividad): string {
  switch (e.tipo) {
    case "creada":
      return e.texto ? `La creó. ${e.texto}` : "La creó";
    case "estado":
      return `Cambió el estado: ${e.antes} → ${e.despues}`;
    case "aprobada":
      return "La aprobó";
    case "devuelta":
      return "La devolvió";
    case "bloqueo":
      return e.despues === "Bloqueada" ? "La bloqueó" : `La desbloqueó (vuelve a ${e.despues})`;
    case "prioridad":
      return `Prioridad: ${PRIORIDAD[e.antes ?? ""] ?? e.antes} → ${PRIORIDAD[e.despues ?? ""] ?? e.despues}`;
    case "fecha":
      return `Fecha: ${e.antes} → ${e.despues}`;
    case "responsable":
      return `Responsable: ${e.antes ?? "—"} → ${e.despues ?? "—"}`;
    default:
      return "";
  }
}

const cuando = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("es-VE", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/Caracas",
      })
    : "";

export default function Historial({ id, puedeComentar }: { id: number; puedeComentar: boolean }) {
  const url = `/api/activities/panel/${id}/eventos`;
  const { data, error, isLoading, mutate } = useSWR<{ eventos: EventoActividad[] }>(url, async (u: string) => {
    const r = await fetch(u);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error || "No se pudo leer el historial");
    return j;
  });
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);

  const comentar = async () => {
    const t = texto.trim();
    if (!t || enviando) return;
    setEnviando(true);
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ texto: t }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error || "No se pudo comentar");
      await mutate(j, { revalidate: false });
      setTexto("");
    } catch (e: any) {
      toast({ variant: "destructive", title: "No se pudo comentar", description: e.message });
    } finally {
      setEnviando(false);
    }
  };

  const eventos = data?.eventos ?? [];

  return (
    <div>
      <span className="mb-1.5 block text-xs font-semibold text-slate-600">Comentarios e historial</span>
      {error ? (
        <p className="text-xs text-red-600">{String(error.message)}</p>
      ) : isLoading ? (
        <p className="flex items-center gap-1.5 text-xs text-slate-400">
          <Loader2 size={12} className="animate-spin" /> Cargando…
        </p>
      ) : eventos.length === 0 ? (
        <p className="text-xs text-slate-400">Todavía no hay comentarios ni cambios anotados.</p>
      ) : (
        <ul className="max-h-56 space-y-2 overflow-y-auto pr-1">
          {eventos.map((e) => (
            <li key={e.id} className="text-xs">
              <span className="font-medium text-slate-700">{e.user_name ?? "Alguien"}</span>
              <span className="text-slate-400"> · {cuando(e.created_at)}</span>
              {e.tipo === "comentario" ? (
                <p className="mt-0.5 whitespace-pre-wrap rounded-lg bg-slate-50 px-2.5 py-1.5 text-sm text-slate-700">{e.texto}</p>
              ) : (
                <p className="text-slate-500">
                  {frase(e)}
                  {e.texto && e.tipo !== "creada" && e.texto !== "Desbloqueada" ? `: «${e.texto}»` : ""}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {puedeComentar && (
        <div className="mt-2 flex items-end gap-2">
          <textarea
            rows={1}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void comentar();
              }
            }}
            maxLength={2000}
            placeholder="Escribe un comentario y Enter"
            className="min-h-[38px] w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-slate-400"
            aria-label="Comentario"
          />
          <Button type="button" size="icon" variant="outline" onClick={() => void comentar()} disabled={!texto.trim() || enviando} aria-label="Enviar comentario">
            {enviando ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
          </Button>
        </div>
      )}
    </div>
  );
}

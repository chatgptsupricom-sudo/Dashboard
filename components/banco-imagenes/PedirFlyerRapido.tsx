"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuthStore } from "@/lib/stores/auth.store";

/** Roles que le piden flyers a Diseño desde el panel (POST /api/adminleads/banco-imagenes/solicitudes). */
const PIDEN = ["superadmin", "adminleads", "marketing y contenido", "gerente de operaciones", "diseñador"];

export function puedePedirFlyer(rol: unknown): boolean {
  return PIDEN.includes(String(rol ?? "").toLowerCase().trim());
}

/** Hook para usar el botón: devuelve si el usuario en sesión puede pedir. */
export function usePuedePedirFlyer(): boolean {
  const { user } = useAuthStore();
  return puedePedirFlyer(user?.role);
}

/**
 * Pide a Diseño el flyer de un producto de Odoo, sin pasar por la bandeja:
 * la solicitud nace aprobada a nombre de quien la pide.
 */
export function PedirFlyerRapido({
  producto,
  motivoSugerido,
  onCerrar,
  onPedido,
}: {
  producto: { pid: number; nombre: string; sku?: string | null } | null;
  motivoSugerido: string;
  onCerrar: () => void;
  onPedido: (pid: number) => void;
}) {
  const [motivo, setMotivo] = useState(motivoSugerido);
  const [urgencia, setUrgencia] = useState<"normal" | "alta">("normal");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enviar = async () => {
    if (!producto) return;
    setEnviando(true);
    setError(null);
    try {
      const res = await fetch("/api/adminleads/banco-imagenes/solicitudes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productos: [producto.pid], motivo, urgencia }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "No se pudo pedir el flyer");
        return;
      }
      onPedido(producto.pid);
      onCerrar();
    } catch {
      setError("No se pudo pedir el flyer");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Dialog open={!!producto} onOpenChange={(o) => !o && !enviando && onCerrar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Pedir flyer a Diseño</DialogTitle>
          <DialogDescription>
            {producto?.sku ? `${producto.sku} · ` : ""}
            {producto?.nombre}
          </DialogDescription>
        </DialogHeader>
        <label className="block text-sm font-medium text-slate-700">
          Para qué es
          <textarea
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            rows={3}
            className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-sm focus:border-blue-400 focus:outline-none"
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={urgencia === "alta"} onChange={(e) => setUrgencia(e.target.checked ? "alta" : "normal")} />
          Urgente
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <DialogFooter>
          <button
            type="button"
            onClick={onCerrar}
            disabled={enviando}
            className="h-9 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={enviar}
            disabled={enviando || !motivo.trim()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {enviando && <Loader2 className="h-4 w-4 animate-spin" />}
            Pedir flyer
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Pastilla del estado del flyer; sin flyer y con permiso, el botón para pedirlo. */
export function EstadoFlyerChip({
  estado,
  onPedir,
}: {
  estado: "listo" | "pedido" | "sin" | null;
  onPedir?: () => void;
}) {
  if (estado === null) return <span className="text-slate-300">—</span>;
  if (estado === "listo")
    return <span className="whitespace-nowrap rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">Flyer listo</span>;
  if (estado === "pedido")
    return <span className="whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">Flyer pedido</span>;
  return onPedir ? (
    <button
      type="button"
      onClick={onPedir}
      className="whitespace-nowrap rounded-full border border-blue-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
    >
      Pedir flyer
    </button>
  ) : (
    <span className="whitespace-nowrap rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">Sin flyer</span>
  );
}

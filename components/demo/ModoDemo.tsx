"use client";

import { useAuthStore } from "@/lib/stores/auth.store";
import { MonitorPlay } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "@/hooks/use-toast";

/** Aviso fijo abajo en el deploy de demo (cookie `modo_demo`, ver lib/demo/modo.ts). */
export function AvisoDemo() {
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    setDemo(/(?:^|;\s*)modo_demo=1/.test(document.cookie));
  }, []);
  if (!demo) return null;
  return (
    <div className="pointer-events-none fixed bottom-3 left-1/2 z-[100] -translate-x-1/2 rounded-full bg-amber-400/95 px-4 py-1 text-xs font-semibold text-amber-950 shadow-lg">
      Modo demostración · datos ficticios
    </div>
  );
}

/**
 * Botón «Modo demo» del SuperAdmin en el panel real: abre la demo (otro
 * deploy) en una pestaña nueva con el enlace firmado de `/api/demo/enlace`.
 */
export function BotonModoDemo() {
  const { user } = useAuthStore();
  const [cargando, setCargando] = useState(false);
  const [enDemo, setEnDemo] = useState(false);
  useEffect(() => {
    setEnDemo(/(?:^|;\s*)modo_demo=1/.test(document.cookie));
  }, []);

  if (enDemo || String(user?.role || "").toLowerCase().trim() !== "superadmin") return null;

  const abrir = async () => {
    // La pestaña se abre antes del fetch: si no, el navegador la bloquea.
    const pestana = window.open("about:blank", "_blank");
    setCargando(true);
    try {
      const res = await fetch("/api/demo/enlace");
      const datos = await res.json().catch(() => ({}));
      if (!res.ok || !datos.url) {
        pestana?.close();
        toast({ variant: "destructive", title: datos.error || "No se pudo abrir la demo" });
        return;
      }
      if (pestana) pestana.location.href = datos.url;
      else window.location.href = datos.url;
    } catch {
      pestana?.close();
      toast({ variant: "destructive", title: "No se pudo abrir la demo" });
    } finally {
      setCargando(false);
    }
  };

  return (
    <button
      type="button"
      onClick={abrir}
      disabled={cargando}
      title="Abrir el panel con datos ficticios para hacer una demostración"
      className="hidden items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:opacity-60 sm:flex"
    >
      <MonitorPlay size={16} />
      {cargando ? "Abriendo…" : "Modo demo"}
    </button>
  );
}

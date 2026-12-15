"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import { connectSocket } from "@/lib/socket-client";
import { useAuthStore } from "@/lib/stores/auth.store";
import { DEPARTAMENTOS, departamentoDe, duracion, permisosDe, PRIORIDADES, TIPOS, type Ticket } from "@/lib/tickets/tipos";
import { motion, useAnimationControls } from "framer-motion";
import { ArrowRight, Code2 } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { TEMA_PRIORIDAD, TEMA_TIPO, TEMAS } from "./temas";

/**
 * Tickets del panel en el header, solo para los desarrolladores y Gabriel
 * (permisosDe().veTodo): el contador de lo que no han visto, un aviso al
 * llegar un ticket nuevo y la lista de los últimos. Los demás reportan desde
 * el ítem anclado del menú.
 */
export function CampanaTickets() {
  const { user } = useAuthStore();
  const { toast } = useToast();
  const params = useParams();
  const locale = String(params?.locale || "es");
  const ve = permisosDe(user?.email).veTodo;
  const uid = Number(user?.uid || user?.id) || 0;

  const [sinVer, setSinVer] = useState(0);
  const [novedades, setNovedades] = useState<Ticket[]>([]);
  const [abierto, setAbierto] = useState(false);
  const vistos = useRef<Set<number> | null>(null);
  const icono = useAnimationControls();

  const cargar = useCallback(async () => {
    try {
      const r = await fetch("/api/tickets?resumen=1");
      if (!r.ok) return;
      const j = await r.json();
      const lista: Ticket[] = Array.isArray(j.novedades) ? j.novedades : [];
      setSinVer(Number(j.sinVer) || 0);
      setNovedades(lista);
      // El primer resultado es lo que ya había; después, cada ticket nuevo avisa.
      const antes = vistos.current;
      vistos.current = new Set(lista.map((t) => t.id));
      if (!antes) return;
      const llegados = lista.filter((t) => !antes.has(t.id) && t.estado === "nuevo");
      if (!llegados.length) return;
      icono.start({ rotate: [0, -18, 16, -12, 8, -4, 0], scale: [1, 1.15, 1], transition: { duration: 0.9 } });
      const t = llegados[0];
      toast({
        title: `Ticket nuevo · ${DEPARTAMENTOS[departamentoDe(t.solicitante_rol)]}`,
        description: `${TIPOS[t.tipo].etiqueta}: ${t.titulo}${llegados.length > 1 ? ` (y ${llegados.length - 1} más)` : ""}`,
      });
    } catch {
      /* sin red: se reintenta con el próximo aviso */
    }
  }, [icono, toast]);

  useEffect(() => {
    if (!ve || !uid) return;
    cargar();
    const socket = connectSocket(uid);
    let t: ReturnType<typeof setTimeout>;
    // La IA cambia la prioridad unos segundos después de crearse: se espera a que se calme.
    const avisar = () => {
      clearTimeout(t);
      t = setTimeout(cargar, 600);
    };
    socket.on("tickets_actualizados", avisar);
    const cada = setInterval(cargar, 120_000);
    return () => {
      clearTimeout(t);
      clearInterval(cada);
      socket.off("tickets_actualizados", avisar);
    };
  }, [ve, uid, cargar]);

  if (!ve) return null;

  return (
    <Popover open={abierto} onOpenChange={setAbierto}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={sinVer ? `Tickets del panel: ${sinVer} sin ver` : "Tickets del panel"}
          className="relative flex items-center gap-2 rounded-xl bg-gradient-to-br from-slate-900 to-indigo-900 px-3 py-2 text-white shadow-sm transition hover:shadow-md"
        >
          <motion.span animate={icono} className="flex">
            <Code2 className="h-5 w-5" aria-hidden />
          </motion.span>
          <span className="hidden text-sm font-semibold sm:inline">Tickets</span>
          {sinVer > 0 && (
            <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-60" />
              <span className="relative flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-[11px] font-bold leading-none text-white ring-2 ring-white">
                {sinVer > 99 ? "99+" : sinVer}
              </span>
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[22rem] overflow-hidden p-0">
        <div className="bg-gradient-to-br from-slate-900 to-indigo-900 px-4 py-3 text-white">
          <p className="text-sm font-bold">Tickets del panel</p>
          <p className="text-xs text-slate-300">{novedades.length ? "Con algo que el equipo no ha visto" : "Nada nuevo por ahora"}</p>
        </div>
        {novedades.length > 0 && (
          <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
            {novedades.map((t) => {
              const tema = TEMAS[departamentoDe(t.solicitante_rol)];
              const Icono = tema.icono;
              const IconoTipo = TEMA_TIPO[t.tipo].icono;
              return (
                <li key={t.id}>
                  <Link
                    href={`/${locale}/tickets?ticket=${t.id}`}
                    onClick={() => setAbierto(false)}
                    className="flex gap-3 px-4 py-3 transition hover:bg-slate-50"
                  >
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${tema.banda} text-white shadow-sm`}>
                      <Icono className="h-4 w-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-1 text-sm font-semibold text-slate-900">{t.titulo}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                        <span className={`inline-flex items-center gap-0.5 rounded px-1 py-px font-semibold ring-1 ${TEMA_TIPO[t.tipo].chip}`}>
                          <IconoTipo className="h-3 w-3" aria-hidden /> {TIPOS[t.tipo].etiqueta}
                        </span>
                        <span className={`rounded px-1 py-px font-bold ${TEMA_PRIORIDAD[t.prioridad].chip}`}>{PRIORIDADES[t.prioridad].etiqueta}</span>
                        <span className="truncate">
                          {t.solicitante_nombre} · hace {duracion(t.created_at)}
                        </span>
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        <Link
          href={`/${locale}/tickets`}
          onClick={() => setAbierto(false)}
          className="flex items-center justify-center gap-1.5 border-t border-slate-100 px-4 py-2.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-50"
        >
          Abrir el tablero <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </PopoverContent>
    </Popover>
  );
}

"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Bell, ChevronRight } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAuthStore } from "@/lib/stores/auth.store";
import type { CasoConPlazo } from "@/lib/rma/plazosCasos";

/**
 * Notificación del panel para el vendedor: equipos de sus clientes que llevan
 * `dias_aviso` (3) días hábiles o más por llegar a RMA (GET
 * /api/vendedores/rma/por-llegar?atrasados=1). Campana en la barra de arriba
 * con el número; cuando aparece un caso nuevo en la lista, la campana se abre
 * sola una vez (lo ya visto se recuerda en localStorage por usuario). El correo
 * del mismo aviso lo manda lib/rma/alertasCorreo.ts.
 *
 * Solo para el rol vendedor: el resto de los roles no ve la campana.
 */

const REFRESCO_MS = 5 * 60_000;
const ROLES = ["vendedor", "seller"];

export function AvisoPorLlegar() {
  const t = useTranslations("rmaVendedor.por_llegar");
  const params = useParams();
  const locale = (params?.locale as string) || "es";
  const { user } = useAuthStore();
  const rol = String((user as any)?.role || "").toLowerCase().trim();
  const activo = ROLES.includes(rol);
  const clave = `rma-por-llegar-visto-${(user as any)?.uid ?? ""}`;

  const [casos, setCasos] = useState<CasoConPlazo[]>([]);
  const [diasAviso, setDiasAviso] = useState(3);
  const [abierto, setAbierto] = useState(false);

  useEffect(() => {
    if (!activo) return;
    let vigente = true;
    const cargar = () =>
      fetch("/api/vendedores/rma/por-llegar?atrasados=1", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (!vigente || !j?.success) return;
          const lista: CasoConPlazo[] = j.casos || [];
          setCasos(lista);
          setDiasAviso(Number(j.dias_aviso) || 3);
          // Se abre sola si hay un caso que el vendedor todavía no vio.
          let vistos: number[] = [];
          try {
            vistos = JSON.parse(localStorage.getItem(clave) || "[]");
          } catch {}
          if (lista.some((c) => !vistos.includes(c.id))) setAbierto(true);
        })
        .catch(() => {});
    cargar();
    const id = setInterval(cargar, REFRESCO_MS);
    return () => {
      vigente = false;
      clearInterval(id);
    };
  }, [activo, clave]);

  const cambiar = useCallback(
    (v: boolean) => {
      setAbierto(v);
      // Al cerrarla, lo que está en la lista queda visto.
      if (!v) {
        try {
          localStorage.setItem(clave, JSON.stringify(casos.map((c) => c.id)));
        } catch {}
      }
    },
    [casos, clave],
  );

  if (!activo || !casos.length) return null;

  return (
    <Popover open={abierto} onOpenChange={cambiar}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t("aviso_titulo", { n: casos.length })}
          className="relative p-2 rounded-lg text-amber-600 hover:bg-amber-50 transition"
        >
          <Bell size={20} />
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
            {casos.length > 99 ? "99+" : casos.length}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 sm:w-96 p-0 overflow-hidden">
        <div className="bg-amber-50 border-b border-amber-100 px-4 py-3">
          <p className="text-sm font-semibold text-amber-900">{t("aviso_titulo", { n: casos.length })}</p>
          <p className="text-xs text-amber-800 mt-0.5">{t("aviso_texto", { dias: diasAviso })}</p>
        </div>
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
          {casos.slice(0, 8).map((c) => (
            <Link
              key={c.id}
              href={`/${locale}/vendedores/casos-rma/${c.id}`}
              onClick={() => cambiar(false)}
              className="flex items-center gap-2 px-4 py-2.5 hover:bg-slate-50"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-900 truncate">{c.client_name}</p>
                <p className="text-xs text-slate-500 truncate">
                  #{c.case_number} · {c.producto}
                </p>
              </div>
              <span className="shrink-0 text-xs font-semibold text-amber-700">
                {t("dias_habiles", { n: c.plazo.porLlegar?.dias ?? 0 })}
              </span>
            </Link>
          ))}
        </div>
        <Link
          href={`/${locale}/vendedores/equipos-por-llegar`}
          onClick={() => cambiar(false)}
          className="flex items-center justify-center gap-1 border-t border-slate-100 px-4 py-2.5 text-sm font-medium text-violet-700 hover:bg-violet-50"
        >
          {t("ver_todos")}
          <ChevronRight className="w-4 h-4" />
        </Link>
      </PopoverContent>
    </Popover>
  );
}

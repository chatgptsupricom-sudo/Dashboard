"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AlertTriangle, CalendarClock } from "lucide-react";
import { useAuthStore } from "@/lib/stores/auth.store";
import { HORA_PLAZO, type EstadoSemana } from "@/lib/visitas/planObligatorio";

/**
 * Aviso fijo, debajo de la barra de arriba en todas las pantallas del
 * vendedor, mientras no cargue el plan de visitas de la semana
 * (lib/visitas/planObligatorio.ts): ámbar antes del plazo, rojo después.
 * Se actualiza cada 5 min y al guardar el plan (evento `plan-visitas-guardado`).
 */
export const EVENTO_PLAN_GUARDADO = "plan-visitas-guardado";
const ROLES = ["vendedor", "seller"];

const fechaLarga = (f: string) =>
  new Date(`${f}T12:00:00`).toLocaleDateString("es-VE", { weekday: "long", day: "numeric", month: "short" });

export function AvisoPlanSemana() {
  const params = useParams();
  const locale = (params?.locale as string) || "es";
  const { user } = useAuthStore();
  const activo = ROLES.includes(String((user as any)?.role || "").toLowerCase().trim());
  const [estado, setEstado] = useState<EstadoSemana | null>(null);

  useEffect(() => {
    if (!activo) return;
    let vigente = true;
    const cargar = () =>
      fetch("/api/visitas/planificacion/faltantes", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { if (vigente && j?.success) setEstado(j.data.falta ? j.data.estado : null); })
        .catch(() => {});
    cargar();
    const id = setInterval(cargar, 5 * 60_000);
    window.addEventListener(EVENTO_PLAN_GUARDADO, cargar);
    return () => {
      vigente = false;
      clearInterval(id);
      window.removeEventListener(EVENTO_PLAN_GUARDADO, cargar);
    };
  }, [activo]);

  if (!activo || !estado?.plazo) return null;
  const vencido = estado.vencido;
  return (
    <div
      role="alert"
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-6 py-2.5 text-sm border-b ${
        vencido ? "bg-red-50 border-red-200 text-red-800" : "bg-amber-50 border-amber-200 text-amber-900"
      }`}
    >
      {vencido ? <AlertTriangle size={16} className="shrink-0" /> : <CalendarClock size={16} className="shrink-0" />}
      <span>
        {vencido ? (
          <><b>No cargaste tu plan de visitas de esta semana.</b> Mientras no lo cargues, la semana cuenta 0 % en tu Cobertura territorial.</>
        ) : (
          <><b>Carga tu plan de visitas de esta semana</b> antes del {fechaLarga(estado.plazo)} a las {HORA_PLAZO} (meta: {estado.meta} visitas).</>
        )}
      </span>
      <Link
        href={`/${locale}/vendedores/planificacion`}
        className={`ml-auto shrink-0 rounded-lg px-3 py-1 text-xs font-semibold text-white ${vencido ? "bg-red-600 hover:bg-red-700" : "bg-amber-600 hover:bg-amber-700"}`}
      >
        Cargar mi plan
      </Link>
    </div>
  );
}

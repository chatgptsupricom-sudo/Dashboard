"use client";

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  DEPARTAMENTOS,
  departamentoDe,
  duracion,
  errorAsignar,
  etiquetaEstado,
  PRIORIDADES,
  TIPOS,
  type Departamento,
  type EstadoTicket,
  type MiembroEquipo,
  type PermisosTicket,
  type Ticket,
} from "@/lib/tickets/tipos";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, ChevronDown, Hand, Hourglass, Inbox, Sparkles, UserPlus, Wrench } from "lucide-react";
import { iniciales, TEMA_PRIORIDAD, TEMA_TIPO, TEMAS } from "./temas";

type Columna = { id: string; titulo: string; ayuda: string; icono: typeof Inbox; acento: string; estados: EstadoTicket[] };

const COLUMNAS: Columna[] = [
  { id: "nuevo", titulo: "Sin atender", ayuda: "Recién llegados", icono: Inbox, acento: "bg-amber-500", estados: ["nuevo"] },
  { id: "en_proceso", titulo: "En proceso", ayuda: "Alguien ya lo tomó", icono: Wrench, acento: "bg-blue-500", estados: ["en_proceso"] },
  { id: "esperando", titulo: "Esperando al usuario", ayuda: "Se le pidió información", icono: Hourglass, acento: "bg-rose-500", estados: ["esperando"] },
  { id: "cerrados", titulo: "Cerrados esta semana", ayuda: "Resueltos, no procede o retirados", icono: CheckCircle2, acento: "bg-emerald-500", estados: ["resuelto", "no_procede", "retirado"] },
];

/**
 * Tablero de los desarrolladores: una columna por estado y una tarjeta por
 * ticket, con el diseño del departamento desde el que se abrió. Las columnas
 * abiertas van en el orden de la cola (prioridad de la IA o de Gabriel).
 */
export function TableroTickets({
  abiertos,
  cerrados,
  miEmail,
  permisos,
  equipo,
  onAbrir,
  onAccion,
}: {
  abiertos: Ticket[];
  cerrados: Ticket[];
  miEmail: string;
  permisos: PermisosTicket;
  equipo: MiembroEquipo[];
  onAbrir: (id: number) => void;
  /** Tomar o asignar desde la tarjeta (PATCH /api/tickets/<id>). */
  onAccion: (id: number, cuerpo: object) => void;
}) {
  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-4 sm:mx-0 sm:px-0">
      <div className="grid min-w-[1080px] grid-cols-4 gap-4">
        {COLUMNAS.map((c) => {
          const lista = (c.id === "cerrados" ? cerrados : abiertos).filter((t) => c.estados.includes(t.estado));
          const Icono = c.icono;
          return (
            <section key={c.id} aria-label={c.titulo} className="flex min-w-0 flex-col rounded-2xl bg-slate-100/70 p-3">
              <header className="mb-3 flex items-center gap-2 px-1">
                <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${c.acento} text-white shadow-sm`}>
                  <Icono className="h-4 w-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold text-slate-800">{c.titulo}</span>
                  <span className="block text-[11px] text-slate-500">{c.ayuda}</span>
                </span>
                <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold tabular-nums text-slate-700 shadow-sm">{lista.length}</span>
              </header>
              <ol className="flex flex-col gap-3">
                <AnimatePresence initial={false}>
                  {lista.map((t) => (
                    <motion.li
                      key={t.id}
                      layout
                      initial={{ opacity: 0, y: 12, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.94 }}
                      transition={{ type: "spring", stiffness: 380, damping: 30 }}
                    >
                      <TarjetaTicket t={t} miEmail={miEmail} permisos={permisos} equipo={equipo} onAbrir={onAbrir} onAccion={onAccion} />
                    </motion.li>
                  ))}
                </AnimatePresence>
                {!lista.length && (
                  <li className="rounded-xl border border-dashed border-slate-300 px-3 py-6 text-center text-xs text-slate-400">Nada por aquí</li>
                )}
              </ol>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function TarjetaTicket({
  t,
  miEmail,
  permisos,
  equipo,
  onAbrir,
  onAccion,
}: {
  t: Ticket;
  miEmail: string;
  permisos: PermisosTicket;
  equipo: MiembroEquipo[];
  onAbrir: (id: number) => void;
  onAccion: (id: number, cuerpo: object) => void;
}) {
  const depto = departamentoDe(t.solicitante_rol);
  const tema = TEMAS[depto];
  const Icono = tema.icono;
  const tipo = TEMA_TIPO[t.tipo];
  const IconoTipo = tipo.icono;
  const prio = TEMA_PRIORIDAD[t.prioridad];
  const abierto = ["nuevo", "en_proceso", "esperando"].includes(t.estado);
  const nuevo = abierto && t.nov_soporte;

  // Tomar desde la tarjeta: solo si nadie lo tiene (quitárselo a otro es desde el detalle).
  const puedeTomar = abierto && !t.asignado_email && !errorAsignar(permisos, miEmail, t, miEmail);
  const aQuien = abierto && permisos.asigna ? equipo.filter((m) => m.email !== t.asignado_email) : [];

  return (
    <div
      className={`group relative w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition duration-300 hover:-translate-y-1 hover:shadow-xl ${tema.borde} ${abierto ? prio.brillo : "opacity-80"}`}
    >
      <button
        type="button"
        onClick={() => onAbrir(t.id)}
        className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
      >
        {/* Banda del departamento: degradado, su ícono grande de fondo y un brillo que cruza al pasar el mouse. */}
        <div className={`relative h-[4.5rem] overflow-hidden bg-gradient-to-br ${tema.banda} px-3 pt-2.5`}>
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgba(255,255,255,.18)_1px,transparent_0)] [background-size:12px_12px]" />
          <Icono
            className="pointer-events-none absolute -bottom-4 -right-3 h-20 w-20 rotate-[-12deg] text-white/20 transition duration-500 group-hover:rotate-0 group-hover:scale-110"
            aria-hidden
          />
          <div className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/25 to-transparent transition-transform duration-700 group-hover:translate-x-[300%]" />
          <div className="relative flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-white/20 backdrop-blur-sm">
              <Icono className="h-3.5 w-3.5 text-white" aria-hidden />
            </span>
            <span className="min-w-0 flex-1 truncate text-[11px] font-bold uppercase tracking-wider text-white/95">{DEPARTAMENTOS[depto]}</span>
            <span className="rounded-md bg-black/20 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-white">#{t.id}</span>
          </div>
          <div className="relative mt-1.5 flex items-center gap-1.5">
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${prio.chip}`}>
              {t.prioridad === "critica" && abierto && (
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-white" />
                </span>
              )}
              {PRIORIDADES[t.prioridad].etiqueta}
            </span>
            {abierto && t.posicion > 0 && <span className="text-[11px] font-semibold text-white/85">Puesto {t.posicion}</span>}
            {nuevo && (
              <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-slate-900 shadow">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-500" /> Nuevo
              </span>
            )}
          </div>
        </div>

        <div className="space-y-2 p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ring-1 ${tipo.chip}`}>
              <IconoTipo className="h-3 w-3" aria-hidden />
              {TIPOS[t.tipo].etiqueta}
            </span>
            {t.seccion && (
              <span className={`truncate rounded-md px-1.5 py-0.5 text-[11px] font-medium ${tema.suave} ${tema.texto}`} title={t.seccion}>
                {t.seccion.split(" · ").pop()}
              </span>
            )}
          </div>
          <p className="line-clamp-2 text-sm font-bold leading-snug text-slate-900">{t.titulo}</p>
          <p className="line-clamp-2 text-xs leading-relaxed text-slate-500">{t.descripcion}</p>
          {abierto && t.prioridad_motivo && (
            <p className="flex items-start gap-1 text-[11px] leading-snug text-violet-700" title={t.prioridad_motivo}>
              <Sparkles className="mt-px h-3 w-3 shrink-0" aria-hidden />
              <span className="line-clamp-2">{t.prioridad_motivo}</span>
            </p>
          )}
          <div className="flex items-center gap-2 border-t border-slate-100 pt-2">
            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white ${tema.solido}`} aria-hidden>
              {iniciales(t.solicitante_nombre || t.solicitante_email)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-semibold text-slate-700">{t.solicitante_nombre || t.solicitante_email}</span>
              <span className="block text-[11px] text-slate-400">
                {abierto ? `hace ${duracion(t.created_at)}` : `${etiquetaEstado(t.estado, false)} · en ${duracion(t.created_at, t.cerrado_at)}`}
              </span>
            </span>
            {t.asignado_nombre ? (
              <span
                className={`flex h-6 shrink-0 items-center gap-1 rounded-full pl-0.5 pr-2 text-[11px] font-semibold ${
                  t.asignado_email === miEmail ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600"
                }`}
                title={`Lo atiende ${t.asignado_nombre}`}
              >
                <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[9px] font-bold ${t.asignado_email === miEmail ? "bg-white/25" : "bg-white"}`}>
                  {iniciales(t.asignado_nombre)}
                </span>
                {t.asignado_email === miEmail ? "Tú" : t.asignado_nombre.split(" ")[0]}
              </span>
            ) : (
              abierto && <span className="shrink-0 text-[11px] font-medium italic text-slate-400">Sin tomar</span>
            )}
          </div>
        </div>
      </button>
      {(puedeTomar || aQuien.length > 0) && (
        <div className="flex items-center gap-2 border-t border-slate-100 bg-slate-50/80 px-3 py-2">
          {puedeTomar && (
            <button
              type="button"
              onClick={() => onAccion(t.id, { accion: "asignar", email: miEmail })}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r ${tema.banda} px-3 py-1.5 text-xs font-bold text-white shadow-sm transition hover:brightness-110`}
            >
              <Hand className="h-3.5 w-3.5" aria-hidden /> Tomar
            </button>
          )}
          {aQuien.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className={`flex items-center justify-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-100 ${puedeTomar ? "" : "flex-1"}`}
                >
                  <UserPlus className="h-3.5 w-3.5" aria-hidden /> Asignar <ChevronDown className="h-3 w-3" aria-hidden />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuLabel className="text-xs text-slate-500">¿Quién lo hace?</DropdownMenuLabel>
                {aQuien.map((m) => (
                  <DropdownMenuItem key={m.email} onSelect={() => onAccion(t.id, { accion: "asignar", email: m.email })} className="gap-2">
                    <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold text-white ${m.email === miEmail ? "bg-blue-600" : "bg-slate-700"}`}>
                      {iniciales(m.nombre)}
                    </span>
                    {m.email === miEmail ? `Yo (${m.nombre})` : m.nombre}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}
    </div>
  );
}

/** Chips de filtro por departamento, con su color y cuántos tickets abiertos tiene cada uno. */
export function FiltroDepartamentos({
  tickets,
  elegido,
  onElegir,
}: {
  tickets: Ticket[];
  elegido: Departamento | "";
  onElegir: (d: Departamento | "") => void;
}) {
  const cuenta = new Map<Departamento, number>();
  for (const t of tickets) {
    const d = departamentoDe(t.solicitante_rol);
    cuenta.set(d, (cuenta.get(d) ?? 0) + 1);
  }
  const deptos = [...cuenta.entries()].sort((a, b) => b[1] - a[1]);
  if (!deptos.length) return null;
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por departamento">
      <button
        type="button"
        aria-pressed={!elegido}
        onClick={() => onElegir("")}
        className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${!elegido ? "bg-slate-900 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}
      >
        Todos los departamentos
      </button>
      {deptos.map(([d, n]) => {
        const tema = TEMAS[d];
        const Icono = tema.icono;
        const activo = elegido === d;
        return (
          <button
            key={d}
            type="button"
            aria-pressed={activo}
            onClick={() => onElegir(activo ? "" : d)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
              activo ? `bg-gradient-to-r ${tema.banda} text-white shadow` : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
            }`}
          >
            <Icono className={`h-3.5 w-3.5 ${activo ? "text-white" : tema.texto}`} aria-hidden />
            {DEPARTAMENTOS[d]}
            <span className={`rounded-full px-1.5 text-[10px] tabular-nums ${activo ? "bg-white/25" : "bg-slate-100"}`}>{n}</span>
          </button>
        );
      })}
    </div>
  );
}

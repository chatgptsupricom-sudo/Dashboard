"use client";

import { Pastilla } from "@/components/rrhh/seleccion/comunes";
import { useToast } from "@/hooks/use-toast";
import { useAuthStore } from "@/lib/stores/auth.store";
import {
  duracion,
  ESTADOS,
  estaAbierto,
  etiquetaEstado,
  moverEnCola,
  PRIORIDADES,
  promedioResolucion,
  textoMs,
  TIPOS,
  type EstadoTicket,
  type MiembroEquipo,
  type PermisosTicket,
  type Prioridad,
  type Ticket,
  type TipoTicket,
} from "@/lib/tickets/tipos";
import { LifeBuoy, Loader2, Plus, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ColaSoporte } from "./ColaSoporte";
import { enviar, fechaHora, useTicketsEnVivo } from "./comunes";
import { DetalleTicket } from "./DetalleTicket";
import { EquipoSoporte } from "./EquipoSoporte";
import { FormTicket } from "./FormTicket";

type Datos = { permisos: PermisosTicket; mios: Ticket[]; enCola: number; cola?: Ticket[]; equipo?: MiembroEquipo[] };
type Vista = "cola" | "mios" | "cerrados";

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const selCls = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700";

/** Tickets de soporte del panel (lib/tickets): todos piden, soporte atiende y Gabriel ordena la cola. */
export default function PantallaTickets() {
  const { user } = useAuthStore();
  const { toast } = useToast();
  const miEmail = String(user?.email ?? "").toLowerCase().trim();

  const [d, setD] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vista, setVista] = useState<Vista | null>(null);
  const [cerrados, setCerrados] = useState<Ticket[] | null>(null);
  const [form, setForm] = useState(false);
  const [verEquipo, setVerEquipo] = useState(false);
  const [detalle, setDetalle] = useState<number | null>(null);

  const [busca, setBusca] = useState("");
  const [tipo, setTipo] = useState<TipoTicket | "">("");
  const [estado, setEstado] = useState<EstadoTicket | "">("");
  const [quien, setQuien] = useState("");

  // Mientras se guarda un movimiento, una lectura vieja no pisa lo que se acaba de soltar.
  const moviendo = useRef(0);

  const cargar = useCallback(async () => {
    try {
      const r = await fetch("/api/tickets");
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error || "No se pudieron cargar los tickets");
      if (moviendo.current) return;
      setD(j);
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, []);
  const cargarCerrados = useCallback(async () => {
    try {
      const r = await fetch("/api/tickets?vista=cerrados");
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error || "No se pudieron cargar los cerrados");
      setCerrados(j.cerrados);
    } catch (e: any) {
      setError(e.message);
    }
  }, []);

  const actual: Vista = vista ?? (d?.permisos.veTodo ? "cola" : "mios");
  useEffect(() => {
    cargar();
  }, [cargar]);
  useEffect(() => {
    if (actual === "cerrados") cargarCerrados();
  }, [actual, cargarCerrados]);
  useTicketsEnVivo(() => {
    cargar();
    if (actual === "cerrados") cargarCerrados();
  });

  const cambiarVista = (v: Vista) => {
    setVista(v);
    setBusca("");
    setTipo("");
    setEstado("");
    setQuien("");
  };

  const guardar = async (id: number, cuerpo: object) => {
    moviendo.current++;
    try {
      await enviar(`/api/tickets/${id}`, "PATCH", cuerpo);
    } catch (e: any) {
      toast({ title: "No se guardó", description: e.message, variant: "destructive" });
    } finally {
      moviendo.current--;
      cargar();
    }
  };

  const mover = (id: number, antesDe: number | null) => {
    setD((x) => {
      if (!x?.cola) return x;
      const orden = moverEnCola(x.cola.map((t) => t.id), id, antesDe);
      if (!orden) return x;
      const porId = new Map(x.cola.map((t) => [t.id, t]));
      return { ...x, cola: orden.map((i, n) => ({ ...porId.get(i)!, posicion: n + 1 })) };
    });
    guardar(id, { accion: "mover", antes_de: antesDe });
  };

  const filtrada = !!(busca.trim() || tipo || estado || quien);
  const filtrar = useCallback(
    (l: Ticket[]) => {
      const q = norm(busca.trim());
      return l.filter(
        (t) =>
          (!tipo || t.tipo === tipo) &&
          (!estado || t.estado === estado) &&
          (!quien || (quien === "nadie" ? !t.asignado_email : t.asignado_email === quien)) &&
          (!q || norm(`${t.id} ${t.titulo} ${t.descripcion} ${t.solicitante_nombre} ${t.seccion}`).includes(q)),
      );
    },
    [busca, tipo, estado, quien],
  );

  const cola = d?.cola ?? [];
  const listaCola = useMemo(() => filtrar(d?.cola ?? []), [d?.cola, filtrar]);
  const listaCerrados = useMemo(() => filtrar(cerrados ?? []), [cerrados, filtrar]);

  if (!d) {
    return (
      <div className="p-4 sm:p-8">
        {error ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p> : <Loader2 className="mx-auto mt-20 h-6 w-6 animate-spin text-slate-400" />}
      </div>
    );
  }

  const p = d.permisos;
  const pestanas: { id: Vista; texto: string }[] = [
    { id: "cola", texto: `Cola (${cola.length})` },
    { id: "mios", texto: `Mis tickets (${d.mios.filter((t) => estaAbierto(t.estado)).length})` },
    { id: "cerrados", texto: "Cerrados" },
  ];
  const promedio = promedioResolucion(listaCerrados);
  const cuenta = (e: EstadoTicket) => cola.filter((t) => t.estado === e).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-blue-600">
            <LifeBuoy className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Tickets de soporte</h1>
            <p className="max-w-prose text-sm text-slate-500">
              {p.ordena
                ? "Arrastra los tickets para decidir qué se atiende primero."
                : p.veTodo
                  ? "Se atienden de arriba a abajo. Gabriel Camacho decide el orden."
                  : "Reporta una falla o pide una mejora del panel y mira en qué va."}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {p.configura && (
            <button
              type="button"
              onClick={() => setVerEquipo(true)}
              className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Users className="h-4 w-4" /> Equipo
            </button>
          )}
          <button
            type="button"
            onClick={() => setForm(true)}
            className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" /> Nuevo ticket
          </button>
        </div>
      </div>

      {p.veTodo && (
        <div role="tablist" aria-label="Vistas de tickets" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200">
          {pestanas.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={actual === x.id}
              onClick={() => cambiarVista(x.id)}
              className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-semibold ${
                actual === x.id ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              {x.texto}
            </button>
          ))}
        </div>
      )}

      {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}

      {actual !== "mios" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar por título, persona o número"
              aria-label="Buscar tickets"
              className={`${selCls} w-full sm:w-72`}
            />
            <select aria-label="Tipo" className={selCls} value={tipo} onChange={(e) => setTipo(e.target.value as TipoTicket | "")}>
              <option value="">Todos los tipos</option>
              {(Object.keys(TIPOS) as TipoTicket[]).map((t) => (
                <option key={t} value={t}>
                  {TIPOS[t]}
                </option>
              ))}
            </select>
            <select aria-label="Estado" className={selCls} value={estado} onChange={(e) => setEstado(e.target.value as EstadoTicket | "")}>
              <option value="">Todos los estados</option>
              {(Object.keys(ESTADOS) as EstadoTicket[])
                .filter((e) => estaAbierto(e) === (actual === "cola"))
                .map((e) => (
                  <option key={e} value={e}>
                    {etiquetaEstado(e, false)}
                  </option>
                ))}
            </select>
            <select aria-label="Quién lo atiende" className={selCls} value={quien} onChange={(e) => setQuien(e.target.value)}>
              <option value="">Lo atiende cualquiera</option>
              <option value="nadie">Nadie todavía</option>
              {(d.equipo ?? []).map((m) => (
                <option key={m.email} value={m.email}>
                  {m.nombre}
                </option>
              ))}
            </select>
          </div>
          <p className="text-sm text-slate-600">
            {actual === "cola"
              ? `${cuenta("nuevo")} sin atender, ${cuenta("en_proceso")} en proceso y ${cuenta("esperando")} esperando al usuario.`
              : cerrados
                ? `${listaCerrados.length} cerrados en los últimos 12 meses${promedio != null ? `. En promedio se resuelven en ${textoMs(promedio)}` : ""}.`
                : ""}
            {actual === "cola" && p.ordena && filtrada && " Quita los filtros para mover los tickets."}
          </p>
        </div>
      )}

      {actual === "cola" &&
        (listaCola.length ? (
          <ColaSoporte
            tickets={listaCola}
            ordena={p.ordena}
            atiende={p.atiende}
            filtrada={filtrada}
            onAbrir={setDetalle}
            onMover={mover}
            onPrioridad={(id, prioridad: Prioridad) => guardar(id, { accion: "prioridad", prioridad })}
          />
        ) : (
          <Vacio>{filtrada ? "Ningún ticket coincide con los filtros." : "No hay tickets en la cola."}</Vacio>
        ))}

      {actual === "cerrados" &&
        (!cerrados ? (
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-slate-400" />
        ) : listaCerrados.length ? (
          <Lista tickets={listaCerrados} enCola={d.enCola} deTodos onAbrir={setDetalle} />
        ) : (
          <Vacio>{filtrada ? "Ningún ticket coincide con los filtros." : "Todavía no se ha cerrado ningún ticket."}</Vacio>
        ))}

      {actual === "mios" &&
        (d.mios.length ? (
          <Lista tickets={d.mios} enCola={d.enCola} onAbrir={setDetalle} />
        ) : (
          <Vacio>
            No has abierto ningún ticket. Si algo del panel falla o te hace falta,{" "}
            <button type="button" className="font-semibold text-blue-700 underline-offset-2 hover:underline" onClick={() => setForm(true)}>
              abre el primero
            </button>
            .
          </Vacio>
        ))}

      <FormTicket
        abierto={form}
        rol={String(user?.role ?? "")}
        onCerrar={() => setForm(false)}
        onCreado={(id, fallos) => {
          setForm(false);
          if (p.veTodo) cambiarVista("mios");
          cargar();
          toast({
            title: `Ticket ${id} enviado`,
            description: fallos.length ? `No se subió: ${fallos.join(" · ")}. Ábrelo para adjuntarlo de nuevo.` : "Te avisamos en el menú cuando haya respuesta.",
            variant: fallos.length ? "destructive" : "default",
          });
        }}
      />
      <EquipoSoporte
        abierto={verEquipo}
        onCerrar={() => setVerEquipo(false)}
        onGuardado={() => {
          setVerEquipo(false);
          cargar();
        }}
      />
      <DetalleTicket id={detalle} miEmail={miEmail} permisos={p} equipo={d.equipo ?? []} enCola={d.enCola} onCerrar={() => { setDetalle(null); cargar(); }} />
    </div>
  );
}

const Vacio = ({ children }: { children: React.ReactNode }) => (
  <p className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500">{children}</p>
);

/** Lista simple: los propios (con su puesto en la cola) o los cerrados de todos. */
function Lista({ tickets, enCola, deTodos = false, onAbrir }: { tickets: Ticket[]; enCola: number; deTodos?: boolean; onAbrir: (id: number) => void }) {
  return (
    <ul className="space-y-2">
      {tickets.map((t) => {
        const abierto = estaAbierto(t.estado);
        return (
          <li key={t.id}>
            <button
              type="button"
              onClick={() => onAbrir(t.id)}
              className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-blue-300 sm:flex-nowrap"
            >
              <span className="min-w-0 flex-1 basis-56">
                <span className="flex items-center gap-2 font-semibold text-slate-900">
                  {!deTodos && t.nov_solicitante && <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" role="img" aria-label="Hay novedades" />}
                  <span className="truncate">{t.titulo}</span>
                </span>
                <span className="mt-0.5 block text-xs text-slate-500">
                  Ticket {t.id}
                  {deTodos && ` · ${t.solicitante_nombre}`}
                  {t.seccion && ` · ${t.seccion.split(" · ").pop()}`}
                  {abierto
                    ? ` · hace ${duracion(t.created_at)}${t.asignado_nombre ? ` · lo atiende ${t.asignado_nombre}` : ""}`
                    : ` · cerrado el ${fechaHora(t.cerrado_at)}, en ${duracion(t.created_at, t.cerrado_at)}`}
                </span>
              </span>
              <span className="flex shrink-0 flex-wrap items-center gap-2">
                {abierto && t.posicion > 0 && (
                  <span className="text-sm font-semibold tabular-nums text-slate-700">
                    Puesto {t.posicion} de {Math.max(enCola, t.posicion)}
                  </span>
                )}
                <Pastilla tono={PRIORIDADES[t.prioridad].tono}>{PRIORIDADES[t.prioridad].etiqueta}</Pastilla>
                <Pastilla tono={ESTADOS[t.estado].tono}>{etiquetaEstado(t.estado, !deTodos)}</Pastilla>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

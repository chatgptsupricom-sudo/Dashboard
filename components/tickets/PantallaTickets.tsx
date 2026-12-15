"use client";

import { Pastilla } from "@/components/rrhh/seleccion/comunes";
import { useToast } from "@/hooks/use-toast";
import { useAuthStore } from "@/lib/stores/auth.store";
import {
  departamentoDe,
  duracion,
  ESTADOS,
  estaAbierto,
  etiquetaEstado,
  moverEnCola,
  PRIORIDADES,
  promedioResolucion,
  textoMs,
  TIPOS,
  type Departamento,
  type MiembroEquipo,
  type PermisosTicket,
  type Prioridad,
  type Ticket,
  type TipoTicket,
} from "@/lib/tickets/tipos";
import { Code2, LayoutGrid, ListOrdered, Loader2, MessageSquarePlus, Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ColaSoporte } from "./ColaSoporte";
import { enviar, fechaHora, useTicketsEnVivo } from "./comunes";
import { DetalleTicket } from "./DetalleTicket";
import { FormTicket } from "./FormTicket";
import { FiltroDepartamentos, TableroTickets } from "./TableroTickets";
import { TEMA_TIPO } from "./temas";

type Datos = { permisos: PermisosTicket; mios: Ticket[]; enCola: number; cola?: Ticket[]; recientes?: Ticket[]; equipo?: MiembroEquipo[] };
type Vista = "tablero" | "cola" | "cerrados" | "mios";

const PLURAL: Record<TipoTicket, string> = { falla: "Fallas", mejora: "Mejoras", implementacion: "Implementaciones" };

const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/**
 * Tickets de soporte del panel (lib/tickets). Los desarrolladores y Gabriel ven
 * el tablero (llegan desde el header); los demás, sus tickets y el botón para
 * reportar (llegan desde el ítem anclado del menú).
 */
export default function PantallaTickets() {
  const { user } = useAuthStore();
  const { toast } = useToast();
  const miEmail = String(user?.email ?? "").toLowerCase().trim();
  const params = useSearchParams();
  const router = useRouter();
  const ruta = usePathname();

  const [d, setD] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vista, setVista] = useState<Vista | null>(null);
  const [cerrados, setCerrados] = useState<Ticket[] | null>(null);
  const [form, setForm] = useState(false);
  const [detalle, setDetalle] = useState<number | null>(null);

  const [busca, setBusca] = useState("");
  const [tipo, setTipo] = useState<TipoTicket | "">("");
  const [depto, setDepto] = useState<Departamento | "">("");

  // Enlace del correo o de la campana: /tickets?ticket=12 abre ese ticket.
  useEffect(() => {
    const id = Number(params.get("ticket"));
    if (id > 0) setDetalle(id);
    if (params.get("nuevo")) setForm(true);
  }, [params]);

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

  const actual: Vista = vista ?? (d?.permisos.veTodo ? "tablero" : "mios");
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

  const filtrada = !!(busca.trim() || tipo || depto);
  const filtrar = useCallback(
    (l: Ticket[]) => {
      const q = norm(busca.trim());
      return l.filter(
        (t) =>
          (!tipo || t.tipo === tipo) &&
          (!depto || departamentoDe(t.solicitante_rol) === depto) &&
          (!q || norm(`${t.id} ${t.titulo} ${t.descripcion} ${t.solicitante_nombre} ${t.seccion}`).includes(q)),
      );
    },
    [busca, tipo, depto],
  );

  const cola = d?.cola ?? [];
  const listaCola = useMemo(() => filtrar(d?.cola ?? []), [d?.cola, filtrar]);
  const listaRecientes = useMemo(() => filtrar(d?.recientes ?? []), [d?.recientes, filtrar]);
  const listaCerrados = useMemo(() => filtrar(cerrados ?? []), [cerrados, filtrar]);

  if (!d) {
    return (
      <div className="p-4 sm:p-8">
        {error ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p> : <Loader2 className="mx-auto mt-20 h-6 w-6 animate-spin text-slate-400" />}
      </div>
    );
  }

  const p = d.permisos;
  const nuevoCreado = (id: number, fallos: string[]) => {
    setForm(false);
    if (p.veTodo) setVista("mios");
    cargar();
    toast({
      title: `Ticket ${id} enviado`,
      description: fallos.length
        ? `No se subió: ${fallos.join(" · ")}. Ábrelo para adjuntarlo de nuevo.`
        : "Le llegó al equipo del panel. Te avisamos en el menú cuando haya respuesta.",
      variant: fallos.length ? "destructive" : "default",
    });
  };

  const comunes = (
    <>
      <FormTicket
        abierto={form}
        rol={String(user?.role ?? "")}
        onCerrar={() => {
          setForm(false);
          if (params.get("nuevo")) router.replace(ruta, { scroll: false });
        }}
        onCreado={nuevoCreado}
      />
      <DetalleTicket
        id={detalle}
        miEmail={miEmail}
        permisos={p}
        equipo={d.equipo ?? []}
        enCola={d.enCola}
        onCerrar={() => {
          setDetalle(null);
          // Sin el ?ticket= del enlace: si no, abrirlo otra vez desde la campana no hace nada.
          if (params.get("ticket") || params.get("nuevo")) router.replace(ruta, { scroll: false });
          cargar();
        }}
      />
    </>
  );

  /* ----------------------------------------------- quien reporta */
  if (!p.veTodo) {
    const abiertos = d.mios.filter((t) => estaAbierto(t.estado)).length;
    return (
      <div className="space-y-6">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-900 p-6 text-white sm:p-8">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgba(255,255,255,.12)_1px,transparent_0)] [background-size:16px_16px]" />
          <div className="pointer-events-none absolute -right-10 -top-10 h-48 w-48 rounded-full bg-blue-500/30 blur-3xl" />
          <div className="relative flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-xl">
              <p className="text-xs font-bold uppercase tracking-widest text-blue-200">Soporte del panel</p>
              <h1 className="mt-1 text-2xl font-bold sm:text-3xl">¿Algo falla o te hace falta?</h1>
              <p className="mt-2 text-sm text-blue-100/90">
                Reporta una falla, pide una mejora o propone algo nuevo. Le llega directo a los desarrolladores del panel.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setForm(true)}
              className="flex items-center gap-2 rounded-2xl bg-white px-5 py-3 text-sm font-bold text-slate-900 shadow-lg transition hover:-translate-y-0.5 hover:shadow-xl"
            >
              <MessageSquarePlus className="h-5 w-5 text-blue-600" /> Reportar al equipo
            </button>
          </div>
          <div className="relative mt-6 flex flex-wrap gap-2">
            {(Object.keys(TIPOS) as TipoTicket[]).map((t) => {
              const Icono = TEMA_TIPO[t].icono;
              return (
                <span key={t} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs text-blue-50 ring-1 ring-white/15">
                  <Icono className="h-3.5 w-3.5" aria-hidden /> <strong>{TIPOS[t].etiqueta}:</strong> {TIPOS[t].ayuda.toLowerCase()}
                </span>
              );
            })}
          </div>
        </div>

        {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}

        <div>
          <h2 className="mb-3 text-sm font-bold text-slate-700">
            Mis tickets {abiertos > 0 && <span className="font-normal text-slate-500">· {abiertos} abiertos</span>}
          </h2>
          {d.mios.length ? (
            <Lista tickets={d.mios} enCola={d.enCola} onAbrir={setDetalle} />
          ) : (
            <Vacio>Todavía no has reportado nada. Cuando lo hagas, aquí ves en qué va.</Vacio>
          )}
        </div>
        {comunes}
      </div>
    );
  }

  /* ----------------------------------------------- desarrolladores y Gabriel */
  const pestanas: { id: Vista; texto: string; icono?: typeof LayoutGrid }[] = [
    { id: "tablero", texto: "Tablero", icono: LayoutGrid },
    { id: "cola", texto: `Orden de atención (${cola.length})`, icono: ListOrdered },
    { id: "cerrados", texto: "Cerrados" },
    { id: "mios", texto: `Mis tickets (${d.mios.filter((t) => estaAbierto(t.estado)).length})` },
  ];
  const promedio = promedioResolucion(d.recientes ?? []);
  const sinTomar = cola.filter((t) => !t.asignado_email).length;
  const criticas = cola.filter((t) => t.prioridad === "critica").length;
  const porTipo = (t: TipoTicket) => cola.filter((x) => x.tipo === t).length;
  const conFiltros = actual === "tablero" || actual === "cola" || actual === "cerrados";

  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 p-6 text-white">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgba(255,255,255,.1)_1px,transparent_0)] [background-size:14px_14px]" />
        <div className="pointer-events-none absolute -left-16 -top-16 h-56 w-56 rounded-full bg-indigo-500/30 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-20 right-10 h-56 w-56 rounded-full bg-fuchsia-500/20 blur-3xl" />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 ring-1 ring-white/20">
              <Code2 className="h-6 w-6" aria-hidden />
            </span>
            <div>
              <h1 className="text-2xl font-bold">Tickets del panel</h1>
              <p className="text-sm text-slate-300">
                {p.ordena ? "La IA propone la prioridad; tú puedes cambiarla y reordenar la cola." : "La IA propone la prioridad de cada ticket. Gabriel Camacho puede cambiarla."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setForm(true)}
            className="flex items-center gap-1.5 rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold text-white ring-1 ring-white/20 hover:bg-white/20"
          >
            <MessageSquarePlus className="h-4 w-4" /> Nuevo ticket
          </button>
        </div>
        <dl className="relative mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Metrica titulo="En la cola" valor={cola.length} />
          <Metrica titulo="Sin tomar" valor={sinTomar} />
          <Metrica titulo="Críticas" valor={criticas} alerta={criticas > 0} />
          {(Object.keys(TIPOS) as TipoTicket[]).map((t) => (
            <Metrica key={t} titulo={PLURAL[t]} valor={porTipo(t)} icono={TEMA_TIPO[t].icono} />
          ))}
        </dl>
        {promedio != null && <p className="relative mt-3 text-xs text-slate-400">Esta semana se resolvieron en promedio en {textoMs(promedio)}.</p>}
      </div>

      <div role="tablist" aria-label="Vistas de tickets" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200">
        {pestanas.map((x) => {
          const Icono = x.icono;
          return (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={actual === x.id}
              onClick={() => setVista(x.id)}
              className={`-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-semibold ${
                actual === x.id ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              {Icono && <Icono className="h-4 w-4" aria-hidden />}
              {x.texto}
            </button>
          );
        })}
      </div>

      {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}

      {conFiltros && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
              <input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar por título, persona o número"
                aria-label="Buscar tickets"
                className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-700"
              />
            </label>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por tipo">
              {(Object.keys(TIPOS) as TipoTicket[]).map((t) => {
                const Icono = TEMA_TIPO[t].icono;
                const activo = tipo === t;
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={activo}
                    onClick={() => setTipo(activo ? "" : t)}
                    className={`inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-semibold ring-1 transition ${
                      activo ? TEMA_TIPO[t].chip + " ring-2" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <Icono className="h-3.5 w-3.5" aria-hidden /> {TIPOS[t].etiqueta}
                  </button>
                );
              })}
            </div>
          </div>
          <FiltroDepartamentos tickets={actual === "cerrados" ? (cerrados ?? []) : [...cola, ...(actual === "tablero" ? (d.recientes ?? []) : [])]} elegido={depto} onElegir={setDepto} />
          {actual === "cola" && p.ordena && filtrada && <p className="text-sm text-slate-600">Quita los filtros para mover los tickets.</p>}
        </div>
      )}

      {actual === "tablero" && (
        <TableroTickets
          abiertos={listaCola}
          cerrados={listaRecientes}
          miEmail={miEmail}
          permisos={p}
          equipo={d.equipo ?? []}
          onAbrir={setDetalle}
          onAccion={guardar}
        />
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
          <>
            <p className="text-sm text-slate-600">
              {listaCerrados.length} cerrados en los últimos 12 meses
              {promedioResolucion(listaCerrados) != null && `. En promedio se resuelven en ${textoMs(promedioResolucion(listaCerrados)!)}`}.
            </p>
            <Lista tickets={listaCerrados} enCola={d.enCola} deTodos onAbrir={setDetalle} />
          </>
        ) : (
          <Vacio>{filtrada ? "Ningún ticket coincide con los filtros." : "Todavía no se ha cerrado ningún ticket."}</Vacio>
        ))}

      {actual === "mios" &&
        (d.mios.length ? <Lista tickets={d.mios} enCola={d.enCola} onAbrir={setDetalle} /> : <Vacio>No has abierto ningún ticket.</Vacio>)}

      {comunes}
    </div>
  );
}

function Metrica({ titulo, valor, alerta, icono: Icono }: { titulo: string; valor: number; alerta?: boolean; icono?: typeof LayoutGrid }) {
  return (
    <div className={`rounded-2xl px-4 py-3 ring-1 backdrop-blur-sm ${alerta ? "bg-red-500/20 ring-red-400/40" : "bg-white/5 ring-white/10"}`}>
      <dt className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-300">
        {Icono && <Icono className="h-3.5 w-3.5" aria-hidden />}
        {titulo}
      </dt>
      <dd className={`mt-1 text-2xl font-black tabular-nums ${alerta ? "text-red-200" : "text-white"}`}>{valor}</dd>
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
        const Icono = TEMA_TIPO[t.tipo].icono;
        return (
          <li key={t.id}>
            <button
              type="button"
              onClick={() => onAbrir(t.id)}
              className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md sm:flex-nowrap"
            >
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ${TEMA_TIPO[t.tipo].chip}`}>
                <Icono className="h-4 w-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1 basis-56">
                <span className="flex items-center gap-2 font-semibold text-slate-900">
                  {!deTodos && t.nov_solicitante && <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" role="img" aria-label="Hay novedades" />}
                  <span className="truncate">{t.titulo}</span>
                </span>
                <span className="mt-0.5 block text-xs text-slate-500">
                  {TIPOS[t.tipo].etiqueta} · Ticket {t.id}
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
                {deTodos && <Pastilla tono={PRIORIDADES[t.prioridad].tono}>{PRIORIDADES[t.prioridad].etiqueta}</Pastilla>}
                <Pastilla tono={ESTADOS[t.estado].tono}>{etiquetaEstado(t.estado, !deTodos)}</Pastilla>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

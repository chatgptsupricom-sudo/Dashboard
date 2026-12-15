"use client";

import { inputCls, Pastilla } from "@/components/rrhh/seleccion/comunes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SEDES_SELECCION } from "@/lib/seleccion/tipos";
import {
  errorAsignar,
  errorSoltar,
  DEPARTAMENTOS,
  departamentoDe,
  ESTADOS,
  ESTADOS_SOPORTE,
  estaAbierto,
  etiquetaEstado,
  PRIORIDADES,
  TIPOS,
  type AdjuntoTicket,
  type EstadoTicket,
  type EventoTicket,
  type MiembroEquipo,
  type PermisosTicket,
  type Prioridad,
  type Ticket,
} from "@/lib/tickets/tipos";
import { FileArchive, FileCode, FileText, Hand, Loader2, Sparkles, UserPlus, Undo2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { archivosPegados, CampoArchivos, enviar, fechaHora, subirArchivos, useTicketsEnVivo } from "./comunes";
import { iniciales } from "./temas";

const FRASE: Record<string, string> = {
  creado: "abrió el ticket",
  asignado: "se lo asignó a",
  tomado: "lo tomó",
  soltado: "lo soltó",
  en_proceso: "lo puso en proceso",
  esperando: "pidió información",
  resuelto: "lo resolvió",
  no_procede: "lo cerró: no procede",
  retirado: "lo retiró",
  reabierto: "lo reabrió",
  prioridad: "cambió la prioridad",
  movido: "lo movió en la cola",
  adjunto: "adjuntó",
};
/** Lo que se lee como una conversación; el resto va en una línea. */
const CON_TEXTO = ["comentario", "esperando", "resuelto", "no_procede", "reabierto"];

/** Qué se está escribiendo: un comentario, o la nota de un cambio de estado. */
type Modo = "comentar" | "reabrir" | "esperando" | "resuelto" | "no_procede";
const PIDE: Record<Modo, { texto: string; boton: string }> = {
  comentar: { texto: "Escribe un comentario", boton: "Comentar" },
  reabrir: { texto: "¿Por qué lo reabres? Ej.: sigue pasando con los clientes de Caracas", boton: "Reabrir ticket" },
  esperando: { texto: "¿Qué necesitas que te responda?", boton: "Pedir información" },
  resuelto: { texto: "¿Qué se hizo? Lo lee quien abrió el ticket", boton: "Marcar resuelto" },
  no_procede: { texto: "¿Por qué no procede? Lo lee quien abrió el ticket", boton: "Cerrar sin hacerlo" },
};

export function DetalleTicket({
  id,
  miEmail,
  permisos,
  equipo,
  enCola,
  onCerrar,
}: {
  id: number | null;
  miEmail: string;
  permisos: PermisosTicket;
  equipo: MiembroEquipo[];
  enCola: number;
  onCerrar: () => void;
}) {
  const [d, setD] = useState<{ ticket: Ticket; eventos: EventoTicket[]; adjuntos: AdjuntoTicket[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modo, setModo] = useState<Modo>("comentar");
  const [texto, setTexto] = useState("");
  const [interno, setInterno] = useState(false);
  const [archivos, setArchivos] = useState<File[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [confirmaRetiro, setConfirmaRetiro] = useState(false);

  const cargar = useCallback(async () => {
    if (!id) return;
    try {
      const r = await fetch(`/api/tickets/${id}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error || "No se pudo abrir el ticket");
      setD(j);
      // Lo tiene delante: se apaga su aviso del menú (también si llega algo con el ticket abierto).
      const t = j.ticket as Ticket;
      if ((t.solicitante_email === miEmail && t.nov_solicitante) || (permisos.atiende && t.nov_soporte)) {
        enviar(`/api/tickets/${id}`, "PATCH", { accion: "visto" }).catch(() => {});
      }
    } catch (e: any) {
      setError(e.message);
    }
  }, [id, miEmail, permisos.atiende]);

  useEffect(() => {
    setD(null);
    setError(null);
    setModo("comentar");
    setTexto("");
    setInterno(false);
    setArchivos([]);
    setConfirmaRetiro(false);
    cargar();
  }, [id, cargar]);
  useTicketsEnVivo(cargar);

  const accion = async (cuerpo: object) => {
    setOcupado(true);
    setError(null);
    try {
      await enviar(`/api/tickets/${id}`, "PATCH", cuerpo);
      await cargar();
      return true;
    } catch (e: any) {
      setError(e.message);
      return false;
    } finally {
      setOcupado(false);
    }
  };

  const mandar = async () => {
    setOcupado(true);
    setError(null);
    // Los archivos van primero: si el comentario falla, se reintenta sin volver a subirlos.
    const fallos = archivos.length ? await subirArchivos(id!, archivos) : [];
    setArchivos([]);
    if (fallos.length) setError(fallos.join(" · "));
    if (!texto.trim() && modo === "comentar") {
      await cargar();
      setOcupado(false);
      return;
    }
    const ok = await accion(
      modo === "comentar" ? { accion: "comentar", texto, interno } : modo === "reabrir" ? { accion: "reabrir", texto } : { accion: "estado", estado: modo, nota: texto },
    );
    if (!ok) return;
    if (fallos.length) setError(fallos.join(" · "));
    setTexto("");
    setInterno(false);
    setModo("comentar");
  };

  const t = d?.ticket;
  const esMio = t?.solicitante_email === miEmail;
  const abierto = !!t && estaAbierto(t.estado);
  const estados = (Object.keys(ESTADOS_SOPORTE) as EstadoTicket[]).filter((e) => e !== t?.estado);

  return (
    <Dialog open={id != null} onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent
        className="max-h-[92vh] overflow-y-auto sm:max-w-3xl"
        onPaste={(e) => {
          const nuevos = archivosPegados(e);
          if (!nuevos.length) return;
          e.preventDefault();
          setArchivos((a) => [...a, ...nuevos]);
        }}
      >
        <DialogHeader>
          <DialogTitle className="pr-6 text-left text-lg leading-snug">{t ? t.titulo : "Ticket"}</DialogTitle>
          <DialogDescription className="text-left">
            {t
              ? `Ticket ${t.id} · ${t.solicitante_nombre}${t.solicitante_cids && SEDES_SELECCION[t.solicitante_cids] ? ` (${SEDES_SELECCION[t.solicitante_cids]})` : ""} · ${fechaHora(t.created_at)}`
              : "Cargando…"}
          </DialogDescription>
        </DialogHeader>

        {!t && !error && <Loader2 className="mx-auto my-8 h-6 w-6 animate-spin text-slate-400" />}

        {t && d && (
          <div className="min-w-0 space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <Pastilla tono={ESTADOS[t.estado].tono}>{etiquetaEstado(t.estado, !!esMio)}</Pastilla>
              <Pastilla tono={PRIORIDADES[t.prioridad].tono}>Prioridad {PRIORIDADES[t.prioridad].etiqueta.toLowerCase()}</Pastilla>
              {abierto && t.posicion > 0 && (
                <span className="text-sm font-semibold text-slate-700">
                  Puesto {t.posicion} de {Math.max(enCola, t.posicion)} en la cola
                </span>
              )}
            </div>

            {permisos.veTodo && t.prioridad_motivo && (
              <p className="flex items-start gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-900">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-violet-600" aria-hidden />
                <span>
                  {t.prioridad_motivo}
                  <span className="ml-1 text-xs text-violet-700">
                    {t.prioridad_origen === "ia" ? "(sugerida por la IA)" : t.prioridad_origen === "manual" ? "" : "(por reglas, mientras la IA la revisa)"}
                  </span>
                </span>
              </p>
            )}

            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs text-slate-500">Tipo</dt>
                <dd className="text-slate-800">{TIPOS[t.tipo].etiqueta}</dd>
              </div>
              {permisos.veTodo && (
                <div>
                  <dt className="text-xs text-slate-500">Departamento</dt>
                  <dd className="text-slate-800">{DEPARTAMENTOS[departamentoDe(t.solicitante_rol)]}</dd>
                </div>
              )}
              {permisos.veTodo && (
                <div>
                  <dt className="text-xs text-slate-500">Le afecta</dt>
                  <dd className="text-slate-800">{PRIORIDADES[t.prioridad_pedida].ayuda}</dd>
                </div>
              )}
              <div>
                <dt className="text-xs text-slate-500">Sección</dt>
                <dd className="text-slate-800">{t.seccion || "Todo el panel u otra"}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Lo está haciendo</dt>
                <dd className="text-slate-800">{t.asignado_nombre || "Nadie todavía"}</dd>
              </div>
            </dl>

            <p className="whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-4 text-sm text-slate-800">{t.descripcion}</p>

            {d.adjuntos.length > 0 && (
              <div className="flex flex-wrap gap-3">
                {d.adjuntos.map((a) => (
                  <a
                    key={a.id}
                    href={`/api/tickets/adjuntos/${a.id}`}
                    target="_blank"
                    rel="noreferrer"
                    title={a.nombre}
                    className="block w-36 overflow-hidden rounded-lg border border-slate-200 text-xs text-slate-600 hover:border-blue-400"
                  >
                    {a.mime.startsWith("image/") ? (
                      <img src={`/api/tickets/adjuntos/${a.id}`} alt={a.nombre} loading="lazy" className="h-24 w-full object-cover object-top" />
                    ) : (
                      <span className="flex h-24 items-center justify-center bg-slate-50">
                        {a.mime === "application/zip" ? (
                          <FileArchive className="h-8 w-8 text-slate-400" />
                        ) : a.mime === "text/html" ? (
                          <FileCode className="h-8 w-8 text-slate-400" />
                        ) : (
                          <FileText className="h-8 w-8 text-slate-400" />
                        )}
                      </span>
                    )}
                    <span className="block truncate px-2 py-1.5">{a.nombre}</span>
                  </a>
                ))}
              </div>
            )}

            {(permisos.gestiona || permisos.ordena) && abierto && (
              <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 p-3">
                {permisos.ordena && (
                  <label className="space-y-1">
                    <span className="block text-xs font-semibold text-slate-600">Prioridad</span>
                    <select
                      className={inputCls}
                      value={t.prioridad}
                      disabled={ocupado}
                      onChange={(e) => accion({ accion: "prioridad", prioridad: e.target.value as Prioridad })}
                    >
                      {(Object.keys(PRIORIDADES) as Prioridad[]).map((p) => (
                        <option key={p} value={p}>
                          {PRIORIDADES[p].etiqueta}
                          {p === t.prioridad && t.prioridad_origen === "ia" ? " (la de la IA)" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <QuienLoHace t={t} miEmail={miEmail} permisos={permisos} equipo={equipo} ocupado={ocupado} accion={accion} />
                <div className="flex flex-wrap gap-2">
                  {estados.map((e) => (
                    <Button
                      key={e}
                      size="sm"
                      variant={modo === e ? "default" : "outline"}
                      disabled={ocupado}
                      onClick={() => (ESTADOS_SOPORTE[e]!.nota ? setModo(modo === e ? "comentar" : (e as Modo)) : accion({ accion: "estado", estado: e }))}
                    >
                      {ESTADOS_SOPORTE[e]!.accion}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <ol className="space-y-3">
              {d.eventos.map((e) => {
                const conTexto = CON_TEXTO.includes(e.accion) && !!e.detalle;
                const deSoporte = e.usuario_email !== t.solicitante_email;
                return (
                  <li key={e.id} className="text-sm">
                    <p className="text-xs text-slate-500">
                      <span className="font-semibold text-slate-700">{e.usuario_nombre}</span>{" "}
                      {e.accion === "comentario" ? (e.interno ? "dejó una nota interna" : "comentó") : FRASE[e.accion] || e.accion}
                      {!conTexto && e.detalle && e.accion !== "creado" && e.accion !== "tomado" && (
                        <span className="text-slate-700"> {e.accion === "soltado" ? `(lo tenía ${e.detalle})` : e.detalle}</span>
                      )} · {fechaHora(e.created_at)}
                    </p>
                    {conTexto && (
                      <p
                        className={`mt-1 whitespace-pre-wrap break-words rounded-xl px-3.5 py-2.5 text-slate-800 ${
                          e.interno ? "border border-dashed border-amber-300 bg-amber-50" : deSoporte ? "bg-blue-50" : "bg-slate-100"
                        }`}
                      >
                        {e.detalle}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>

            <div className="space-y-3 border-t border-slate-200 pt-4">
              <textarea
                key={modo}
                autoFocus={modo !== "comentar"}
                className={`${inputCls} min-h-20`}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                maxLength={4000}
                placeholder={PIDE[modo].texto}
                aria-label={PIDE[modo].texto}
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-2">
                  <CampoArchivos archivos={archivos} onCambio={setArchivos} />
                  {permisos.veTodo && !esMio && modo === "comentar" && (
                    <label className="flex items-center gap-2 text-sm text-slate-600">
                      <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={interno} onChange={(e) => setInterno(e.target.checked)} />
                      Nota interna: no la ve quien abrió el ticket
                    </label>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {modo !== "comentar" && (
                    <Button variant="ghost" size="sm" disabled={ocupado} onClick={() => setModo("comentar")}>
                      Volver
                    </Button>
                  )}
                  {!abierto && modo === "comentar" && (esMio || permisos.gestiona) && (
                    <Button variant="outline" size="sm" disabled={ocupado} onClick={() => setModo("reabrir")}>
                      Reabrir
                    </Button>
                  )}
                  {abierto && esMio && modo === "comentar" && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={ocupado}
                      onClick={() => (confirmaRetiro ? accion({ accion: "retirar" }).then(() => setConfirmaRetiro(false)) : setConfirmaRetiro(true))}
                    >
                      {confirmaRetiro ? "¿Seguro? Retirar" : "Ya no lo necesito"}
                    </Button>
                  )}
                  <Button size="sm" disabled={ocupado || (!texto.trim() && !(modo === "comentar" && archivos.length))} onClick={mandar}>
                    {ocupado && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {PIDE[modo].boton}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Quién está haciendo el ticket y los botones para cambiarlo: «Tomarlo» (cualquier
 * desarrollador, si nadie lo tiene), «Soltar» (quien lo tiene) y, para quien asigna
 * (Riccardo), «Asignar a» cada persona del equipo. Las reglas son errorAsignar /
 * errorSoltar de tipos.ts, las mismas que revisa el servidor.
 */
function QuienLoHace({
  t,
  miEmail,
  permisos,
  equipo,
  ocupado,
  accion,
}: {
  t: Ticket;
  miEmail: string;
  permisos: PermisosTicket;
  equipo: MiembroEquipo[];
  ocupado: boolean;
  accion: (cuerpo: object) => void;
}) {
  const mio = !!t.asignado_email && t.asignado_email === miEmail;
  const puedeTomar = !errorAsignar(permisos, miEmail, t, miEmail);
  const puedeSoltar = !errorSoltar(permisos, miEmail, t);
  const otros = permisos.asigna ? equipo.filter((m) => m.email !== miEmail && m.email !== t.asignado_email) : [];
  return (
    <div className="w-full space-y-3 rounded-xl bg-slate-50 p-3">
      <div className="flex flex-wrap items-center gap-3">
        {t.asignado_nombre ? (
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${mio ? "bg-blue-600" : "bg-slate-700"}`} aria-hidden>
            {iniciales(t.asignado_nombre)}
          </span>
        ) : (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-dashed border-slate-300 text-slate-400" aria-hidden>
            ?
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold text-slate-500">Lo está haciendo</span>
          <span className="block truncate text-sm font-bold text-slate-900">
            {t.asignado_nombre ? (mio ? `Tú (${t.asignado_nombre})` : t.asignado_nombre) : "Nadie lo ha tomado"}
          </span>
        </span>
        {puedeTomar && (
          <Button size="sm" disabled={ocupado} onClick={() => accion({ accion: "asignar", email: miEmail })} className="gap-1.5">
            <Hand className="h-4 w-4" aria-hidden />
            {t.asignado_email ? "Quitárselo y tomarlo" : "Tomarlo"}
          </Button>
        )}
        {puedeSoltar && (
          <Button size="sm" variant="outline" disabled={ocupado} onClick={() => accion({ accion: "soltar" })} className="gap-1.5">
            <Undo2 className="h-4 w-4" aria-hidden />
            {mio ? "Soltarlo" : "Dejarlo sin asignar"}
          </Button>
        )}
      </div>
      {otros.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
          <span className="flex items-center gap-1 text-xs font-semibold text-slate-600">
            <UserPlus className="h-3.5 w-3.5" aria-hidden /> Asignar a
          </span>
          {otros.map((m) => (
            <button
              key={m.email}
              type="button"
              disabled={ocupado}
              onClick={() => accion({ accion: "asignar", email: m.email })}
              className="flex items-center gap-1.5 rounded-full bg-white py-1 pl-1 pr-3 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 transition hover:bg-blue-50 hover:text-blue-700 hover:ring-blue-300 disabled:opacity-50"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-700 text-[10px] font-bold text-white">{iniciales(m.nombre)}</span>
              {m.nombre}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

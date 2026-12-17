"use client";

import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SEDES_SELECCION } from "@/lib/seleccion/tipos";
import {
  errorAsignar,
  errorSoltar,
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
import { FileArchive, FileCode, FileText, Hand, Loader2, MessageSquareText, Send, Sparkles, UserPlus, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  archivosPegados,
  botonElegido,
  botonPrimario,
  botonSecundario,
  CampoArchivos,
  campoOscuro,
  dialogoOscuro,
  enviar,
  etiquetaOscura,
  fechaHora,
  FondoOscuro,
  subirArchivos,
  useTicketsEnVivo,
} from "./comunes";
import { BandaDepartamento, estiloAcento, iniciales, TEMA_PRIORIDAD, TEMA_TIPO, TEMAS } from "./temas";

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
  adjunto_rechazado: "intentó adjuntar, pero no se aceptó:",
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

  const IconoTipo = t ? TEMA_TIPO[t.tipo].icono : MessageSquareText;
  const depto = t ? departamentoDe(t.solicitante_rol) : "otro";
  const select = `${campoOscuro} w-auto py-2 [color-scheme:dark] [&_option]:bg-slate-900`;

  return (
    <Dialog open={id != null} onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent
        showCloseButton={false}
        className={`${dialogoOscuro} sm:max-w-3xl`}
        style={estiloAcento(depto)}
        onPaste={(e) => {
          const nuevos = archivosPegados(e);
          if (!nuevos.length) return;
          e.preventDefault();
          setArchivos((a) => [...a, ...nuevos]);
        }}
      >
        <FondoOscuro luces={TEMAS[depto].luces} />

        <div className="relative max-h-[92vh] overflow-y-auto [color-scheme:dark]">
          <BandaDepartamento
            depto={depto}
            derecha={t && <span className="rounded-lg bg-black/20 px-2 py-0.5 text-xs font-bold tabular-nums text-white">#{t.id}</span>}
          >
            <div className="flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/20 ring-1 ring-white/30 backdrop-blur-sm">
                <IconoTipo className="h-6 w-6 text-white" aria-hidden />
              </span>
              <div className="min-w-0">
                <DialogTitle className="text-left text-xl font-bold leading-snug text-white drop-shadow-sm">{t ? t.titulo : "Ticket"}</DialogTitle>
                <DialogDescription className="mt-0.5 text-left text-sm text-white/80">
                  {t
                    ? `${t.solicitante_nombre}${t.solicitante_cids && SEDES_SELECCION[t.solicitante_cids] ? ` (${SEDES_SELECCION[t.solicitante_cids]})` : ""} · ${fechaHora(t.created_at)}`
                    : "Cargando…"}
                </DialogDescription>
              </div>
            </div>
            {t && (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold shadow-sm ${TEMA_PRIORIDAD[t.prioridad].chip}`}>
                  {t.prioridad === "critica" && abierto && (
                    <span className="relative flex h-1.5 w-1.5">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
                      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-white" />
                    </span>
                  )}
                  Prioridad {PRIORIDADES[t.prioridad].etiqueta.toLowerCase()}
                </span>
                <span className="inline-flex items-center rounded-full bg-white/90 px-2.5 py-0.5 text-xs font-bold text-slate-900 shadow-sm">
                  {etiquetaEstado(t.estado, !!esMio)}
                </span>
                {abierto && t.posicion > 0 && (
                  <span className="text-xs font-semibold text-white/90">
                    Puesto {t.posicion} de {Math.max(enCola, t.posicion)} en la cola
                  </span>
                )}
              </div>
            )}
          </BandaDepartamento>
          <DialogClose className="absolute right-4 top-4 rounded-lg bg-black/15 p-1.5 text-white/90 transition hover:bg-black/30 hover:text-white focus:outline-none focus:ring-2 focus:ring-white/70">
            <X className="h-4 w-4" />
            <span className="sr-only">Cerrar</span>
          </DialogClose>

          <div className="p-6 sm:p-7">
          {!t && !error && <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-slate-400" />}

          {t && d && (
            <div className="min-w-0 space-y-5">
              {permisos.veTodo && t.prioridad_motivo && (
                <p className="flex items-start gap-2 rounded-2xl bg-violet-500/10 px-3.5 py-2.5 text-sm text-violet-100 ring-1 ring-violet-400/30">
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden />
                  <span>
                    {t.prioridad_motivo}
                    <span className="ml-1 text-xs text-violet-300">
                      {t.prioridad_origen === "ia" ? "(sugerida por la IA)" : t.prioridad_origen === "manual" ? "" : "(por reglas, mientras la IA la revisa)"}
                    </span>
                  </span>
                </p>
              )}

              <dl className="grid gap-x-6 gap-y-3 rounded-2xl bg-white/5 p-4 text-sm ring-1 ring-white/10 sm:grid-cols-3">
                <Dato titulo="Tipo">{TIPOS[t.tipo].etiqueta}</Dato>
                {permisos.veTodo && <Dato titulo="Le afecta">{PRIORIDADES[t.prioridad_pedida].ayuda}</Dato>}
                <Dato titulo="Sección">{t.seccion || "Todo el panel u otra"}</Dato>
                <Dato titulo="Lo está haciendo">{t.asignado_nombre || "Nadie todavía"}</Dato>
              </dl>

              <p className="whitespace-pre-wrap break-words rounded-2xl bg-white/5 p-4 text-sm leading-relaxed text-slate-100 ring-1 ring-white/10">{t.descripcion}</p>

              {d.adjuntos.length > 0 && (
                <div className="flex flex-wrap gap-3">
                  {d.adjuntos.map((a) => (
                    <a
                      key={a.id}
                      href={`/api/tickets/adjuntos/${a.id}`}
                      target="_blank"
                      rel="noreferrer"
                      title={a.nombre}
                      className="block w-36 overflow-hidden rounded-xl bg-white/5 text-xs text-slate-300 ring-1 ring-white/10 transition hover:ring-(--acento)/70"
                    >
                      {a.mime.startsWith("image/") ? (
                        <img src={`/api/tickets/adjuntos/${a.id}`} alt={a.nombre} loading="lazy" className="h-24 w-full object-cover object-top" />
                      ) : (
                        <span className="flex h-24 items-center justify-center bg-white/5">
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
                <div className="flex flex-wrap items-end gap-3 rounded-2xl bg-white/5 p-3 ring-1 ring-white/10">
                  {permisos.ordena && (
                    <label className="space-y-1.5">
                      <span className={`block ${etiquetaOscura}`}>Prioridad</span>
                      <select
                        className={select}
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
                      <button
                        key={e}
                        type="button"
                        className={modo === e ? botonElegido : botonSecundario}
                        disabled={ocupado}
                        onClick={() => (ESTADOS_SOPORTE[e]!.nota ? setModo(modo === e ? "comentar" : (e as Modo)) : accion({ accion: "estado", estado: e }))}
                      >
                        {ESTADOS_SOPORTE[e]!.accion}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <ol className="space-y-3">
                {d.eventos.map((e) => {
                  const conTexto = CON_TEXTO.includes(e.accion) && !!e.detalle;
                  const deSoporte = e.usuario_email !== t.solicitante_email;
                  const rechazado = e.accion === "adjunto_rechazado";
                  return (
                    <li key={e.id} className="text-sm">
                      <p className={`text-xs ${rechazado ? "text-red-300" : "text-slate-400"}`}>
                        <span className="font-semibold text-slate-200">{e.usuario_nombre}</span>{" "}
                        {e.accion === "comentario" ? (e.interno ? "dejó una nota interna" : "comentó") : FRASE[e.accion] || e.accion}
                        {!conTexto && e.detalle && e.accion !== "creado" && e.accion !== "tomado" && (
                          <span className={rechazado ? "text-red-200" : "text-slate-200"}> {e.accion === "soltado" ? `(lo tenía ${e.detalle})` : e.detalle}</span>
                        )} · {fechaHora(e.created_at)}
                      </p>
                      {conTexto && (
                        <p
                          className={`mt-1 whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 ${
                            e.interno
                              ? "border border-dashed border-amber-400/40 bg-amber-500/10 text-amber-100"
                              : deSoporte
                                ? "bg-(--acento)/15 text-white ring-1 ring-(--acento)/30"
                                : "bg-white/10 text-slate-100 ring-1 ring-white/10"
                          }`}
                        >
                          {e.detalle}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ol>

              <div className="space-y-3 border-t border-white/10 pt-5">
                <textarea
                  key={modo}
                  autoFocus={modo !== "comentar"}
                  className={`${campoOscuro} min-h-20`}
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  maxLength={4000}
                  placeholder={PIDE[modo].texto}
                  aria-label={PIDE[modo].texto}
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-2">
                    <CampoArchivos archivos={archivos} onCambio={setArchivos} oscuro />
                    {permisos.veTodo && !esMio && modo === "comentar" && (
                      <label className="flex items-center gap-2 text-sm text-slate-300">
                        <input type="checkbox" className="h-4 w-4 accent-(--acento)" checked={interno} onChange={(e) => setInterno(e.target.checked)} />
                        Nota interna: no la ve quien abrió el ticket
                      </label>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {modo !== "comentar" && (
                      <button type="button" className={botonSecundario} disabled={ocupado} onClick={() => setModo("comentar")}>
                        Volver
                      </button>
                    )}
                    {!abierto && modo === "comentar" && (esMio || permisos.gestiona) && (
                      <button type="button" className={botonSecundario} disabled={ocupado} onClick={() => setModo("reabrir")}>
                        Reabrir
                      </button>
                    )}
                    {abierto && esMio && modo === "comentar" && (
                      <button
                        type="button"
                        className={botonSecundario}
                        disabled={ocupado}
                        onClick={() => (confirmaRetiro ? accion({ accion: "retirar" }).then(() => setConfirmaRetiro(false)) : setConfirmaRetiro(true))}
                      >
                        {confirmaRetiro ? "¿Seguro? Retirar" : "Ya no lo necesito"}
                      </button>
                    )}
                    <button type="button" className={botonPrimario} disabled={ocupado || (!texto.trim() && !(modo === "comentar" && archivos.length))} onClick={mandar}>
                      {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" aria-hidden />}
                      {PIDE[modo].boton}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="mt-5 rounded-xl bg-red-500/15 p-3 text-sm text-red-200 ring-1 ring-red-400/30">
              {error}
            </p>
          )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Dato({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className={etiquetaOscura}>{titulo}</dt>
      <dd className="mt-0.5 truncate text-slate-100">{children}</dd>
    </div>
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
    <div className="w-full space-y-3 rounded-xl bg-white/5 p-3 ring-1 ring-white/10">
      <div className="flex flex-wrap items-center gap-3">
        {t.asignado_nombre ? (
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${
              mio ? "bg-gradient-to-br from-(--acento) to-(--acento2)" : "bg-white/15 ring-1 ring-white/20"
            }`}
            aria-hidden
          >
            {iniciales(t.asignado_nombre)}
          </span>
        ) : (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-dashed border-white/25 text-slate-400" aria-hidden>
            ?
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className={`block ${etiquetaOscura}`}>Lo está haciendo</span>
          <span className="block truncate text-sm font-bold text-white">
            {t.asignado_nombre ? (mio ? `Tú (${t.asignado_nombre})` : t.asignado_nombre) : "Nadie lo ha tomado"}
          </span>
        </span>
        {puedeTomar && (
          <button type="button" className={botonPrimario} disabled={ocupado} onClick={() => accion({ accion: "asignar", email: miEmail })}>
            <Hand className="h-4 w-4" aria-hidden />
            {t.asignado_email ? "Quitárselo y tomarlo" : "Tomarlo"}
          </button>
        )}
        {puedeSoltar && (
          <button type="button" className={botonSecundario} disabled={ocupado} onClick={() => accion({ accion: "soltar" })}>
            <Undo2 className="h-4 w-4" aria-hidden />
            {mio ? "Soltarlo" : "Dejarlo sin asignar"}
          </button>
        )}
      </div>
      {otros.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
          <span className="flex items-center gap-1 text-xs font-semibold text-slate-300">
            <UserPlus className="h-3.5 w-3.5" aria-hidden /> Asignar a
          </span>
          {otros.map((m) => (
            <button
              key={m.email}
              type="button"
              disabled={ocupado}
              onClick={() => accion({ accion: "asignar", email: m.email })}
              className="flex items-center gap-1.5 rounded-full bg-white/5 py-1 pl-1 pr-3 text-xs font-semibold text-slate-200 ring-1 ring-white/15 transition hover:bg-(--acento)/20 hover:text-white hover:ring-(--acento)/50 disabled:opacity-50"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/15 text-[10px] font-bold text-white">{iniciales(m.nombre)}</span>
              {m.nombre}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

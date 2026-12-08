"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, HardHat, Loader2, MessageCircle, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import type { MensajeChat, SalaChat } from "@/lib/inventario-fisico/chat";
import type { Jornada } from "@/lib/inventario-fisico/datos";
import { colorGrupo } from "@/lib/inventario-fisico/sala";
import { ESTADOS_ABIERTOS, MAX_TEXTO_CHAT, errorTextoChat } from "@/lib/inventario-fisico/tipos";
import { nuevoUuid } from "@/lib/inventario-fisico/cola";
import { Cargando, fechaHora, pedir, useAccion, useInventarioEnVivo } from "@/components/inventario-fisico/comunes";

/**
 * Pestaña «Chat» de quien dirige: un chat por grupo (y «Sin grupo» para los
 * que todavía no tienen). Lo escriben los del grupo desde su teléfono y quien
 * dirige desde aquí; cada mensaje sale con el nombre de quien lo mandó. Las
 * reglas están en lib/inventario-fisico/chat.ts.
 */

export type ResumenChat = { salas: SalaChat[]; sin_leer: number };

export const colorSala = (sala: number) => (sala > 0 ? colorGrupo(sala) : "#cbd5e1");

export function TabChat({
  jornada,
  resumen,
  recargar,
}: {
  jornada: Jornada;
  resumen: ResumenChat | null;
  recargar: () => Promise<void> | void;
}) {
  const [abierta, setAbierta] = useState<number | null>(null);
  if (!resumen) return <Cargando />;
  const sala = abierta !== null ? resumen.salas.find((s) => s.sala === abierta) ?? null : null;
  if (abierta !== null) {
    return <ChatSala jornada={jornada} sala={abierta} info={sala} onVolver={() => setAbierta(null)} recargar={recargar} />;
  }
  return <ListaSalas resumen={resumen} onAbrir={setAbierta} terminada={!ESTADOS_ABIERTOS.includes(jornada.estado)} />;
}

function ListaSalas({ resumen, onAbrir, terminada }: { resumen: ResumenChat; onAbrir: (sala: number) => void; terminada: boolean }) {
  if (terminada) {
    // Terminado el inventario, el chat queda de registro: solo los grupos que escribieron.
    resumen = { ...resumen, salas: resumen.salas.filter((s) => s.total > 0) };
    if (!resumen.salas.length) {
      return (
        <Card>
          <CardContent className="p-6 text-center text-sm text-gray-600">Nadie escribió en el chat de este inventario.</CardContent>
        </Card>
      );
    }
  }
  if (!resumen.salas.length) {
    return (
      <Card>
        <CardContent className="p-6 text-center text-sm text-gray-600 space-y-2">
          <MessageCircle className="mx-auto h-8 w-8 text-slate-400" />
          <p>Todavía no hay nadie registrado. Cuando entren con el QR, cada grupo tendrá aquí su chat contigo.</p>
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600">
        {terminada
          ? "El inventario terminó: los chats de cada grupo quedan de registro. Toca un grupo para leerlo."
          : "Cada grupo tiene su chat contigo: lo escriben desde el botón del chat en su teléfono y lo leen todos los del grupo. Toca un grupo para leerlo y contestar."}
      </p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {resumen.salas.map((s) => (
          <button
            key={s.sala}
            onClick={() => onAbrir(s.sala)}
            className={`relative text-left rounded-xl border-2 bg-white p-4 transition hover:shadow-md ${
              s.sin_leer ? "border-red-400" : "border-slate-200"
            }`}
          >
            <span className="absolute inset-y-0 left-0 w-2 rounded-l-[10px]" style={{ background: colorSala(s.sala) }} />
            <div className="flex items-center justify-between gap-2 pl-2">
              <span className="inline-flex items-center gap-2 font-semibold">
                <span className="h-3 w-3 rounded-full border border-slate-900" style={{ background: colorSala(s.sala) }} />
                {s.titulo}
              </span>
              {s.sin_leer > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white animate-pulse">
                  <MessageCircle className="h-3.5 w-3.5" /> {s.sin_leer} nuevo{s.sin_leer === 1 ? "" : "s"}
                </span>
              ) : (
                <span className="text-xs text-gray-400">{s.total ? `${s.total} mensaje${s.total === 1 ? "" : "s"}` : "Sin mensajes"}</span>
              )}
            </div>
            <p className="mt-1 pl-2 text-xs text-gray-500 line-clamp-1">
              {s.miembros.length ? s.miembros.map((m) => m.nombre.split(" ")[0]).join(", ") : s.sala > 0 ? "El grupo ya no existe" : "Nadie"}
            </p>
            <p className={`mt-2 pl-2 text-sm line-clamp-2 ${s.sin_leer ? "text-slate-900 font-medium" : "text-gray-600"}`}>
              {s.ultimo ? (
                <>
                  <span className="font-semibold">{s.ultimo.persona_id === null ? "Tú" : s.ultimo.nombre.split(" ")[0]}:</span> {s.ultimo.texto}
                  <span className="ml-1 text-xs text-gray-400">· {fechaHora(s.ultimo.at, false)}</span>
                </>
              ) : (
                <span className="text-gray-400">Escríbele al grupo…</span>
              )}
            </p>
          </button>
        ))}
      </div>
    </div>
  );
}

function ChatSala({
  jornada,
  sala,
  info,
  onVolver,
  recargar,
}: {
  jornada: Jornada;
  sala: number;
  info: SalaChat | null;
  onVolver: () => void;
  recargar: () => Promise<void> | void;
}) {
  const [mensajes, setMensajes] = useState<MensajeChat[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const { ocupado, correr } = useAccion();
  const uuid = useRef<string | null>(null);
  const abajo = useRef<HTMLDivElement>(null);
  const leidoHasta = useRef(0);
  const abierta = ESTADOS_ABIERTOS.includes(jornada.estado);

  const leer = useCallback(async () => {
    try {
      const r = await pedir<{ mensajes: MensajeChat[] }>(`/api/inventario-fisico/chat?jornada=${jornada.id}&sala=${sala}`);
      setMensajes(r.mensajes);
      setError(null);
    } catch (e: any) {
      setError(e?.message || "No se pudo leer el chat");
    }
  }, [jornada.id, sala]);

  useEffect(() => {
    leidoHasta.current = 0;
    setMensajes(null);
    void leer();
  }, [leer]);

  useInventarioEnVivo((_a, todos) => {
    if (todos.some((a) => a?.jornada_id === jornada.id && a.tipo === "chat")) void leer();
  }, 300);

  // Bajar al último y marcar como leído lo que se ve.
  const ultimoId = mensajes?.length ? mensajes[mensajes.length - 1].id : 0;
  useEffect(() => {
    abajo.current?.scrollIntoView({ block: "end" });
    if (!ultimoId || ultimoId <= leidoHasta.current || document.visibilityState !== "visible") return;
    leidoHasta.current = ultimoId;
    void pedir("/api/inventario-fisico/chat", { method: "POST", json: { jornada: jornada.id, sala, accion: "leido", hasta_id: ultimoId } })
      .then(() => recargar())
      .catch(() => undefined);
  }, [ultimoId, jornada.id, sala, recargar]);

  const errorTexto = texto.trim() ? errorTextoChat(texto) : null;
  const enviar = async () => {
    if (!texto.trim() || errorTexto) return;
    uuid.current ??= nuevoUuid();
    const ok = await correr("enviar", () =>
      pedir("/api/inventario-fisico/chat", { method: "POST", json: { jornada: jornada.id, sala, texto, uuid: uuid.current } }),
    );
    if (ok) {
      uuid.current = null;
      setTexto("");
      await leer();
    }
  };

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3" style={{ background: `${colorSala(sala)}33` }}>
        <Button size="sm" variant="outline" onClick={onVolver}>
          <ArrowLeft className="h-4 w-4 mr-1" /> Todos los grupos
        </Button>
        <span className="inline-flex items-center gap-2 text-lg font-semibold">
          <span className="h-4 w-4 rounded-full border-2 border-slate-900" style={{ background: colorSala(sala) }} />
          Chat del {info?.titulo ?? (sala > 0 ? `Grupo ${sala}` : "Sin grupo")}
        </span>
        <span className="flex flex-wrap gap-1">
          {(info?.miembros ?? []).map((m) => (
            <span key={m.id} className="inline-flex items-center gap-1 rounded-full border bg-white px-2 py-0.5 text-xs">
              {m.rol === "almacenista" && <HardHat className="h-3 w-3 text-amber-600" />}
              {m.nombre}
            </span>
          ))}
        </span>
      </div>

      <div className="h-[55vh] min-h-[320px] overflow-y-auto bg-slate-50 px-4 py-3 space-y-2">
        {error && <p className="text-sm text-red-600">{error}</p>}
        {!mensajes && !error && <Cargando />}
        {mensajes && !mensajes.length && (
          <p className="py-10 text-center text-sm text-gray-500">
            Todavía no hay mensajes. Lo que escribas aquí le llega a todos los del {info?.titulo ?? "grupo"}.
          </p>
        )}
        {mensajes?.map((m, i) => {
          const tuyo = m.persona_id === null;
          const antes = mensajes[i - 1];
          const seguido = antes && antes.persona_id === m.persona_id && (antes.persona_id !== null || antes.nombre === m.nombre);
          return (
            <div key={m.id} className={`flex ${tuyo ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm shadow-sm ${
                  tuyo ? "bg-blue-600 text-white rounded-br-sm" : "bg-white border rounded-bl-sm"
                }`}
              >
                {!seguido && (
                  <p className={`mb-0.5 text-xs font-semibold inline-flex items-center gap-1 ${tuyo ? "text-blue-100" : "text-slate-700"}`}>
                    {m.rol === "almacenista" && <HardHat className="h-3 w-3 text-amber-600" />}
                    {tuyo ? `${m.nombre} (responsable)` : m.nombre}
                  </p>
                )}
                <p className="whitespace-pre-wrap break-words">{m.texto}</p>
                <p className={`mt-0.5 text-right text-[10px] ${tuyo ? "text-blue-100" : "text-gray-400"}`}>{fechaHora(m.at)}</p>
              </div>
            </div>
          );
        })}
        <div ref={abajo} />
      </div>

      <div className="border-t bg-white p-3 space-y-1">
        {abierta ? (
          <>
            <div className="flex gap-2">
              <Textarea
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void enviar();
                  }
                }}
                rows={2}
                maxLength={MAX_TEXTO_CHAT + 50}
                placeholder={`Escríbele al ${info?.titulo ?? "grupo"}… (Enter envía, Mayús + Enter salta de línea)`}
                className="resize-none"
              />
              <Button onClick={() => void enviar()} disabled={!texto.trim() || !!errorTexto || !!ocupado} className="self-end h-10">
                {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </Button>
            </div>
            <p className={`text-xs ${errorTexto ? "text-red-600" : "text-gray-400"}`}>
              {errorTexto ?? "Lo leen todos los del grupo en su teléfono."}
            </p>
          </>
        ) : (
          <p className="text-sm text-gray-500">El inventario terminó: el chat queda de registro.</p>
        )}
      </div>
    </Card>
  );
}

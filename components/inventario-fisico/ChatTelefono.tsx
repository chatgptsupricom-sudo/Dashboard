"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { HardHat, Loader2, MessageCircle, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import type { MensajeChat, SalaChat } from "@/lib/inventario-fisico/chat";
import { colorGrupo } from "@/lib/inventario-fisico/sala";
import { FRASES_CHAT, MAX_TEXTO_CHAT, errorTextoChat } from "@/lib/inventario-fisico/tipos";
import * as cola from "@/lib/inventario-fisico/cola";
import { ErrorApi, fechaHora, pedir } from "@/components/inventario-fisico/comunes";

/**
 * Burbuja del chat en el teléfono: abre el chat de su grupo con quien dirige
 * el inventario (o «Sin grupo» si todavía no tiene). El número rojo son los
 * mensajes nuevos; sale del sondeo de siempre (`estado.chat`), así que no
 * pregunta nada aparte mientras está cerrado. Abierto, lee el chat cada 4 s.
 *
 * Mandar necesita señal: sin señal el texto se queda escrito y se reintenta
 * con el mismo identificador (no llega dos veces).
 */

const LECTURA_MS = 4000;

type DatosChat = { sala: number; titulo: string; miembros: SalaChat["miembros"]; mensajes: Array<MensajeChat & { mio?: boolean }> };

export function BurbujaChat({
  sesion,
  resumen,
  onCambio,
}: {
  sesion: cola.SesionTelefono;
  resumen: { sala: number; titulo: string; sin_leer: number } | undefined;
  onCambio: () => void;
}) {
  const { toast } = useToast();
  const [abierto, setAbierto] = useState(false);
  const sinLeer = resumen?.sin_leer ?? 0;

  // Aviso cuando llega algo con el chat cerrado.
  const antes = useRef<number | null>(null);
  useEffect(() => {
    if (antes.current !== null && sinLeer > antes.current && !abierto) {
      try {
        navigator.vibrate?.([120, 80, 120]);
      } catch {
        // no todos los teléfonos vibran desde el navegador
      }
      toast({ title: "Mensaje nuevo", description: `En el chat del ${resumen?.titulo ?? "grupo"}. Toca el botón del chat.` });
    }
    antes.current = sinLeer;
  }, [sinLeer, abierto, resumen?.titulo, toast]);

  return (
    <>
      <button
        onClick={() => setAbierto(true)}
        aria-label={sinLeer ? `Chat: ${sinLeer} mensajes nuevos` : "Abrir el chat"}
        className="fixed bottom-24 right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-white shadow-lg ring-4 ring-white active:scale-95"
      >
        <MessageCircle className="h-7 w-7" />
        {sinLeer > 0 && (
          <span className="absolute -right-1 -top-1 flex h-6 min-w-[1.5rem] items-center justify-center rounded-full bg-red-600 px-1 text-xs font-bold text-white ring-2 ring-white animate-bounce">
            {sinLeer > 99 ? "99+" : sinLeer}
          </span>
        )}
      </button>
      {abierto && (
        <PantallaChat
          sesion={sesion}
          onCerrar={() => {
            setAbierto(false);
            onCambio();
          }}
        />
      )}
    </>
  );
}

function PantallaChat({ sesion, onCerrar }: { sesion: cola.SesionTelefono; onCerrar: () => void }) {
  const { toast } = useToast();
  const [datos, setDatos] = useState<DatosChat | null>(null);
  const [sinRed, setSinRed] = useState(false);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const uuid = useRef<string | null>(null);
  const abajo = useRef<HTMLDivElement>(null);
  const leidoHasta = useRef(0);

  const cerrar = useRef(onCerrar);
  cerrar.current = onCerrar;

  const leer = useCallback(async () => {
    try {
      setDatos(await pedir<DatosChat>("/api/inventario-fisico/telefono/chat", { headers: cola.cabeceras(sesion) }));
      setSinRed(false);
    } catch (e) {
      if (e instanceof ErrorApi && e.status === 401) return cerrar.current();
      setSinRed(true);
    }
  }, [sesion]);

  useEffect(() => {
    void leer();
    const t = setInterval(() => document.visibilityState === "visible" && void leer(), LECTURA_MS);
    return () => clearInterval(t);
  }, [leer]);

  // Que no se mueva la página de atrás mientras el chat está abierto.
  useEffect(() => {
    const previo = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previo;
    };
  }, []);

  const ultimoId = datos?.mensajes.length ? datos.mensajes[datos.mensajes.length - 1].id : 0;
  useEffect(() => {
    abajo.current?.scrollIntoView({ block: "end" });
    if (!ultimoId || ultimoId <= leidoHasta.current) return;
    leidoHasta.current = ultimoId;
    void pedir("/api/inventario-fisico/telefono/chat", {
      method: "POST",
      json: { accion: "leido", hasta_id: ultimoId },
      headers: cola.cabeceras(sesion),
    }).catch(() => undefined);
  }, [ultimoId, sesion]);

  const errorTexto = texto.trim() ? errorTextoChat(texto) : null;
  const enviar = async (cuerpo: string) => {
    if (!cuerpo.trim() || errorTextoChat(cuerpo) || enviando) return;
    uuid.current ??= cola.nuevoUuid();
    setEnviando(true);
    try {
      await pedir("/api/inventario-fisico/telefono/chat", {
        method: "POST",
        json: { texto: cuerpo, uuid: uuid.current },
        headers: cola.cabeceras(sesion),
      });
      uuid.current = null;
      setTexto("");
      await leer();
    } catch (e: any) {
      setTexto(cuerpo);
      toast({
        title: "No se envió",
        description: e instanceof ErrorApi ? e.message : "Sin señal. Tu mensaje sigue escrito: toca enviar otra vez cuando tengas señal.",
        variant: "destructive",
      });
    } finally {
      setEnviando(false);
    }
  };

  const sala = datos?.sala ?? 0;
  const color = sala > 0 ? colorGrupo(sala) : "#cbd5e1";

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-50">
      <div className="flex items-center gap-3 border-b-4 px-4 py-3 text-slate-900" style={{ background: color, borderColor: "#0f172a" }}>
        <MessageCircle className="h-6 w-6 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-bold truncate">Chat del {datos?.titulo ?? "grupo"}</p>
          <p className="text-xs truncate">
            {datos ? `Lo leen ${datos.miembros.map((m) => m.nombre.split(" ")[0]).join(", ") || "los de tu grupo"} y el responsable del inventario` : "Cargando…"}
          </p>
        </div>
        <button onClick={onCerrar} aria-label="Cerrar el chat" className="rounded-full bg-white/80 p-2">
          <X className="h-5 w-5" />
        </button>
      </div>

      {sinRed && <p className="bg-amber-100 px-4 py-1.5 text-center text-xs text-amber-900">Sin señal: se muestra lo último que llegó.</p>}

      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
        {!datos && !sinRed && (
          <div className="flex justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
          </div>
        )}
        {datos && !datos.mensajes.length && (
          <p className="py-10 text-center text-sm text-gray-500">
            Escribe aquí si tienes una duda o algo que avisar. Lo lee el responsable del inventario y todos los de tu grupo.
          </p>
        )}
        {datos?.mensajes.map((m, i) => {
          const antes = datos.mensajes[i - 1];
          const seguido = antes && antes.persona_id === m.persona_id && antes.nombre === m.nombre;
          const responsable = m.persona_id === null;
          return (
            <div key={m.id} className={`flex ${m.mio ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[82%] rounded-2xl px-3 py-2 text-[15px] shadow-sm ${
                  m.mio
                    ? "bg-blue-600 text-white rounded-br-sm"
                    : responsable
                      ? "bg-amber-50 border-2 border-amber-300 rounded-bl-sm"
                      : "bg-white border rounded-bl-sm"
                }`}
              >
                {!m.mio && !seguido && (
                  <p className="mb-0.5 text-xs font-bold inline-flex items-center gap-1 text-slate-700">
                    {m.rol === "almacenista" && <HardHat className="h-3 w-3 text-amber-600" />}
                    {responsable ? `${m.nombre} · responsable` : m.nombre}
                  </p>
                )}
                <p className="whitespace-pre-wrap break-words">{m.texto}</p>
                <p className={`mt-0.5 text-right text-[10px] ${m.mio ? "text-blue-100" : "text-gray-400"}`}>{fechaHora(m.at, false)}</p>
              </div>
            </div>
          );
        })}
        <div ref={abajo} />
      </div>

      <div className="border-t bg-white p-3 space-y-2" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
        {!texto.trim() && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {FRASES_CHAT.map((f) => (
              <button
                key={f}
                onClick={() => void enviar(f)}
                disabled={enviando}
                className="shrink-0 rounded-full border border-blue-200 bg-blue-50 px-3 py-1.5 text-sm text-blue-800 active:bg-blue-100"
              >
                {f}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <Textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            rows={1}
            maxLength={MAX_TEXTO_CHAT + 50}
            placeholder="Escribe un mensaje…"
            className="min-h-[48px] resize-none text-base"
          />
          <Button onClick={() => void enviar(texto)} disabled={!texto.trim() || !!errorTexto || enviando} className="h-12 w-12 shrink-0 rounded-full p-0">
            {enviando ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
          </Button>
        </div>
        {errorTexto && <p className="text-xs text-red-600">{errorTexto}</p>}
      </div>
    </div>
  );
}

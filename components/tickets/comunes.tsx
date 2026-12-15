"use client";

import { connectSocket } from "@/lib/socket-client";
import { useAuthStore } from "@/lib/stores/auth.store";
import { EXTENSIONES_ADJUNTO, MAX_ADJUNTO } from "@/lib/tickets/tipos";
import { ImagePlus, X } from "lucide-react";
import { useEffect, useRef, type ClipboardEvent } from "react";

export async function enviar(url: string, method: string, cuerpo: object | FormData) {
  const esForm = cuerpo instanceof FormData;
  const r = await fetch(url, {
    method,
    headers: esForm ? undefined : { "Content-Type": "application/json" },
    body: esForm ? cuerpo : JSON.stringify(cuerpo),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error || "No se pudo guardar");
  return j;
}

export const fechaHora = (f: string | null) =>
  f
    ? new Date(f).toLocaleString("es-VE", { timeZone: "America/Caracas", day: "2-digit", month: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" })
    : "—";

/** Vuelve a cargar cuando alguien cambia un ticket (socket del panel). */
export function useTicketsEnVivo(alCambiar: () => void) {
  const { user } = useAuthStore();
  const uid = Number(user?.uid || user?.id) || 0;
  const ref = useRef(alCambiar);
  ref.current = alCambiar;
  useEffect(() => {
    if (!uid) return;
    const socket = connectSocket(uid);
    let t: ReturnType<typeof setTimeout>;
    // Un ticket con varias capturas avisa una vez por cada una: se espera a la última.
    const avisar = () => {
      clearTimeout(t);
      t = setTimeout(() => ref.current(), 400);
    };
    socket.on("tickets_actualizados", avisar);
    return () => {
      clearTimeout(t);
      socket.off("tickets_actualizados", avisar);
    };
  }, [uid]);
}

/** Las fotos del teléfono pesan varios MB: se mandan a 2000 px, que alcanza para leer la pantalla. */
async function achicar(a: File): Promise<File> {
  if (!a.type.startsWith("image/") || a.size < 1.5 * 1024 * 1024) return a;
  try {
    const bmp = await createImageBitmap(a);
    const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const lienzo = document.createElement("canvas");
    lienzo.width = Math.round(bmp.width * k);
    lienzo.height = Math.round(bmp.height * k);
    lienzo.getContext("2d")!.drawImage(bmp, 0, 0, lienzo.width, lienzo.height);
    const b = await new Promise<Blob | null>((ok) => lienzo.toBlob(ok, "image/jpeg", 0.88));
    return b ? new File([b], a.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : a;
  } catch {
    return a;
  }
}

/** Sube los archivos de a uno; devuelve los que fallaron con su motivo. */
export async function subirArchivos(ticketId: number, archivos: File[]): Promise<string[]> {
  const fallos: string[] = [];
  for (const a of archivos) {
    const f = new FormData();
    f.append("archivo", await achicar(a));
    try {
      await enviar(`/api/tickets/${ticketId}/adjuntos`, "POST", f);
    } catch (e: any) {
      fallos.push(`${a.name}: ${e.message}`);
    }
  }
  return fallos;
}

/** Capturas pegadas con Ctrl+V. El portapapeles las llama todas "image.png": se les pone la hora. */
export function archivosPegados(e: ClipboardEvent): File[] {
  return [...e.clipboardData.files].map((a, i) =>
    a.name === "image.png" ? new File([a], `captura-${new Date().toLocaleTimeString("es-VE", { hour12: false }).replace(/:/g, "")}${i || ""}.png`, { type: a.type }) : a,
  );
}

const ACEPTA = Object.keys(EXTENSIONES_ADJUNTO).map((x) => `.${x}`).join(",");

/** Elegir archivos, con la lista de los que se van a subir. */
export function CampoArchivos({
  archivos,
  onCambio,
  oscuro = false,
}: {
  archivos: File[];
  onCambio: (a: File[]) => void;
  /** Sobre el fondo oscuro del formulario de ticket nuevo. */
  oscuro?: boolean;
}) {
  return (
    <div className="space-y-2">
      <label
        className={`flex w-fit cursor-pointer items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-sm font-medium focus-within:ring-2 ${
          oscuro
            ? "border-white/25 text-slate-300 focus-within:ring-indigo-400 hover:border-indigo-300 hover:bg-white/5 hover:text-white"
            : "border-slate-300 text-slate-600 focus-within:ring-blue-500 hover:border-blue-400 hover:text-blue-700"
        }`}
      >
        <ImagePlus className="h-4 w-4" /> Adjuntar captura o archivo
        <input
          type="file"
          multiple
          accept={ACEPTA}
          className="sr-only"
          onChange={(e) => {
            onCambio([...archivos, ...Array.from(e.target.files || [])]);
            e.target.value = "";
          }}
        />
      </label>
      <p className={`text-xs ${oscuro ? "text-slate-400" : "text-slate-500"}`}>Imágenes, PDF, Excel, .zip o .html, hasta 8 MB cada uno.</p>
      {archivos.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {archivos.map((a, i) => (
            <li key={`${a.name}-${i}`} className={`flex max-w-full items-center gap-1.5 rounded-lg py-1 pl-2.5 pr-1 text-xs ${oscuro ? "bg-white/10 text-slate-200" : "bg-slate-100 text-slate-700"}`}>
              <span className="truncate">{a.name}</span>
              {a.size > MAX_ADJUNTO && !a.type.startsWith("image/") && <span className="shrink-0 font-semibold text-red-600">más de 8 MB</span>}
              <button type="button" aria-label={`Quitar ${a.name}`} onClick={() => onCambio(archivos.filter((_, j) => j !== i))} className={`rounded p-1 ${oscuro ? "hover:bg-white/15" : "hover:bg-slate-200"}`}>
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

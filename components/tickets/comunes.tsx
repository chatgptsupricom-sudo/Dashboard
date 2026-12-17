"use client";

import { connectSocket } from "@/lib/socket-client";
import { useAuthStore } from "@/lib/stores/auth.store";
import { EXTENSIONES_ADJUNTO, MAX_ADJUNTO, MB_ADJUNTO } from "@/lib/tickets/tipos";
import { ImagePlus, X } from "lucide-react";
import { useEffect, useRef, type ClipboardEvent, type ReactNode } from "react";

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

/* ------------------------------------------------- estilo oscuro de los modales */

/** Campo de texto y etiqueta sobre el fondo oscuro de los modales de tickets. */
export const campoOscuro =
  "w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 transition focus:border-(--acento)/70 focus:bg-white/10 focus:outline-none focus:ring-2 focus:ring-(--acento)/30 disabled:opacity-60";
export const etiquetaOscura = "text-[11px] font-semibold uppercase tracking-wider text-slate-400";
/**
 * Botones: el principal (degradado), el secundario (vidrio) y el elegido (lleno), con
 * los colores del departamento: el DialogContent lleva `style={estiloAcento(depto)}` (temas.tsx).
 */
export const botonPrimario =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-(--acento) to-(--acento2) px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-(--acento)/25 transition hover:brightness-110 disabled:opacity-50";
export const botonSecundario =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-white/5 px-3.5 py-2 text-sm font-semibold text-slate-200 ring-1 ring-white/15 transition hover:bg-(--acento)/15 hover:text-white hover:ring-(--acento)/50 disabled:opacity-50";
export const botonElegido =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-(--acento) px-3.5 py-2 text-sm font-semibold text-white shadow-md shadow-(--acento)/25 ring-1 ring-(--acento) transition disabled:opacity-50";
/** Clases del DialogContent oscuro (con `showCloseButton={false}` y <FondoOscuro/> adentro). */
export const dialogoOscuro = "overflow-hidden border-white/10 bg-slate-950 p-0 text-white shadow-2xl shadow-indigo-950/50 sm:rounded-3xl";

/** Pastillas de estado y prioridad sobre fondo oscuro, por tono. */
export const TONO_OSCURO: Record<string, string> = {
  rojo: "bg-red-500/15 text-red-200 ring-red-400/30",
  ambar: "bg-amber-500/15 text-amber-200 ring-amber-400/30",
  azul: "bg-sky-500/15 text-sky-200 ring-sky-400/30",
  verde: "bg-emerald-500/15 text-emerald-200 ring-emerald-400/30",
  gris: "bg-white/10 text-slate-300 ring-white/15",
};
export function PastillaOscura({ tono, children }: { tono: string; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${TONO_OSCURO[tono] ?? TONO_OSCURO.gris}`}>{children}</span>;
}

/**
 * El fondo de los modales: degradado, puntos y dos manchas de color, en su propia
 * capa recortada (si las manchas se salieran del recuadro, el modal se correría al
 * enfocar un botón).
 */
export function FondoOscuro({ luces = ["bg-indigo-500/30", "bg-fuchsia-500/20"] }: { luces?: [string, string] }) {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <div className="absolute inset-0 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgba(255,255,255,.08)_1px,transparent_0)] [background-size:14px_14px]" />
      <div className={`absolute -left-20 top-24 h-64 w-64 rounded-full blur-3xl ${luces[0]}`} />
      <div className={`absolute -bottom-24 right-0 h-64 w-64 rounded-full blur-3xl ${luces[1]}`} />
    </div>
  );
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
            ? "border-white/25 text-slate-300 focus-within:ring-(--acento) hover:border-(--acento) hover:bg-(--acento)/10 hover:text-white"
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
      <p className={`text-xs ${oscuro ? "text-slate-400" : "text-slate-500"}`}>Imágenes, PDF, Excel, .zip o .html, hasta {MB_ADJUNTO} MB cada uno.</p>
      {archivos.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {archivos.map((a, i) => (
            <li key={`${a.name}-${i}`} className={`flex max-w-full items-center gap-1.5 rounded-lg py-1 pl-2.5 pr-1 text-xs ${oscuro ? "bg-white/10 text-slate-200" : "bg-slate-100 text-slate-700"}`}>
              <span className="truncate">{a.name}</span>
              {a.size > MAX_ADJUNTO && !a.type.startsWith("image/") && <span className="shrink-0 font-semibold text-red-600">más de {MB_ADJUNTO} MB</span>}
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

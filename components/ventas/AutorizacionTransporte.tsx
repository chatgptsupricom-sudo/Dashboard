"use client";

import { Camera, FileCheck2, FileText, ImageUp, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";

/**
 * Autorización del cliente para el transporte externo
 * (lib/ventas/autorizacionTransporte.ts): una foto, un PDF, un Word o un
 * Excel. El campo para adjuntarla (se elige o se arrastra) y el visor que ven
 * el vendedor, Almacén y Seguridad.
 */

export const urlAutorizacion = (id: number) => `/api/ventas/metodo-retiro/autorizacion/${id}`;

/** Lo mismo que acepta el servidor (mimeDeAutorizacion). */
const ACEPTA =
  "image/jpeg,image/png,image/webp,application/pdf,.pdf,.doc,.docx,.xls,.xlsx," +
  "application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document," +
  "application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const EXTENSIONES = ["jpg", "jpeg", "png", "webp", "pdf", "doc", "docx", "xls", "xlsx"];
const MAX_BYTES = 15 * 1024 * 1024;

const extension = (nombre: string) => (nombre.split(".").pop() || "").toLowerCase();

/** Sube el archivo y devuelve su id, para mandarlo en el PUT del método. */
export async function subirAutorizacion(file: File, mensajeError: string): Promise<number> {
  const form = new FormData();
  form.append("file", file);
  const r = await fetch("/api/ventas/metodo-retiro/autorizacion", { method: "POST", body: form });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.success || !j.id) throw new Error(j.error || mensajeError);
  return Number(j.id);
}

/**
 * Miniatura: la imagen si lo es; si no (PDF, Word, Excel, o la imagen no
 * carga) un ícono con la extensión.
 */
function Miniatura({ src, ext, className }: { src: string | null; ext?: string; className: string }) {
  const [fallo, setFallo] = useState(false);
  useEffect(() => setFallo(false), [src]);
  if (src && !fallo) {
    return <img src={src} alt="" onError={() => setFallo(true)} className={`${className} object-cover`} />;
  }
  return (
    <span className={`${className} flex flex-col items-center justify-center bg-white text-amber-700`}>
      <FileText className="w-5 h-5" />
      {ext && <span className="text-[9px] font-semibold uppercase leading-none mt-0.5">{ext}</span>}
    </span>
  );
}

/** Campo obligatorio del transporte externo: elegir, tomar o arrastrar el archivo y verlo antes de guardar. */
export function AdjuntarAutorizacion({
  archivo,
  autorizacionId,
  onArchivo,
}: {
  /** Archivo nuevo elegido, todavía sin subir. */
  archivo: File | null;
  /** El que ya tiene el pedido (si no se elige otro, se conserva). */
  autorizacionId: number | null;
  onArchivo: (f: File | null) => void;
}) {
  const t = useTranslations("metodoRetiro");
  const input = useRef<HTMLInputElement>(null);
  const [arrastrando, setArrastrando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const esImagen = !!archivo && archivo.type.startsWith("image/");
  const previa = useMemo(() => (archivo && esImagen ? URL.createObjectURL(archivo) : null), [archivo, esImagen]);
  useEffect(() => () => {
    if (previa) URL.revokeObjectURL(previa);
  }, [previa]);
  const enlace = archivo ? (esImagen ? previa : null) : autorizacionId ? urlAutorizacion(autorizacionId) : null;
  const hay = !!archivo || !!autorizacionId;

  const elegir = (f: File | null | undefined) => {
    if (!f) return;
    if (!EXTENSIONES.includes(extension(f.name))) {
      setError(t("autorizacion_tipo_invalido"));
      return;
    }
    if (f.size > MAX_BYTES) {
      setError(t("autorizacion_muy_grande"));
      return;
    }
    setError(null);
    onArchivo(f);
  };

  return (
    <div
      onDragEnter={(e) => {
        e.preventDefault();
        setArrastrando(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!arrastrando) setArrastrando(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setArrastrando(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setArrastrando(false);
        elegir(e.dataTransfer.files?.[0]);
      }}
      className={`sm:col-span-2 rounded-xl border p-3 space-y-2.5 transition-colors ${
        arrastrando ? "border-amber-500 bg-amber-100 ring-2 ring-amber-300" : "border-amber-300 bg-amber-50/70"
      }`}
    >
      <div className="flex items-start gap-2">
        <Camera className="w-4 h-4 mt-0.5 shrink-0 text-amber-700" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-amber-900">{t("autorizacion_titulo")}</p>
          <p className="text-xs text-amber-900/80">{t("autorizacion_ayuda")}</p>
        </div>
      </div>

      <input
        ref={input}
        type="file"
        accept={ACEPTA}
        className="hidden"
        onChange={(e) => {
          elegir(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {hay ? (
        <div className="flex items-center gap-3 rounded-lg border border-amber-200 bg-white p-2">
          {enlace ? (
            <a href={enlace} target="_blank" rel="noreferrer" className="shrink-0">
              <Miniatura src={enlace} className="h-16 w-16 rounded-md border border-slate-200" />
            </a>
          ) : (
            <Miniatura src={null} ext={archivo ? extension(archivo.name) : undefined} className="h-16 w-16 shrink-0 rounded-md border border-slate-200" />
          )}
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1 text-xs font-medium text-emerald-700">
              <FileCheck2 className="w-3.5 h-3.5" />
              {archivo ? t("autorizacion_lista") : t("autorizacion_guardada")}
            </p>
            {archivo && <p className="truncate text-[11px] text-slate-500">{archivo.name}</p>}
            <p className="text-[11px] text-slate-500">
              {arrastrando ? t("autorizacion_soltar") : t("autorizacion_revisa")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {t("autorizacion_cambiar")}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => input.current?.click()}
          className={`flex w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-3 py-4 text-center ${
            arrastrando ? "border-amber-500 bg-amber-50" : "border-amber-300 bg-white hover:border-amber-400 hover:bg-amber-50"
          }`}
        >
          <ImageUp className="w-6 h-6 text-amber-600" />
          <span className="text-sm font-medium text-amber-900">
            {arrastrando ? t("autorizacion_soltar") : t("autorizacion_adjuntar")}
          </span>
          <span className="text-[11px] text-slate-500">{t("autorizacion_formatos")}</span>
        </button>
      )}

      {error && <p className="text-xs font-medium text-rose-700">{error}</p>}
    </div>
  );
}

/** Visor de solo lectura: miniatura (o ícono si es PDF/Word/Excel) que abre el archivo. */
export function VerAutorizacion({ id, className = "" }: { id: number; className?: string }) {
  const t = useTranslations("metodoRetiro");
  const url = urlAutorizacion(id);
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className={`inline-flex items-center gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-1.5 pr-3 hover:bg-amber-100 ${className}`}
    >
      <Miniatura src={url} className="h-10 w-10 rounded border border-amber-200 bg-white" />
      <span className="text-xs font-medium text-amber-900">{t("autorizacion_ver")}</span>
    </a>
  );
}

"use client";

import { fechaCorta } from "@/lib/fecha";
import type { CasoDelSerial, ReportePortal } from "@/lib/rma/reportePortal";
import { NOMBRES_SUCURSAL } from "@/lib/servicio-tecnico/sucursales";
import { Camera, Check, CheckCircle2, ClipboardCopy, ExternalLink, Loader2, Plus, Sparkles, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRef, useState } from "react";

/**
 * Lo que Buscar Factura le agrega a la búsqueda para responder como una
 * persona que investiga el serial: leerlo de la foto de la etiqueta, una
 * conclusión en palabras, con qué datos lo acepta el portal de servicio
 * técnico (cada RIF probado en el servidor, lib/rma/reportePortal.ts), los
 * casos de RMA que ya tiene y el botón para crearle el caso.
 */

export type LecturaEtiqueta = {
  serial: string;
  otros_seriales: string[];
  modelo: string;
  marca: string;
  descripcion: string;
};

type Garantia = { estado: string; fecha_vencimiento: string | null };
type Venta = {
  fecha: string;
  sede: number | null;
  cliente: string;
  facturas: { numero: string; fecha: string | null }[];
};
type Veredicto = "comprado" | "devuelto" | "solo_entre_sedes" | "sin_salida" | "no_existe";
type SerialRes = { veredicto: Veredicto; venta: Venta | null; movimientos: { tipo: string; fecha: string }[] };

// Las fotos del teléfono pesan varios MB: se mandan a 2000 px, que alcanza
// para leer un serial impreso.
async function achicar(archivo: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(archivo);
    const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const lienzo = document.createElement("canvas");
    lienzo.width = Math.round(bmp.width * k);
    lienzo.height = Math.round(bmp.height * k);
    lienzo.getContext("2d")!.drawImage(bmp, 0, 0, lienzo.width, lienzo.height);
    return await new Promise<Blob>((ok, mal) => lienzo.toBlob((b) => (b ? ok(b) : mal(new Error())), "image/jpeg", 0.9));
  } catch {
    return archivo;
  }
}

/** Botón para tomar o subir la foto de la etiqueta; devuelve lo leído. */
export function FotoEtiqueta({ onLeido, disabled }: { onLeido: (l: LecturaEtiqueta) => void; disabled?: boolean }) {
  const t = useTranslations("rma.buscar_factura.asistente");
  const entrada = useRef<HTMLInputElement>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [error, setError] = useState("");

  const leer = async (archivo: File | undefined) => {
    if (!archivo) return;
    setLeyendo(true);
    setError("");
    try {
      const foto = await achicar(archivo);
      const fd = new FormData();
      fd.append("foto", foto, "etiqueta.jpg");
      const r = await fetch("/api/rma/buscar-factura/etiqueta", { method: "POST", body: fd });
      const json = await r.json();
      if (!r.ok) setError(json.error || t("error_foto"));
      else onLeido(json);
    } catch {
      setError(t("error_foto"));
    } finally {
      setLeyendo(false);
      if (entrada.current) entrada.current.value = "";
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <input
        ref={entrada}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => leer(e.target.files?.[0])}
      />
      <button
        type="button"
        disabled={disabled || leyendo}
        onClick={() => entrada.current?.click()}
        className="inline-flex h-9 items-center gap-2 rounded-md border border-violet-200 bg-violet-50 px-4 text-sm font-medium text-violet-800 hover:bg-violet-100 disabled:opacity-50"
      >
        {leyendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
        {leyendo ? t("leyendo") : t("foto")}
      </button>
      <span className="text-xs text-slate-500">{error ? <span className="text-red-600">{error}</span> : t("foto_ayuda")}</span>
    </div>
  );
}

/** Lo que se leyó de la foto, con los otros seriales para buscarlos con un clic. */
export function LecturaFoto({ l, onSerial }: { l: LecturaEtiqueta; onSerial: (s: string) => void }) {
  const t = useTranslations("rma.buscar_factura.asistente");
  const datos = [l.marca, l.modelo, l.descripcion].filter(Boolean).join(" · ");
  return (
    <div className="rounded-2xl border border-violet-100 bg-violet-50/60 px-4 py-2.5 text-xs text-violet-900 space-y-1">
      <p className="flex flex-wrap items-center gap-x-2">
        <Sparkles className="h-3.5 w-3.5" />
        <span className="font-semibold">{t("leido")}:</span>
        {l.serial ? <span className="font-mono">{l.serial}</span> : <span>{t("sin_serial_foto")}</span>}
        {datos && <span className="text-violet-700">· {datos}</span>}
      </p>
      {l.otros_seriales.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5">
          <span>{t("otros_seriales")}</span>
          {l.otros_seriales.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onSerial(s)}
              className="rounded border border-violet-200 bg-white px-1.5 py-0.5 font-mono hover:bg-violet-100"
            >
              {s}
            </button>
          ))}
        </p>
      )}
    </div>
  );
}

const textoGarantia = (t: (k: string, v?: any) => string, g: Garantia | null | undefined) => {
  if (!g) return "";
  const fecha = g.fecha_vencimiento ? fechaCorta(g.fecha_vencimiento) : "";
  if (g.estado === "en_garantia") return fecha ? t("g_en_garantia", { fecha }) : t("g_en_garantia_sin_fecha");
  if (g.estado === "vencida" && fecha) return t("g_vencida", { fecha });
  if (g.estado === "vida_util") return t("g_vida_util");
  return t("g_indeterminada");
};

/**
 * Conclusión de la búsqueda: si el equipo es nuestro y cómo, su garantía, sus
 * casos, cómo lo reporta el cliente en el portal y «Crear caso».
 */
export function Conclusion({
  serial,
  odoo,
  smartbit,
  garantiaSmartbit,
  smartbitCargado,
  portal,
  casos,
  locale,
  vendedor = false,
}: {
  serial: string;
  odoo: SerialRes | null | undefined;
  smartbit: SerialRes | null | undefined;
  garantiaSmartbit: Garantia | null | undefined;
  smartbitCargado: boolean;
  portal: ReportePortal | null | undefined;
  casos: CasoDelSerial[] | null | undefined;
  locale: string;
  /** Vista del vendedor: sin «Crear caso» ni enlaces a la pantalla de RMA. */
  vendedor?: boolean;
}) {
  const t = useTranslations("rma.buscar_factura.asistente");
  const [copiado, setCopiado] = useState(false);
  const buscado = serial.trim();

  // El veredicto que manda: una venta en cualquiera de los dos sistemas; si
  // no, el de Odoo (es el inventario de hoy) y, si Odoo no lo tiene, Smartbit.
  const vendidoOdoo = odoo?.veredicto === "comprado" && odoo.venta;
  const vendidoSb = smartbit?.veredicto === "comprado" && smartbit.venta;
  const venta = vendidoOdoo || vendidoSb || null;
  const origen = vendidoOdoo ? "Odoo" : "Smartbit";
  const veredicto: Veredicto | null = venta
    ? "comprado"
    : odoo && odoo.veredicto !== "no_existe"
      ? odoo.veredicto
      : smartbit && smartbit.veredicto !== "no_existe"
        ? smartbit.veredicto
        : odoo || smartbit
          ? "no_existe"
          : null;

  let frase = "";
  if (buscado && veredicto) {
    if (veredicto === "comprado" && venta) {
      const datos = { fecha: fechaCorta(venta.fecha), sede: NOMBRES_SUCURSAL[venta.sede ?? 0] ?? "—", cliente: venta.cliente, origen };
      frase = venta.facturas[0]
        ? t("r_comprado", { ...datos, factura: venta.facturas[0].numero })
        : t("r_comprado_sin_factura", datos);
    } else if (veredicto === "devuelto") {
      const ultima = [...(odoo?.movimientos ?? smartbit?.movimientos ?? [])].reverse().find((m) => m.tipo === "devolucion");
      frase = t("r_devuelto", { fecha: ultima ? fechaCorta(ultima.fecha) : "—" });
    } else if (veredicto === "solo_entre_sedes") frase = t("r_entre_sedes");
    else if (veredicto === "sin_salida") frase = t("r_sin_salida");
    else frase = smartbitCargado ? t("r_no_existe") : t("r_no_existe_sin_datos");
  }
  const garantia =
    veredicto === "comprado" ? textoGarantia(t, portal?.producto?.garantia ?? (vendidoSb && !vendidoOdoo ? garantiaSmartbit : null)) : "";

  // Lo que se precarga en Nuevo caso (app/[locale]/rma/nuevo).
  const sedeCaso = portal?.sede ?? venta?.sede ?? null;
  const facturaCaso = portal?.encontrada ? portal.numero : venta?.facturas[0]?.numero ?? "";
  const qs = new URLSearchParams();
  if (facturaCaso) qs.set("factura", facturaCaso);
  if (buscado) qs.set("serial", buscado);
  if (sedeCaso) qs.set("sede", String(sedeCaso));
  const clienteCaso = portal?.cliente || venta?.cliente || "";
  if (clienteCaso) qs.set("cliente", clienteCaso);
  const urlCaso = `/${locale}/rma/nuevo?${qs}`;
  const puedeCrear = !vendedor && Boolean(facturaCaso || venta);

  if (!frase && !portal) return null;

  const rifQueSirve = portal?.rifs.find((r) => r.acepta);
  const copiar = async () => {
    if (!portal || !rifQueSirve) return;
    try {
      await navigator.clipboard.writeText(
        t("mensaje", { url: portal.url, sede: portal.sedeNombre, factura: portal.numero, rif: rifQueSirve.rif }),
      );
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      /* sin permiso de portapapeles: no pasa nada */
    }
  };

  return (
    <section className="rounded-3xl border border-violet-200 bg-white p-5 shadow-sm space-y-4">
      {frase && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-violet-700">{t("resumen")}</p>
          <p className="text-base text-slate-900">
            {frase} {garantia}
          </p>
          {casos && casos.length > 0 ? (
            <div className="text-sm text-slate-700">
              <span>{t("con_casos", { n: casos.length })} </span>
              {casos.map((c) => {
                const detalle = (
                  <>
                    {t("caso", { caso: c.caso })}
                    <span className="text-xs text-slate-500 no-underline">
                      ({[c.estado, NOMBRES_SUCURSAL[c.sede ?? 0], c.creado ? fechaCorta(c.creado) : ""].filter(Boolean).join(" · ")})
                    </span>
                  </>
                );
                return vendedor ? (
                  <span key={c.id} className="mr-2 inline-flex items-center gap-1 font-medium text-slate-800">
                    {detalle}
                  </span>
                ) : (
                  <Link
                    key={c.id}
                    href={`/${locale}/rma/casos/${c.id}`}
                    className="mr-2 inline-flex items-center gap-1 text-violet-700 underline underline-offset-2 hover:text-violet-900"
                  >
                    {detalle}
                  </Link>
                );
              })}
            </div>
          ) : casos ? (
            <p className="text-sm text-slate-500">{t("sin_casos")}</p>
          ) : null}
        </div>
      )}

      {portal && (
        <div className="rounded-2xl bg-slate-50 p-4 space-y-2 text-sm">
          <p className="font-semibold text-slate-800">{t("portal_titulo")}</p>
          {portal.ambigua ? (
            <p className="text-amber-800">{t("portal_ambigua", { factura: portal.numero, sede: portal.sedeNombre })}</p>
          ) : !portal.encontrada ? (
            <p className="text-amber-800">{t("portal_no_encontrada", { factura: portal.numero, sede: portal.sedeNombre })}</p>
          ) : (
            <>
              <p className="text-slate-700">
                {t("portal_pasos", {
                  url: portal.url.replace(/^https?:\/\//, ""),
                  sede: portal.sedeNombre,
                  factura: portal.numero,
                })}{" "}
                <a
                  href={portal.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center text-violet-700 hover:text-violet-900"
                  aria-label={portal.url}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </p>
              {portal.rifs.length ? (
                <ul className="space-y-1">
                  {portal.rifs.map((r) => (
                    <li key={r.rif} className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900">{r.rif}</span>
                      <span className="text-xs text-slate-500">{t(r.fuente === "odoo" ? "fuente_odoo" : "fuente_smartbit")}</span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
                          r.acepta ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                        }`}
                      >
                        {r.acepta ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                        {t(r.acepta ? "portal_acepta" : "portal_no_acepta")}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {!portal.rifs.length && <p className="text-amber-800">{t("portal_sin_rif")}</p>}
              {portal.rifs.length > 0 && !rifQueSirve && <p className="text-amber-800">{t("portal_ninguno")}</p>}
              {portal.enFactura === false && buscado && (
                <p className="text-amber-800">{t("portal_serial_fuera", { serial: buscado })}</p>
              )}
            </>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {puedeCrear && (
          <Link
            href={urlCaso}
            className="inline-flex h-9 items-center gap-2 rounded-md bg-violet-600 px-4 text-sm font-medium text-white hover:bg-violet-700"
          >
            <Plus className="h-4 w-4" />
            {t("crear_caso")}
          </Link>
        )}
        {rifQueSirve && (
          <button
            type="button"
            onClick={copiar}
            className="inline-flex h-9 items-center gap-2 rounded-md border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            {copiado ? <Check className="h-4 w-4 text-emerald-600" /> : <ClipboardCopy className="h-4 w-4" />}
            {t(copiado ? "copiado" : "copiar")}
          </button>
        )}
      </div>
    </section>
  );
}

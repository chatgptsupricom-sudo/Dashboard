"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Aviso, BotonExcel, EstadoCarga, Tarjeta, fechaCorta, money } from "@/components/administracion/comunes";
import { TablaReporte, type Columna } from "@/components/inteligencia-negocio/reportes/comunes";
import {
  NOMBRE_MOTIVO,
  type ListaSede,
  type MotivoSinPrecio,
  type ProductoSinPrecio,
  type ResumenPrecios,
} from "@/lib/tienda-web/preciosFaltantesTipos";

/**
 * Precios faltantes de la tienda web (lib/tienda-web/preciosFaltantes.ts): lo publicado en la tienda de la sede que
 * no tiene precio en su lista de Odoo. Los clientes con sesión ven el precio de su lista; lo que no lo tiene solo se
 * cotiza. Primero lo que tiene existencia y lo que más se vende.
 */

interface Respuesta {
  sede: number;
  listas: ListaSede[];
  lista: ListaSede;
  otrasSedes: { sede: number; nombre: string; lista: string }[];
  resumen: ResumenPrecios;
  productos: ProductoSinPrecio[];
  eligeSede: boolean;
  conCosto: boolean;
  /** Compras y SuperAdmin: Excel para «Actualización de precios». */
  cargaPrecios: boolean;
  actualizado: string;
}

const SEDES = [
  { value: "9", label: "Valencia" },
  { value: "10", label: "Caracas" },
  { value: "7", label: "Panamá" },
];

const CHIP_MOTIVO: Record<MotivoSinPrecio, string> = {
  en_cero: "bg-amber-50 text-amber-700 border-amber-200",
  simbolico: "bg-orange-50 text-orange-700 border-orange-200",
  sin_renglon: "bg-red-50 text-red-700 border-red-200",
  vencido: "bg-violet-50 text-violet-700 border-violet-200",
  por_cantidad: "bg-slate-50 text-slate-600 border-slate-200",
};

type Fila = ProductoSinPrecio & { motivoTexto: string; existencia: string; enTienda: string } & Record<string, any>;

export default function PreciosFaltantes() {
  const { locale } = useParams<{ locale: string }>();
  const [sede, setSede] = useState("9");
  const [lista, setLista] = useState<number | null>(null);
  const [data, setData] = useState<Respuesta | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<{ mensaje: string; odooCaido: boolean } | null>(null);
  // Por defecto, solo lo que el cliente ve sin precio: lo que no tiene existencia ni precio no sale en la tienda.
  const [soloVisibles, setSoloVisibles] = useState(true);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      const params = new URLSearchParams({ sede });
      if (lista) params.set("lista", String(lista));
      const res = await fetch(`/api/precios-tienda?${params}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError({ mensaje: json.error || "No se pudieron leer los precios", odooCaido: !!json.odooCaido });
        setData(null);
      } else setData(json.data);
    } catch {
      setError({ mensaje: "No se pudo conectar con el panel", odooCaido: false });
    } finally {
      setCargando(false);
    }
  }, [sede, lista]);

  useEffect(() => { cargar(); }, [cargar]);

  const filas: Fila[] = useMemo(() => {
    const productos = data?.productos || [];
    return productos
      .filter((p) => !soloVisibles || !p.oculto)
      .map((p) => ({
        ...p,
        motivoTexto: NOMBRE_MOTIVO[p.motivo],
        enTienda: p.oculto ? "Oculto" : "Se ve sin precio",
        existencia: p.disponible > 0 ? "Con existencia" : "Sin existencia",
        ...Object.fromEntries(Object.entries(p.otrasSedes).map(([s, v]) => [`sede_${s}`, v])),
      }));
  }, [data, soloVisibles]);

  const columnas: Columna<Fila>[] = useMemo(() => {
    if (!data) return [];
    return [
      { clave: "codigo", titulo: "Código" },
      {
        clave: "nombre",
        titulo: "Producto",
        mostrar: (f) => (
          <div className="min-w-[200px] max-w-[340px]">
            <div className="font-medium text-slate-800 truncate" title={f.nombre}>{f.nombre}</div>
            {f.categoria && <div className="text-[11px] text-slate-400 truncate">{f.categoria}</div>}
          </div>
        ),
      },
      { clave: "marca", titulo: "Marca" },
      { clave: "categoria", titulo: "Categoría", soloExcel: true },
      {
        clave: "motivoTexto",
        titulo: "Por qué no tiene precio",
        mostrar: (f) => <span className={`border rounded px-1.5 py-px whitespace-nowrap ${CHIP_MOTIVO[f.motivo]}`}>{f.motivoTexto}</span>,
      },
      {
        clave: "enTienda",
        titulo: "En la tienda",
        mostrar: (f) => (f.oculto
          ? <span className="text-slate-400 whitespace-nowrap">Oculto</span>
          : <span className="text-red-600 font-medium whitespace-nowrap">Se ve sin precio</span>),
      },
      { clave: "disponible", titulo: "Disponible", tipo: "numero", sumar: true },
      { clave: "vendidas90", titulo: "Vendidas 90 días", tipo: "numero", sumar: true },
      { clave: "ultimaVenta", titulo: "Última venta", tipo: "fecha" },
      ...(data.conCosto ? [{ clave: "costo" as const, titulo: "Costo", tipo: "dinero" as const }] : []),
      { clave: "precioFicha", titulo: "Precio de la ficha", tipo: "dinero", mostrar: (f) => (f.precioFicha > 0 ? money(f.precioFicha, 2) : <span className="text-slate-300">—</span>) },
      ...data.otrasSedes.map((o) => ({
        clave: `sede_${o.sede}` as const,
        titulo: `Precio en ${o.nombre}`,
        tipo: "dinero" as const,
      })),
      { clave: "id", titulo: "ID de Odoo (product.template)", soloExcel: true },
    ];
  }, [data]);

  // Formato del Excel de «Actualización de precios» de Compras: encabezado CODIGO … PRECIO DEFINITIVO (el resto se ignora).
  const hojaParaCargar = () => [{
    nombre: "Precios",
    filas: filas.map((f) => ({
      CODIGO: f.codigo,
      DESCRIPCION: f.nombre,
      MARCA: f.marca,
      DISPONIBLE: f.disponible,
      "VENDIDAS 90 DIAS": f.vendidas90,
      ...(data?.conCosto ? { COSTO: f.costo ?? "" } : {}),
      ...Object.fromEntries((data?.otrasSedes || []).map((o) => [`PRECIO EN ${o.nombre.toUpperCase()}`, f[`sede_${o.sede}`] ?? ""])),
      "PRECIO DEFINITIVO": "",
    })),
  }];

  const r = data?.resumen;
  const nombreSede = SEDES.find((s) => s.value === String(data?.sede ?? sede))?.label || "";

  return (
    <div className="p-4 md:p-6 max-w-[1600px] mx-auto tabular-nums space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-slate-800">Precios faltantes de la tienda</h1>
          <p className="text-sm text-slate-500 mt-1">
            Productos publicados en la tienda web{nombreSede ? ` de ${nombreSede}` : ""} sin precio en la lista de Odoo. Los que tienen
            existencia se ven y solo se pueden cotizar; los que tampoco tienen existencia no salen en la tienda.
            {data && <span className="ml-2 text-slate-400">· Datos de hasta 10 minutos ({new Date(data.actualizado).toLocaleTimeString("es-VE")})</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data?.eligeSede && (
            <select
              value={sede}
              onChange={(e) => { setSede(e.target.value); setLista(null); }}
              aria-label="Sede"
              className="h-9 text-sm bg-white border border-slate-200 rounded-md px-2 text-slate-700"
            >
              {SEDES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          )}
          {data && data.listas.length > 1 && (
            <select
              value={String(data.lista.id)}
              onChange={(e) => setLista(Number(e.target.value))}
              aria-label="Lista de precios"
              className="h-9 text-sm bg-white border border-slate-200 rounded-md px-2 text-slate-700 max-w-[280px]"
            >
              {data.listas.map((l, i) => (
                <option key={l.id} value={l.id}>{l.nombre}{i === 0 ? " (principal)" : ""}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      <EstadoCarga cargando={cargando && !data} error={error} texto="Leyendo la tienda y las listas de precios de Odoo..." />

      {data && r && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Tarjeta
              titulo="Se ven sin precio"
              valor={r.sinPrecioVisibles.toLocaleString("es-VE")}
              detalle="Tienen existencia: el cliente los ve y solo los puede cotizar. Van primero"
              tono={r.sinPrecioVisibles ? "rojo" : "verde"}
            />
            <Tarjeta
              titulo="Ocultos en la tienda"
              valor={r.ocultos.toLocaleString("es-VE")}
              detalle={`Sin existencia ni precio, de ${r.publicados.toLocaleString("es-VE")} publicados. Vuelven cuando tengan una de las dos`}
              tono="neutro"
            />
            <Tarjeta titulo="Sin precio y vendidos en 90 días" valor={r.sinPrecioVendidos.toLocaleString("es-VE")} detalle="Se venden, pero en la tienda no tienen precio" tono="azul" />
            <Tarjeta titulo="Con precio" valor={r.conPrecio.toLocaleString("es-VE")} detalle={`En «${data.lista.nombre}»`} tono="verde" />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            {(Object.keys(NOMBRE_MOTIVO) as MotivoSinPrecio[]).filter((m) => r.porMotivo[m]).map((m) => (
              <span key={m} className={`border rounded px-2 py-0.5 ${CHIP_MOTIVO[m]}`}>
                {NOMBRE_MOTIVO[m]}: <strong>{r.porMotivo[m].toLocaleString("es-VE")}</strong>
              </span>
            ))}
            <label className="ml-auto inline-flex items-center gap-2 cursor-pointer select-none">
              <input type="checkbox" checked={soloVisibles} onChange={(e) => setSoloVisibles(e.target.checked)} className="h-4 w-4" />
              Solo los que se ven en la tienda
            </label>
          </div>

          {data.cargaPrecios && (
            <Aviso tono="azul">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                <span className="min-w-0">
                  Para cargarlos: baja este Excel, llena «PRECIO DEFINITIVO» y súbelo en{" "}
                  <Link href={`/${locale}/compras/actualizacion-precios`} className="underline font-medium">Actualización de precios</Link>
                  {data.sede === 7
                    ? " eligiendo Panamá: el precio se pone en la lista de Panamá."
                    : " eligiendo Venezuela: el precio se pone en las listas de Valencia y de Caracas."}{" "}
                  Las filas sin precio se saltan.
                </span>
                <span className="shrink-0">
                  <BotonExcel archivo={`precios-por-cargar-${data.sede === 10 ? "caracas" : data.sede === 7 ? "panama" : "valencia"}`} hojas={hojaParaCargar} />
                </span>
              </div>
            </Aviso>
          )}

          {data.listas.length > 1 && data.lista.id !== data.listas[0].id && (
            <Aviso tono="azul">
              Estás viendo «{data.lista.nombre}». La principal de la sede, la que tienen casi todos los clientes, es «{data.listas[0].nombre}».
            </Aviso>
          )}

          <TablaReporte
            filas={filas}
            columnas={columnas}
            buscarEn={(f) => `${f.codigo} ${f.nombre} ${f.marca} ${f.categoria}`}
            filtros={[
              { clave: "motivoTexto", titulo: "Motivo" },
              { clave: "marca", titulo: "Marca" },
              { clave: "categoria", titulo: "Categoría" },
            ]}
            archivo={`precios-faltantes-${nombreSede.toLowerCase().replace(/[^a-z]/g, "")}-${data.lista.id}-${fechaCorta(data.actualizado.slice(0, 10)).replace(/\//g, "-")}`}
          />
          <p className="text-xs text-slate-400">
            El precio se carga en Odoo, en la lista «{data.lista.nombre}» (Ventas › Productos › Listas de precios), como precio fijo. «Precio
            de la ficha» y los precios de las otras sedes son solo de referencia. Lo que se carga se ve en la tienda en hasta 10 minutos.
          </p>
        </>
      )}
    </div>
  );
}

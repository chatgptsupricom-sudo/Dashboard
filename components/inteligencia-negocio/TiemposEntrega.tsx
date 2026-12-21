"use client";

import { Aviso, EstadoCarga, Pestanas, Tarjeta, useDatosAdmin } from "@/components/administracion/comunes";
import type { DatosTiempos } from "@/lib/inteligencia-negocio/tiemposEntrega";
import { mediana, type Entrega, type ResumenProveedor } from "@/lib/inteligencia-negocio/tiemposEntregaTipos";
import { useMemo, useState } from "react";
import type { Columna } from "./reportes/comunes";
import { NOMBRE_SEDE_ID, TablaReporte } from "./reportes/comunes";

type Datos = { success: true; data: DatosTiempos & { empresa: string; periodo: string } };

const NOMBRE_SEDE: Record<number, string> = { ...NOMBRE_SEDE_ID, 7: "Panamá" };
const FUENTE = { odoo: "Orden de compra (Odoo)", packing: "Packing list" } as const;

const PERIODOS = [
  { value: "3", label: "3 meses" },
  { value: "6", label: "6 meses" },
  { value: "12", label: "12 meses" },
  { value: "24", label: "24 meses" },
  { value: "todo", label: "Todo" },
];

type FilaProveedor = ResumenProveedor & { fuenteNombre: string; sedesNombre: string };
type FilaEntrega = Entrega & { fuenteNombre: string; sedeNombre: string; estado: string };

const dias = (n: number | null) => (n == null ? null : `${n.toLocaleString("en-US")} d`);

/**
 * Tiempos de entrega por proveedor (pestaña de Por llegar, solo rol
 * Inteligencia de Negocio; lib/inteligencia-negocio/tiemposEntrega.ts).
 */
export function TiemposEntrega({ empresa }: { empresa: string }) {
  const [periodo, setPeriodo] = useState("12");
  const [vista, setVista] = useState<"proveedor" | "documento">("proveedor");
  const { datos, cargando, error } = useDatosAdmin<Datos>(
    "/api/inteligencia-negocio/por-llegar/tiempos",
    empresa,
    "",
    `&periodo=${periodo}`,
  );

  const entregas = useMemo<FilaEntrega[]>(
    () =>
      (datos?.data.entregas ?? [])
        .map((e) => ({
          ...e,
          fuenteNombre: FUENTE[e.fuente],
          sedeNombre: NOMBRE_SEDE[e.sede] ?? String(e.sede),
          estado: e.llegada
            ? e.atraso == null
              ? "Llegó (sin fecha prevista)"
              : e.atraso > 0
                ? "Llegó tarde"
                : "Llegó a tiempo"
            : "En camino",
        })),
    [datos],
  );

  const proveedores = useMemo<FilaProveedor[]>(
    () =>
      (datos?.data.proveedores ?? [])
        .map((p) => ({
          ...p,
          fuenteNombre: FUENTE[p.fuente],
          sedesNombre: p.sedes.map((s) => NOMBRE_SEDE[s] ?? s).join(", "),
        })),
    [datos],
  );

  const resumen = useMemo(() => {
    const llegaron = entregas.filter((e) => e.dias != null);
    const conPrevista = llegaron.filter((e) => e.atraso != null);
    const aTiempo = conPrevista.filter((e) => (e.atraso as number) <= 0).length;
    return {
      llegaron: llegaron.length,
      enCamino: entregas.length - llegaron.length,
      mediana: mediana(llegaron.map((e) => e.dias as number)),
      pctATiempo: conPrevista.length ? Math.round((aTiempo / conPrevista.length) * 100) : null,
    };
  }, [entregas]);

  const columnasProveedor: Columna<FilaProveedor>[] = [
    { clave: "proveedor", titulo: "Proveedor", ancho: "min-w-[220px]" },
    { clave: "fuenteNombre", titulo: "Se mide con" },
    { clave: "sedesNombre", titulo: "Sedes" },
    { clave: "entregas", titulo: "Entregas", tipo: "numero", sumar: true },
    { clave: "mediana", titulo: "Mediana (días)", tipo: "numero" },
    { clave: "promedio", titulo: "Promedio (días)", tipo: "numero" },
    { clave: "minimo", titulo: "Más rápida", tipo: "numero" },
    { clave: "maximo", titulo: "Más lenta", tipo: "numero" },
    { clave: "pctATiempo", titulo: "A tiempo", tipo: "porcentaje" },
    { clave: "atrasoPromedio", titulo: "Atraso prom. (días)", tipo: "numero" },
    { clave: "enCamino", titulo: "En camino", tipo: "numero", sumar: true },
    { clave: "ultimaLlegada", titulo: "Última llegada", tipo: "fecha" },
  ];

  const columnasEntrega: Columna<FilaEntrega>[] = [
    ...(empresa === "" ? [{ clave: "sedeNombre", titulo: "Sede" } as Columna<FilaEntrega>] : []),
    { clave: "documento", titulo: "Orden / packing list" },
    { clave: "proveedor", titulo: "Proveedor", ancho: "min-w-[200px]" },
    { clave: "fuenteNombre", titulo: "Se mide con" },
    { clave: "inicio", titulo: "Inicio", tipo: "fecha" },
    { clave: "prevista", titulo: "Prevista", tipo: "fecha" },
    { clave: "llegada", titulo: "Llegada", tipo: "fecha" },
    { clave: "dias", titulo: "Días", tipo: "numero" },
    {
      clave: "atraso",
      titulo: "Atraso (días)",
      tipo: "numero",
      mostrar: (e) =>
        e.atraso == null ? (
          <span className="text-slate-300">—</span>
        ) : (
          <span className={e.atraso > 0 ? "text-amber-700 font-medium" : "text-emerald-700"}>{e.atraso}</span>
        ),
    },
    { clave: "estado", titulo: "Estado" },
    { clave: "enCaminoDias", titulo: "Lleva en camino", tipo: "numero", mostrar: (e) => dias(e.enCaminoDias) ?? <span className="text-slate-300">—</span> },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-slate-600">Período:</span>
        {PERIODOS.map((p) => (
          <button
            key={p.value}
            onClick={() => setPeriodo(p.value)}
            className={`rounded-lg border px-3 h-8 text-sm transition-colors ${
              periodo === p.value ? "bg-blue-600 text-white border-blue-600" : "bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      <EstadoCarga cargando={cargando} error={error} />

      {!cargando && !error && datos && (
        <>
          {datos.data.avisos.map((a) => (
            <Aviso key={a}>{a}</Aviso>
          ))}

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Tarjeta titulo="Entregas medidas" valor={resumen.llegaron.toLocaleString("en-US")} tono="azul" />
            <Tarjeta titulo="Mediana de días" valor={resumen.mediana == null ? "—" : `${resumen.mediana} días`} detalle="La mitad llegó en menos" />
            <Tarjeta
              titulo="Llegaron a tiempo"
              valor={resumen.pctATiempo == null ? "—" : `${resumen.pctATiempo}%`}
              detalle="De las que tenían fecha prevista"
              tono={resumen.pctATiempo == null ? "neutro" : resumen.pctATiempo >= 80 ? "verde" : "ambar"}
            />
            <Tarjeta titulo="En camino" valor={resumen.enCamino.toLocaleString("en-US")} detalle="Todavía no llegan" />
          </div>

          <Pestanas
            opciones={[
              { value: "proveedor", label: "Por proveedor", contador: proveedores.length },
              { value: "documento", label: "Por orden / packing list", contador: entregas.length },
            ]}
            valor={vista}
            onChange={setVista}
          />

          {vista === "proveedor" ? (
            <TablaReporte
              filas={proveedores}
              columnas={columnasProveedor}
              buscarEn={(p) => p.proveedor}
              filtros={[{ clave: "fuenteNombre", titulo: "Se mide con" }]}
              archivo={`tiempos-entrega-proveedores-${empresa || "todas"}-${periodo}`}
            />
          ) : (
            <TablaReporte
              filas={entregas}
              columnas={columnasEntrega}
              buscarEn={(e) => `${e.documento} ${e.proveedor}`}
              filtros={[
                { clave: "estado", titulo: "Estado" },
                { clave: "fuenteNombre", titulo: "Se mide con" },
                ...(empresa === "" ? [{ clave: "sedeNombre" as const, titulo: "Sede" }] : []),
              ]}
              archivo={`tiempos-entrega-documentos-${empresa || "todas"}-${periodo}`}
            />
          )}

          <Aviso tono="azul">
            Orden de compra (Odoo), solo Panamá: días desde que se confirmó la orden hasta la primera recepción hecha; a tiempo =
            llegó en la fecha prevista de la orden o antes. En Valencia y Caracas la orden se carga en Odoo cuando la mercancía ya
            llegó, así que ahí no se mide con Odoo. Packing list: días desde que Compras lo cargó en el panel hasta que Almacén
            registró la llegada; no cuenta lo que tardó el proveedor en despachar antes de cargarlo. Odoo tiene órdenes de compra
            desde 2026: «24 meses» y «Todo» no traen más historia que eso. Incluye a las empresas del grupo (Supricom USA, Supricom LLC…).
          </Aviso>
        </>
      )}
    </div>
  );
}

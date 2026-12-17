"use client";

import { Aviso, EstadoCarga, fechaCorta, money } from "@/components/administracion/comunes";
import { TablaReporte, type Columna } from "@/components/inteligencia-negocio/reportes/comunes";
import { ESTADOS_COMPRA, type EstadoCompra, type FilaCompra, type RespuestaCompras } from "@/lib/semaforo-clientes/compras";
import { NOMBRE_SEDE } from "@/lib/semaforo-clientes/tipos";
import { ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

/**
 * Qué compra cada cliente por marca y producto y hace cuánto no lo compra
 * (ticket #20): la pestaña de toda la cartera (`ComprasCartera`) y la parte
 * del detalle de un cliente (`ComprasDelCliente`).
 */

const ESTADO_COMPRA = Object.fromEntries(ESTADOS_COMPRA.map((e) => [e.value, e])) as Record<EstadoCompra, (typeof ESTADOS_COMPRA)[number]>;
const ORDEN: Record<EstadoCompra, number> = { dejo: 0, atrasado: 1, al_dia: 2, pocas: 3 };
const porUrgencia = (a: FilaCompra, b: FilaCompra) => ORDEN[a.estado] - ORDEN[b.estado] || b.monto12m - a.monto12m || a.dias - b.dias;

function useCompras(consulta: string | null) {
  const [estado, setEstado] = useState<{ de: string; datos?: RespuestaCompras; error?: { mensaje: string; odooCaido: boolean } } | null>(null);
  useEffect(() => {
    if (!consulta) return;
    let vigente = true;
    setEstado(null);
    (async () => {
      try {
        const r = await fetch(`/api/semaforo-clientes/compras?${consulta}`, { cache: "no-store" });
        const j = await r.json();
        if (!vigente) return;
        if (!r.ok) setEstado({ de: consulta, error: { mensaje: j.error || "No se pudo cargar", odooCaido: !!j.odooCaido } });
        else setEstado({ de: consulta, datos: j });
      } catch {
        if (vigente) setEstado({ de: consulta, error: { mensaje: "No se pudo cargar. Revisa tu conexión.", odooCaido: false } });
      }
    })();
    return () => {
      vigente = false;
    };
  }, [consulta]);
  // Lo de la consulta anterior no se muestra con los filtros nuevos.
  const actual = estado?.de === consulta ? estado : null;
  return { datos: actual?.datos ?? null, error: actual?.error ?? null, cargando: !!consulta && !actual };
}

function Etiqueta({ estado }: { estado: EstadoCompra }) {
  const e = ESTADO_COMPRA[estado];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${e.fondo}`}>
      <span className="h-2 w-2 rounded-full shrink-0" style={{ background: e.color }} aria-hidden />
      {e.label}
    </span>
  );
}

const colorDias = (e: EstadoCompra) => (e === "dejo" ? "text-red-600 font-semibold" : e === "atrasado" ? "text-amber-700 font-semibold" : "text-slate-700");

const SIN_SMARTBIT = (
  <Aviso>No se pudo leer el histórico de Smartbit: faltan las compras antes del {fechaCorta("2026-04-01")}.</Aviso>
);

// ---------------------------------------------------------------------------

type Nivel = "marcas" | "productos";
type FilaTabla = FilaCompra & { cliente: string; sede: string; estadoTexto: string };

export function ComprasCartera({
  sede,
  vendedorId,
  soloCartera,
  variasSedes,
  clientes,
  hoy,
  alAbrir,
}: {
  sede: string;
  /** Vendedor elegido (0 = sin vendedor); null = falta elegir. No aplica al vendedor, que ve lo suyo. */
  vendedorId: number | null;
  soloCartera: boolean;
  variasSedes: boolean;
  clientes: Map<number, string>;
  hoy: string;
  alAbrir: (clienteId: number) => void;
}) {
  const [nivel, setNivel] = useState<Nivel>("marcas");
  const [estados, setEstados] = useState<EstadoCompra[]>([]);
  const consulta = soloCartera ? `sede=${sede}` : vendedorId === null ? null : `sede=${sede}&vendedor=${vendedorId}`;
  const { datos, error, cargando } = useCompras(consulta);

  const filas: FilaTabla[] = useMemo(
    () =>
      [...(datos?.[nivel] ?? [])].sort(porUrgencia).map((f) => ({
        ...f,
        cliente: clientes.get(f.clienteId) ?? `Cliente ${f.clienteId}`,
        sede: NOMBRE_SEDE[f.companyId] ?? "",
        estadoTexto: ESTADO_COMPRA[f.estado].label,
      })),
    [datos, nivel, clientes],
  );
  const visibles = useMemo(() => (estados.length ? filas.filter((f) => estados.includes(f.estado)) : filas), [filas, estados]);

  const columnas: Columna<FilaTabla>[] = [
    {
      clave: "cliente",
      titulo: "Cliente",
      ancho: "min-w-[180px]",
      mostrar: (f) => (
        <button onClick={() => alAbrir(f.clienteId)} className="text-left text-blue-700 hover:underline font-medium">
          {f.cliente}
        </button>
      ),
    },
    ...(variasSedes ? [{ clave: "sede", titulo: "Sede" } as Columna<FilaTabla>] : []),
    { clave: "marca", titulo: "Marca", mostrar: (f) => <span className="font-medium text-slate-800">{f.marca}</span> },
    ...(nivel === "productos"
      ? ([
          { clave: "codigo", titulo: "Código" },
          { clave: "producto", titulo: "Producto", ancho: "min-w-[220px]" },
        ] as Columna<FilaTabla>[])
      : []),
    { clave: "dias", titulo: "Días sin comprarla", tipo: "numero", mostrar: (f) => <span className={colorDias(f.estado)}>{f.dias}</span> },
    { clave: "ultimaCompra", titulo: "Última compra", tipo: "fecha" },
    { clave: "frecuencia", titulo: "La compra cada (días)", tipo: "numero" },
    { clave: "estadoTexto", titulo: "Estado", mostrar: (f) => <Etiqueta estado={f.estado} /> },
    { clave: "veces", titulo: "Veces (18 meses)", tipo: "numero" },
    { clave: "unidades12m", titulo: "Unidades 12 meses", tipo: "numero", sumar: true },
    { clave: "monto12m", titulo: "Monto 12 meses", tipo: "dinero", sumar: true },
  ];

  if (!consulta) return <p className="rounded-lg border border-dashed bg-white py-12 text-center text-sm text-slate-500">Elige un vendedor para ver qué compra cada uno de sus clientes.</p>;
  if (cargando || error || !datos) return <EstadoCarga cargando={cargando} error={error} texto="Leyendo qué compra cada cliente…" />;

  return (
    <div className="space-y-3">
      {datos.sinSmartbit && SIN_SMARTBIT}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border bg-white p-0.5" role="group" aria-label="Agrupar por">
          {(["marcas", "productos"] as const).map((n) => (
            <button
              key={n}
              onClick={() => setNivel(n)}
              aria-pressed={nivel === n}
              className={`px-3 py-1.5 text-xs rounded-md ${nivel === n ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}
            >
              {n === "marcas" ? "Por marca" : "Por producto"}
            </button>
          ))}
        </div>
        {ESTADOS_COMPRA.map((e) => (
          <button
            key={e.value}
            onClick={() => setEstados((v) => (v.includes(e.value) ? v.filter((x) => x !== e.value) : [...v, e.value]))}
            aria-pressed={estados.includes(e.value)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors ${
              estados.includes(e.value) ? `${e.fondo} font-medium` : "bg-white text-slate-500 hover:bg-slate-50"
            }`}
          >
            <span className="h-2 w-2 rounded-full" style={{ background: e.color }} aria-hidden />
            {e.label} ({filas.filter((f) => f.estado === e.value).length.toLocaleString("en-US")})
          </button>
        ))}
      </div>
      <TablaReporte<FilaTabla>
        key={nivel}
        filas={visibles}
        columnas={columnas}
        buscarEn={(f) => `${f.cliente} ${f.marca} ${f.codigo} ${f.producto}`}
        filtros={[{ clave: "marca", titulo: "Marca" }]}
        archivo={`compras-por-${nivel === "marcas" ? "marca" : "producto"}-${hoy}`}
      />
      <p className="text-[11px] text-slate-400">
        Compras desde el {fechaCorta(datos.desde)}, en USD sin IVA. Lo devuelto no cuenta como compra. «Dejó de comprar» y
        «Ya le tocaba» se miden contra cada cuánto suele
        comprarla ese cliente; con menos de 3 compras no se juzga. Toca un cliente para ver todo lo que compra.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------

/** En el detalle de un cliente: sus marcas y, al abrir una, sus productos. */
export function ComprasDelCliente({ sede, clienteId }: { sede: number; clienteId: number }) {
  const { datos, error, cargando } = useCompras(`sede=${sede}&cliente=${clienteId}`);
  const [abierta, setAbierta] = useState<string | null>(null);
  const marcas = useMemo(() => [...(datos?.marcas ?? [])].sort(porUrgencia), [datos]);

  return (
    <div>
      <p className="text-xs font-medium text-slate-500 mb-2">Qué compra y hace cuánto no lo compra</p>
      {cargando ? (
        <p className="text-sm text-slate-400 py-3">Leyendo sus compras…</p>
      ) : error ? (
        <p className="text-sm text-red-600 py-3">{error.mensaje}</p>
      ) : !marcas.length ? (
        <p className="text-sm text-slate-400 py-3">Sin compras en los últimos 18 meses.</p>
      ) : (
        <div className="space-y-2">
          {datos!.sinSmartbit && SIN_SMARTBIT}
          <ul className="rounded-lg border divide-y">
            {marcas.map((m) => {
              const abiertaEsta = abierta === m.marca;
              return (
                <li key={m.marca}>
                  <button
                    onClick={() => setAbierta(abiertaEsta ? null : m.marca)}
                    aria-expanded={abiertaEsta}
                    className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50"
                  >
                    <ChevronRight className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${abiertaEsta ? "rotate-90" : ""}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-slate-800 truncate">{m.marca}</span>
                      <span className="block text-[11px] text-slate-500">
                        {money(m.monto12m)} en 12 meses{m.frecuencia !== null && ` · la compra cada ${m.frecuencia} días`}
                      </span>
                    </span>
                    <span className="flex flex-col items-end gap-1 shrink-0">
                      <span className={`text-xs tabular-nums ${colorDias(m.estado)}`}>hace {m.dias} días</span>
                      <Etiqueta estado={m.estado} />
                    </span>
                  </button>
                  {abiertaEsta && (
                    <ul className="bg-slate-50 divide-y divide-slate-100 pl-9 pr-3">
                      {datos!.productos
                        .filter((p) => p.marca === m.marca)
                        .sort(porUrgencia)
                        .map((p) => (
                          <li key={`${p.codigo}|${p.producto}`} className="flex items-start justify-between gap-3 py-1.5 text-xs">
                            <span className="min-w-0">
                              <span className="block text-slate-700 break-words">{p.producto}</span>
                              <span className="block text-[11px] text-slate-400">
                                {p.codigo} · {p.unidades12m.toLocaleString("en-US")} und. en 12 meses
                              </span>
                            </span>
                            <span className="text-right shrink-0">
                              <span className={`block tabular-nums ${colorDias(p.estado)}`}>hace {p.dias} días</span>
                              <span className="block text-[11px] text-slate-400">{fechaCorta(p.ultimaCompra)}</span>
                            </span>
                          </li>
                        ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

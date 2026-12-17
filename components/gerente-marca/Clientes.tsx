"use client";

import { useState } from "react";
import { Search, Sparkles, UserMinus, Users, UserRound, Receipt } from "lucide-react";
import { descargarExcel } from "@/lib/excel";
import { nombreSedeGerente, type DatosClientes } from "@/lib/gerente-marca/tipos";
import {
  Aviso, BotonExcel, BotonRecargar, Cargando, dinero, dineroCorto, Encabezado, fecha, MarcasEnVista, porcentaje,
  SelectorGerente, SelectorSede, Tarjeta, Th, unidades, useDatos, useFiltros, useOrden,
} from "./comunes";

/**
 * Clientes y vendedores de las marcas del Gerente de Marca: quién les compra,
 * quién dejó de comprarlas y cuánto vende cada vendedor. Sin RIF ni datos de
 * contacto. Datos: /api/gerente-marca/clientes.
 */

type Periodo = "mes" | "90d" | "anio";
type Pestana = "clientes" | "dejaron" | "vendedores";

const hoyCaracas = () => new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
const restarDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

function rango(p: Periodo) {
  const hoy = hoyCaracas();
  if (p === "mes") return { desde: `${hoy.slice(0, 7)}-01`, hasta: hoy };
  if (p === "anio") return { desde: `${hoy.slice(0, 4)}-01-01`, hasta: hoy };
  return { desde: restarDias(hoy, 89), hasta: hoy };
}

const PERIODOS: [Periodo, string][] = [["mes", "Este mes"], ["90d", "Últimos 90 días"], ["anio", "Este año"]];

function Marcas({ marcas }: { marcas: string[] }) {
  return (
    <div className="flex flex-wrap gap-1">
      {marcas.map((m) => <span key={m} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">{m}</span>)}
    </div>
  );
}

export function Clientes() {
  const f = useFiltros();
  const [periodo, setPeriodo] = useState<Periodo>("90d");
  const [pestana, setPestana] = useState<Pestana>("clientes");
  const [buscar, setBuscar] = useState("");
  const r = rango(periodo);
  const { data, cargando, error, recargar } = useDatos<DatosClientes>(`/api/gerente-marca/clientes?${f.query}&desde=${r.desde}&hasta=${r.hasta}`);

  const oc = useOrden<"cliente" | "facturado" | "unidades" | "compras" | "ultima">({ col: "facturado", desc: true });
  const od = useOrden<"cliente" | "previo" | "dias">({ col: "previo", desc: true });
  const ov = useOrden<"vendedor" | "facturado" | "clientes" | "perdidos">({ col: "facturado", desc: true });

  const q = buscar.trim().toLowerCase();
  const pasa = (...textos: string[]) => !q || textos.some((t) => t.toLowerCase().includes(q));

  const clientes = oc.ordenar(
    (data?.clientes ?? []).filter((c) => pasa(c.cliente, c.vendedor, ...c.marcas)),
    (c, col) => col === "cliente" ? c.cliente : col === "ultima" ? c.ultimaCompra ?? "" : c[col],
  );
  const dejaron = od.ordenar(
    (data?.dejaron ?? []).filter((c) => pasa(c.cliente, c.vendedor, ...c.marcas)),
    (c, col) => col === "cliente" ? c.cliente : col === "previo" ? c.facturadoPrevio : c.diasSinComprar,
  );
  const vendedores = ov.ordenar(
    (data?.vendedores ?? []).filter((v) => pasa(v.vendedor)),
    (v, col) => col === "vendedor" ? v.vendedor : col === "perdidos" ? v.clientesPerdidos : v[col],
  );

  const t = data?.totales;
  const variasSedes = (data?.sedes.length ?? 0) > 1;
  const textoPrevia = data?.previa ? `del ${fecha(data.previa.desde)} al ${fecha(data.previa.hasta)}` : "";

  const exportar = () => {
    if (!data) return;
    descargarExcel(`clientes-de-mis-marcas-${data.desde}-a-${data.hasta}`, [
      {
        nombre: "Clientes",
        filas: data.clientes.map((c) => ({
          Cliente: c.cliente,
          "Facturado USD": c.facturado,
          Unidades: c.unidades,
          Facturas: c.compras,
          Marcas: c.marcas.join(", "),
          Vendedor: c.vendedor,
          Sedes: c.sedes.map(nombreSedeGerente).join(", "),
          "Última compra": c.ultimaCompra ?? "",
          Nuevo: c.nuevo ? "Sí" : "",
        })),
      },
      {
        nombre: "Dejaron de comprar",
        filas: data.dejaron.map((c) => ({
          Cliente: c.cliente,
          "Compraba USD": c.facturadoPrevio,
          Facturas: c.compras,
          Marcas: c.marcas.join(", "),
          Vendedor: c.vendedor,
          "Última compra": c.ultimaCompra,
          "Días sin comprar": c.diasSinComprar,
        })),
      },
      {
        nombre: "Vendedores",
        filas: data.vendedores.map((v) => ({
          Vendedor: v.vendedor,
          "Facturado USD": v.facturado,
          "% del total": v.participacion ?? "",
          Unidades: v.unidades,
          Clientes: v.clientes,
          Facturas: v.compras,
          "Clientes que dejaron de comprar": v.clientesPerdidos,
        })),
      },
    ]);
  };

  const pestanas: [Pestana, string, number][] = [
    ["clientes", "Clientes", data?.clientes.length ?? 0],
    ["dejaron", "Dejaron de comprar", data?.dejaron.length ?? 0],
    ["vendedores", "Vendedores", data?.vendedores.length ?? 0],
  ];

  return (
    <div className="space-y-6">
      <Encabezado icono={Users} titulo="Clientes y vendedores" subtitulo="Quién compra mis marcas, quién dejó de comprarlas y cuánto vende cada vendedor">
        {f.esSuper && <SelectorGerente gerente={f.gerente} setGerente={f.setGerente} />}
        <SelectorSede sede={f.sede} setSede={f.setSede} />
        <div className="bg-white border rounded-xl p-1 flex items-center gap-0.5 shadow-sm" role="group" aria-label="Período">
          {PERIODOS.map(([id, label]) => (
            <button key={id} onClick={() => setPeriodo(id)} className={`h-8 px-3 rounded-lg text-xs font-bold transition ${periodo === id ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
              {label}
            </button>
          ))}
        </div>
        <BotonRecargar onClick={recargar} cargando={cargando} />
        <BotonExcel onClick={exportar} disabled={!data || cargando} />
      </Encabezado>

      {error && <Aviso error={error} onReintentar={recargar} />}

      {cargando && !data ? (
        <Cargando texto="Leyendo las facturas de Odoo…" />
      ) : data && t ? (
        <div className={`space-y-6 transition-opacity ${cargando ? "opacity-60 pointer-events-none" : ""}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <MarcasEnVista asignaciones={data.asignaciones} sedes={data.sedes} esSuper={f.esSuper} />
            <p className="text-xs font-semibold text-slate-600">Del {fecha(data.desde)} al {fecha(data.hasta)}</p>
          </div>

          {data.desde > r.desde && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Odoo factura desde el {fecha(data.desde)}: los clientes de antes están en Smartbit y no entran aquí.
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <Tarjeta icono={Receipt} titulo="Facturado" valor={dineroCorto(t.facturado)} pie="Sin IVA, sin ventas entre sedes" acento="bg-blue-50 text-blue-600" />
            <Tarjeta icono={Users} titulo="Clientes que compraron" valor={t.clientes.toLocaleString("es-VE")} pie="Con al menos una factura de mis marcas" acento="bg-emerald-50 text-emerald-600" />
            <Tarjeta
              icono={Sparkles}
              titulo="Clientes nuevos"
              valor={data.previa ? t.nuevos.toLocaleString("es-VE") : "—"}
              pie={data.previa ? `No compraron estas marcas ${textoPrevia}` : "Sin período anterior con qué comparar"}
              acento="bg-violet-50 text-violet-600"
            />
            <Tarjeta
              icono={UserMinus}
              titulo="Dejaron de comprar"
              valor={data.previa ? t.dejaron.toLocaleString("es-VE") : "—"}
              pie={data.previa ? `Compraban ${dineroCorto(t.facturadoPerdido)} ${textoPrevia}` : "Sin período anterior con qué comparar"}
              acento="bg-red-50 text-red-600"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-100 flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap gap-1" role="tablist" aria-label="Vista">
                {pestanas.map(([id, label, n]) => (
                  <button
                    key={id}
                    role="tab"
                    aria-selected={pestana === id}
                    onClick={() => setPestana(id)}
                    className={`h-8 px-3 rounded-lg text-xs font-bold transition ${pestana === id ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
                  >
                    {label} <span className={pestana === id ? "text-slate-300" : "text-slate-400"}>{n}</span>
                  </button>
                ))}
              </div>
              <label className="ml-auto flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 h-8 text-sm min-w-[220px]">
                <Search size={14} className="text-slate-400" />
                <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar cliente, vendedor o marca" className="flex-1 outline-none bg-transparent text-sm" />
              </label>
            </div>

            {pestana === "dejaron" && data.previa && (
              <p className="px-4 py-2 text-xs text-slate-500 border-b border-slate-100">
                Compraron estas marcas {textoPrevia} y no tienen ninguna factura de ellas desde el {fecha(data.desde)}. Ordenados por lo que compraban.
              </p>
            )}

            <div className="overflow-x-auto">
              {pestana === "clientes" && (
                <table className="w-full text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <Th col="cliente" orden={oc.orden} alternar={oc.alternar} derecha={false}>Cliente</Th>
                      <Th col="facturado" orden={oc.orden} alternar={oc.alternar}>Facturado</Th>
                      <Th col="unidades" orden={oc.orden} alternar={oc.alternar}>Unidades</Th>
                      <Th col="compras" orden={oc.orden} alternar={oc.alternar}>Facturas</Th>
                      <th className="px-3 py-2.5 text-left text-[11px] font-bold uppercase tracking-wide text-slate-500">Marcas</th>
                      <th className="px-3 py-2.5 text-left text-[11px] font-bold uppercase tracking-wide text-slate-500">Vendedor</th>
                      <Th col="ultima" orden={oc.orden} alternar={oc.alternar}>Última compra</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {clientes.map((c) => (
                      <tr key={c.clienteId} className="tabular-nums align-top">
                        <td className="px-3 py-2.5 min-w-[220px]">
                          <p className="font-semibold text-slate-800 leading-snug">
                            {c.cliente}
                            {c.nuevo && <span className="ml-2 rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-700 align-middle">Nuevo</span>}
                          </p>
                          {variasSedes && <p className="text-[11px] text-slate-400">{c.sedes.map(nombreSedeGerente).join(" y ")}</p>}
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold">{dinero(c.facturado)}</td>
                        <td className="px-3 py-2.5 text-right">{unidades(c.unidades)}</td>
                        <td className="px-3 py-2.5 text-right">{c.compras}</td>
                        <td className="px-3 py-2.5"><Marcas marcas={c.marcas} /></td>
                        <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{c.vendedor}</td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">{c.ultimaCompra ? fecha(c.ultimaCompra) : "—"}</td>
                      </tr>
                    ))}
                    {clientes.length === 0 && <tr><td colSpan={7} className="px-3 py-8 text-center text-sm text-slate-400">Ningún cliente compró estas marcas en el período.</td></tr>}
                  </tbody>
                </table>
              )}

              {pestana === "dejaron" && (
                <table className="w-full text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <Th col="cliente" orden={od.orden} alternar={od.alternar} derecha={false}>Cliente</Th>
                      <Th col="previo" orden={od.orden} alternar={od.alternar}>Compraba</Th>
                      <th className="px-3 py-2.5 text-right text-[11px] font-bold uppercase tracking-wide text-slate-500">Facturas</th>
                      <th className="px-3 py-2.5 text-left text-[11px] font-bold uppercase tracking-wide text-slate-500">Marcas</th>
                      <th className="px-3 py-2.5 text-left text-[11px] font-bold uppercase tracking-wide text-slate-500">Vendedor</th>
                      <th className="px-3 py-2.5 text-right text-[11px] font-bold uppercase tracking-wide text-slate-500">Última compra</th>
                      <Th col="dias" orden={od.orden} alternar={od.alternar}>Días sin comprar</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dejaron.map((c) => (
                      <tr key={c.clienteId} className="tabular-nums align-top">
                        <td className="px-3 py-2.5 min-w-[220px] font-semibold text-slate-800 leading-snug">{c.cliente}</td>
                        <td className="px-3 py-2.5 text-right font-semibold">{dinero(c.facturadoPrevio)}</td>
                        <td className="px-3 py-2.5 text-right">{c.compras}</td>
                        <td className="px-3 py-2.5"><Marcas marcas={c.marcas} /></td>
                        <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{c.vendedor}</td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">{fecha(c.ultimaCompra)}</td>
                        <td className="px-3 py-2.5 text-right">{c.diasSinComprar}</td>
                      </tr>
                    ))}
                    {dejaron.length === 0 && (
                      <tr><td colSpan={7} className="px-3 py-8 text-center text-sm text-slate-400">
                        {data.previa ? "Todos los clientes de antes volvieron a comprar." : "El período empieza en el corte de Odoo: no hay un período anterior con qué comparar."}
                      </td></tr>
                    )}
                  </tbody>
                </table>
              )}

              {pestana === "vendedores" && (
                <table className="w-full text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <Th col="vendedor" orden={ov.orden} alternar={ov.alternar} derecha={false}>Vendedor</Th>
                      <Th col="facturado" orden={ov.orden} alternar={ov.alternar}>Facturado</Th>
                      <th className="px-3 py-2.5 text-left text-[11px] font-bold uppercase tracking-wide text-slate-500 min-w-[150px]">% del total</th>
                      <th className="px-3 py-2.5 text-right text-[11px] font-bold uppercase tracking-wide text-slate-500">Unidades</th>
                      <Th col="clientes" orden={ov.orden} alternar={ov.alternar}>Clientes</Th>
                      <Th col="perdidos" orden={ov.orden} alternar={ov.alternar} title="Clientes que este vendedor atendía y dejaron de comprar estas marcas">Dejaron de comprar</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {vendedores.map((v) => (
                      <tr key={v.vendedor} className="tabular-nums">
                        <td className="px-3 py-2.5 font-semibold text-slate-800 whitespace-nowrap"><UserRound size={13} className="inline mr-1.5 text-slate-400" />{v.vendedor}</td>
                        <td className="px-3 py-2.5 text-right font-semibold">{dinero(v.facturado)}</td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <div className="h-2 flex-1 rounded-full bg-slate-100 overflow-hidden">
                              <div className="h-full rounded-full bg-blue-500" style={{ width: `${Math.min(100, Math.max(0, v.participacion ?? 0))}%` }} />
                            </div>
                            <span className="text-xs text-slate-600 w-12 text-right">{porcentaje(v.participacion)}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right">{unidades(v.unidades)}</td>
                        <td className="px-3 py-2.5 text-right">{v.clientes}</td>
                        <td className={`px-3 py-2.5 text-right ${v.clientesPerdidos > 0 ? "text-red-600 font-semibold" : "text-slate-400"}`}>{v.clientesPerdidos}</td>
                      </tr>
                    ))}
                    {vendedores.length === 0 && <tr><td colSpan={6} className="px-3 py-8 text-center text-sm text-slate-400">Sin ventas en el período.</td></tr>}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          <p className="text-xs text-slate-500">
            Solo las facturas de Odoo de los productos de mis marcas (en las de Cómputo Corporativo, solo esa línea), sin IVA y sin las ventas entre sedes; las notas de crédito restan.
            El vendedor es el de cada factura; el de un cliente es el que más le facturó.
          </p>
        </div>
      ) : null}
    </div>
  );
}

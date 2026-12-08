"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, CheckCircle2, Search, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { Monitor as DatosMonitor, GrupoMonitor } from "@/lib/inventario-fisico/monitor";
import {
  ETIQUETA_COMPARACION,
  comparacion,
  resumenComparacion,
  type Comparacion,
  type EstadoTarea,
} from "@/lib/inventario-fisico/tipos";
import { Barra, EstadoProductoBadge, cuantos, numero } from "@/components/inventario-fisico/comunes";

/**
 * Detalle de un grupo para quien dirige: los productos que le tocan, lo que
 * lleva cada uno y, de lo que ya terminó, lo contado contra Odoo. Se actualiza
 * en vivo con el monitor. Lo de Odoo solo sale cuando el grupo ya dijo «Listo»
 * en ese producto (mientras cuenta no, para no influir).
 */

type Fila = DatosMonitor["productos"][number];
type Lista = "conteo" | "reconteo";
type Filtro = "todos" | Comparacion;

const POR_PAGINA = 150;

/** Cada producto visto desde el grupo: su conteo o su reconteo. */
type Vista = {
  fila: Fila;
  contado: number | null;
  anotado: number;
  estado: EstadoTarea | null;
  persona: string | null;
  cmp: Comparacion;
};

function vistaDe(f: Fila, lista: Lista): Vista {
  const contado = lista === "conteo" ? f.conteo : f.reconteo;
  const estado = lista === "conteo" ? f.conteo_estado : f.reconteo_estado;
  // Odoo solo cuando el grupo ya terminó ese producto.
  const odoo = contado === null ? null : f.odoo;
  return {
    fila: f,
    contado,
    anotado: lista === "conteo" ? f.conteo_anotado : f.reconteo_anotado,
    estado,
    persona: lista === "conteo" ? f.conteo_persona : f.reconteo_persona,
    cmp: comparacion({ product_id: f.product_id, contado, estado, odoo }),
  };
}

const COLOR_FILTRO: Record<Comparacion, string> = {
  sin_contar: "border-slate-300 text-slate-700",
  contando: "border-blue-300 text-blue-800",
  coincide: "border-emerald-300 text-emerald-800",
  no_coincide: "border-red-300 text-red-700",
  sin_odoo: "border-violet-300 text-violet-800",
};

export function DetalleGrupo({
  m,
  g,
  activo,
  onVolver,
  onAbrir,
  onDecidir,
}: {
  m: DatosMonitor;
  g: GrupoMonitor;
  activo: boolean;
  onVolver: () => void;
  onAbrir: (f: Fila) => void;
  onDecidir: (f: Fila) => void;
}) {
  const [lista, setLista] = useState<Lista>("conteo");
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [marca, setMarca] = useState("");
  const [q, setQ] = useState("");
  const [cuantas, setCuantas] = useState(POR_PAGINA);

  const propias = useMemo(() => m.productos.filter((p) => p.conteo_grupo === g.numero).map((p) => vistaDe(p, "conteo")), [m.productos, g.numero]);
  const reconteos = useMemo(
    () => m.productos.filter((p) => p.reconteo_grupo === g.numero).map((p) => vistaDe(p, "reconteo")),
    [m.productos, g.numero],
  );
  useEffect(() => {
    if (lista === "reconteo" && !reconteos.length) setLista("conteo");
  }, [lista, reconteos.length]);

  const base = lista === "conteo" ? propias : reconteos;
  const resumen = useMemo(
    () => resumenComparacion(base.map((v) => ({ product_id: v.fila.product_id, contado: v.contado, estado: v.estado, odoo: v.contado === null ? null : v.fila.odoo }))),
    [base],
  );
  const marcas = useMemo(() => [...new Set(base.map((v) => v.fila.bloque || v.fila.marca || "Sin marca"))].sort((a, b) => a.localeCompare(b, "es")), [base]);

  useEffect(() => setCuantas(POR_PAGINA), [lista, filtro, marca, q]);
  useEffect(() => {
    if (marca && !marcas.includes(marca)) setMarca("");
  }, [marca, marcas]);

  const filas = useMemo(() => {
    const t = q.trim().toLowerCase();
    const orden: Record<Comparacion, number> = { no_coincide: 0, contando: 1, sin_odoo: 2, sin_contar: 3, coincide: 4 };
    return base
      .filter(
        (v) =>
          (filtro === "todos" || v.cmp === filtro) &&
          (!marca || (v.fila.bloque || v.fila.marca || "Sin marca") === marca) &&
          (!t || `${v.fila.codigo ?? ""} ${v.fila.nombre ?? ""} ${v.fila.descripcion ?? ""} ${v.fila.marca ?? ""} ${v.persona ?? ""}`.toLowerCase().includes(t)),
      )
      .sort((a, b) => {
        if (filtro !== "todos") return 0;
        const d = orden[a.cmp] - orden[b.cmp];
        if (d) return d;
        // Entre los que no coinciden, primero la diferencia más grande.
        if (a.cmp === "no_coincide") return Math.abs(dif(b)) - Math.abs(dif(a));
        return 0;
      });
  }, [base, filtro, marca, q]);

  const contados = resumen.coincide + resumen.no_coincide + resumen.sin_odoo;
  const difUnidades = resumen.unidades_contadas - resumen.unidades_odoo;
  const comparables = resumen.coincide + resumen.no_coincide;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={onVolver}>
          <ArrowLeft className="h-4 w-4 mr-1" /> Todos los grupos
        </Button>
        <h3 className="text-xl font-bold">Grupo {g.numero}</h3>
        <p className="text-sm text-gray-600">
          Almacenista: {g.almacenista ? g.almacenista.nombre : <span className="text-red-700">ninguno</span>}
          {g.contadores.length > 0 && <> · Contadores: {g.contadores.map((c) => c.nombre).join(", ")}</>}
        </p>
      </div>

      {reconteos.length > 0 && (
        <div className="inline-flex rounded-lg border bg-white p-1 text-sm">
          {(
            [
              ["conteo", `Su lista (${numero(propias.length)})`],
              ["reconteo", `Reconteos que le tocan (${numero(reconteos.length)})`],
            ] as const
          ).map(([v, l]) => (
            <button
              key={v}
              onClick={() => setLista(v)}
              className={`rounded-md px-3 py-1.5 font-medium ${lista === v ? "bg-slate-900 text-white" : "text-gray-600 hover:bg-slate-50"}`}
            >
              {l}
            </button>
          ))}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardContent className="p-4 space-y-2">
            <p className="text-sm text-gray-500">{lista === "conteo" ? "Contados" : "Recontados"}</p>
            <p className="text-2xl font-bold tabular-nums">
              {numero(contados)} <span className="text-base font-normal text-gray-500">de {numero(resumen.total)}</span>
            </p>
            <Barra valor={contados} total={resumen.total} color="bg-emerald-600" />
            <p className="text-xs text-gray-500">
              {numero(resumen.contando)} {lista === "conteo" ? "contando" : "recontando"} ahora · {numero(resumen.sin_contar)} sin empezar
            </p>
          </CardContent>
        </Card>
        <button className="text-left" onClick={() => setFiltro(filtro === "coincide" ? "todos" : "coincide")}>
          <Card className={`h-full ${filtro === "coincide" ? "ring-2 ring-emerald-400" : ""}`}>
            <CardContent className="p-4 space-y-1">
              <p className="text-sm text-gray-500 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" /> Coinciden con Odoo
              </p>
              <p className="text-2xl font-bold tabular-nums text-emerald-700">{numero(resumen.coincide)}</p>
              <p className="text-xs text-gray-500">{comparables ? `${Math.round((resumen.coincide / comparables) * 100)}% de lo ya contado` : "Todavía nada contado"}</p>
            </CardContent>
          </Card>
        </button>
        <button className="text-left" onClick={() => setFiltro(filtro === "no_coincide" ? "todos" : "no_coincide")}>
          <Card className={`h-full ${filtro === "no_coincide" ? "ring-2 ring-red-400" : ""}`}>
            <CardContent className="p-4 space-y-1">
              <p className="text-sm text-gray-500 flex items-center gap-1.5">
                <XCircle className="h-4 w-4 text-red-600" /> No coinciden
              </p>
              <p className="text-2xl font-bold tabular-nums text-red-700">{numero(resumen.no_coincide)}</p>
              <p className="text-xs text-gray-500">
                {lista === "conteo" ? "Cada uno lo recuenta otro grupo, a ciegas" : "Contra lo que dice Odoo"}
                {resumen.sin_odoo > 0 && ` · ${cuantos(resumen.sin_odoo, "sin código", "sin código")}`}
              </p>
            </CardContent>
          </Card>
        </button>
        <Card>
          <CardContent className="p-4 space-y-1">
            <p className="text-sm text-gray-500">Unidades de lo ya contado</p>
            <p className="text-2xl font-bold tabular-nums">
              {numero(resumen.unidades_contadas)} <span className="text-base font-normal text-gray-500">contadas</span>
            </p>
            <p className="text-xs text-gray-600">
              Odoo dice {numero(resumen.unidades_odoo)}
              {comparables > 0 && (
                <span className={difUnidades === 0 ? "text-emerald-700" : difUnidades > 0 ? "text-emerald-700" : "text-red-700"}>
                  {" "}
                  · {difUnidades === 0 ? "igual" : `${difUnidades > 0 ? "+" : ""}${numero(difUnidades)}`}
                </span>
              )}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="space-y-2 border-b px-4 py-3">
            <div className="flex flex-wrap gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Código, nombre, marca o quién lo cuenta" className="pl-8" />
              </div>
              <select value={marca} onChange={(e) => setMarca(e.target.value)} className="border rounded-md px-2 text-sm bg-white max-w-[260px]">
                <option value="">Todas las marcas ({marcas.length})</option>
                {marcas.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Chip activo={filtro === "todos"} onClick={() => setFiltro("todos")} clase="border-slate-300">
                Todos ({numero(resumen.total)})
              </Chip>
              {(["no_coincide", "coincide", "contando", "sin_contar", "sin_odoo"] as Comparacion[])
                .filter((c) => resumen[c] || filtro === c)
                .map((c) => (
                  <Chip key={c} activo={filtro === c} onClick={() => setFiltro(c)} clase={COLOR_FILTRO[c]}>
                    {c === "contando" && lista === "reconteo" ? "Recontando" : ETIQUETA_COMPARACION[c]} ({numero(resumen[c])})
                  </Chip>
                ))}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-gray-600">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Producto</th>
                  <th className="px-3 py-2 text-left font-medium">{lista === "conteo" ? "Lo cuenta" : "Lo recuenta"}</th>
                  <th className="px-3 py-2 text-right font-medium">{lista === "conteo" ? "Contado" : "Recontado"}</th>
                  <th className="px-3 py-2 text-right font-medium">Odoo</th>
                  <th className="px-3 py-2 text-right font-medium">Diferencia</th>
                  <th className="px-3 py-2 text-left font-medium">¿Coincide?</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filas.slice(0, cuantas).map((v) => (
                  <FilaGrupo key={v.fila.clave} v={v} lista={lista} activo={activo} onAbrir={onAbrir} onDecidir={onDecidir} />
                ))}
              </tbody>
            </table>
            {!filas.length && (
              <p className="px-4 py-8 text-center text-sm text-gray-500">{base.length ? "Nada con ese filtro." : "Este grupo no tiene productos."}</p>
            )}
          </div>
          {filas.length > cuantas && (
            <div className="border-t p-3 text-center">
              <Button variant="outline" size="sm" onClick={() => setCuantas((c) => c + POR_PAGINA)}>
                Ver {Math.min(POR_PAGINA, filas.length - cuantas)} más (quedan {numero(filas.length - cuantas)})
              </Button>
            </div>
          )}
          <p className="border-t px-4 py-2 text-xs text-gray-500">
            Lo de Odoo sale cuando el grupo dice «Listo» en ese producto; mientras lo cuenta se ve lo que lleva. Los teléfonos nunca ven
            Odoo: el reconteo sigue a ciegas. Toca un producto para ver cada anotación.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

const dif = (v: Vista) => (v.contado ?? 0) - (v.fila.odoo ?? 0);

function Chip({ activo, onClick, clase, children }: { activo: boolean; onClick: () => void; clase: string; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full border px-2.5 py-0.5 text-xs ${activo ? "bg-slate-900 text-white border-slate-900" : `bg-white ${clase}`}`}
    >
      {children}
    </button>
  );
}

function FilaGrupo({
  v,
  lista,
  activo,
  onAbrir,
  onDecidir,
}: {
  v: Vista;
  lista: Lista;
  activo: boolean;
  onAbrir: (f: Fila) => void;
  onDecidir: (f: Fila) => void;
}) {
  const p = v.fila;
  const terminado = v.contado !== null;
  const d = terminado && p.odoo !== null ? dif(v) : null;
  return (
    <tr className="hover:bg-slate-50 cursor-pointer" onClick={() => onAbrir(p)}>
      <td className="px-3 py-2 max-w-[380px]">
        <p className="truncate">
          {p.codigo && <span className="font-mono text-xs text-gray-500 mr-1.5">{p.codigo}</span>}
          {p.nombre ?? p.descripcion ?? "Producto sin código"}
        </p>
        <p className="text-xs text-gray-500 truncate">
          {p.bloque || p.marca || "Sin marca"}
          {p.encontrada && " · encontrado fuera de lista"}
          {lista === "reconteo" && p.conteo_grupo !== null && ` · lo contó el Grupo ${p.conteo_grupo}`}
          {p.danadas > 0 && <span className="text-red-700"> · {numero(p.danadas)} dañadas</span>}
        </p>
      </td>
      <td className="px-3 py-2 text-xs text-gray-700">{v.persona ?? <span className="text-gray-400">—</span>}</td>
      <td className="px-3 py-2 text-right tabular-nums">
        {terminado ? (
          <span className="font-semibold">{numero(v.contado!)}</span>
        ) : v.anotado > 0 ? (
          <span className="text-blue-800">
            va en {numero(v.anotado)}
          </span>
        ) : (
          <span className="text-gray-400">—</span>
        )}
      </td>
      <td className="px-3 py-2 text-right tabular-nums text-gray-700">{terminado && p.odoo !== null ? numero(p.odoo) : <span className="text-gray-400">·</span>}</td>
      <td className="px-3 py-2 text-right tabular-nums">
        {d === null ? (
          <span className="text-gray-400">—</span>
        ) : d === 0 ? (
          <span className="text-emerald-700">0</span>
        ) : (
          <span className={`font-semibold ${d > 0 ? "text-emerald-700" : "text-red-700"}`}>
            {d > 0 ? "+" : ""}
            {numero(d)}
          </span>
        )}
      </td>
      <td className="px-3 py-2">
        <Veredicto v={v} lista={lista} activo={activo} onDecidir={onDecidir} />
      </td>
    </tr>
  );
}

function Veredicto({ v, lista, activo, onDecidir }: { v: Vista; lista: Lista; activo: boolean; onDecidir: (f: Fila) => void }) {
  const p = v.fila;
  if (v.cmp === "sin_contar") return <span className="text-xs text-gray-500">Sin contar</span>;
  if (v.cmp === "contando") return <span className="text-xs text-blue-800">{lista === "conteo" ? "Contando" : "Recontando"}</span>;
  if (v.cmp === "sin_odoo") return <span className="text-xs text-violet-800">No está en Odoo (sin código)</span>;
  const coincide = v.cmp === "coincide";
  // Qué pasó después con el producto (reconteo, decisión).
  let despues: React.ReactNode = null;
  if (!coincide && lista === "conteo") {
    if (p.estado === "en_reconteo") despues = `Lo recuenta el Grupo ${p.reconteo_grupo ?? "?"}`;
    else if (p.estado === "confirmado") despues = "El reconteo dio lo mismo: queda lo contado";
    else if (p.estado === "corregido") despues = "El reconteo dio lo de Odoo: queda Odoo";
    else if (p.estado === "decidido") despues = `Decidido: queda ${numero(p.resultado ?? 0)}`;
    else if (p.estado === "decidir") despues = "Conteo, reconteo y Odoo distintos";
  }
  return (
    <div className="space-y-0.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {coincide ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
            <CheckCircle2 className="h-3.5 w-3.5" /> Coincide
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
            <XCircle className="h-3.5 w-3.5" /> No coincide
          </span>
        )}
        {lista === "reconteo" && <EstadoProductoBadge estado={p.estado} />}
        {activo && p.estado === "decidir" && (
          <Button
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={(e) => {
              e.stopPropagation();
              onDecidir(p);
            }}
          >
            Decidir
          </Button>
        )}
      </div>
      {despues && <p className="text-[11px] text-gray-500">{despues}</p>}
    </div>
  );
}

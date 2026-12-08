"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Aviso } from "@/components/administracion/comunes";
import { descargarExcel } from "@/lib/excel";
import type { Jornada } from "@/lib/inventario-fisico/datos";
import type { FilaResultado, ResultadoFinal } from "@/lib/inventario-fisico/resultado";
import {
  ETIQUETA_FILTRO_RESULTADO,
  ETIQUETA_PRODUCTO,
  FILTROS_RESULTADO,
  diferenciaFinal,
  pasaFiltroResultado,
  type FiltroResultado,
  type ResumenResultado,
} from "@/lib/inventario-fisico/tipos";
import { Cargando, EstadoProductoBadge, fechaHora, numero, pedir, useInventarioEnVivo } from "@/components/inventario-fisico/comunes";

/**
 * Pestaña «Resultado»: el resumen y el inventario final de la jornada contra
 * la foto de Odoo del corte. No se pasa nada a Odoo (decidido el 8-dic-2026):
 * esto es lo que queda del inventario, y se baja en Excel. Los valores al
 * costo solo los ve el SuperAdmin (la API no los manda a los demás).
 */

const POR_PAGINA = 150;

const usd = (n: number) => `$${n.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const conSigno = (n: number) => `${n > 0 ? "+" : ""}${numero(n)}`;
const usdConSigno = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${usd(Math.abs(n))}`;

const etiquetaProducto = (f: FilaResultado) => f.nombre ?? f.descripcion ?? "Producto sin código";

export function TabResultado({ jornada, onIrMonitor }: { jornada: Jornada; onIrMonitor?: () => void }) {
  const [datos, setDatos] = useState<ResultadoFinal | null>(null);
  const [error, setError] = useState<string | null>(null);

  const leer = useCallback(async () => {
    try {
      setDatos(await pedir<ResultadoFinal>(`/api/inventario-fisico/resultado?jornada=${jornada.id}`));
      setError(null);
    } catch (e: any) {
      setError(e?.message || "No se pudo leer el resultado");
    }
  }, [jornada.id]);

  useEffect(() => {
    void leer();
  }, [leer, jornada.estado]);
  useInventarioEnVivo((_a, todos) => {
    if (todos.some((a) => a?.jornada_id === jornada.id && a.tipo !== "chat")) void leer();
  }, 1500);

  if (!datos) return error ? <p className="text-sm text-red-600">{error}</p> : <Cargando texto="Armando el resultado..." />;
  const r = datos.resumen;
  const j = datos.jornada;

  return (
    <div className="space-y-4">
      {error && <p className="text-sm text-red-600">{error} (se muestra lo último)</p>}
      <Avisos jornada={j} r={r} onIrMonitor={onIrMonitor} />
      <Tarjetas r={r} conCosto={datos.con_costo} />
      <TablaFinal datos={datos} />
    </div>
  );
}

function Avisos({ jornada: j, r, onIrMonitor }: { jornada: Jornada; r: ResumenResultado; onIrMonitor?: () => void }) {
  const foto = j.corte_at ? `la foto de Odoo del ${fechaHora(j.corte_at)}` : "la foto de Odoo del corte";
  return (
    <div className="space-y-2">
      {j.estado === "revision" && r.por_decidir > 0 && (
        <Aviso tono="ambar">
          Falta{r.por_decidir === 1 ? "" : "n"} decidir {numero(r.por_decidir)} producto{r.por_decidir === 1 ? "" : "s"}: conteo, reconteo y
          Odoo dan números distintos. Decídelos en el monitor y después cierra el inventario.
          {onIrMonitor && (
            <Button size="sm" variant="outline" className="ml-2 h-7" onClick={onIrMonitor}>
              Ir al monitor
            </Button>
          )}
        </Aviso>
      )}
      {j.estado === "revision" && r.por_decidir === 0 && (
        <Aviso tono="azul">Todo está resuelto. Revisa el resultado y cierra el inventario con el botón de arriba.</Aviso>
      )}
      {j.estado === "cancelada" && r.pendientes + r.por_decidir > 0 && (
        <Aviso tono="ambar">
          La jornada se canceló: el resultado es parcial ({numero(r.pendientes + r.por_decidir)} producto
          {r.pendientes + r.por_decidir === 1 ? "" : "s"} sin terminar).
        </Aviso>
      )}
      <p className="text-xs text-gray-500">
        Todo se compara contra {foto}. No se pasa nada a Odoo: este es el resultado del inventario
        {j.es_prueba ? " (práctica)" : ""}.
      </p>
    </div>
  );
}

function Tarjetas({ r, conCosto }: { r: ResumenResultado; conCosto: boolean }) {
  const difUnidades = Math.round((r.unidades_final - r.unidades_odoo) * 10_000) / 10_000;
  return (
    <div className={`grid gap-3 sm:grid-cols-2 ${conCosto ? "xl:grid-cols-5" : "xl:grid-cols-4"}`}>
      <Card>
        <CardContent className="p-4 space-y-1">
          <p className="text-sm text-gray-500">Exactitud</p>
          <p className="text-3xl font-bold tabular-nums">{r.exactitud === null ? "—" : `${numero(r.exactitud)} %`}</p>
          <p className="text-xs text-gray-500">
            {numero(r.cuadran)} de {numero(r.resueltos)} productos quedaron igual que Odoo
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="p-4 space-y-1">
          <p className="text-sm text-gray-500">Con diferencia</p>
          <p className="text-3xl font-bold tabular-nums">{numero(r.con_diferencia)}</p>
          <p className="text-xs text-emerald-700">
            Sobran {numero(r.sobrantes.unidades)} unid. en {numero(r.sobrantes.productos)} producto{r.sobrantes.productos === 1 ? "" : "s"}
          </p>
          <p className="text-xs text-red-700">
            Faltan {numero(r.faltantes.unidades)} unid. en {numero(r.faltantes.productos)} producto{r.faltantes.productos === 1 ? "" : "s"}
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="p-4 space-y-1">
          <p className="text-sm text-gray-500">Unidades</p>
          <p className="text-3xl font-bold tabular-nums">{numero(r.unidades_final)}</p>
          <p className="text-xs text-gray-500">
            Odoo decía {numero(r.unidades_odoo)} ·{" "}
            <span className={difUnidades > 0 ? "text-emerald-700" : difUnidades < 0 ? "text-red-700" : ""}>{conSigno(difUnidades)}</span>
          </p>
        </CardContent>
      </Card>
      {conCosto && (
        <Card>
          <CardContent className="p-4 space-y-1">
            <p className="text-sm text-gray-500">Valor al costo</p>
            <p
              className={`text-3xl font-bold tabular-nums ${
                r.valor_final - r.valor_odoo > 0 ? "text-emerald-700" : r.valor_final - r.valor_odoo < 0 ? "text-red-700" : ""
              }`}
            >
              {usdConSigno(Math.round((r.valor_final - r.valor_odoo) * 100) / 100)}
            </p>
            <p className="text-xs text-gray-500">
              Sobrante {usd(r.sobrantes.valor)} · faltante {usd(r.faltantes.valor)}
            </p>
            <p className="text-xs text-gray-500">
              Inventario {usd(r.valor_final)} (Odoo {usd(r.valor_odoo)})
              {r.sin_costo > 0 && ` · ${numero(r.sin_costo)} sin costo en Odoo`}
            </p>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardContent className="p-4 space-y-1 text-sm">
          <p className="text-sm text-gray-500">Para revisar</p>
          <p>
            <span className="font-semibold tabular-nums">{numero(r.danadas)}</span> unidades dañadas
          </p>
          <p>
            <span className="font-semibold tabular-nums">{numero(r.encontrados)}</span> encontrados fuera de lista
          </p>
          <p>
            <span className="font-semibold tabular-nums">{numero(r.sin_codigo)}</span> sin código
            {r.sin_codigo > 0 && <span className="text-gray-500"> ({numero(r.unidades_sin_codigo)} unid.)</span>}
          </p>
          {r.pendientes + r.por_decidir > 0 && (
            <p className="text-amber-700">
              <span className="font-semibold tabular-nums">{numero(r.pendientes + r.por_decidir)}</span> sin terminar
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ─── Inventario final ────────────────────────────────────────────────────

function TablaFinal({ datos }: { datos: ResultadoFinal }) {
  const [filtro, setFiltro] = useState<FiltroResultado>("todos");
  const [q, setQ] = useState("");
  const [cuantas, setCuantas] = useState(POR_PAGINA);
  const conCosto = datos.con_costo;

  useEffect(() => setCuantas(POR_PAGINA), [filtro, q]);

  const cuenta = useMemo(() => {
    const c = {} as Record<FiltroResultado, number>;
    for (const f of FILTROS_RESULTADO) c[f] = datos.filas.filter((x) => pasaFiltroResultado(x, f)).length;
    return c;
  }, [datos.filas]);

  const filas = useMemo(() => {
    const t = q.trim().toLowerCase();
    const l = datos.filas.filter(
      (p) =>
        pasaFiltroResultado(p, filtro) &&
        (!t || `${p.codigo ?? ""} ${p.nombre ?? ""} ${p.descripcion ?? ""} ${p.marca ?? ""} ${p.categoria ?? ""}`.toLowerCase().includes(t)),
    );
    // Las diferencias, de la más grande a la más chica (en plata si se ve el costo).
    if (filtro === "diferencias" || filtro === "sobrantes" || filtro === "faltantes") {
      const peso = (p: FilaResultado) => {
        const d = Math.abs(diferenciaFinal(p) ?? 0);
        return conCosto && p.costo !== null ? d * p.costo : d;
      };
      l.sort((a, b) => peso(b) - peso(a));
    }
    return l;
  }, [datos.filas, filtro, q, conCosto]);

  const bajarExcel = () => {
    const fila = (p: FilaResultado) => {
      const dif = diferenciaFinal(p);
      return {
        Código: p.codigo ?? "",
        Producto: etiquetaProducto(p),
        Marca: p.marca ?? "",
        Categoría: p.categoria ?? "",
        Unidad: p.unidad ?? "",
        "Odoo (corte)": p.odoo ?? "",
        Conteo: p.conteo ?? "",
        Reconteo: p.reconteo ?? "",
        Final: p.resultado ?? "",
        Diferencia: dif ?? "",
        ...(conCosto
          ? {
              "Costo (USD)": p.costo ?? "",
              "Valor diferencia": dif !== null && p.costo !== null ? Math.round(dif * p.costo * 100) / 100 : "",
            }
          : {}),
        Dañadas: p.danadas || "",
        "Cómo quedó": ETIQUETA_PRODUCTO[p.estado],
        Decisión: p.decision ? `${numero(p.decision.cantidad)}: ${p.decision.motivo}` : "",
        "Encontrado fuera de lista": p.encontrada ? "Sí" : "",
        Grupo: p.conteo_grupo ?? "",
        Contó: p.conteo_persona ?? "",
        "Grupo reconteo": p.reconteo_grupo ?? "",
        Recontó: p.reconteo_persona ?? "",
      };
    };
    const r = datos.resumen;
    const resumen: Array<Record<string, unknown>> = [
      { Concepto: "Inventario", Cantidad: datos.jornada.nombre },
      { Concepto: "Tipo", Cantidad: datos.jornada.es_prueba ? "Práctica" : "Inventario real" },
      { Concepto: "Foto de Odoo (corte)", Cantidad: fechaHora(datos.jornada.corte_at) },
      { Concepto: "Productos", Cantidad: r.productos },
      { Concepto: "Resueltos", Cantidad: r.resueltos },
      { Concepto: "Quedaron igual que Odoo", Cantidad: r.cuadran },
      { Concepto: "Exactitud (%)", Cantidad: r.exactitud ?? "" },
      { Concepto: "Con diferencia", Cantidad: r.con_diferencia },
      { Concepto: "Productos que sobran", Cantidad: r.sobrantes.productos },
      { Concepto: "Unidades que sobran", Cantidad: r.sobrantes.unidades },
      { Concepto: "Productos que faltan", Cantidad: r.faltantes.productos },
      { Concepto: "Unidades que faltan", Cantidad: r.faltantes.unidades },
      { Concepto: "Unidades según Odoo", Cantidad: r.unidades_odoo },
      { Concepto: "Unidades contadas (final)", Cantidad: r.unidades_final },
      ...(conCosto
        ? [
            { Concepto: "Valor según Odoo (USD)", Cantidad: r.valor_odoo },
            { Concepto: "Valor final (USD)", Cantidad: r.valor_final },
            { Concepto: "Valor sobrante (USD)", Cantidad: r.sobrantes.valor },
            { Concepto: "Valor faltante (USD)", Cantidad: r.faltantes.valor },
            { Concepto: "Productos sin costo en Odoo", Cantidad: r.sin_costo },
          ]
        : []),
      { Concepto: "Unidades dañadas", Cantidad: r.danadas },
      { Concepto: "Encontrados fuera de lista", Cantidad: r.encontrados },
      { Concepto: "Sin código", Cantidad: r.sin_codigo },
      { Concepto: "Sin terminar", Cantidad: r.pendientes + r.por_decidir },
    ];
    const fecha = (datos.jornada.corte_at ?? new Date().toISOString()).slice(0, 10);
    descargarExcel(`inventario-fisico-${fecha}`, [
      { nombre: "Resumen", filas: resumen },
      { nombre: "Inventario final", filas: datos.filas.map(fila) },
      { nombre: "Diferencias", filas: datos.filas.filter((p) => pasaFiltroResultado(p, "diferencias")).map(fila) },
    ]);
  };

  return (
    <Card>
      <CardContent className="p-0">
        <div className="space-y-2 border-b px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold mr-auto">Inventario final</p>
            <div className="relative min-w-[220px]">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Código, nombre, marca o categoría" className="pl-8" />
            </div>
            <Button variant="outline" onClick={bajarExcel}>
              <Download className="h-4 w-4 mr-1" /> Excel
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FILTROS_RESULTADO.filter((f) => f === "todos" || cuenta[f] || f === filtro).map((f) => (
              <button
                key={f}
                onClick={() => setFiltro(f)}
                className={`rounded-full border px-2.5 py-0.5 text-xs ${filtro === f ? "bg-slate-900 text-white border-slate-900" : "bg-white"}`}
              >
                {ETIQUETA_FILTRO_RESULTADO[f]} ({numero(cuenta[f])})
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-gray-600">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Producto</th>
                <th className="px-3 py-2 text-right font-medium">Odoo</th>
                <th className="px-3 py-2 text-right font-medium">Contado</th>
                <th className="px-3 py-2 text-right font-medium">Final</th>
                <th className="px-3 py-2 text-right font-medium">Diferencia</th>
                {conCosto && <th className="px-3 py-2 text-right font-medium">Valor dif.</th>}
                <th className="px-3 py-2 text-left font-medium">Cómo quedó</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filas.slice(0, cuantas).map((p) => {
                const dif = diferenciaFinal(p);
                const valor = dif !== null && p.costo !== null ? Math.round(dif * p.costo * 100) / 100 : null;
                return (
                  <tr key={p.clave} className="hover:bg-slate-50">
                    <td className="px-3 py-2 max-w-[420px]">
                      <p className="truncate">
                        {p.codigo && <span className="font-mono text-xs text-gray-500 mr-1.5">{p.codigo}</span>}
                        {etiquetaProducto(p)}
                      </p>
                      <p className="text-xs text-gray-500 truncate">
                        {p.marca ?? "Sin marca"}
                        {p.conteo_grupo !== null && ` · Grupo ${p.conteo_grupo}`}
                        {p.conteo_persona && ` (${p.conteo_persona})`}
                        {p.encontrada && " · encontrado fuera de lista"}
                        {p.danadas > 0 && <span className="text-red-700"> · {numero(p.danadas)} dañadas</span>}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-gray-600">{p.odoo !== null ? numero(p.odoo) : "·"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {p.conteo !== null ? numero(p.conteo) : "—"}
                      {p.reconteo !== null && <span className="block text-[11px] text-gray-500">reconteo {numero(p.reconteo)}</span>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold">{p.resultado !== null ? numero(p.resultado) : "—"}</td>
                    <td
                      className={`px-3 py-2 text-right tabular-nums ${
                        dif && dif > 0 ? "text-emerald-700" : dif && dif < 0 ? "text-red-700" : "text-gray-400"
                      }`}
                    >
                      {dif === null ? "—" : dif === 0 ? "0" : conSigno(dif)}
                    </td>
                    {conCosto && (
                      <td
                        className={`px-3 py-2 text-right tabular-nums ${
                          valor && valor > 0 ? "text-emerald-700" : valor && valor < 0 ? "text-red-700" : "text-gray-400"
                        }`}
                      >
                        {valor === null ? (dif ? "sin costo" : "—") : valor === 0 ? "—" : usdConSigno(valor)}
                      </td>
                    )}
                    <td className="px-3 py-2">
                      <EstadoProductoBadge estado={p.estado} />
                      {p.decision && <span className="block text-[11px] text-gray-500 max-w-[220px] truncate">{p.decision.motivo}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!filas.length && <p className="px-4 py-8 text-center text-sm text-gray-500">Nada con ese filtro.</p>}
        </div>
        {filas.length > cuantas && (
          <div className="border-t p-3 text-center">
            <Button variant="outline" size="sm" onClick={() => setCuantas((c) => c + POR_PAGINA)}>
              Ver {Math.min(POR_PAGINA, filas.length - cuantas)} más (quedan {numero(filas.length - cuantas)})
            </Button>
          </div>
        )}
        <p className="border-t px-4 py-2 text-xs text-gray-500">
          «Final» es la cantidad que vale para el inventario: lo contado si el reconteo lo confirmó, lo de Odoo si el reconteo dio lo de
          Odoo, o lo que se decidió. El Excel trae todo, con quién contó y recontó cada producto.
        </p>
      </CardContent>
    </Card>
  );
}

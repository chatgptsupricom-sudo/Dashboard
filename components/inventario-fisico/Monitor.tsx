"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowRightLeft, ChevronRight, Info, Loader2, PackageSearch, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Pestanas } from "@/components/administracion/comunes";
import { DetalleGrupo } from "@/components/inventario-fisico/DetalleGrupo";
import type { Monitor as DatosMonitor, GrupoMonitor } from "@/lib/inventario-fisico/monitor";
import type { EntradaVista } from "@/lib/inventario-fisico/tareas";
import type { EventoInventario } from "@/lib/inventario-fisico/datos";
import type { MovimientoOdoo } from "@/lib/inventario-fisico/odoo";
import {
  ESTADOS_PRODUCTO,
  ETIQUETA_ESTADO,
  ETIQUETA_PRODUCTO,
  SEGUNDOS_SIN_SENAL,
  textoDuracion,
  type EstadoJornada,
  type EstadoProducto,
  type EstadoTarea,
} from "@/lib/inventario-fisico/tipos";
import {
  Barra,
  Cargando,
  DialogoMotivo,
  EstadoProductoBadge,
  EstadoTareaBadge,
  cuantos,
  fechaHora,
  haceCuanto,
  numero,
  pedir,
  useInventarioEnVivo,
} from "@/components/inventario-fisico/comunes";

/**
 * Monitor en vivo del conteo para quien dirige: cómo va cada grupo, quién
 * tiene qué en mano, los reconteos, lo que hay que decidir y lo anotado.
 * Lo que dice Odoo de un producto se ve desde que su grupo lo terminó de
 * contar (mientras se cuenta no, para no influir). Cada grupo se abre para ver
 * sus productos y comparar lo contado con Odoo (`DetalleGrupo`).
 */

type Fila = DatosMonitor["productos"][number];
type Vista = "grupos" | "productos" | "actividad" | "odoo";

type Pedido =
  | { tipo: "liberar"; tarea_id: number; producto: string }
  | { tipo: "reabrir"; tarea_id: number; producto: string }
  | { tipo: "anular"; entrada_uuid: string; texto: string }
  | { tipo: "mover"; tareas: number[]; desde: number | null; texto: string }
  | { tipo: "decidir"; fila: Fila };

const etiquetaFila = (f: Pick<Fila, "codigo" | "nombre" | "descripcion">) =>
  f.codigo || f.nombre ? `${f.codigo ? `[${f.codigo}] ` : ""}${f.nombre ?? ""}`.trim() : f.descripcion || "Producto sin código";

const accion = (jornadaId: number, cuerpo: Record<string, unknown>) =>
  pedir("/api/inventario-fisico/monitor", { method: "POST", json: { jornada: jornadaId, ...cuerpo } });

export function Monitor({ jornadaId, soloLectura = false }: { jornadaId: number; soloLectura?: boolean }) {
  const [m, setM] = useState<DatosMonitor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vista, setVista] = useState<Vista>("grupos");
  const [abierto, setAbierto] = useState<Fila | null>(null);
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [version, setVersion] = useState(0);
  const [filtro, setFiltro] = useState<EstadoProducto | "todos">("todos");
  const [grupoAbierto, setGrupoAbierto] = useState<number | null>(null);

  const leer = useCallback(async () => {
    try {
      setM(await pedir<DatosMonitor>(`/api/inventario-fisico/monitor?jornada=${jornadaId}`));
      setVersion((v) => v + 1);
      setError(null);
    } catch (e: any) {
      setError(e?.message || "No se pudo leer el monitor");
    }
  }, [jornadaId]);

  useEffect(() => {
    void leer();
    const t = setInterval(() => document.visibilityState === "visible" && void leer(), 30_000);
    return () => clearInterval(t);
  }, [leer]);
  useInventarioEnVivo((_a, todos) => {
    // Los mensajes del chat no cambian el conteo.
    if (todos.some((a) => a?.jornada_id === jornadaId && a.tipo !== "chat")) void leer();
  }, 1500);

  if (!m) return error ? <p className="text-sm text-red-600">{error}</p> : <Cargando />;

  const activo = !soloLectura && (m.jornada.estado === "conteo" || m.jornada.estado === "revision");
  const enConteo = !soloLectura && m.jornada.estado === "conteo";
  const t = m.totales;

  return (
    <div className="space-y-4">
      {error && <p className="text-sm text-red-600">{error} (se muestra lo último)</p>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardContent className="p-4 space-y-2">
            <p className="text-sm text-gray-500">Conteo</p>
            <p className="text-2xl font-bold tabular-nums">
              {numero(t.conteo.listas)} <span className="text-base font-normal text-gray-500">de {numero(t.conteo.total)}</span>
            </p>
            <Barra valor={t.conteo.listas} total={t.conteo.total} color="bg-emerald-600" />
            <p className="text-xs text-gray-500">
              {numero(t.conteo.tomadas)} contando · {numero(t.conteo.pendientes)} sin empezar
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 space-y-2">
            <p className="text-sm text-gray-500">Reconteo</p>
            {t.reconteo.total ? (
              <>
                <p className="text-2xl font-bold tabular-nums">
                  {numero(t.reconteo.listas)} <span className="text-base font-normal text-gray-500">de {numero(t.reconteo.total)}</span>
                </p>
                <Barra valor={t.reconteo.listas} total={t.reconteo.total} color="bg-amber-500" />
                <p className="text-xs text-gray-500">
                  {numero(t.reconteo.tomadas)} recontando · {numero(t.reconteo.pendientes)} sin empezar
                </p>
              </>
            ) : (
              <p className="text-sm text-gray-600">
                Ninguno todavía. Si un conteo no da lo de Odoo (aunque sea por 1) otro grupo lo recuenta a ciegas.
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 space-y-1.5">
            <p className="text-sm text-gray-500">Resultado</p>
            <div className="flex flex-wrap gap-1.5">
              {(["cuadra", "corregido", "confirmado", "en_reconteo", "decidir", "decidido", "sin_codigo"] as EstadoProducto[])
                .filter((e) => t.estados[e])
                .map((e) => (
                  <button
                    key={e}
                    onClick={() => {
                      setFiltro(e);
                      setVista("productos");
                    }}
                  >
                    <EstadoProductoBadge estado={e} /> <span className="text-xs tabular-nums">{numero(t.estados[e])}</span>
                  </button>
                ))}
              {!ESTADOS_PRODUCTO.some((e) => e !== "pendiente" && e !== "contando" && t.estados[e]) && (
                <p className="text-sm text-gray-600">Aparece a medida que los grupos terminan productos.</p>
              )}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 space-y-1">
            <p className="text-sm text-gray-500">Anotado</p>
            <p className="text-2xl font-bold tabular-nums">{numero(t.entradas)}</p>
            <p className="text-xs text-gray-500">
              {cuantos(t.entradas, "anotación", "anotaciones")} · {numero(t.danadas)} unidades dañadas ·{" "}
              {cuantos(t.encontrados, "encontrado fuera de lista", "encontrados fuera de lista")}
            </p>
          </CardContent>
        </Card>
      </div>

      {m.alertas.length > 0 && (
        <div className="space-y-1.5">
          {m.alertas.map((a, i) => (
            <div
              key={i}
              className={`flex gap-2 rounded-lg border px-3 py-2 text-sm ${
                a.nivel === "aviso" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-blue-200 bg-blue-50 text-blue-900"
              }`}
            >
              {a.nivel === "aviso" ? <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" /> : <Info className="h-4 w-4 shrink-0 mt-0.5" />}
              {a.texto}
            </div>
          ))}
        </div>
      )}

      <Pestanas
        opciones={[
          { value: "grupos" as const, label: "Grupos", contador: m.grupos.length },
          { value: "productos" as const, label: "Productos", contador: t.productos },
          { value: "actividad" as const, label: "Lo último anotado" },
          ...(m.jornada.corte_at ? [{ value: "odoo" as const, label: "Odoo después del corte" }] : []),
        ]}
        valor={vista}
        onChange={setVista}
      />

      {vista === "grupos" &&
        (() => {
          const g = grupoAbierto !== null ? m.grupos.find((x) => x.id === grupoAbierto) : undefined;
          return g ? (
            <DetalleGrupo
              m={m}
              g={g}
              activo={activo}
              onVolver={() => setGrupoAbierto(null)}
              onAbrir={setAbierto}
              onDecidir={(fila) => setPedido({ tipo: "decidir", fila })}
            />
          ) : (
            <VistaGrupos m={m} enConteo={enConteo} onPedir={setPedido} onVer={setGrupoAbierto} />
          );
        })()}
      {vista === "productos" && (
        <VistaProductos m={m} activo={activo} estado={filtro} setEstado={setFiltro} onAbrir={setAbierto} onPedir={setPedido} />
      )}
      {vista === "actividad" && <VistaActividad m={m} />}
      {vista === "odoo" && m.jornada.corte_at && <MovimientosOdoo jornadaId={jornadaId} corteAt={m.jornada.corte_at} />}

      {abierto && (
        <DetalleProducto
          jornadaId={jornadaId}
          fila={m.productos.find((p) => p.clave === abierto.clave) ?? abierto}
          version={version}
          activo={activo}
          enConteo={enConteo}
          grupos={m.grupos}
          onPedir={setPedido}
          onCerrar={() => setAbierto(null)}
        />
      )}
      <Dialogos jornadaId={jornadaId} pedido={pedido} grupos={m.grupos} onCerrar={() => setPedido(null)} onHecho={leer} />
    </div>
  );
}

// ─── Grupos ──────────────────────────────────────────────────────────────

function VistaGrupos({
  m,
  enConteo,
  onPedir,
  onVer,
}: {
  m: DatosMonitor;
  enConteo: boolean;
  onPedir: (p: Pedido) => void;
  onVer: (grupoId: number) => void;
}) {
  if (!m.grupos.length) return <p className="text-sm text-gray-500 py-6 text-center">No hay grupos armados.</p>;
  return (
    <div className="space-y-3">
      {m.reparto.length > 0 && (
        <details className="rounded-lg border bg-white">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Cómo se repartieron los productos al cortar</summary>
          <div className="border-t px-4 py-3 space-y-2 text-sm">
            <p className="text-xs text-gray-500">
              Por marca, con el mismo trabajo para cada grupo (un producto con más unidades pesa más). Una marca grande se parte por
              categoría.
            </p>
            {m.reparto.map((r) => (
              <div key={r.grupo_id}>
                <p className="font-medium">
                  Grupo {r.numero}: {cuantos(r.productos, "producto", "productos")} · trabajo {numero(Math.round(r.peso))}
                </p>
                <p className="text-xs text-gray-600">{r.bloques.join(" · ")}</p>
              </div>
            ))}
          </div>
        </details>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {m.grupos.map((g) => (
          <TarjetaGrupo key={g.id} g={g} enConteo={enConteo} onPedir={onPedir} onVer={() => onVer(g.id)} />
        ))}
      </div>
    </div>
  );
}

function Senal({ sinSenal, visto }: { sinSenal: boolean; visto?: string | null }) {
  return (
    <span
      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${sinSenal ? "bg-slate-300" : "bg-emerald-500"}`}
      title={sinSenal ? `Sin señal hace más de ${SEGUNDOS_SIN_SENAL} s${visto ? ` (visto ${haceCuanto(visto)})` : ""}` : `Visto ${haceCuanto(visto)}`}
    />
  );
}

function TarjetaGrupo({
  g,
  enConteo,
  onPedir,
  onVer,
}: {
  g: GrupoMonitor;
  enConteo: boolean;
  onPedir: (p: Pedido) => void;
  onVer: () => void;
}) {
  const hecho = g.peso_total ? Math.round(((g.peso_total - g.peso_pendiente) / g.peso_total) * 100) : 0;
  const terminado = g.conteo.total > 0 && g.conteo.listas === g.conteo.total && g.reconteo.listas === g.reconteo.total;
  return (
    <Card className={terminado ? "border-emerald-300" : ""}>
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <button onClick={onVer} className="text-lg font-bold hover:underline text-left">
            Grupo {g.numero} {terminado && <span className="text-sm font-medium text-emerald-700">· terminó</span>}
          </button>
          <p className="text-xs text-gray-600 flex items-center gap-1.5">
            Almacenista:{" "}
            {g.almacenista ? (
              <>
                <Senal sinSenal={g.almacenista.sin_senal} /> {g.almacenista.nombre}
              </>
            ) : (
              <span className="text-red-700">ninguno</span>
            )}
          </p>
        </div>
        <div className="space-y-1">
          <div className="flex justify-between text-sm">
            <span>
              Conteo: <b className="tabular-nums">{numero(g.conteo.listas)}</b> de {numero(g.conteo.total)}
            </span>
            <span className="text-xs text-gray-500">{hecho}% del trabajo</span>
          </div>
          <Barra valor={g.conteo.listas} total={g.conteo.total} color="bg-emerald-600" />
        </div>
        {g.reconteo.total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>
              Reconteos de otros grupos: <b className="tabular-nums">{numero(g.reconteo.listas)}</b> de {numero(g.reconteo.total)}
            </span>
            {enConteo && g.reconteos_pendientes.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() =>
                  onPedir({
                    tipo: "mover",
                    tareas: g.reconteos_pendientes,
                    desde: g.id,
                    texto: `${cuantos(g.reconteos_pendientes.length, "reconteo sin empezar", "reconteos sin empezar")} del Grupo ${g.numero}`,
                  })
                }
              >
                <ArrowRightLeft className="h-3.5 w-3.5 mr-1" /> Pasar a otro grupo
              </Button>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          {g.contadores.map((c) => (
            <div key={c.id} className="rounded-md bg-slate-50 px-2.5 py-1.5">
              <p className="flex items-center gap-2 text-sm">
                <Senal sinSenal={c.sin_senal} visto={c.visto_at} />
                <span className="font-medium truncate">{c.nombre}</span>
                <span className="text-xs text-gray-500 ml-auto shrink-0">{cuantos(c.listas, "listo", "listos")}</span>
              </p>
              {c.tomadas.map((tm) => (
                <p key={tm.tarea_id} className="pl-5 flex items-center gap-2 text-xs text-blue-800">
                  <span className="truncate">
                    {tm.tipo === "reconteo" ? "Recontando" : "Contando"}: {tm.producto}
                  </span>
                  <span className="text-gray-500 shrink-0">{haceCuanto(tm.desde)}</span>
                  {enConteo && (
                    <button
                      className="ml-auto shrink-0 text-red-600 hover:underline"
                      onClick={() => onPedir({ tipo: "liberar", tarea_id: tm.tarea_id, producto: tm.producto })}
                    >
                      Soltar
                    </button>
                  )}
                </p>
              ))}
            </div>
          ))}
          {!g.contadores.length && <p className="text-sm text-red-700">Sin contadores.</p>}
        </div>

        <Button variant="outline" size="sm" className="w-full" onClick={onVer}>
          Ver sus productos y comparar con Odoo <ChevronRight className="h-4 w-4 ml-1" />
        </Button>

        {g.bloques.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm text-gray-700">
              Marcas ({g.bloques.length}) · {g.bloques.filter((b) => b.listas === b.total).length} terminadas
            </summary>
            <ul className="mt-2 space-y-1.5">
              {g.bloques.map((b) => (
                <li key={b.nombre} className="text-xs">
                  <div className="flex items-center gap-2">
                    <span className="truncate flex-1">{b.nombre}</span>
                    <span className="tabular-nums text-gray-600 shrink-0">
                      {b.listas}/{b.total}
                      {b.tomadas ? ` · ${b.tomadas} en mano` : ""}
                    </span>
                    {enConteo && b.ids_pendientes.length > 0 && (
                      <button
                        className="shrink-0 text-blue-700 hover:underline"
                        onClick={() =>
                          onPedir({
                            tipo: "mover",
                            tareas: b.ids_pendientes,
                            desde: g.id,
                            texto: `${cuantos(b.ids_pendientes.length, "producto sin empezar", "productos sin empezar")} de ${b.nombre} (Grupo ${g.numero})`,
                          })
                        }
                      >
                        Pasar
                      </button>
                    )}
                  </div>
                  <Barra valor={b.listas} total={b.total} color="bg-emerald-500" />
                </li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Productos ───────────────────────────────────────────────────────────

const POR_PAGINA = 150;

function VistaProductos({
  m,
  activo,
  estado,
  setEstado,
  onAbrir,
  onPedir,
}: {
  m: DatosMonitor;
  activo: boolean;
  estado: EstadoProducto | "todos";
  setEstado: (e: EstadoProducto | "todos") => void;
  onAbrir: (f: Fila) => void;
  onPedir: (p: Pedido) => void;
}) {
  const [grupo, setGrupo] = useState<string>("");
  const [q, setQ] = useState("");
  const [cuantas, setCuantas] = useState(POR_PAGINA);

  useEffect(() => setCuantas(POR_PAGINA), [estado, grupo, q]);

  const filas = useMemo(() => {
    const t = q.trim().toLowerCase();
    const g = grupo ? Number(grupo) : null;
    return m.productos.filter(
      (p) =>
        (estado === "todos" || p.estado === estado) &&
        (g === null || p.conteo_grupo === g || p.reconteo_grupo === g) &&
        (!t || `${p.codigo ?? ""} ${p.nombre ?? ""} ${p.descripcion ?? ""} ${p.marca ?? ""}`.toLowerCase().includes(t)),
    );
  }, [m.productos, estado, grupo, q]);

  return (
    <Card>
      <CardContent className="p-0">
        <div className="space-y-2 border-b px-4 py-3">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Código, nombre o marca" className="pl-8" />
            </div>
            <select value={grupo} onChange={(e) => setGrupo(e.target.value)} className="border rounded-md px-2 text-sm bg-white">
              <option value="">Todos los grupos</option>
              {m.grupos.map((g) => (
                <option key={g.id} value={g.numero}>
                  Grupo {g.numero}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={() => setEstado("todos")}
              className={`rounded-full border px-2.5 py-0.5 text-xs ${estado === "todos" ? "bg-slate-900 text-white border-slate-900" : "bg-white"}`}
            >
              Todos ({numero(m.productos.length)})
            </button>
            {/* El filtro elegido se queda aunque llegue a 0 (ej. «Por decidir» después de decidir el último). */}
            {ESTADOS_PRODUCTO.filter((e) => m.totales.estados[e] || e === estado).map((e) => (
              <button
                key={e}
                onClick={() => setEstado(e)}
                className={`rounded-full border px-2.5 py-0.5 text-xs ${estado === e ? "bg-slate-900 text-white border-slate-900" : "bg-white"}`}
              >
                {ETIQUETA_PRODUCTO[e]} ({numero(m.totales.estados[e] || 0)})
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-gray-600">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Producto</th>
                <th className="px-3 py-2 text-right font-medium">Conteo</th>
                <th className="px-3 py-2 text-right font-medium">Reconteo</th>
                <th className="px-3 py-2 text-right font-medium">Odoo</th>
                <th className="px-3 py-2 text-right font-medium">Queda</th>
                <th className="px-3 py-2 text-left font-medium">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filas.slice(0, cuantas).map((p) => (
                <tr key={p.clave} className="hover:bg-slate-50 cursor-pointer" onClick={() => onAbrir(p)}>
                  <td className="px-3 py-2 max-w-[420px]">
                    <p className="truncate">
                      {p.codigo && <span className="font-mono text-xs text-gray-500 mr-1.5">{p.codigo}</span>}
                      {p.nombre ?? p.descripcion ?? "Producto sin código"}
                    </p>
                    <p className="text-xs text-gray-500 truncate">
                      {p.marca ?? "Sin marca"}
                      {p.conteo_grupo !== null && ` · Grupo ${p.conteo_grupo}`}
                      {p.encontrada && " · encontrado fuera de lista"}
                      {p.danadas > 0 && <span className="text-red-700"> · {numero(p.danadas)} dañadas</span>}
                    </p>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {p.conteo !== null ? numero(p.conteo) : p.conteo_estado ? <EstadoTareaBadge estado={p.conteo_estado} /> : "—"}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {p.reconteo !== null ? (
                      <>
                        {numero(p.reconteo)}
                        <span className="block text-[11px] text-gray-500">Grupo {p.reconteo_grupo}</span>
                      </>
                    ) : p.reconteo_estado ? (
                      <>
                        <EstadoTareaBadge estado={p.reconteo_estado} />
                        <span className="block text-[11px] text-gray-500">Grupo {p.reconteo_grupo}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-gray-600">{p.odoo !== null ? numero(p.odoo) : "·"}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold">
                    {p.resultado !== null ? numero(p.resultado) : "—"}
                    {p.diferencia ? (
                      <span className={`block text-[11px] font-normal ${p.diferencia > 0 ? "text-emerald-700" : "text-red-700"}`}>
                        {p.diferencia > 0 ? "+" : ""}
                        {numero(p.diferencia)}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <EstadoProductoBadge estado={p.estado} />
                      {activo && p.estado === "decidir" && (
                        <Button
                          size="sm"
                          className="h-6 px-2 text-xs"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPedir({ tipo: "decidir", fila: p });
                          }}
                        >
                          Decidir
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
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
          «Odoo» sale cuando el grupo terminó de contar el producto: mientras se cuenta no se muestra, para no influir. «Queda» es la
          cantidad que vale para el inventario.
        </p>
      </CardContent>
    </Card>
  );
}

// ─── Detalle de un producto ──────────────────────────────────────────────

type TareaDetalle = {
  id: number;
  tipo: "conteo" | "reconteo";
  estado: EstadoTarea;
  product_id: number | null;
  descripcion: string | null;
  codigo: string | null;
  nombre: string | null;
  marca: string | null;
  categoria: string | null;
  nota_unidad: string | null;
  bloque: string;
  encontrada: boolean;
  reaperturas: number;
  grupo: number;
  persona: string | null;
  tomada_at: string | null;
  lista_at: string | null;
};

function DetalleProducto({
  jornadaId,
  fila,
  version,
  activo,
  enConteo,
  grupos,
  onPedir,
  onCerrar,
}: {
  jornadaId: number;
  fila: Fila;
  version: number;
  activo: boolean;
  enConteo: boolean;
  grupos: GrupoMonitor[];
  onPedir: (p: Pedido) => void;
  onCerrar: () => void;
}) {
  const [tareas, setTareas] = useState<Array<{ tarea: TareaDetalle; entradas: EntradaVista[] }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ids = [fila.conteo_tarea_id, fila.reconteo_tarea_id].filter((x): x is number => !!x);
  const clave = ids.join(",");

  useEffect(() => {
    let vivo = true;
    void Promise.all(
      clave
        .split(",")
        .filter(Boolean)
        .map((id) => pedir<{ tarea: TareaDetalle; entradas: EntradaVista[] }>(`/api/inventario-fisico/monitor?jornada=${jornadaId}&tarea=${id}`)),
    )
      .then((r) => vivo && (setTareas(r), setError(null)))
      .catch((e) => vivo && setError(e?.message || "No se pudo leer"));
    return () => {
      vivo = false;
    };
  }, [jornadaId, clave, version]);

  const primera = tareas?.[0]?.tarea;
  return (
    <Dialog open onOpenChange={(v) => !v && onCerrar()}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-6">{etiquetaFila(fila)}</DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <EstadoProductoBadge estado={fila.estado} />
              <span>{fila.marca ?? "Sin marca"}</span>
              {primera?.categoria && <span className="text-gray-500">· {primera.categoria}</span>}
              {fila.encontrada && <span className="text-amber-700">· encontrado fuera de lista</span>}
            </div>
          </DialogDescription>
        </DialogHeader>

        {primera?.nota_unidad && (
          <p className="rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-900">Cómo se cuenta: {primera.nota_unidad}</p>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
          {[
            ["Conteo", fila.conteo],
            ["Reconteo", fila.reconteo],
            ["Odoo", fila.odoo],
            ["Queda", fila.resultado],
          ].map(([t, v]) => (
            <div key={t as string} className="rounded-lg border p-2">
              <p className="text-xs text-gray-500">{t}</p>
              <p className="text-lg font-semibold tabular-nums">{v === null ? "—" : numero(v as number)}</p>
            </div>
          ))}
        </div>
        {fila.odoo === null && (
          <p className="text-xs text-gray-500">
            {fila.product_id === null ? "No está en Odoo (sin código)." : "Lo de Odoo se ve cuando el grupo termine de contarlo."}
          </p>
        )}
        {fila.decision && (
          <p className="text-sm rounded-md border border-violet-200 bg-violet-50 px-3 py-2">
            Decidido: <b>{numero(fila.decision.cantidad)}</b> · {fila.decision.motivo} ({fila.decision.por ?? "?"},{" "}
            {fechaHora(fila.decision.at)})
          </p>
        )}
        {activo && (fila.estado === "decidir" || fila.estado === "decidido") && (
          <Button onClick={() => onPedir({ tipo: "decidir", fila })} className="w-fit">
            {fila.estado === "decidido" ? "Cambiar la decisión" : "Decidir cuánto queda"}
          </Button>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}
        {!tareas && !error && <Cargando />}
        {tareas?.map(({ tarea, entradas }) => (
          <div key={tarea.id} className="space-y-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold">
                {tarea.tipo === "reconteo" ? "Reconteo" : "Conteo"} · Grupo {tarea.grupo}
              </p>
              <EstadoTareaBadge estado={tarea.estado} />
              <span className="text-xs text-gray-500">
                {tarea.persona ? `${tarea.estado === "lista" ? "Lo terminó" : "Lo tiene"} ${tarea.persona}` : ""}
                {tarea.lista_at ? ` · ${fechaHora(tarea.lista_at)}` : tarea.tomada_at ? ` · desde ${fechaHora(tarea.tomada_at)}` : ""}
                {tarea.reaperturas ? ` · reabierto ${tarea.reaperturas} vez${tarea.reaperturas === 1 ? "" : "es"}` : ""}
              </span>
              <div className="ml-auto flex gap-1">
                {enConteo && tarea.estado === "tomada" && (
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onPedir({ tipo: "liberar", tarea_id: tarea.id, producto: etiquetaFila(fila) })}>
                    Soltar
                  </Button>
                )}
                {activo && tarea.estado === "lista" && (
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onPedir({ tipo: "reabrir", tarea_id: tarea.id, producto: etiquetaFila(fila) })}>
                    Reabrir
                  </Button>
                )}
                {enConteo && tarea.estado === "pendiente" && grupos.length > 1 && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() =>
                      onPedir({
                        tipo: "mover",
                        tareas: [tarea.id],
                        desde: grupos.find((g) => g.numero === tarea.grupo)?.id ?? null,
                        texto: etiquetaFila(fila),
                      })
                    }
                  >
                    Pasar a otro grupo
                  </Button>
                )}
              </div>
            </div>
            {entradas.length ? (
              <ul className="divide-y text-sm">
                {entradas.map((e) => (
                  <li key={e.uuid} className={`py-2 ${e.anulada ? "opacity-60" : ""}`}>
                    <div className="flex flex-wrap items-baseline gap-x-3">
                      <span className={`font-semibold tabular-nums ${e.anulada ? "line-through" : ""}`}>{numero(e.cantidad)}</span>
                      {e.cajas !== null && e.por_caja !== null && (
                        <span className="text-xs text-gray-600">
                          {numero(e.cajas)} cajas × {numero(e.por_caja)}
                          {e.sueltas ? ` + ${numero(e.sueltas)} sueltas` : ""}
                        </span>
                      )}
                      {e.danado && <span className="text-xs font-medium text-red-700">dañado</span>}
                      <span className="text-xs text-gray-500">
                        {e.persona ?? e.cargada_por ?? "?"} · {fechaHora(e.contado_at ?? e.recibido_at)}
                      </span>
                      {activo && !e.anulada && (
                        <button
                          className="ml-auto text-xs text-red-600 hover:underline"
                          onClick={() => onPedir({ tipo: "anular", entrada_uuid: e.uuid, texto: `${numero(e.cantidad)} de ${etiquetaFila(fila)}` })}
                        >
                          Anular
                        </button>
                      )}
                    </div>
                    {e.nota && <p className="text-xs text-gray-700">{e.nota}</p>}
                    {e.anulada && (
                      <p className="text-xs text-red-700">
                        Anulada por {e.anulada_por ?? "?"} ({fechaHora(e.anulada_at)}): {e.motivo_anulacion}
                      </p>
                    )}
                    {e.fotos.length > 0 && (
                      <div className="mt-1 flex gap-1.5">
                        {e.fotos.map((f) => (
                          <a key={f} href={`/api/inventario-fisico/foto?jornada=${jornadaId}&id=${f}`} target="_blank" rel="noreferrer">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={`/api/inventario-fisico/foto?jornada=${jornadaId}&id=${f}`}
                              alt="Foto del daño"
                              className="h-16 w-16 rounded border object-cover"
                            />
                          </a>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-gray-500">{tarea.estado === "lista" ? "Terminado en 0: no había ninguno." : "Todavía no anotan nada."}</p>
            )}
          </div>
        ))}
      </DialogContent>
    </Dialog>
  );
}

// ─── Diálogos de las acciones ────────────────────────────────────────────

function Dialogos({
  jornadaId,
  pedido,
  grupos,
  onCerrar,
  onHecho,
}: {
  jornadaId: number;
  pedido: Pedido | null;
  grupos: GrupoMonitor[];
  onCerrar: () => void;
  onHecho: () => Promise<void> | void;
}) {
  const [grupo, setGrupo] = useState("");
  const [cantidad, setCantidad] = useState("");
  useEffect(() => {
    setGrupo("");
    setCantidad("");
  }, [pedido]);

  const hecho = async (cuerpo: Record<string, unknown>) => {
    await accion(jornadaId, cuerpo);
    await onHecho();
  };

  const p = pedido;
  return (
    <>
      <DialogoMotivo
        abierto={p?.tipo === "liberar"}
        titulo="¿Soltar este producto?"
        descripcion={
          p?.tipo === "liberar" ? (
            <p>
              <b>{p.producto}</b> vuelve a la lista de su grupo para que otro lo tome. Lo que ya anotaron se queda.
            </p>
          ) : undefined
        }
        accion="Soltar"
        onCerrar={onCerrar}
        onConfirmar={(motivo) => hecho({ accion: "liberar", tarea_id: (p as any).tarea_id, motivo })}
      />
      <DialogoMotivo
        abierto={p?.tipo === "reabrir"}
        titulo="¿Reabrir este producto?"
        descripcion={
          p?.tipo === "reabrir" ? (
            <p>
              <b>{p.producto}</b> vuelve a «sin terminar» en su grupo para que lo revisen y lo vuelvan a dar por listo. Si tenía un
              reconteo, se cancela y se decide otra vez al terminar.
            </p>
          ) : undefined
        }
        accion="Reabrir"
        onCerrar={onCerrar}
        onConfirmar={(motivo) => hecho({ accion: "reabrir", tarea_id: (p as any).tarea_id, motivo })}
      />
      <DialogoMotivo
        abierto={p?.tipo === "anular"}
        titulo="¿Anular esta anotación?"
        descripcion={p?.tipo === "anular" ? <p>{p.texto}. Deja de sumar; queda en el historial.</p> : undefined}
        accion="Anular"
        peligro
        onCerrar={onCerrar}
        onConfirmar={(motivo) => hecho({ accion: "anular", entrada_uuid: (p as any).entrada_uuid, motivo })}
      />
      <DialogoMotivo
        abierto={p?.tipo === "mover"}
        titulo="Pasar a otro grupo"
        descripcion={p?.tipo === "mover" ? <p>{p.texto}. Solo se pasan los que nadie empezó.</p> : undefined}
        accion="Pasar"
        sinMotivo
        onCerrar={onCerrar}
        onConfirmar={async () => {
          if (!grupo) throw new Error("Elige el grupo");
          await hecho({ accion: "mover", tareas: (p as any).tareas, grupo_id: Number(grupo) });
        }}
      >
        <select value={grupo} onChange={(e) => setGrupo(e.target.value)} className="w-full border rounded-md px-2 py-2 text-sm bg-white">
          <option value="">Elige el grupo…</option>
          {grupos
            .filter((g) => p?.tipo !== "mover" || g.id !== p.desde)
            .map((g) => (
              <option key={g.id} value={g.id}>
                Grupo {g.numero} · le quedan {g.conteo.pendientes + g.reconteo.pendientes} sin empezar
              </option>
            ))}
        </select>
      </DialogoMotivo>
      <DialogoMotivo
        abierto={p?.tipo === "decidir"}
        titulo="¿Cuánto queda?"
        descripcion={
          p?.tipo === "decidir" ? (
            <p>
              <b>{etiquetaFila(p.fila)}</b>: el conteo, el reconteo y Odoo dan números distintos. Escribe la cantidad que vale para el
              inventario (se puede volver a contar en el galpón antes de decidir).
            </p>
          ) : undefined
        }
        accion="Guardar"
        onCerrar={onCerrar}
        onConfirmar={async (motivo) => {
          const f = (p as any).fila as Fila;
          if (!f.product_id) throw new Error("Este producto no tiene código");
          await hecho({ accion: "decidir", product_id: f.product_id, cantidad, motivo });
        }}
      >
        {p?.tipo === "decidir" && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["Conteo", p.fila.conteo, p.fila.conteo_grupo],
                  ["Reconteo", p.fila.reconteo, p.fila.reconteo_grupo],
                  ["Odoo", p.fila.odoo, null],
                ] as Array<[string, number | null, number | null]>
              )
                .filter(([, v]) => v !== null)
                .map(([t, v, g]) => (
                  <Button key={t} type="button" variant="outline" size="sm" onClick={() => setCantidad(String(v))}>
                    {t}
                    {g ? ` (Grupo ${g})` : ""}: {numero(v as number)}
                  </Button>
                ))}
            </div>
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              value={cantidad}
              onChange={(e) => setCantidad(e.target.value)}
              placeholder="Cantidad que queda"
            />
          </div>
        )}
      </DialogoMotivo>
    </>
  );
}

// ─── Actividad ───────────────────────────────────────────────────────────

function VistaActividad({ m }: { m: DatosMonitor }) {
  if (!m.actividad.length) return <p className="text-sm text-gray-500 py-6 text-center">Todavía no anotan nada.</p>;
  return (
    <Card>
      <CardContent className="p-0">
        <ul className="divide-y text-sm">
          {m.actividad.map((a) => (
            <li key={a.uuid} className={`flex flex-wrap items-baseline gap-x-3 px-4 py-2 ${a.anulada ? "opacity-60" : ""}`}>
              <span className="w-16 shrink-0 text-xs text-gray-500 tabular-nums">{fechaHora(a.at, false)}</span>
              <span className={`w-16 shrink-0 text-right font-semibold tabular-nums ${a.anulada ? "line-through" : ""}`}>{numero(a.cantidad)}</span>
              <span className="min-w-0 flex-1 truncate">
                {a.producto}
                {a.danado && <span className="ml-1 text-xs text-red-700">dañado</span>}
                {a.tipo === "reconteo" && <span className="ml-1 text-xs text-amber-700">reconteo</span>}
              </span>
              <span className="text-xs text-gray-500">
                {a.persona ?? a.cargada_por ?? "?"}
                {a.grupo !== null && ` · Grupo ${a.grupo}`}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

// ─── Movimientos de Odoo después del corte ───────────────────────────────

function MovimientosOdoo({ jornadaId, corteAt }: { jornadaId: number; corteAt: string }) {
  const [movs, setMovs] = useState<MovimientoOdoo[] | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const leer = async (refrescar: boolean) => {
    setCargando(true);
    setError(null);
    try {
      const r = await pedir<{ movimientos: MovimientoOdoo[] }>(
        `/api/inventario-fisico/monitor?jornada=${jornadaId}&movimientos=1${refrescar ? "&refrescar=1" : ""}`,
      );
      setMovs(r.movimientos);
    } catch (e: any) {
      setError(e?.message || "No se pudo leer Odoo");
    } finally {
      setCargando(false);
    }
  };

  return (
    <Card>
      <CardContent className="p-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="font-semibold">Movimientos del almacén en Odoo después del corte</p>
          <Button size="sm" variant="outline" onClick={() => leer(movs !== null)} disabled={cargando}>
            {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            <span className="ml-1">{movs ? "Actualizar" : "Revisar"}</span>
          </Button>
        </div>
        <p className="text-xs text-gray-500">
          Corte: {fechaHora(corteAt)} · Con el almacén parado no debería haber ninguno; si hay, cambian lo que dice Odoo contra lo
          contado.
        </p>
        {error && <p className="text-sm text-red-600">{error}</p>}
        {movs && !movs.length && <p className="text-sm text-emerald-700">Ninguno. Bien.</p>}
        {movs && movs.length > 0 && (
          <ul className="divide-y text-sm max-h-72 overflow-y-auto">
            {movs.map((mv) => (
              <li key={mv.id} className="py-1.5">
                <span className={`font-semibold tabular-nums mr-2 ${mv.entra ? "text-emerald-700" : "text-red-700"}`}>
                  {mv.entra ? "+" : "−"}
                  {numero(mv.cantidad)}
                </span>
                {mv.producto ?? `Producto ${mv.product_id}`}
                <span className="block text-xs text-gray-500">
                  {mv.referencia} · {mv.desde} → {mv.hacia}
                  {mv.lote ? ` · lote ${mv.lote}` : ""} · {fechaHora(mv.fecha)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Historial ───────────────────────────────────────────────────────────

const EVENTOS: Record<string, string> = {
  jornada_creada: "Creó la jornada",
  jornada_editada: "Editó la jornada",
  registro_abierto: "Abrió el registro (QR)",
  registro_cerrado: "Cerró el registro",
  registro_nueva_llave: "Cambió el QR",
  registro_configurado: "Cambió personas esperadas o grupos",
  persona_entro: "Alguien escaneó el QR",
  persona_nombre: "Puso su nombre",
  persona_renombrada: "Corrigió un nombre",
  persona_rol: "Cambió el papel de una persona",
  persona_sacada: "Sacó a una persona",
  persona_devuelta: "Devolvió a una persona",
  persona_sin_senal: "Se quedó sin señal",
  persona_volvio_senal: "Volvió la señal",
  persona_reingreso_qr: "Dio el código para volver a entrar",
  persona_reingreso: "Volvió a entrar con otro navegador",
  persona_movida: "Cambió a una persona de grupo",
  grupos_armados: "Armó los grupos",
  grupos_deshechos: "Deshizo los grupos",
  unidad_guardada: "Anotó cómo se cuenta un producto",
  unidad_borrada: "Borró una nota de cómo se cuenta",
  corte_pedido: "Pidió el corte",
  corte_reintentado: "Reintentó el corte",
  corte_movimientos: "Hubo movimientos en el almacén mientras se tomaba la foto",
  corte_fallido: "Falló el corte",
  corte_hecho: "Corte hecho: foto de Odoo y reparto por marca",
  congelamiento_prendido: "Congeló el almacén",
  congelamiento_apagado: "Descongeló el almacén",
  tarea_tomada: "Tomó un producto",
  tarea_soltada: "Soltó un producto",
  tarea_lista: "Terminó un producto",
  tarea_reabierta: "Reabrió un producto",
  tarea_liberada: "Soltó el producto de alguien",
  tareas_soltadas: "Se soltó lo que tenía una persona",
  tareas_movidas: "Pasó productos a otro grupo",
  reconteo_creado: "Mandó a recontar",
  reconteo_anulado: "Canceló un reconteo",
  producto_encontrado: "Encontró un producto fuera de lista",
  producto_decidido: "Decidió cuánto queda",
  entrada_anulada_supervisor: "Anuló una anotación",
  jornada_terminar_conteo: "Terminó el conteo",
  jornada_reabrir_conteo: "Reabrió el conteo",
  jornada_cerrar: "Cerró la práctica",
  jornada_cancelar: "Canceló la jornada",
};

export function Historial({ jornadaId }: { jornadaId: number }) {
  const [eventos, setEventos] = useState<EventoInventario[] | null>(null);
  const [m, setM] = useState<DatosMonitor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [soloQuienDirige, setSoloQuienDirige] = useState(false);
  const [soloSenal, setSoloSenal] = useState(false);

  const leer = useCallback(async () => {
    try {
      const [r, mon] = await Promise.all([
        pedir<{ eventos: EventoInventario[] }>(`/api/inventario-fisico/monitor?jornada=${jornadaId}&eventos=1`),
        pedir<DatosMonitor>(`/api/inventario-fisico/monitor?jornada=${jornadaId}`).catch(() => null),
      ]);
      setEventos(r.eventos);
      if (mon) setM(mon);
      setError(null);
    } catch (e: any) {
      setError(e?.message || "No se pudo");
    }
  }, [jornadaId]);

  useEffect(() => {
    void leer();
  }, [leer]);
  useInventarioEnVivo((_a, todos) => {
    if (todos.some((a) => a?.jornada_id === jornadaId && a.tipo !== "chat")) void leer();
  }, 3000);

  const nombres = useMemo(() => {
    const tarea = new Map<number, string>();
    const producto = new Map<number, string>();
    for (const p of m?.productos ?? []) {
      const n = etiquetaFila(p);
      if (p.conteo_tarea_id) tarea.set(p.conteo_tarea_id, n);
      if (p.reconteo_tarea_id) tarea.set(p.reconteo_tarea_id, n);
      if (p.product_id) producto.set(p.product_id, n);
    }
    const persona = new Map((m?.registro.personas ?? []).map((p) => [p.id, p.nombre ?? "sin nombre"]));
    const grupo = new Map((m?.registro.grupos ?? []).map((g) => [g.id, g.numero]));
    return { tarea, producto, persona, grupo };
  }, [m]);

  const detalle = (ev: EventoInventario): string => {
    const d: any = ev.detalle || {};
    const p: string[] = [];
    const prod = d.tarea_id ? nombres.tarea.get(Number(d.tarea_id)) : d.product_id ? nombres.producto.get(Number(d.product_id)) : null;
    if (prod) p.push(prod);
    else if (d.descripcion) p.push(String(d.descripcion));
    if (typeof d.nombre === "string" && ev.tipo.startsWith("persona_")) p.push(d.nombre);
    if (ev.tipo === "persona_rol" && d.rol) p.push(`ahora ${d.rol}`);
    if (ev.tipo === "persona_sin_senal" && d.desde) p.push(`última señal ${fechaHora(String(d.desde))}`);
    if (ev.tipo === "persona_volvio_senal" && typeof d.segundos === "number") {
      p.push(`estuvo ${textoDuracion(d.segundos)} sin señal${d.desde ? ` (desde ${fechaHora(String(d.desde))})` : ""}`);
    }
    if (ev.tipo === "persona_renombrada") p.push(`${d.antes ?? "sin nombre"} → ${d.despues}`);
    if (ev.tipo === "persona_movida") p.push(d.hacia ? `al Grupo ${d.grupo ?? nombres.grupo.get(Number(d.hacia)) ?? "?"}` : "sin grupo");
    if (ev.tipo === "jornada_creada" || ev.tipo === "jornada_editada") {
      if (typeof d.nombre === "string") p.push(d.nombre);
      if (typeof d.es_prueba === "boolean") p.push(d.es_prueba ? "práctica" : "real");
    }
    if (ev.tipo === "registro_configurado") {
      if (d.esperadas !== undefined) p.push(`esperadas: ${d.esperadas ?? "—"}`);
      if (d.num_grupos !== undefined) p.push(`grupos: ${d.num_grupos ?? "—"}`);
    }
    if (ev.tipo === "grupos_armados") {
      p.push(`${d.grupos} grupos · ${d.almacenistas} almacenistas · ${d.contadores} contadores${d.modo === "a_mano" ? " · elegidos a mano" : ""}`);
    }
    if (d.desde && d.hacia && ev.tipo.startsWith("jornada_")) {
      p.push(`${ETIQUETA_ESTADO[d.desde as EstadoJornada] ?? d.desde} → ${ETIQUETA_ESTADO[d.hacia as EstadoJornada] ?? d.hacia}`);
    }
    if (ev.tipo === "corte_hecho") {
      p.push(`${numero(Number(d.productos_con_existencia || 0))} productos con existencia · ${numero(Number(d.unidades || 0))} unidades`);
      if (Array.isArray(d.reparto)) p.push(d.reparto.map((r: any) => `G${r.grupo}: ${r.productos}`).join(", "));
    }
    if (ev.tipo === "corte_movimientos") p.push(`intento ${d.intento}: ${(d.movimientos || []).length} movimientos, se vuelve a leer`);
    if (Array.isArray(d.avisos_confirmados) && d.avisos_confirmados.length) p.push(`avisos confirmados: ${d.avisos_confirmados.join(" · ")}`);
    if (ev.tipo === "tarea_lista") p.push(`total ${numero(Number(d.total || 0))}${d.tipo === "reconteo" ? " (reconteo)" : ""}`);
    if (ev.tipo === "reconteo_creado" && d.grupo_id) p.push(`al Grupo ${nombres.grupo.get(Number(d.grupo_id)) ?? "?"}`);
    if (ev.tipo === "tareas_movidas") p.push(`${(d.tareas || []).length} al Grupo ${d.grupo}`);
    if (ev.tipo === "tareas_soltadas") p.push(`${(d.tareas || []).length} de ${nombres.persona.get(Number(d.persona_id)) ?? "?"}`);
    if (ev.tipo === "tarea_liberada" && d.tenia) p.push(`lo tenía ${nombres.persona.get(Number(d.tenia)) ?? "?"}`);
    if (ev.tipo === "producto_decidido") {
      p.push(`queda ${numero(Number(d.cantidad))} (conteo ${d.conteo ?? "—"}, reconteo ${d.reconteo ?? "—"}, Odoo ${d.odoo ?? "—"})`);
    }
    if (ev.tipo === "unidad_guardada" && d.nota) p.push(`«${d.nota}»`);
    if (d.motivo) p.push(`Motivo: ${d.motivo}`);
    if (d.error) p.push(`Error: ${d.error}`);
    return p.join(" · ");
  };

  if (!eventos) return error ? <p className="text-sm text-red-600">{error}</p> : <Cargando />;
  const DE_TELEFONO = new Set([
    "persona_entro",
    "persona_nombre",
    "tarea_tomada",
    "tarea_soltada",
    "tarea_lista",
    "producto_encontrado",
    "persona_sin_senal",
    "persona_volvio_senal",
    "persona_reingreso",
  ]);
  const SENAL = new Set(["persona_sin_senal", "persona_volvio_senal", "persona_reingreso_qr", "persona_reingreso"]);
  const lista = soloSenal
    ? eventos.filter((e) => SENAL.has(e.tipo))
    : soloQuienDirige
      ? eventos.filter((e) => !DE_TELEFONO.has(e.tipo) && !(e.tipo === "tarea_reabierta" && e.persona_id))
      : eventos;
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={soloQuienDirige}
          onChange={(e) => (setSoloQuienDirige(e.target.checked), e.target.checked && setSoloSenal(false))}
          className="h-4 w-4"
        />
        Solo lo que hizo quien dirige (sin lo de los teléfonos)
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={soloSenal}
          onChange={(e) => (setSoloSenal(e.target.checked), e.target.checked && setSoloQuienDirige(false))}
          className="h-4 w-4"
        />
        Solo la señal de los teléfonos (quién se quedó sin señal y cuánto)
      </label>
      <Card>
        <CardContent className="p-0">
          <ul className="divide-y text-sm">
            {lista.map((ev) => (
              <li key={ev.id} className="px-4 py-2 flex gap-3">
                <span className="text-xs text-gray-500 w-28 shrink-0 tabular-nums">{fechaHora(ev.at)}</span>
                <div className="min-w-0">
                  <p className="font-medium">{EVENTOS[ev.tipo] ?? ev.tipo}</p>
                  {detalle(ev) && <p className="text-xs text-gray-600 break-words">{detalle(ev)}</p>}
                  {(ev.por || ev.persona_id) && (
                    <p className="text-[11px] text-gray-400">{ev.por ?? nombres.persona.get(Number(ev.persona_id)) ?? ""}</p>
                  )}
                </div>
              </li>
            ))}
            {!lista.length && (
              <li className="px-4 py-6 text-center text-gray-500">
                <PackageSearch className="mx-auto mb-1 h-5 w-5" />
                Sin eventos.
              </li>
            )}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Ban, ChevronDown, ChevronRight, Loader2, Pencil, RefreshCw, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Aviso, EstadoCarga, Pestanas } from "@/components/administracion/comunes";
import { TablaReporte, type Columna } from "@/components/inteligencia-negocio/reportes/comunes";
import { Avance, BarraColores, InsigniaColor, Luz, fecha, num, pedir, usd } from "@/components/rotacion-inventario/comunes";
import FichaDialog from "@/components/rotacion-inventario/FichaDialog";
import CargarPromocion from "@/components/rotacion-inventario/CargarPromocion";
import { COLOR, COLORES, HORIZONTE_DIAS, LIMITE_AMARILLO, LIMITE_VERDE, MESES_PLAN, cuotaRojo, nombreSede, type Celda, type Color } from "@/lib/rotacion-inventario/tipos";
import {
  COLORES_PROMO,
  COLOR_PROMO,
  DIAS_ANTES,
  DIAS_GRACIA,
  ESTADOS_PROMO,
  resumirPromo,
  type ColorPromo,
  type LineaPromo,
  type Promocion,
  type RespuestaPromociones,
} from "@/lib/rotacion-inventario/promocionesTipos";

/**
 * Segundo módulo de la Rotación de inventario: los productos en promoción
 * (lib/rotacion-inventario/promociones.ts). Cada promoción se carga desde un
 * Excel o PDF con el SKU y se mide con dos semáforos: el de la promo (¿se
 * agota antes de que termine?) y el del inventario (días sin venta y plan de
 * 90 días, el mismo del primer módulo).
 */

type Pestana = "rotacion" | "promociones" | "reglas";
type Fila = LineaPromo & { sede: string; colorPromoTexto: string; colorTexto: string; estadoTexto: string };

const ORDEN_PROMO: Record<ColorPromo, number> = { rojo: 0, amarillo: 1, verde: 2, por_iniciar: 3 };

export function LuzPromo({ color, tam = 10 }: { color: ColorPromo; tam?: number }) {
  return <span className="inline-block rounded-full shrink-0" style={{ width: tam, height: tam, background: COLOR_PROMO[color].hex }} aria-hidden />;
}

function InsigniaPromo({ color }: { color: ColorPromo }) {
  const c = COLOR_PROMO[color];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${c.fondo} ${c.texto}`}>
      <LuzPromo color={color} tam={8} />
      {c.label}
    </span>
  );
}

function InsigniaEstadoPromo({ estado }: { estado: Promocion["estado"] }) {
  const e = ESTADOS_PROMO[estado];
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${e.color}`}>{e.label}</span>;
}

export default function ModuloPromociones() {
  const [sede, setSede] = useState("");
  const [datos, setDatos] = useState<RespuestaPromociones | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<{ mensaje: string; odooCaido: boolean } | null>(null);
  const [pestana, setPestana] = useState<Pestana>("rotacion");
  const [ver, setVer] = useState<string>("vigentes");
  const [colores, setColores] = useState<ColorPromo[]>([]);
  const [detalle, setDetalle] = useState<{ companyId: number; productoId: number } | null>(null);
  const [cargar, setCargar] = useState(false);
  const [editar, setEditar] = useState<Promocion | null>(null);

  const leer = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      const qs = sede ? `?sede=${sede}` : "";
      const j = await pedir<RespuestaPromociones>(`/api/rotacion-inventario/promociones${qs}`);
      setDatos(j);
      if (!sede) setSede(j.sedes.length > 1 ? "todas" : String(j.sedes[0]));
    } catch (e: any) {
      setError({ mensaje: e.message, odooCaido: !!e.odooCaido });
    } finally {
      setCargando(false);
    }
  }, [sede]);

  useEffect(() => {
    leer();
  }, [leer]);

  const multiSede = (datos?.sedes.length ?? 1) > 1;
  const promociones = datos?.promociones ?? [];
  const activas = promociones.filter((p) => p.estado !== "anulada");

  const filas: Fila[] = useMemo(
    () =>
      (datos?.lineas ?? [])
        .map((l) => ({
          ...l,
          sede: nombreSede(l.companyId),
          colorPromoTexto: COLOR_PROMO[l.colorPromo].label,
          colorTexto: l.color ? COLOR[l.color].label : "Sin stock",
          estadoTexto: ESTADOS_PROMO[l.estado].label,
        }))
        .sort((a, b) => ORDEN_PROMO[a.colorPromo] - ORDEN_PROMO[b.colorPromo] || b.valorCosto - a.valorCosto),
    [datos],
  );

  // Qué promociones se miran: las vigentes (si no hay, todas las no anuladas), las terminadas o una sola.
  const delAlcance = useMemo(() => {
    if (ver.startsWith("p:")) return filas.filter((f) => f.promocionId === Number(ver.slice(2)));
    if (ver === "terminadas") return filas.filter((f) => f.estado === "terminada");
    if (ver === "por_iniciar") return filas.filter((f) => f.estado === "programada");
    return filas.filter((f) => f.estado === "vigente");
  }, [filas, ver]);
  const visibles = useMemo(() => delAlcance.filter((f) => !colores.length || colores.includes(f.colorPromo)), [delAlcance, colores]);

  const porColorPromo = useMemo(() => resumirPromo(delAlcance), [delAlcance]);
  const totalValor = COLORES_PROMO.reduce((a, c) => a + porColorPromo[c].valor, 0);
  const venta = useMemo(() => {
    const enCurso = delAlcance.filter((f) => f.estado !== "programada");
    const vendidas = enCurso.reduce((a, f) => a + f.vendidasPromo, 0);
    const ritmo = enCurso.reduce((a, f) => a + f.ritmoPromo, 0);
    const antes = enCurso.reduce((a, f) => a + f.ritmoAntes, 0);
    return { vendidas, ritmo, antes, variacion: antes > 0 ? ((ritmo / antes - 1) * 100) : null };
  }, [delAlcance]);
  // Semáforo del inventario de esos productos (sin repetir el mismo producto de dos promociones).
  const inventario = useMemo(() => {
    const vistos = new Set<string>();
    const porColor = Object.fromEntries(COLORES.map((c) => [c, { referencias: 0, unidades: 0, valor: 0 }])) as Record<Color, Celda>;
    for (const f of delAlcance) {
      const k = `${f.companyId}:${f.productoId}`;
      if (!f.color || vistos.has(k)) continue;
      vistos.add(k);
      porColor[f.color].referencias++;
      porColor[f.color].unidades += f.disponible;
      porColor[f.color].valor += f.valorCosto;
    }
    return porColor;
  }, [delAlcance]);
  const cuota = cuotaRojo(inventario.rojo);

  const alternarColor = (c: ColorPromo) => setColores((v) => (v.includes(c) ? v.filter((x) => x !== c) : [...v, c]));

  const columnas: Columna<Fila>[] = [
    { clave: "colorPromoTexto", titulo: "Semáforo promo", mostrar: (f) => <InsigniaPromo color={f.colorPromo} /> },
    {
      clave: "colorTexto",
      titulo: "Inventario",
      mostrar: (f) => (f.color ? <InsigniaColor color={f.color} /> : <span className="text-xs text-slate-400">Sin stock</span>),
    },
    { clave: "promocion", titulo: "Promoción", ancho: "min-w-[140px]" },
    ...(multiSede ? [{ clave: "sede", titulo: "Sede" } as Columna<Fila>] : []),
    { clave: "codigo", titulo: "Código" },
    {
      clave: "nombre",
      titulo: "Producto",
      ancho: "min-w-[220px]",
      mostrar: (f) =>
        f.productoId ? (
          <button
            onClick={() => setDetalle({ companyId: f.companyId, productoId: f.productoId! })}
            className="text-left text-blue-700 hover:underline font-medium"
          >
            {f.nombre}
          </button>
        ) : (
          f.nombre
        ),
    },
    { clave: "marca", titulo: "Marca" },
    { clave: "categoria", titulo: "Categoría" },
    { clave: "fin", titulo: "Hasta", tipo: "fecha" },
    { clave: "diasRestantes", titulo: "Días que quedan", tipo: "numero" },
    { clave: "disponible", titulo: "Disponibles", tipo: "numero", sumar: true },
    { clave: "costo", titulo: "Costo unit.", tipo: "dinero" },
    { clave: "valorCosto", titulo: "Valor a costo", tipo: "dinero", sumar: true },
    { clave: "precioNormal", titulo: "Precio normal", tipo: "dinero", soloExcel: true },
    { clave: "descuento", titulo: "Descuento", tipo: "porcentaje" },
    { clave: "precio", titulo: "Precio promo", tipo: "dinero" },
    { clave: "precioSinImpuesto", titulo: "Precio promo sin impuesto", tipo: "dinero", soloExcel: true },
    { clave: "margenPromo", titulo: "Margen promo", tipo: "porcentaje" },
    { clave: "vendidasPromo", titulo: "Vendidas en promo", tipo: "numero", sumar: true },
    { clave: "ritmoPromo", titulo: "Ritmo promo / día", tipo: "numero" },
    { clave: "ritmoAntes", titulo: `Ritmo ${DIAS_ANTES} d antes / día`, tipo: "numero" },
    {
      clave: "variacion",
      titulo: "Variación",
      tipo: "porcentaje",
      mostrar: (f) =>
        f.variacion === null ? (
          <span className="text-slate-300">—</span>
        ) : (
          <span className={`tabular-nums ${f.variacion > 0 ? "text-emerald-700" : f.variacion < 0 ? "text-red-700" : ""}`}>
            {f.variacion > 0 ? "+" : ""}
            {f.variacion.toFixed(0)}%
          </span>
        ),
    },
    { clave: "avanceVenta", titulo: "Vendido del total", tipo: "porcentaje", mostrar: (f) => <Avance valor={f.avanceVenta} /> },
    { clave: "diasParaAgotar", titulo: "Días para agotar", tipo: "numero" },
    { clave: "sobrante", titulo: "Sobrante al terminar", tipo: "numero", sumar: true },
    { clave: "diasSinVenta", titulo: "Días sin venta", tipo: "numero" },
    { clave: "avancePlan", titulo: `Plan ${HORIZONTE_DIAS} d`, tipo: "porcentaje", mostrar: (f) => <Avance valor={f.avancePlan} /> },
  ];

  const opcionesSede = datos?.eligeSede
    ? [
        ...(datos.sedesPermitidas.length > 1 ? [{ value: "todas", label: "Todas" }] : []),
        ...datos.sedesPermitidas.map((s) => ({ value: String(s), label: nombreSede(s) })),
      ]
    : [];

  const nVigentes = activas.filter((p) => p.estado === "vigente").length;

  return (
    <div className="space-y-5 p-3 sm:p-6 pt-0 sm:pt-0">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <p className="text-sm text-gray-500 min-w-0">
          Rotación de los productos que están en promoción: si se agotan antes de que termine la promo, cuánto subió la venta contra
          antes y el semáforo del inventario de cada uno. Las promociones se cargan desde un Excel o PDF con el SKU.
        </p>
        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {opcionesSede.length > 0 && (
            <div className="flex rounded-lg border bg-white p-0.5">
              {opcionesSede.map((o) => (
                <button
                  key={o.value}
                  onClick={() => setSede(o.value)}
                  className={`px-3 py-1.5 text-sm rounded-md ${sede === o.value ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"}`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          )}
          {!datos?.eligeSede && datos && <span className="text-sm text-slate-600">{datos.sedes.map(nombreSede).join(", ")}</span>}
          <Button variant="outline" size="sm" onClick={leer} disabled={cargando} className="h-9">
            <RefreshCw className={`h-4 w-4 mr-2 ${cargando ? "animate-spin" : ""}`} />
            Actualizar
          </Button>
          {datos?.puedeEditar && (
            <Button size="sm" onClick={() => setCargar(true)} className="h-9">
              <Upload className="h-4 w-4 mr-2" />
              Cargar promoción
            </Button>
          )}
        </div>
      </div>

      {datos?.avisos.map((a) => (
        <Aviso key={a}>{a}</Aviso>
      ))}

      <Pestanas<Pestana>
        valor={pestana}
        onChange={setPestana}
        opciones={[
          { value: "rotacion", label: "Rotación en promoción" },
          { value: "promociones", label: "Promociones cargadas", contador: datos ? activas.length : undefined },
          { value: "reglas", label: "Cómo se calcula" },
        ]}
      />

      {pestana !== "reglas" && <EstadoCarga cargando={cargando && !datos} error={error} />}

      {pestana === "rotacion" && datos && !activas.length && (
        <Aviso tono="azul">
          No hay promociones cargadas {datos.sedes.length > 1 ? "en estas sedes" : "en la sede"}.
          {datos.puedeEditar ? " Usa «Cargar promoción» con el Excel o PDF de la promo." : " Las carga Compras."}
        </Aviso>
      )}

      {pestana === "rotacion" && datos && activas.length > 0 && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-slate-500">Ver:</span>
            <select value={ver} onChange={(e) => setVer(e.target.value)} className="h-9 rounded-md border bg-white px-2 text-sm max-w-full">
              <option value="vigentes">Promociones vigentes ({nVigentes})</option>
              <option value="por_iniciar">Por iniciar ({activas.filter((p) => p.estado === "programada").length})</option>
              <option value="terminadas">Terminadas ({activas.filter((p) => p.estado === "terminada").length})</option>
              {activas.map((p) => (
                <option key={p.id} value={`p:${p.id}`}>
                  {p.nombre}
                  {multiSede ? ` · ${nombreSede(p.companyId)}` : ""} ({ESTADOS_PROMO[p.estado].label.toLowerCase()})
                </option>
              ))}
            </select>
          </div>

          {!delAlcance.length && <Aviso tono="azul">No hay productos en esta selección.</Aviso>}

          {delAlcance.length > 0 && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {COLORES_PROMO.filter((c) => c !== "por_iniciar" || porColorPromo.por_iniciar.referencias > 0).map((c) => {
                  const celda = porColorPromo[c];
                  return (
                    <button
                      key={c}
                      onClick={() => setColores([c])}
                      className={`text-left rounded-xl border p-4 transition hover:shadow-sm ${COLOR_PROMO[c].fondo} ${colores.length === 1 && colores[0] === c ? "ring-2 ring-slate-400" : ""}`}
                    >
                      <p className={`text-xs font-medium flex items-center gap-2 ${COLOR_PROMO[c].texto}`}>
                        <LuzPromo color={c} /> {COLOR_PROMO[c].label}
                      </p>
                      <p className="text-2xl font-bold text-gray-800 mt-1">{num(celda.referencias)} productos</p>
                      <p className="text-[11px] text-gray-500 mt-1">
                        {usd(celda.valor)} a costo · {num(celda.unidades)} unidades disponibles
                        {totalValor > 0 ? ` · ${((celda.valor / totalValor) * 100).toFixed(1)}% del valor` : ""}
                      </p>
                      <p className="text-[10px] text-gray-400 mt-0.5">{COLOR_PROMO[c].detalle}</p>
                    </button>
                  );
                })}
                <div className="rounded-xl border bg-white p-4">
                  <p className="text-xs font-medium text-slate-600">Venta en la promoción</p>
                  <p className="text-2xl font-bold text-gray-800 mt-1">{num(venta.vendidas)} unidades</p>
                  <p className="text-[11px] text-gray-500 mt-1">
                    {num(venta.ritmo, 1)} por día en la promo · {num(venta.antes, 1)} por día los {DIAS_ANTES} días antes
                  </p>
                  {venta.variacion !== null && (
                    <p className={`text-sm font-semibold mt-1 ${venta.variacion >= 0 ? "text-emerald-700" : "text-red-700"}`}>
                      {venta.variacion >= 0 ? "+" : ""}
                      {venta.variacion.toFixed(0)}% contra antes
                    </p>
                  )}
                </div>
              </div>

              <Card>
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-wrap justify-between gap-2 text-sm">
                    <span className="font-medium">Semáforo del inventario de estos productos (días sin venta)</span>
                    <span className="font-bold">{usd(COLORES.reduce((a, c) => a + inventario[c].valor, 0))}</span>
                  </div>
                  <BarraColores porColor={inventario} alto={14} />
                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
                    {COLORES.map((c) => (
                      <span key={c} className="inline-flex items-center gap-1.5">
                        <Luz color={c} tam={8} /> {COLOR[c].label}: {usd(inventario[c].valor)} · {num(inventario[c].referencias)} prod.
                      </span>
                    ))}
                    {inventario.rojo.referencias > 0 && (
                      <span className="text-red-700">
                        Cuota para salir del rojo: {usd(cuota.mensual.valor)} / mes ({num(cuota.mensual.unidades)} u.)
                      </span>
                    )}
                  </div>
                </CardContent>
              </Card>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  {COLORES_PROMO.map((c) => (
                    <button
                      key={c}
                      onClick={() => alternarColor(c)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs ${
                        colores.includes(c) ? `${COLOR_PROMO[c].fondo} ${COLOR_PROMO[c].texto} font-medium` : "bg-white text-slate-600"
                      }`}
                    >
                      <LuzPromo color={c} tam={8} /> {COLOR_PROMO[c].label}
                    </button>
                  ))}
                  {colores.length > 0 && (
                    <button onClick={() => setColores([])} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
                      <X className="h-3 w-3" /> Quitar filtro
                    </button>
                  )}
                </div>
                <TablaReporte<Fila>
                  filas={visibles}
                  columnas={columnas}
                  buscarEn={(f) => `${f.codigo} ${f.nombre} ${f.marca} ${f.categoria} ${f.promocion} ${f.descripcion}`}
                  filtros={[
                    { clave: "promocion", titulo: "Promoción" },
                    { clave: "marca", titulo: "Marca" },
                    { clave: "categoria", titulo: "Categoría" },
                    ...(multiSede ? [{ clave: "sede" as const, titulo: "Sede" }] : []),
                  ]}
                  archivo={`rotacion-promociones-${datos.hoy}`}
                />
              </div>
            </>
          )}
        </div>
      )}

      {pestana === "promociones" && datos && (
        <ListaPromociones
          promociones={promociones}
          multiSede={multiSede}
          puedeEditar={datos.puedeEditar}
          verRotacion={(id) => {
            setVer(`p:${id}`);
            setColores([]);
            setPestana("rotacion");
          }}
          editar={setEditar}
        />
      )}

      {pestana === "reglas" && <Reglas />}

      {cargar && datos && (
        <CargarPromocion
          sedesPermitidas={datos.sedesPermitidas}
          sedeInicial={sede}
          hoy={datos.hoy}
          cerrar={(guardo) => {
            setCargar(false);
            if (guardo) {
              setPestana("promociones");
              leer();
            }
          }}
        />
      )}

      {editar && (
        <EditarPromocion
          promocion={editar}
          cerrar={(cambio) => {
            setEditar(null);
            if (cambio) leer();
          }}
        />
      )}

      {detalle && datos && (
        <FichaDialog
          companyId={detalle.companyId}
          productoId={detalle.productoId}
          puedeEditar={datos.puedeEditar}
          puedeGestionar={datos.puedeEditar}
          cerrar={(recargar) => {
            setDetalle(null);
            if (recargar) leer();
          }}
        />
      )}
    </div>
  );
}

function ListaPromociones({
  promociones,
  multiSede,
  puedeEditar,
  verRotacion,
  editar,
}: {
  promociones: Promocion[];
  multiSede: boolean;
  puedeEditar: boolean;
  verRotacion: (id: number) => void;
  editar: (p: Promocion) => void;
}) {
  const [abierta, setAbierta] = useState<number | null>(null);
  const [verAnuladas, setVerAnuladas] = useState(false);
  const lista = promociones.filter((p) => verAnuladas || p.estado !== "anulada");
  const anuladas = promociones.length - promociones.filter((p) => p.estado !== "anulada").length;

  if (!promociones.length) return <Aviso tono="azul">Todavía no se ha cargado ninguna promoción.</Aviso>;

  return (
    <Card className="bg-white">
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="text-left px-3 py-2 font-medium">Promoción</th>
                {multiSede && <th className="text-left px-3 py-2 font-medium">Sede</th>}
                <th className="text-left px-3 py-2 font-medium">Vigencia</th>
                <th className="text-left px-3 py-2 font-medium">Estado</th>
                <th className="text-right px-3 py-2 font-medium">Productos</th>
                <th className="text-right px-3 py-2 font-medium">Vendidas en promo</th>
                <th className="text-right px-3 py-2 font-medium">Disponible a costo</th>
                <th className="text-left px-3 py-2 font-medium">Cargada</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {lista.map((p) => (
                <FilaPromocion
                  key={p.id}
                  p={p}
                  multiSede={multiSede}
                  puedeEditar={puedeEditar}
                  abierta={abierta === p.id}
                  alternar={() => setAbierta((a) => (a === p.id ? null : p.id))}
                  verRotacion={verRotacion}
                  editar={editar}
                />
              ))}
            </tbody>
          </table>
        </div>
        {anuladas > 0 && (
          <div className="p-3 border-t text-center">
            <Button variant="ghost" size="sm" onClick={() => setVerAnuladas((v) => !v)}>
              {verAnuladas ? "Ocultar anuladas" : `Ver anuladas (${anuladas})`}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function FilaPromocion({
  p,
  multiSede,
  puedeEditar,
  abierta,
  alternar,
  verRotacion,
  editar,
}: {
  p: Promocion;
  multiSede: boolean;
  puedeEditar: boolean;
  abierta: boolean;
  alternar: () => void;
  verRotacion: (id: number) => void;
  editar: (p: Promocion) => void;
}) {
  const anulada = p.estado === "anulada";
  return (
    <>
      <tr className={`border-t ${anulada ? "opacity-60" : ""}`}>
        <td className="px-3 py-2">
          <button onClick={alternar} className="inline-flex items-start gap-1 text-left font-medium">
            {abierta ? <ChevronDown className="h-4 w-4 mt-0.5 shrink-0" /> : <ChevronRight className="h-4 w-4 mt-0.5 shrink-0" />}
            {p.nombre}
          </button>
        </td>
        {multiSede && <td className="px-3 py-2">{nombreSede(p.companyId)}</td>}
        <td className="px-3 py-2 whitespace-nowrap">
          {fecha(p.desde)} → {p.hasta ? fecha(p.hasta) : <span className="text-slate-400">{HORIZONTE_DIAS} días</span>}
        </td>
        <td className="px-3 py-2">
          <InsigniaEstadoPromo estado={p.estado} />
        </td>
        <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
          {num(p.productos)}
          {p.sinOdoo.length > 0 && <span className="block text-[10px] text-red-600">{p.sinOdoo.length} sin Odoo</span>}
        </td>
        <td className="px-3 py-2 text-right tabular-nums">{num(p.vendidas)}</td>
        <td className="px-3 py-2 text-right tabular-nums">{usd(p.valorDisponible)}</td>
        <td className="px-3 py-2 text-xs text-slate-500 whitespace-nowrap">
          {fecha(p.creadoEl)}
          {p.creadoPor && <span className="block">{p.creadoPor}</span>}
        </td>
        <td className="px-3 py-2 whitespace-nowrap text-right">
          {!anulada && (
            <Button variant="ghost" size="sm" className="h-8" onClick={() => verRotacion(p.id)}>
              Ver rotación
            </Button>
          )}
          {!anulada && puedeEditar && (
            <Button variant="ghost" size="sm" className="h-8" onClick={() => editar(p)} aria-label="Editar promoción">
              <Pencil className="h-4 w-4" />
            </Button>
          )}
        </td>
      </tr>
      {abierta && (
        <tr className="bg-slate-50/60">
          <td colSpan={multiSede ? 9 : 8} className="px-6 py-3 text-xs text-slate-600 space-y-1">
            <p>
              Archivo: {p.archivo || "—"} · precios {p.conImpuesto ? "con IVA/ITBMS" : "sin impuesto"}
            </p>
            {anulada && (
              <p className="text-red-700">
                Anulada por {p.anuladaPor || "—"}: {p.motivoAnulacion}
              </p>
            )}
            {p.sinOdoo.length > 0 ? (
              <div>
                <p className="font-medium text-red-700">SKU del archivo que no están en Odoo (no se miden):</p>
                <p className="font-mono">
                  {p.sinOdoo.map((s) => (s.descripcion ? `${s.codigo} (${s.descripcion.slice(0, 40)})` : s.codigo)).join(" · ")}
                </p>
              </div>
            ) : (
              <p>Todos los SKU del archivo están en Odoo.</p>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function EditarPromocion({ promocion, cerrar }: { promocion: Promocion; cerrar: (cambio: boolean) => void }) {
  const [nombre, setNombre] = useState(promocion.nombre);
  const [desde, setDesde] = useState(promocion.desde);
  const [hasta, setHasta] = useState(promocion.hasta ?? "");
  const [conImpuesto, setConImpuesto] = useState(promocion.conImpuesto);
  const [anulando, setAnulando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enviar = async (body: object) => {
    setGuardando(true);
    setError(null);
    try {
      await pedir(`/api/rotacion-inventario/promociones/${promocion.id}`, { method: "PATCH", body: JSON.stringify(body) });
      cerrar(true);
    } catch (e: any) {
      setError(e.message);
      setGuardando(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && cerrar(false)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{anulando ? "Anular promoción" : "Editar promoción"}</DialogTitle>
          <DialogDescription>
            {nombreSede(promocion.companyId)} · {num(promocion.productos)} productos
          </DialogDescription>
        </DialogHeader>
        {error && <Aviso tono="rojo">{error}</Aviso>}
        {!anulando ? (
          <div className="space-y-3">
            <label className="text-sm space-y-1 block">
              <span className="font-medium">Nombre</span>
              <Input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={255} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm space-y-1">
                <span className="font-medium">Desde</span>
                <Input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
              </label>
              <label className="text-sm space-y-1">
                <span className="font-medium">Hasta</span>
                <Input type="date" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} />
              </label>
            </div>
            <label className="text-sm flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={conImpuesto} onChange={(e) => setConImpuesto(e.target.checked)} />
              Los precios incluyen IVA / ITBMS
            </label>
            <div className="flex justify-between gap-2 pt-2">
              <Button variant="ghost" className="text-red-700" onClick={() => setAnulando(true)} disabled={guardando}>
                <Ban className="h-4 w-4 mr-2" />
                Anular
              </Button>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => cerrar(false)} disabled={guardando}>
                  Cancelar
                </Button>
                <Button onClick={() => enviar({ nombre, desde, hasta: hasta || null, conImpuesto })} disabled={guardando || !nombre.trim() || !desde}>
                  {guardando && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  Guardar
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-slate-600">La promoción deja de medirse; queda en la lista como anulada.</p>
            <Textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Por qué se anula" maxLength={500} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setAnulando(false)} disabled={guardando}>
                Volver
              </Button>
              <Button variant="destructive" onClick={() => enviar({ anular: motivo })} disabled={guardando || !motivo.trim()}>
                {guardando && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Anular promoción
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Reglas() {
  return (
    <Card>
      <CardContent className="p-5 text-sm text-slate-700 space-y-3 max-w-3xl">
        <p>
          <b>Qué está en promoción.</b> Lo que se carga aquí: Compras sube el Excel, CSV, PDF o foto de la promoción con el SKU de
          cada producto (y su precio promocional si lo trae), elige la sede y la vigencia. Odoo no tiene promociones cargadas, así
          que la lista vive en el panel. Cada SKU se busca en Odoo por su código (sin importar mayúsculas, espacios ni guiones); el
          que no está se avisa y no se mide. Un Excel se lee por sus columnas (SKU / Código / Part number, Descripción, Precio
          promo); si no se reconocen, o si es un PDF o una foto, lo lee la IA y conviene revisarlo antes de guardar.
        </p>
        <p>
          <b>Vigencia.</b> De «desde» a «hasta». Sin «hasta», se mide {HORIZONTE_DIAS} días desde que empieza.
        </p>
        <p>
          <b>Venta en la promo.</b> Ventas netas del producto en la sede (facturas y recibos menos notas de crédito, sin ventas entre
          sedes) desde el primer día de la promo hasta hoy, o hasta el último día si ya terminó. Ritmo = esas unidades ÷ los días
          que lleva. Ritmo antes = lo vendido los {DIAS_ANTES} días previos ÷ {DIAS_ANTES}; la variación compara los dos.
        </p>
        <p>
          <b>Semáforo de la promo.</b> Verde: al ritmo de la promo se vende todo lo disponible antes de que termine (o ya se agotó).
          Amarillo: vende, pero al terminar le van a sobrar unidades («Sobrante al terminar» = disponible − ritmo × días que quedan).
          Rojo: no ha vendido nada en la promo pasados {DIAS_GRACIA} días. Gris: todavía no empieza.
        </p>
        <p>
          <b>Margen promo.</b> (Precio promo − costo de la sede) ÷ precio promo. Si se marcó que los precios traen impuesto, antes se
          le quita el IVA (16 %) o el ITBMS de Panamá (7 %).
        </p>
        <p>
          <b>Semáforo del inventario.</b> El mismo del módulo Inventario general: verde 0-{LIMITE_VERDE} días sin venta, amarillo
          hasta {LIMITE_AMARILLO}, rojo después, y el plan de {HORIZONTE_DIAS} días de cada producto. La cuota para salir del rojo de
          estos productos es lo que está en rojo ÷ {MESES_PLAN} al mes.
        </p>
      </CardContent>
    </Card>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Download,
  Gauge,
  Loader2,
  Search,
} from "lucide-react";
import { EstadoFlyerChip, PedirFlyerRapido, usePuedePedirFlyer } from "@/components/banco-imagenes/PedirFlyerRapido";

const usd = (n: number) => `$${n.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Estado = "alta" | "media" | "baja";

type Fila = {
  pid: number;
  sku: string;
  nombre: string;
  marca: string;
  categoria: string;
  precio: number;
  /** Solo viene para SuperAdmin e Inteligencia de Negocio; null = sin costo. */
  costo?: number | null;
  stock: number;
  reservado: number;
  vendidas30: number;
  vendidas60: number;
  coberturaDias: number | null;
  diasSinVenta: number | null;
  ultimaVenta: string | null;
  antiguedadDias: number | null;
  antiguedadAntesDeOdoo: boolean;
  ultimoIngreso: string | null;
  estado: Estado;
  /** Existencia × precio de venta. */
  dineroParado: number;
  /** null = no se pudo leer el Banco de Flyers. */
  flyer: "listo" | "pedido" | "sin" | null;
  rankingCategoria: number;
};

type Respuesta = {
  success: boolean;
  verCosto?: boolean;
  filas: Fila[];
  categorias: string[];
  marcas: string[];
  periodo: { desde: string; hasta: string };
};

const ESTADO_META: Record<
  Estado,
  { label: string; clase: string; ayuda: string }
> = {
  alta: {
    label: "Alta rotación",
    clase: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    ayuda: "Se vende rápido y el stock no alcanza para mucho. Destacar como “el que no puede faltar”.",
  },
  media: {
    label: "Rotación media",
    clase: "bg-slate-100 text-slate-600 ring-slate-200",
    ayuda: "Ventas estables, stock sano. Contenido regular.",
  },
  baja: {
    label: "Baja / Estancado",
    clase: "bg-red-50 text-red-700 ring-red-200",
    ayuda: "Sin ventas recientes o con stock para meses. Contenido específico para moverlo.",
  },
};

type SortCol =
  | "sku"
  | "nombre"
  | "marca"
  | "categoria"
  | "precio"
  | "costo"
  | "stock"
  | "reservado"
  | "vendidas30"
  | "vendidas60"
  | "coberturaDias"
  | "antiguedadDias"
  | "ultimoIngreso"
  | "diasSinVenta"
  | "dineroParado"
  | "rankingCategoria";

const MAX_FILAS = 200;

/** `sede`: solo para SuperAdmin / BI (9, 10 o "venezuela"); los demás roles usan su cids. */
export function RotacionSkus({ sede }: { sede?: string } = {}) {
  const [data, setData] = useState<Respuesta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState("");
  const [categoria, setCategoria] = useState("");
  const [marca, setMarca] = useState("");
  const [estado, setEstadoBase] = useState<"" | Estado>("");
  const [sinFlyer, setSinFlyer] = useState(false);
  const [pidiendo, setPidiendo] = useState<Fila | null>(null);
  const puedePedir = usePuedePedirFlyer();
  const [sort, setSort] = useState<{ col: SortCol; dir: "asc" | "desc" }>({
    col: "vendidas30",
    dir: "desc",
  });
  // "Baja o estancado" ordena por dinero parado: lo que más plata tiene quieta primero.
  const setEstado = (e: "" | Estado) => {
    setEstadoBase(e);
    setSort(e === "baja" ? { col: "dineroParado", dir: "desc" } : { col: "vendidas30", dir: "desc" });
  };
  const marcarPedido = (pid: number) =>
    setData((d) => (d ? { ...d, filas: d.filas.map((f) => (f.pid === pid ? { ...f, flyer: "pedido" } : f)) } : d));

  useEffect(() => {
    let cancel = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/adminleads/rotacion${sede ? `?sede=${sede}` : ""}`);
        const json = await res.json();
        if (cancel) return;
        if (!res.ok || !json.success) {
          setError(json.error || "No se pudo cargar el reporte");
          return;
        }
        setData(json);
      } catch {
        if (!cancel) setError("No se pudo cargar el reporte");
      } finally {
        if (!cancel) setLoading(false);
      }
    })();
    return () => {
      cancel = true;
    };
  }, [sede]);

  // Categoría, marca y búsqueda: lo que cuentan las tarjetas. El estado no,
  // porque las tarjetas son el filtro de estado.
  const delFiltro = useMemo(() => {
    if (!data) return [];
    const term = q.trim().toLowerCase();
    return data.filas.filter((f) => {
      if (categoria && f.categoria !== categoria) return false;
      if (marca && f.marca !== marca) return false;
      if (sinFlyer && (f.flyer === null || f.flyer === "listo")) return false;
      if (term && !`${f.sku} ${f.nombre} ${f.marca}`.toLowerCase().includes(term))
        return false;
      return true;
    });
  }, [data, q, categoria, marca, sinFlyer]);

  const filtradas = useMemo(() => {
    const rows = delFiltro.filter((f) => !estado || f.estado === estado);
    const dir = sort.dir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      const av = a[sort.col] ?? null;
      const bv = b[sort.col] ?? null;
      // null (sin ventas, sin stock, sin ingreso) al fondo siempre
      if (av === null) return bv === null ? 0 : 1;
      if (bv === null) return -1;
      if (typeof av === "string" || typeof bv === "string") {
        return String(av).localeCompare(String(bv)) * dir;
      }
      return ((av as number) - (bv as number)) * dir;
    });
    return rows;
  }, [delFiltro, estado, sort]);

  const conteos = useMemo(() => ({
    total: delFiltro.length,
    alta: delFiltro.filter((f) => f.estado === "alta").length,
    media: delFiltro.filter((f) => f.estado === "media").length,
    baja: delFiltro.filter((f) => f.estado === "baja").length,
    paradoBaja: delFiltro.filter((f) => f.estado === "baja").reduce((s, f) => s + f.dineroParado, 0),
  }), [delFiltro]);
  const hayFlyer = !!data?.filas.some((f) => f.flyer !== null);

  const exportUrl = (formato: "xlsx" | "csv") => {
    const p = new URLSearchParams({ formato });
    if (sede) p.set("sede", sede);
    if (categoria) p.set("categoria", categoria);
    if (marca) p.set("marca", marca);
    if (estado) p.set("estado", estado);
    if (sinFlyer) p.set("sinFlyer", "1");
    if (q.trim()) p.set("q", q.trim());
    return `/api/adminleads/rotacion/export?${p.toString()}`;
  };

  const th = (col: SortCol, label: string, right = false) => (
    <th
      className={`px-3 py-2 font-semibold text-slate-500 whitespace-nowrap ${
        right ? "text-right" : "text-left"
      }`}
    >
      <button
        type="button"
        onClick={() =>
          setSort((s) =>
            s.col === col
              ? { col, dir: s.dir === "asc" ? "desc" : "asc" }
              : { col, dir: "desc" },
          )
        }
        className={`inline-flex items-center gap-1 hover:text-slate-900 ${
          right ? "flex-row-reverse" : ""
        }`}
      >
        {label}
        {sort.col === col &&
          (sort.dir === "asc" ? (
            <ArrowUp className="h-3 w-3" />
          ) : (
            <ArrowDown className="h-3 w-3" />
          ))}
      </button>
    </th>
  );

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-purple-100 p-2.5">
            <Gauge className="h-5 w-5 text-purple-600" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Rotación de SKUs
            </h2>
            <p className="text-sm text-slate-500">
              Qué se mueve rápido, qué está estancado y cómo se ordena cada
              categoría. Unidades y precio de venta{data?.verCosto ? " y costo" : ", sin costos"}.
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <a
            href={exportUrl("xlsx")}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-purple-600 px-3 text-sm font-semibold text-white hover:bg-purple-700"
          >
            <Download className="h-4 w-4" />
            Excel
          </a>
          <a
            href={exportUrl("csv")}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            CSV
          </a>
        </div>
      </div>

      {/* Resumen */}
      {!loading && !error && data && (
        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Chip label="SKUs con movimiento" value={conteos.total} />
          <Chip
            label="Alta rotación"
            value={conteos.alta}
            clase="text-emerald-700"
            onClick={() => setEstado(estado === "alta" ? "" : "alta")}
            activo={estado === "alta"}
          />
          <Chip
            label="Rotación media"
            value={conteos.media}
            onClick={() => setEstado(estado === "media" ? "" : "media")}
            activo={estado === "media"}
          />
          <Chip
            label="Baja / estancado"
            value={conteos.baja}
            clase="text-red-700"
            onClick={() => setEstado(estado === "baja" ? "" : "baja")}
            activo={estado === "baja"}
            nota={conteos.paradoBaja > 0 ? `${usd(conteos.paradoBaja)} parados` : undefined}
          />
        </div>
      )}

      {/* Filtros */}
      <div className="mt-4 flex flex-wrap gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar por SKU, nombre o marca…"
            className="h-9 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm focus:border-purple-400 focus:outline-none focus:ring-2 focus:ring-purple-100"
          />
        </div>
        <select
          value={categoria}
          onChange={(e) => setCategoria(e.target.value)}
          className="h-9 rounded-lg border border-slate-200 px-2 text-sm focus:border-purple-400 focus:outline-none"
        >
          <option value="">Todas las categorías</option>
          {data?.categorias.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          value={marca}
          onChange={(e) => setMarca(e.target.value)}
          className="h-9 rounded-lg border border-slate-200 px-2 text-sm focus:border-purple-400 focus:outline-none"
        >
          <option value="">Todas las marcas</option>
          {data?.marcas.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select
          value={estado}
          onChange={(e) => setEstado(e.target.value as "" | Estado)}
          className="h-9 rounded-lg border border-slate-200 px-2 text-sm focus:border-purple-400 focus:outline-none"
        >
          <option value="">Cualquier estado</option>
          <option value="alta">Alta rotación</option>
          <option value="media">Rotación media</option>
          <option value="baja">Baja / estancado</option>
        </select>
        {hayFlyer && (
          <label className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm text-slate-700">
            <input type="checkbox" checked={sinFlyer} onChange={(e) => setSinFlyer(e.target.checked)} />
            Sin flyer
          </label>
        )}
      </div>

      {/* Tabla */}
      <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Calculando rotación desde Odoo…
          </div>
        ) : error ? (
          <div className="py-16 text-center text-sm text-red-600">{error}</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/60">
              <tr>
                {th("sku", "SKU")}
                {th("nombre", "Producto")}
                {th("marca", "Marca")}
                {th("categoria", "Categoría")}
                {th("precio", "Precio", true)}
                {data?.verCosto && th("costo", "Costo", true)}
                {th("stock", "Existencia", true)}
                {th("reservado", "Reservado", true)}
                {th("vendidas30", "30 d", true)}
                {th("vendidas60", "60 d", true)}
                {th("coberturaDias", "Cobertura", true)}
                {th("antiguedadDias", "Antigüedad", true)}
                {th("ultimoIngreso", "Último ingreso", true)}
                {th("diasSinVenta", "Última venta", true)}
                {th("dineroParado", "Dinero parado", true)}
                {th("rankingCategoria", "Rank cat.", true)}
                <th className="px-3 py-2 text-left font-semibold text-slate-500">
                  Estado
                </th>
                {hayFlyer && (
                  <th className="px-3 py-2 text-left font-semibold text-slate-500">Flyer</th>
                )}
              </tr>
            </thead>
            <tbody>
              {filtradas.slice(0, MAX_FILAS).map((f) => (
                <tr
                  key={f.sku || f.nombre}
                  className="border-b border-slate-100 last:border-0 hover:bg-slate-50/50"
                >
                  <td className="px-3 py-2 font-mono text-xs text-slate-500 whitespace-nowrap">
                    {f.sku || <span className="text-slate-300">sin código</span>}
                  </td>
                  <td className="px-3 py-2 font-medium text-slate-900">{f.nombre}</td>
                  <td className="px-3 py-2 text-slate-600">{f.marca}</td>
                  <td className="px-3 py-2 text-slate-600">{f.categoria}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                    {f.precio > 0 ? (
                      `$${f.precio.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                    ) : (
                      <span className="text-slate-400">sin precio</span>
                    )}
                  </td>
                  {data?.verCosto && (
                    <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                      {f.costo ? (
                        `$${f.costo.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                      ) : (
                        <span className="text-slate-400">sin costo</span>
                      )}
                    </td>
                  )}
                  <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                    {f.stock.toLocaleString("es-VE")}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-500">
                    {f.reservado.toLocaleString("es-VE")}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums text-slate-900">
                    {f.vendidas30.toLocaleString("es-VE")}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-500">
                    {f.vendidas60.toLocaleString("es-VE")}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                    {f.coberturaDias === null ? (
                      <span className="text-slate-400">sin ventas</span>
                    ) : (
                      `${f.coberturaDias.toLocaleString("es-VE")} d`
                    )}
                  </td>
                  <td
                    className="px-3 py-2 text-right tabular-nums text-slate-700"
                    title={
                      f.antiguedadAntesDeOdoo
                        ? "Entró con la carga inicial de Odoo: lleva al menos estos días, la fecha real es anterior"
                        : undefined
                    }
                  >
                    {f.antiguedadDias === null ? (
                      <span className="text-slate-400">sin stock</span>
                    ) : (
                      `${f.antiguedadAntesDeOdoo ? "+" : ""}${f.antiguedadDias.toLocaleString("es-VE")} d`
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-700 whitespace-nowrap">
                    {f.ultimoIngreso === null ? (
                      <span className="text-slate-400">sin ingreso</span>
                    ) : (
                      f.ultimoIngreso.split("-").reverse().join("/")
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-700 whitespace-nowrap">
                    {f.ultimaVenta === null ? (
                      <span className="text-slate-400">nunca</span>
                    ) : (
                      <>
                        <div>{f.ultimaVenta.split("-").reverse().join("/")}</div>
                        <div className="text-[11px] text-slate-400">
                          hace {(f.diasSinVenta ?? 0).toLocaleString("es-VE")} d
                        </div>
                      </>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                    {f.dineroParado > 0 ? usd(f.dineroParado) : <span className="text-slate-400">—</span>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-500">
                    #{f.rankingCategoria}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      title={ESTADO_META[f.estado].ayuda}
                      className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${ESTADO_META[f.estado].clase}`}
                    >
                      {ESTADO_META[f.estado].label}
                    </span>
                  </td>
                  {hayFlyer && (
                    <td className="px-3 py-2">
                      <EstadoFlyerChip
                        estado={f.flyer}
                        onPedir={puedePedir && f.pid > 0 ? () => setPidiendo(f) : undefined}
                      />
                    </td>
                  )}
                </tr>
              ))}
              {filtradas.length === 0 && (
                <tr>
                  <td
                    colSpan={(data?.verCosto ? 17 : 16) + (hayFlyer ? 1 : 0)}
                    className="py-12 text-center text-sm text-slate-400"
                  >
                    Ningún SKU coincide con los filtros.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {!loading && !error && filtradas.length > 0 && (
        <p className="mt-2 text-xs text-slate-400">
          {filtradas.length > MAX_FILAS
            ? `Mostrando los primeros ${MAX_FILAS} de ${filtradas.length}. Afiná los filtros o exportá para verlos todos.`
            : `${filtradas.length} SKU${filtradas.length === 1 ? "" : "s"}.`}
          {data?.periodo &&
            ` · Ventas desde ${data.periodo.desde} · "Dinero parado" = existencia × precio de venta · "Existencia" = unidades en el almacén principal y "Reservado" = lo apartado para pedidos · "Cobertura" = días que dura lo disponible (existencia − reservado) al ritmo de venta de los últimos 60 días (no es cuánto lleva en el almacén) · "Antigüedad" = días desde que entró la unidad más vieja del stock; "+" = entró con la carga inicial de Odoo, la fecha real es anterior · "Último ingreso" = última recepción de compra al almacén principal.`}
        </p>
      )}
      <PedirFlyerRapido
        key={pidiendo?.pid ?? 0}
        producto={pidiendo}
        motivoSugerido={pidiendo?.estado === "baja" ? "Rotación: producto estancado sin flyer, para moverlo" : "Rotación: producto sin flyer"}
        onCerrar={() => setPidiendo(null)}
        onPedido={marcarPedido}
      />
    </section>
  );
}

function Chip({
  label,
  value,
  clase = "text-slate-900",
  onClick,
  activo,
  nota,
}: {
  label: string;
  value: number;
  clase?: string;
  onClick?: () => void;
  activo?: boolean;
  nota?: string;
}) {
  const Comp = onClick ? "button" : "div";
  return (
    <Comp
      onClick={onClick}
      className={`rounded-xl border px-3 py-2 text-left transition-colors ${
        activo
          ? "border-purple-300 bg-purple-50"
          : "border-slate-200 bg-white hover:border-slate-300"
      } ${onClick ? "cursor-pointer" : ""}`}
    >
      <div className={`text-xl font-bold tabular-nums ${clase}`}>
        {value.toLocaleString("es-VE")}
      </div>
      <div className="text-[11px] uppercase tracking-wide text-slate-400">
        {label}
      </div>
      {nota && <div className="mt-0.5 text-xs font-semibold text-red-700 tabular-nums">{nota}</div>}
    </Comp>
  );
}

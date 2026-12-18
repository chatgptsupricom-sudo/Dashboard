"use client";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { BookOpen, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";

const NOMBRE_SEDE: Record<string, string> = { "9": "Valencia", "10": "Caracas" };

/**
 * «Catálogo PDF» de la pantalla Catálogo: el catálogo con fotos para mandarle al cliente
 * (`GET /api/vendedores/catalogo/pdf`, lib/catalogo/catalogoPdf.ts). Toma la categoría y los productos marcados
 * de la pantalla; aquí se cambia la categoría y se elige la marca, si van los precios y si van las cantidades.
 */
export function DescargarCatalogoPdf({
  categoria,
  seleccionados,
  deshabilitado,
  sede,
}: {
  /** La categoría elegida en la pantalla ("todas" = todas). */
  categoria: string;
  /** Productos marcados en la pantalla: si hay, el PDF es solo de esos. */
  seleccionados: number[];
  deshabilitado?: boolean;
  /** Sede del PDF ("9" o "10") para quien la elige en pantalla (Catálogo de AdminLeads); sin ella, la de su usuario. */
  sede?: string;
}) {
  const [abierto, setAbierto] = useState(false);
  const [marcas, setMarcas] = useState<string[]>([]);
  const [categorias, setCategorias] = useState<string[]>([]);
  const [marca, setMarca] = useState("");
  // Arranca con la categoría elegida en la pantalla y se puede cambiar aquí.
  const [cat, setCat] = useState("");
  const [precios, setPrecios] = useState(true);
  const [cantidades, setCantidades] = useState(false);
  const [bajando, setBajando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (abierto) setCat(categoria !== "todas" ? categoria.split("/").pop()!.trim() : "");
  }, [abierto, categoria]);

  // Otra sede, otras marcas y categorías.
  useEffect(() => {
    setMarcas([]);
    setCategorias([]);
    setMarca("");
  }, [sede]);

  useEffect(() => {
    if (!abierto || marcas.length) return;
    fetch(`/api/vendedores/catalogo/pdf?filtros=1${sede ? `&sede=${sede}` : ""}`)
      .then((r) => r.json())
      .then((j) => {
        setMarcas(Array.isArray(j?.marcas) ? j.marcas : []);
        setCategorias(Array.isArray(j?.categorias) ? j.categorias : []);
      })
      .catch(() => {});
  }, [abierto, marcas.length, sede]);

  const porSeleccion = seleccionados.length > 0;
  const alcance = porSeleccion
    ? `Los ${seleccionados.length} productos que marcaste.`
    : cat
      ? `La categoría ${cat}${marca ? `, marca ${marca}` : ""}.`
      : marca
        ? `Todos los productos de ${marca}.`
        : "Todos los productos disponibles (puede tardar un minuto).";

  const descargar = async () => {
    setBajando(true);
    setError(null);
    try {
      const params = new URLSearchParams({ precios: precios ? "1" : "0", cantidades: cantidades ? "1" : "0" });
      if (sede) params.set("sede", sede);
      if (porSeleccion) params.set("ids", seleccionados.join(","));
      else {
        if (cat) params.set("categoria", cat);
        if (marca) params.set("marca", marca);
      }
      const res = await fetch(`/api/vendedores/catalogo/pdf?${params}`);
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j?.error || `No se pudo armar el catálogo (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = (res.headers.get("Content-Disposition") || "").match(/filename="(.+?)"/)?.[1] || "catalogo-supricom.pdf";
      a.click();
      URL.revokeObjectURL(url);
      setAbierto(false);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBajando(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        disabled={deshabilitado}
        className="flex items-center gap-2 whitespace-nowrap rounded-2xl bg-blue-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <BookOpen size={16} />
        {porSeleccion ? `Catálogo PDF (${seleccionados.length})` : "Catálogo PDF"}
      </button>

      <Dialog open={abierto} onOpenChange={(o) => !bajando && setAbierto(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogTitle>Catálogo en PDF para el cliente</DialogTitle>
          <DialogDescription>
            Con fotos, código y precio de la lista {sede ? `de ${NOMBRE_SEDE[sede] ?? "la sede"}` : "de tu sede"}. Solo
            sale lo disponible en el almacén principal: nada de RMA, uso interno, exhibición ni mal estado.
          </DialogDescription>

          <div className="space-y-4 pt-2 text-sm">
            <div className="rounded-xl bg-slate-50 p-3 text-slate-700 ring-1 ring-slate-200">
              <span className="block text-xs font-semibold uppercase tracking-wide text-slate-500">Qué productos</span>
              {alcance}
            </div>

            {!porSeleccion && (
              <label className="block space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Categoría</span>
                <select
                  value={cat}
                  onChange={(e) => setCat(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Todas las categorías</option>
                  {/* La de la pantalla, aunque la lista todavía no haya llegado. */}
                  {[...new Set([...(cat ? [cat] : []), ...categorias])].map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {!porSeleccion && (
              <label className="block space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Marca</span>
                <select
                  value={marca}
                  onChange={(e) => setMarca(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Todas las marcas</option>
                  {marcas.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="flex items-start gap-3">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-blue-600" checked={precios} onChange={(e) => setPrecios(e.target.checked)} />
              <span>
                <span className="font-semibold text-slate-800">Mostrar precios</span>
                <span className="block text-xs text-slate-500">Los de la lista de tu sede, sin IVA. Sin precio en la lista sale «Precio a consultar».</span>
              </span>
            </label>
            <label className="flex items-start gap-3">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-blue-600" checked={cantidades} onChange={(e) => setCantidades(e.target.checked)} />
              <span>
                <span className="font-semibold text-slate-800">Mostrar cuántas hay</span>
                <span className="block text-xs text-slate-500">Si no lo marcas, cada producto solo dice «Disponible».</span>
              </span>
            </label>

            {error && <p className="rounded-xl bg-red-50 p-3 text-red-700 ring-1 ring-red-200">{error}</p>}

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" disabled={bajando} onClick={() => setAbierto(false)} className="rounded-xl px-4 py-2.5 font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50">
                Cancelar
              </button>
              <button
                type="button"
                disabled={bajando}
                onClick={descargar}
                className="flex items-center gap-2 rounded-xl bg-blue-700 px-4 py-2.5 font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
              >
                {bajando ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookOpen className="h-4 w-4" />}
                {bajando ? "Armando el catálogo…" : "Descargar PDF"}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

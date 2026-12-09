"use client";

import { useRef, useState } from "react";
import { CheckCircle2, FileUp, Loader2, Trash2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Aviso } from "@/components/administracion/comunes";
import { num, pedir, usd } from "@/components/rotacion-inventario/comunes";
import { HORIZONTE_DIAS, nombreSede } from "@/lib/rotacion-inventario/tipos";

interface Renglon {
  codigo: string;
  descripcion: string;
  precio: number | null;
  producto: { productoId: number; codigo: string; nombre: string; marca: string } | null;
}

interface Lectura {
  renglones: Renglon[];
  sugerido: { nombre: string; desde: string; hasta: string };
  leidoCon: "excel" | "ia";
}

/**
 * Cargar una promoción: se sube el Excel/CSV o el PDF/foto, el panel lee cada
 * SKU y lo busca en Odoo, y se revisa antes de guardar (POST
 * /api/rotacion-inventario/promociones/leer y luego /promociones).
 */
export default function CargarPromocion({
  sedesPermitidas,
  sedeInicial,
  hoy,
  cerrar,
}: {
  sedesPermitidas: number[];
  sedeInicial: string;
  hoy: string;
  cerrar: (guardo: boolean) => void;
}) {
  const archivoRef = useRef<HTMLInputElement>(null);
  const [archivo, setArchivo] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lectura, setLectura] = useState<Lectura | null>(null);
  const [renglones, setRenglones] = useState<Renglon[]>([]);
  const [nombre, setNombre] = useState("");
  const [desde, setDesde] = useState(hoy);
  const [hasta, setHasta] = useState("");
  const [conImpuesto, setConImpuesto] = useState(false);
  const [sede, setSede] = useState(sedeInicial && sedeInicial !== "todas" ? sedeInicial : sedesPermitidas.length > 1 ? "todas" : String(sedesPermitidas[0]));

  const leer = async (f: File) => {
    setLeyendo(true);
    setError(null);
    setArchivo(f.name);
    try {
      const fd = new FormData();
      fd.append("archivo", f);
      const r = await fetch("/api/rotacion-inventario/promociones/leer", { method: "POST", body: fd });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
      const l = j as Lectura;
      setLectura(l);
      setRenglones(l.renglones);
      setNombre(l.sugerido.nombre);
      if (l.sugerido.desde) setDesde(l.sugerido.desde);
      if (l.sugerido.hasta) setHasta(l.sugerido.hasta);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLeyendo(false);
    }
  };

  const guardar = async () => {
    setGuardando(true);
    setError(null);
    try {
      await pedir("/api/rotacion-inventario/promociones", {
        method: "POST",
        body: JSON.stringify({
          sedes: sede === "todas" ? sedesPermitidas : [Number(sede)],
          nombre,
          desde,
          hasta: hasta || null,
          conImpuesto,
          archivo,
          renglones: renglones.map(({ codigo, descripcion, precio }) => ({ codigo, descripcion, precio })),
        }),
      });
      cerrar(true);
    } catch (e: any) {
      setError(e.message);
      setGuardando(false);
    }
  };

  const encontrados = renglones.filter((r) => r.producto).length;
  const conPrecio = renglones.filter((r) => r.precio !== null).length;

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && cerrar(false)}>
      <DialogContent className="sm:max-w-[min(64rem,calc(100vw-2rem))] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Cargar promoción</DialogTitle>
          <DialogDescription>
            Sube la lista de productos de la promoción con su SKU: Excel, CSV, PDF o una foto. Si trae el precio promocional también
            se toma. Revisa lo leído antes de guardar.
          </DialogDescription>
        </DialogHeader>

        <input
          ref={archivoRef}
          type="file"
          className="hidden"
          accept=".xlsx,.xls,.xlsm,.csv,.ods,.pdf,image/jpeg,image/png,image/webp"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) leer(f);
            e.target.value = "";
          }}
        />

        {!lectura && (
          <button
            onClick={() => archivoRef.current?.click()}
            disabled={leyendo}
            className="w-full rounded-xl border-2 border-dashed border-slate-300 p-8 text-center hover:border-blue-400 hover:bg-blue-50/40 transition"
          >
            {leyendo ? (
              <span className="inline-flex flex-col items-center gap-2 text-sm text-slate-600">
                <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
                Leyendo {archivo}… (un PDF lo lee la IA y puede tardar un poco)
              </span>
            ) : (
              <span className="inline-flex flex-col items-center gap-2 text-sm text-slate-600">
                <FileUp className="h-7 w-7 text-blue-600" />
                <b>Elegir archivo</b>
                Excel/CSV con una columna SKU, Código o Part number · PDF o foto de la promoción
              </span>
            )}
          </button>
        )}

        {error && <Aviso tono="rojo">{error}</Aviso>}

        {lectura && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <label className="text-sm space-y-1 md:col-span-2">
                <span className="font-medium">Nombre de la promoción</span>
                <Input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={255} />
              </label>
              <label className="text-sm space-y-1">
                <span className="font-medium">Desde</span>
                <Input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
              </label>
              <label className="text-sm space-y-1">
                <span className="font-medium">Hasta</span>
                <Input type="date" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} />
                <span className="block text-[11px] text-slate-500">Vacío = se mide {HORIZONTE_DIAS} días desde que empieza.</span>
              </label>
              <label className="text-sm space-y-1">
                <span className="font-medium">Sede</span>
                <select
                  value={sede}
                  onChange={(e) => setSede(e.target.value)}
                  className="w-full h-9 rounded-md border bg-white px-2 text-sm"
                >
                  {sedesPermitidas.length > 1 && <option value="todas">Todas ({sedesPermitidas.map(nombreSede).join(", ")})</option>}
                  {sedesPermitidas.map((s) => (
                    <option key={s} value={s}>
                      {nombreSede(s)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm flex items-center gap-2 pt-6">
                <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={conImpuesto} onChange={(e) => setConImpuesto(e.target.checked)} />
                Los precios del archivo incluyen IVA / ITBMS
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="inline-flex items-center gap-1.5 text-emerald-700">
                <CheckCircle2 className="h-4 w-4" /> {num(encontrados)} en Odoo
              </span>
              {renglones.length - encontrados > 0 && (
                <span className="inline-flex items-center gap-1.5 text-red-700">
                  <XCircle className="h-4 w-4" /> {num(renglones.length - encontrados)} sin producto en Odoo (no se miden)
                </span>
              )}
              <span className="text-slate-500">
                {num(conPrecio)} con precio · leído {lectura.leidoCon === "ia" ? "con IA: revísalo" : "del Excel"} · {archivo}
              </span>
              <Button variant="ghost" size="sm" className="ml-auto h-8" onClick={() => archivoRef.current?.click()} disabled={leyendo}>
                {leyendo ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <FileUp className="h-4 w-4 mr-2" />}
                Otro archivo
              </Button>
            </div>

            <div className="max-h-[45vh] overflow-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 sticky top-0">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">SKU</th>
                    <th className="text-left px-3 py-2 font-medium">En el archivo</th>
                    <th className="text-left px-3 py-2 font-medium">Producto en Odoo</th>
                    <th className="text-right px-3 py-2 font-medium">Precio promo</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {renglones.map((r, i) => (
                    <tr key={`${r.codigo}-${i}`} className={`border-t ${r.producto ? "" : "bg-red-50/50"}`}>
                      <td className="px-3 py-1.5 font-mono text-xs whitespace-nowrap">{r.codigo}</td>
                      <td className="px-3 py-1.5 text-xs text-slate-600 max-w-[260px] truncate" title={r.descripcion}>
                        {r.descripcion || "—"}
                      </td>
                      <td className="px-3 py-1.5 text-xs">
                        {r.producto ? (
                          <span>
                            {r.producto.nombre}
                            <span className="block text-[10px] text-slate-400">
                              {r.producto.codigo} · {r.producto.marca}
                            </span>
                          </span>
                        ) : (
                          <span className="text-red-700">No está en Odoo</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={r.precio ?? ""}
                          placeholder="—"
                          onChange={(e) => {
                            const v = e.target.value === "" ? null : Number(e.target.value);
                            setRenglones((rs) => rs.map((x, j) => (j === i ? { ...x, precio: v !== null && v > 0 ? v : null } : x)));
                          }}
                          className="w-24 h-7 rounded border px-1.5 text-right text-xs tabular-nums"
                          aria-label={`Precio promo de ${r.codigo}`}
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <button
                          onClick={() => setRenglones((rs) => rs.filter((_, j) => j !== i))}
                          className="text-slate-400 hover:text-red-600"
                          aria-label={`Quitar ${r.codigo}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {conPrecio > 0 && (
              <p className="text-[11px] text-slate-500">
                Con el precio se calcula el margen sobre el costo de la sede
                {conImpuesto ? " (se le quita el IVA de Venezuela o el ITBMS de Panamá)" : ""}. Ej.: {usd(renglones.find((r) => r.precio)?.precio ?? 0, 2)}.
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => cerrar(false)} disabled={guardando}>
                Cancelar
              </Button>
              <Button onClick={guardar} disabled={guardando || !encontrados || !nombre.trim() || !desde}>
                {guardando && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Guardar promoción ({num(renglones.length)} productos)
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  enModo, fraseRegla, moverMes, mesActual, nombreSede, usd, vigenciaRegla,
  type ReglaSede,
} from "@/lib/spiff/presentacion";

export type ModoForm = { tipo: "nueva" } | { tipo: "editar"; regla: ReglaSede } | { tipo: "duplicar"; regla: ReglaSede };

const rangoMes = (mes: string) => {
  const [y, m] = mes.split("-").map(Number);
  return { inicio: `${mes}-01`, fin: `${mes}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}` };
};

type Tipo = "marca" | "producto" | "categoria";
const tipoDe = (t: string | null | undefined): Tipo => (t === "producto" || t === "categoria" ? t : "marca");

const vacio = () => ({
  tipo: "marca" as Tipo,
  brand_name: "",
  product_id: null as number | null,
  product_name: "",
  categ_id: null as number | null,
  categ_name: "",
  modo: "monto" as "monto" | "cantidad",
  target_amount: "",
  spiff_amount: "",
  ...(() => { const r = rangoMes(mesActual()); return { fecha_inicio: r.inicio, fecha_fin: r.fin }; })(),
});

function Paso({ n, titulo, children }: { n: number; titulo: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-sm font-semibold text-slate-800">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-100 text-[11px] font-bold text-amber-700">{n}</span>
        {titulo}
      </p>
      <div className="pl-7">{children}</div>
    </div>
  );
}

function Segmento<T extends string>({ valor, opciones, onCambio }: { valor: T; opciones: [T, string][]; onCambio: (v: T) => void }) {
  return (
    <div className="inline-flex w-full rounded-xl border border-slate-200 bg-white p-0.5">
      {opciones.map(([v, label]) => (
        <button
          key={v}
          type="button"
          onClick={() => onCambio(v)}
          className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${valor === v ? "bg-amber-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

const campo = "h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-amber-400";

/**
 * Crear, editar o duplicar una regla, con la regla y un ejemplo escritos en
 * palabras mientras se llena. La sede es la elegida arriba en la sección.
 */
export default function FormReglaSpiff({
  modo, companyId, reglas, onCerrar, onGuardado,
}: {
  modo: ModoForm | null;
  companyId: number | null;
  reglas: ReglaSede[];
  onCerrar: () => void;
  onGuardado: () => void;
}) {
  const [form, setForm] = useState(vacio);
  const [marcas, setMarcas] = useState<string[]>([]);
  const [productos, setProductos] = useState<{ id: number; name: string }[]>([]);
  const [cargandoProductos, setCargandoProductos] = useState(false);
  const [categorias, setCategorias] = useState<{ id: number; name: string; productos: number }[]>([]);
  const [cargandoCategorias, setCargandoCategorias] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!modo) return;
    setError("");
    if (modo.tipo === "nueva") { setForm(vacio()); return; }
    const r = modo.regla;
    const fechas = modo.tipo === "duplicar"
      ? rangoMes((() => {
          // El mes siguiente al fin de la regla, o el actual si ese ya pasó.
          const sig = r.fecha_fin ? moverMes(r.fecha_fin.slice(0, 7), 1) : mesActual();
          return sig > mesActual() ? sig : mesActual();
        })())
      : { inicio: r.fecha_inicio || "", fin: r.fecha_fin || "" };
    setForm({
      tipo: tipoDe(r.tipo),
      brand_name: r.brand_name,
      product_id: r.product_id,
      product_name: r.product_name || "",
      categ_id: r.categ_id ?? null,
      categ_name: r.categ_name || "",
      modo: r.modo === "cantidad" ? "cantidad" : "monto",
      target_amount: String(r.target_amount),
      spiff_amount: String(r.spiff_amount),
      fecha_inicio: fechas.inicio,
      fecha_fin: fechas.fin,
    });
  }, [modo]);

  useEffect(() => {
    if (!modo || marcas.length) return;
    fetch("/api/spiff/brands", { credentials: "include" })
      .then((r) => r.json()).then((d) => setMarcas(Array.isArray(d) ? d : [])).catch(() => setMarcas([]));
  }, [modo, marcas.length]);

  useEffect(() => {
    if (!modo || form.tipo !== "producto" || !form.brand_name || (!marcas.includes(form.brand_name) && form.brand_name !== (modo.tipo !== "nueva" ? modo.regla.brand_name : ""))) { setProductos([]); return; }
    let cancelado = false;
    setCargandoProductos(true);
    fetch(`/api/spiff/products?${new URLSearchParams({ brand: form.brand_name })}`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => { if (!cancelado) setProductos(Array.isArray(d) ? d : []); })
      .catch(() => { if (!cancelado) setProductos([]); })
      .finally(() => { if (!cancelado) setCargandoProductos(false); });
    return () => { cancelado = true; };
  }, [modo, form.tipo, form.brand_name, marcas]);

  useEffect(() => {
    // Sin marca = categorías de todas las marcas.
    if (!modo || form.tipo !== "categoria" || (!!form.brand_name && !marcas.includes(form.brand_name) && form.brand_name !== (modo.tipo !== "nueva" ? modo.regla.brand_name : ""))) { setCategorias([]); return; }
    let cancelado = false;
    setCargandoCategorias(true);
    fetch(`/api/spiff/categories?${new URLSearchParams({ brand: form.brand_name })}`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => { if (!cancelado) setCategorias(Array.isArray(d) ? d : []); })
      .catch(() => { if (!cancelado) setCategorias([]); })
      .finally(() => { if (!cancelado) setCargandoCategorias(false); });
    return () => { cancelado = true; };
  }, [modo, form.tipo, form.brand_name, marcas]);

  const meta = parseFloat(form.target_amount);
  const premio = parseFloat(form.spiff_amount);
  const completa = (!!form.brand_name || form.tipo === "categoria") && meta > 0 && premio > 0 && (form.tipo === "marca" || (form.tipo === "producto" ? !!form.product_id : !!form.categ_id));
  const fechasMal = !!form.fecha_inicio && !!form.fecha_fin && form.fecha_fin < form.fecha_inicio;
  // La marca tiene que llamarse igual que en Odoo (salvo la que ya tenía la regla que se edita).
  const marcaOriginal = modo && modo.tipo !== "nueva" ? modo.regla.brand_name : null;
  const marcaDesconocida = marcas.length > 0 && !!form.brand_name && !marcas.includes(form.brand_name) && form.brand_name !== marcaOriginal;

  // Otra regla activa de lo mismo con fechas que se pisan: pagaría dos veces la misma venta.
  const solapadas = useMemo(() => {
    if (!form.brand_name && form.tipo !== "categoria") return [];
    const ini = form.fecha_inicio || "0000-01-01";
    const fin = form.fecha_fin || "9999-12-31";
    const editando = modo?.tipo === "editar" ? modo.regla.id : null;
    return reglas.filter((r) =>
      r.id !== editando && !!r.active &&
      r.brand_name.trim().toLowerCase() === form.brand_name.trim().toLowerCase() &&
      (r.tipo || "marca") === form.tipo &&
      (form.tipo !== "producto" || (r.product_id || null) === (form.product_id || null)) &&
      (form.tipo !== "categoria" || (r.categ_id || null) === (form.categ_id || null)) &&
      (r.fecha_inicio || "0000-01-01") <= fin && (r.fecha_fin || "9999-12-31") >= ini);
  }, [reglas, form, modo]);

  const guardar = async () => {
    if (!completa || fechasMal || marcaDesconocida) return;
    setGuardando(true);
    setError("");
    const cuerpo = {
      company_id: companyId,
      brand_name: form.brand_name,
      tipo: form.tipo,
      product_id: form.tipo === "producto" ? form.product_id : null,
      product_name: form.tipo === "producto" ? form.product_name : null,
      categ_id: form.tipo === "categoria" ? form.categ_id : null,
      categ_name: form.tipo === "categoria" ? form.categ_name : null,
      modo: form.modo,
      target_amount: meta,
      spiff_amount: premio,
      fecha_inicio: form.fecha_inicio || null,
      fecha_fin: form.fecha_fin || null,
    };
    try {
      const r = await fetch("/api/spiff/rules", {
        method: modo?.tipo === "editar" ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(modo?.tipo === "editar" ? { id: modo.regla.id, ...cuerpo } : cuerpo),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok) { setError(j?.error || "No se pudo guardar la regla."); return; }
      onGuardado();
    } catch {
      setError("No se pudo guardar la regla.");
    } finally {
      setGuardando(false);
    }
  };

  const que = form.tipo === "producto" ? (form.product_name || "el producto elegido")
    : form.tipo === "categoria" ? `productos ${form.brand_name || "de cualquier marca"} de la categoría ${form.categ_name || "elegida"} (y sus subcategorías)`
    : (form.brand_name ? `cualquier producto ${form.brand_name}` : "la marca elegida");
  const ejemplo = meta > 0 && premio > 0 ? meta * 2.4 : 0;

  return (
    <Dialog open={!!modo} onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{modo?.tipo === "editar" ? "Editar regla" : modo?.tipo === "duplicar" ? "Copiar regla" : "Nueva regla de spiff"}</DialogTitle>
          <DialogDescription>Sede: {nombreSede(companyId) || "—"}. La regla se aplica a las facturas de Odoo de los vendedores de esta sede.</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <Paso n={1} titulo="¿Qué se premia?">
            <div className="space-y-2">
              <Segmento valor={form.tipo} opciones={[["marca", "Toda una marca"], ["categoria", "Una categoría"], ["producto", "Un producto"]]} onCambio={(v) => setForm((f) => ({ ...f, tipo: v, product_id: null, product_name: "", categ_id: null, categ_name: "" }))} />
              <input
                list="spiff-marcas"
                value={form.brand_name}
                onChange={(e) => setForm((f) => ({ ...f, brand_name: e.target.value, product_id: null, product_name: "", categ_id: null, categ_name: "" }))}
                placeholder={!marcas.length ? "Cargando marcas…" : form.tipo === "categoria" ? "Todas las marcas (o escribe una)" : "Escribe o elige la marca"}
                className={campo}
              />
              <datalist id="spiff-marcas">{marcas.map((m) => <option key={m} value={m} />)}</datalist>
              {marcaDesconocida && (
                <p className="text-xs text-amber-700">Elige una marca de la lista: tiene que llamarse igual que en Odoo.</p>
              )}
              {form.tipo === "categoria" && (
                <select
                  value={form.categ_id ?? ""}
                  onChange={(e) => {
                    const c = categorias.find((x) => x.id === Number(e.target.value));
                    setForm((f) => ({ ...f, categ_id: c?.id ?? null, categ_name: c?.name ?? "" }));
                  }}
                  disabled={cargandoCategorias}
                  className={campo}
                >
                  <option value="">
                    {cargandoCategorias ? "Cargando categorías…" : categorias.length ? "Elige la categoría" : "Sin productos a la venta de esa marca"}
                  </option>
                  {form.categ_id && !categorias.some((c) => c.id === form.categ_id) && <option value={form.categ_id}>{form.categ_name}</option>}
                  {categorias.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.productos})</option>)}
                </select>
              )}
              {form.tipo === "producto" && (
                <select
                  value={form.product_id ?? ""}
                  onChange={(e) => {
                    const p = productos.find((x) => x.id === Number(e.target.value));
                    setForm((f) => ({ ...f, product_id: p?.id ?? null, product_name: p?.name ?? "" }));
                  }}
                  disabled={!form.brand_name || cargandoProductos}
                  className={campo}
                >
                  <option value="">
                    {!form.brand_name ? "Primero elige la marca" : cargandoProductos ? "Cargando productos…" : productos.length ? "Elige el producto" : "Sin productos a la venta de esa marca"}
                  </option>
                  {form.product_id && !productos.some((p) => p.id === form.product_id) && <option value={form.product_id}>{form.product_name}</option>}
                  {productos.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              )}
            </div>
          </Paso>

          <Paso n={2} titulo="¿Cómo se mide la meta?">
            <Segmento valor={form.modo} opciones={[["monto", "Monto vendido (sin IVA)"], ["cantidad", "Unidades vendidas"]]} onCambio={(v) => setForm((f) => ({ ...f, modo: v }))} />
          </Paso>

          <Paso n={3} titulo="Meta y premio">
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-xs text-slate-500">Cada {form.modo === "cantidad" ? "(unidades)" : "($ sin IVA)"}</span>
                <input type="number" min={0} value={form.target_amount} onChange={(e) => setForm((f) => ({ ...f, target_amount: e.target.value }))} placeholder={form.modo === "cantidad" ? "10" : "5000"} className={campo} />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-slate-500">Paga al vendedor ($)</span>
                <input type="number" min={0} value={form.spiff_amount} onChange={(e) => setForm((f) => ({ ...f, spiff_amount: e.target.value }))} placeholder="50" className={campo} />
              </label>
            </div>
          </Paso>

          <Paso n={4} titulo="¿Cuándo aplica?">
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-xs text-slate-500">Desde</span>
                <input type="date" value={form.fecha_inicio} onChange={(e) => setForm((f) => ({ ...f, fecha_inicio: e.target.value }))} className={campo} />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-slate-500">Hasta</span>
                <input type="date" value={form.fecha_fin} onChange={(e) => setForm((f) => ({ ...f, fecha_fin: e.target.value }))} className={campo} />
              </label>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[["Este mes", mesActual()], ["Mes siguiente", moverMes(mesActual(), 1)]].map(([label, m]) => (
                <button key={label} type="button" onClick={() => { const r = rangoMes(m); setForm((f) => ({ ...f, fecha_inicio: r.inicio, fecha_fin: r.fin })); }} className="h-7 px-2.5 rounded-lg bg-slate-100 text-xs font-medium text-slate-600 hover:bg-slate-200">
                  {label}
                </button>
              ))}
              <button type="button" onClick={() => setForm((f) => ({ ...f, fecha_fin: "" }))} className="h-7 px-2.5 rounded-lg bg-slate-100 text-xs font-medium text-slate-600 hover:bg-slate-200">Sin fecha de fin</button>
            </div>
            {fechasMal && <p className="mt-1 text-xs text-red-600">La fecha de fin es anterior a la de inicio.</p>}
          </Paso>

          <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 text-sm text-slate-700 space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">Así queda la regla</p>
            {completa ? (
              <>
                <p className="font-semibold text-slate-900">{fraseRegla({ modo: form.modo, target_amount: meta, spiff_amount: premio })}, vendiendo {que}.</p>
                <p className="text-xs text-slate-600">{vigenciaRegla({ fecha_inicio: form.fecha_inicio || null, fecha_fin: form.fecha_fin || null })}.</p>
                <p className="text-xs text-slate-600">
                  Ejemplo: si un vendedor vende {enModo(form.modo, ejemplo, 0)} en el mes, completa {Math.floor(ejemplo / meta)} metas y cobra {usd(Math.floor(ejemplo / meta) * premio, 0)}. Lo que pasa de la última meta no se paga, y las notas de crédito restan.
                </p>
              </>
            ) : (
              <p className="text-xs text-slate-500">Completa los pasos para ver la regla en palabras.</p>
            )}
          </div>

          {solapadas.length > 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-100/60 p-3 text-xs text-amber-900">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>Ya hay otra regla activa de lo mismo con fechas que se cruzan ({solapadas.map((r) => vigenciaRegla(r).toLowerCase()).join("; ")}). La misma venta pagaría las dos.</span>
            </div>
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex justify-end gap-2">
            <button onClick={onCerrar} className="h-10 px-4 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50">Cancelar</button>
            <button
              onClick={guardar}
              disabled={!completa || fechasMal || guardando || marcaDesconocida}
              className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-amber-600 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-40"
            >
              {guardando && <Loader2 size={14} className="animate-spin" />}
              {modo?.tipo === "editar" ? "Guardar cambios" : "Crear regla"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";

const CLAVE_AYUDA = "spiff-ayuda-cerrada-v1";

/** Mostrar u ocultar la explicación; cerrada se recuerda en este navegador. */
export function useAyudaSpiff() {
  const [ayuda, setAyuda] = useState(false);
  useEffect(() => {
    try { setAyuda(localStorage.getItem(CLAVE_AYUDA) !== "1"); } catch { setAyuda(true); }
  }, []);
  return {
    ayuda,
    abrirAyuda: () => setAyuda(true),
    cerrarAyuda: () => {
      setAyuda(false);
      try { localStorage.setItem(CLAVE_AYUDA, "1"); } catch { /* sin almacenamiento */ }
    },
  };
}

/** Cómo funciona el spiff, en tres pasos y con un ejemplo. */
export default function AyudaSpiff({ onCerrar }: { onCerrar: () => void }) {
  return (
    <div className="relative rounded-2xl border border-amber-200 bg-amber-50/60 p-4 sm:p-5">
      <button onClick={onCerrar} className="absolute right-3 top-3 p-1 rounded-lg text-slate-400 hover:bg-white hover:text-slate-600" aria-label="Cerrar la explicación"><X size={16} /></button>
      <p className="text-sm font-semibold text-slate-900">Cómo funciona el spiff</p>
      <ol className="mt-3 grid gap-3 sm:grid-cols-3 text-sm text-slate-700">
        <li className="rounded-xl bg-white p-3 border border-amber-100">
          <span className="text-xs font-bold text-amber-700">1 · La regla</span>
          <p className="mt-1">Gerencia define qué se premia (una marca, una categoría de esa marca o un producto), la meta (monto sin IVA o unidades), cuánto paga cada meta y entre qué fechas.</p>
        </li>
        <li className="rounded-xl bg-white p-3 border border-amber-100">
          <span className="text-xs font-bold text-amber-700">2 · Las ventas</span>
          <p className="mt-1">Cada mes se suman las facturas de Odoo de cada vendedor de esa marca o producto, dentro de las fechas de la regla. Las notas de crédito restan.</p>
        </li>
        <li className="rounded-xl bg-white p-3 border border-amber-100">
          <span className="text-xs font-bold text-amber-700">3 · El pago</span>
          <p className="mt-1">Se paga por cada meta completa. Ej.: meta $5.000 que paga $50; vendió $12.300 → 2 metas → <b>$100</b>. Los $2.300 que sobran no pagan.</p>
        </li>
      </ol>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import { Boxes, Tag } from "lucide-react";
import { Luz } from "@/components/rotacion-inventario/comunes";
import PantallaRotacion from "@/components/rotacion-inventario/PantallaRotacion";
import ModuloPromociones from "@/components/rotacion-inventario/ModuloPromociones";

/**
 * Rotación de inventario: dos módulos en una pantalla. «Inventario general» es
 * el de siempre (semáforo por días sin venta, plan de 90 días, solicitudes a
 * las marcas); «Productos en promoción» mide lo que se cargó como promoción.
 * El módulo elegido queda en la URL (?modulo=promociones) y cada uno se carga
 * la primera vez que se abre y se queda montado.
 */

type Modulo = "inventario" | "promociones";

const MODULOS: { value: Modulo; titulo: string; detalle: string; icono: typeof Boxes }[] = [
  {
    value: "inventario",
    titulo: "Inventario general",
    detalle: "Días sin venta de todo lo que tiene stock, plan de 90 días y apoyo de las marcas",
    icono: Boxes,
  },
  {
    value: "promociones",
    titulo: "Productos en promoción",
    detalle: "Rotación de lo que está en promo, cargado desde Excel o PDF",
    icono: Tag,
  },
];

export default function RotacionInventario() {
  const [modulo, setModulo] = useState<Modulo | null>(null);
  const [abiertos, setAbiertos] = useState<Set<Modulo>>(new Set());

  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get("modulo") === "promociones" ? "promociones" : "inventario";
    setModulo(m);
    setAbiertos(new Set([m]));
  }, []);

  const elegir = (m: Modulo) => {
    setModulo(m);
    setAbiertos((a) => new Set(a).add(m));
    const url = new URL(window.location.href);
    if (m === "inventario") url.searchParams.delete("modulo");
    else url.searchParams.set("modulo", m);
    window.history.replaceState(null, "", url);
  };

  return (
    <div>
      <div className="p-3 sm:p-6 pb-0 sm:pb-0 space-y-4">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-3">
          <span className="flex flex-col gap-1 rounded-lg bg-slate-800 p-1.5" aria-hidden>
            <Luz color="rojo" />
            <Luz color="amarillo" />
            <Luz color="verde" />
          </span>
          Rotación de inventario
        </h1>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" role="tablist" aria-label="Módulo">
          {MODULOS.map((m) => {
            const activo = modulo === m.value;
            const Icono = m.icono;
            return (
              <button
                key={m.value}
                role="tab"
                aria-selected={activo}
                onClick={() => elegir(m.value)}
                className={`flex items-start gap-3 rounded-xl border p-3 sm:p-4 text-left transition ${
                  activo ? "border-slate-800 bg-slate-800 text-white shadow-sm" : "bg-white hover:border-slate-400"
                }`}
              >
                <Icono className={`h-5 w-5 mt-0.5 shrink-0 ${activo ? "text-white" : "text-slate-500"}`} />
                <span className="min-w-0">
                  <span className="block font-semibold">{m.titulo}</span>
                  <span className={`block text-xs mt-0.5 ${activo ? "text-slate-300" : "text-slate-500"}`}>{m.detalle}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      {abiertos.has("inventario") && (
        <div className={modulo === "inventario" ? "" : "hidden"}>
          <PantallaRotacion />
        </div>
      )}
      {abiertos.has("promociones") && (
        <div className={`pt-5 ${modulo === "promociones" ? "" : "hidden"}`}>
          <ModuloPromociones />
        </div>
      )}
    </div>
  );
}

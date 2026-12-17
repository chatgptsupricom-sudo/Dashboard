"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Truck } from "lucide-react";
import { useAuthStore } from "@/lib/stores/auth.store";
import { rutaMetodoRetiro, type FacturadoSinMetodo } from "@/lib/ventas/metodoFacturadosTipos";

/**
 * Franja fija debajo de la barra de arriba mientras haya pedidos facturados sin
 * método de retiro (lib/ventas/metodoFacturados.ts): al vendedor los suyos, al
 * Asistente de Ventas los de su sede. Cada 2 min (Almacén tiene la mercancía
 * lista en menos de una hora) y al guardar un método.
 */
export const EVENTO_METODO_GUARDADO = "metodo-retiro-guardado";
const ROLES = ["vendedor", "seller", "asistente de ventas"];

export function AvisoMetodoRetiro() {
  const t = useTranslations("metodoRetiro");
  const locale = (useParams()?.locale as string) || "es";
  const { user } = useAuthStore();
  const rol = String((user as any)?.role || "").toLowerCase().trim();
  const ruta = ROLES.includes(rol) ? rutaMetodoRetiro(rol) : null;
  const [pedidos, setPedidos] = useState<FacturadoSinMetodo[]>([]);

  useEffect(() => {
    if (!ruta) return;
    let vigente = true;
    const cargar = () =>
      fetch("/api/ventas/metodo-retiro/facturados", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { if (vigente && j?.success) setPedidos(j.pedidos); })
        .catch(() => {});
    cargar();
    const id = setInterval(cargar, 2 * 60_000);
    window.addEventListener(EVENTO_METODO_GUARDADO, cargar);
    return () => {
      vigente = false;
      clearInterval(id);
      window.removeEventListener(EVENTO_METODO_GUARDADO, cargar);
    };
  }, [ruta]);

  if (!ruta || !pedidos.length) return null;
  const nombres = pedidos.slice(0, 3).map((p) => `${p.pedido} (${p.cliente})`).join(", ");
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800 sm:px-6">
      <Truck size={16} className="shrink-0" />
      <span className="min-w-0 flex-1">
        <b>{t("aviso_facturados", { n: pedidos.length })}</b>{" "}
        <span className="hidden sm:inline">{t("aviso_facturados_texto")} </span>
        <span className="hidden text-red-700/80 sm:inline">
          {nombres}
          {pedidos.length > 3 && ` ${t("aviso_y_mas", { n: pedidos.length - 3 })}`}
        </span>
      </span>
      <Link href={`/${locale}${ruta}`} className="shrink-0 rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-700">
        {t("aviso_boton")}
      </Link>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlarmClock, ChevronRight, Inbox, Loader2, Phone, RefreshCw, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { fechaCorta } from "@/lib/fecha";
import { PlazoBadge } from "@/components/rma/PlazoBadge";
import { NOMBRES_SUCURSAL } from "@/lib/servicio-tecnico/sucursales";
import type { CasoConPlazo } from "@/lib/rma/plazosCasos";

/**
 * Equipos por llegar de los clientes del vendedor: el cliente abrió el ticket
 * de servicio técnico y todavía no mandó el equipo (GET
 * /api/vendedores/rma/por-llegar, lib/rma/porLlegarVendedor.ts). Los más
 * viejos primero: son los que hay que recordarle al cliente. Desde los
 * `dias_aviso` días hábiles salen marcados (y le llega el correo).
 */
export function EquiposPorLlegar() {
  const t = useTranslations("rmaVendedor.por_llegar");
  const params = useParams();
  const locale = (params?.locale as string) || "es";

  const [casos, setCasos] = useState<CasoConPlazo[]>([]);
  const [diasAviso, setDiasAviso] = useState(3);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  const [soloAtrasados, setSoloAtrasados] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const res = await fetch("/api/vendedores/rma/por-llegar", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error();
      setCasos(json.casos || []);
      setDiasAviso(Number(json.dias_aviso) || 3);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
    const id = setInterval(cargar, 5 * 60_000);
    return () => clearInterval(id);
  }, [cargar]);

  const atrasado = useCallback((c: CasoConPlazo) => (c.plazo.porLlegar?.dias ?? 0) >= diasAviso, [diasAviso]);
  const atrasados = casos.filter(atrasado).length;

  const visibles = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return casos.filter(
      (c) =>
        (!soloAtrasados || atrasado(c)) &&
        (!q ||
          [c.case_number, c.client_name, c.producto, c.serial, c.invoice_number, c.brand].some((v) =>
            String(v ?? "").toLowerCase().includes(q),
          )),
    );
  }, [casos, busqueda, soloAtrasados, atrasado]);

  return (
    <div className="px-3 py-4 sm:p-6 lg:p-8 space-y-4 sm:space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="flex items-start gap-3">
          <div className="shrink-0 p-2.5 sm:p-3 rounded-2xl bg-gradient-to-br from-violet-500 to-indigo-500 shadow-md shadow-violet-500/20">
            <Inbox className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 leading-tight">{t("titulo")}</h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">{t("descripcion", { dias: diasAviso })}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-72">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <Input
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder={t("buscar")}
              className="pl-9 bg-white"
            />
          </div>
          <button
            type="button"
            onClick={() => cargar()}
            aria-label={t("recargar")}
            className="p-2 rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!cargando && casos.length > 0 && (
        <div className="flex flex-wrap gap-2 text-sm">
          <button
            type="button"
            onClick={() => setSoloAtrasados(false)}
            aria-pressed={!soloAtrasados}
            className={`rounded-full px-3 py-1 font-medium ${!soloAtrasados ? "bg-violet-600 text-white" : "bg-violet-100 text-violet-700"}`}
          >
            {t("total", { n: casos.length })}
          </button>
          {atrasados > 0 && (
            <button
              type="button"
              onClick={() => setSoloAtrasados(true)}
              aria-pressed={soloAtrasados}
              className={`rounded-full px-3 py-1 font-medium ${soloAtrasados ? "bg-amber-600 text-white" : "bg-amber-100 text-amber-800"}`}
            >
              {t("atrasados", { n: atrasados, dias: diasAviso })}
            </button>
          )}
        </div>
      )}

      {cargando ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
        </div>
      ) : error && !casos.length ? (
        <div className="rounded-3xl bg-white py-16 text-center text-sm text-red-600 shadow-sm">{t("error")}</div>
      ) : visibles.length === 0 ? (
        <div className="rounded-3xl bg-white py-16 text-center text-sm text-slate-400 shadow-sm">
          {busqueda || soloAtrasados ? t("sin_resultados") : t("vacio")}
        </div>
      ) : (
        <div className="space-y-2">
          {visibles.map((c) => {
            const tarde = atrasado(c);
            return (
              <div
                key={c.id}
                className={`flex items-center gap-3 rounded-2xl border bg-white px-4 py-3 transition-colors ${
                  tarde ? "border-amber-300 hover:border-amber-400" : "border-slate-200 hover:border-violet-300"
                }`}
              >
                <Link href={`/${locale}/vendedores/casos-rma/${c.id}`} className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono font-bold text-violet-700">#{c.case_number}</span>
                    <span className="text-[11px] text-slate-400">{t("ticket_del", { fecha: fechaCorta(c.created_at) })}</span>
                    {c.company_id && NOMBRES_SUCURSAL[c.company_id] && (
                      <span className="text-[11px] text-slate-400">· {NOMBRES_SUCURSAL[c.company_id]}</span>
                    )}
                    {tarde && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase text-amber-700">
                        <AlarmClock className="w-3 h-3" />
                        {t("recordar")}
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-semibold text-slate-900 truncate mt-0.5">{c.client_name}</p>
                  <p className="text-xs text-slate-500 truncate">
                    {c.producto}
                    {c.brand ? ` · ${c.brand}` : ""}
                    {c.serial ? ` · ${c.serial}` : ""}
                    {c.invoice_number ? ` · ${t("factura")} ${c.invoice_number}` : ""}
                  </p>
                </Link>
                {c.client_phone && (
                  <a
                    href={`tel:${c.client_phone}`}
                    className="hidden sm:inline-flex items-center gap-1 text-xs text-slate-500 hover:text-violet-700 shrink-0"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    {c.client_phone}
                  </a>
                )}
                <PlazoBadge plazo={c.plazo} />
                <Link href={`/${locale}/vendedores/casos-rma/${c.id}`} aria-label={t("ver_caso")}>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </Link>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

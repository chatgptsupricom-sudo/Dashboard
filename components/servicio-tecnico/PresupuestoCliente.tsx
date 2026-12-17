"use client";

import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";

/**
 * Presupuesto previo en el enlace de seguimiento del cliente
 * (/servicio-tecnico/<sucursal>/consultar?token=…): lo ve y lo acepta o lo
 * rechaza. API pública app/api/servicio-tecnico/presupuesto/[token].
 */

type Presupuesto = {
  id: number;
  numero: number;
  estado: "enviado" | "aceptado" | "rechazado";
  moneda: string;
  total: number;
  cobra_diagnostico: boolean;
  monto_si_rechaza: number;
  nota: string | null;
  enviado_at: string | null;
  responder_antes: string | null;
  respondido_at: string | null;
  respuesta_nombre: string | null;
  lineas: { tipo: string; concepto: string; producto: string | null; cantidad: number; precio: number; subtotal: number }[];
};

export default function PresupuestoCliente({ token, locale }: { token: string; locale: string }) {
  const t = useTranslations("servicioTecnico.presupuesto");
  const [p, setP] = useState<Presupuesto | null>(null);
  const [eleccion, setEleccion] = useState<"aceptar" | "rechazar" | null>(null);
  const [nombre, setNombre] = useState("");
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const formatoLocal = locale === "en" ? "en-US" : "es-VE";
  const dinero = (n: number, moneda: string) =>
    `${moneda} ${n.toLocaleString(formatoLocal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fecha = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleString(formatoLocal, { timeZone: "America/Caracas", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" })
      : "";

  const cargar = useCallback(async () => {
    try {
      const r = await fetch(`/api/servicio-tecnico/presupuesto/${encodeURIComponent(token)}`);
      const j = await r.json();
      if (r.ok) setP(j.presupuesto || null);
    } catch {
      /* sin presupuesto: no se muestra nada */
    }
  }, [token]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  // El correo trae #presupuesto: se baja hasta aquí cuando aparece.
  useEffect(() => {
    if (p && typeof window !== "undefined" && window.location.hash === "#presupuesto") {
      document.getElementById("presupuesto")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [p]);

  if (!p) return null;

  async function responder() {
    if (!eleccion || !p) return;
    setEnviando(true);
    setError(null);
    try {
      const r = await fetch(`/api/servicio-tecnico/presupuesto/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: p.id, respuesta: eleccion, nombre, motivo }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || t("error"));
      setP(j.presupuesto || null);
      setEleccion(null);
    } catch (e: any) {
      setError(e.message || t("error"));
      await cargar();
    } finally {
      setEnviando(false);
    }
  }

  const tipoTexto = (tipo: string) => {
    const k = `tipo_${tipo}`;
    return t.has(k) ? t(k) : tipo;
  };

  return (
    <div className="pt-panel" id="presupuesto">
      <p className="pt-panel__eyebrow">{t("titulo")}</p>
      <p className="mt-1 text-sm text-[color:var(--portal-muted)]">
        {p.estado === "enviado" ? t("intro") : t("intro_respondido")}
      </p>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase text-[color:var(--portal-muted)]">
              <th className="py-2 pr-2 font-semibold">{t("concepto")}</th>
              <th className="py-2 px-2 text-right font-semibold">{t("cantidad")}</th>
              <th className="py-2 pl-2 text-right font-semibold">{t("subtotal")}</th>
            </tr>
          </thead>
          <tbody>
            {p.lineas.map((l, i) => (
              <tr key={i} className="border-t border-slate-200/70 align-top">
                <td className="py-2 pr-2">
                  <span className="block text-[11px] font-semibold uppercase text-[color:var(--portal-muted)]">{tipoTexto(l.tipo)}</span>
                  {l.concepto}
                  {l.producto && <span className="block text-xs text-[color:var(--portal-muted)]">{l.producto}</span>}
                </td>
                <td className="py-2 px-2 text-right tabular-nums">{l.cantidad}</td>
                <td className="py-2 pl-2 text-right tabular-nums">{dinero(l.subtotal, p.moneda)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-300">
              <td colSpan={2} className="py-3 pr-2 text-right font-bold">{t("total")}</td>
              <td className="py-3 pl-2 text-right text-base font-bold tabular-nums">{dinero(p.total, p.moneda)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {p.nota && <p className="mt-2 text-sm whitespace-pre-line">{p.nota}</p>}
      {p.cobra_diagnostico && p.monto_si_rechaza > 0 && (
        <p className="mt-3 text-sm text-[color:var(--portal-muted)]">{t("si_rechaza_cobra", { monto: dinero(p.monto_si_rechaza, p.moneda) })}</p>
      )}

      {p.estado === "enviado" && (
        <div className="mt-5 space-y-4">
          {p.responder_antes && <p className="text-sm font-medium">{t("responder_antes", { fecha: fecha(p.responder_antes) })}</p>}

          {!eleccion ? (
            <div className="flex flex-col gap-3 sm:flex-row">
              <button type="button" className="pt-cta sm:flex-1" onClick={() => setEleccion("aceptar")}>
                {t("aceptar")}
              </button>
              <button
                type="button"
                className="sm:flex-1 rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold hover:bg-slate-50"
                onClick={() => setEleccion("rechazar")}
              >
                {t("rechazar")}
              </button>
            </div>
          ) : (
            <div className="space-y-4 rounded-xl border border-slate-200 p-4">
              <p className="text-sm font-semibold">
                {eleccion === "aceptar" ? t("confirmar_aceptar", { total: dinero(p.total, p.moneda) }) : t("confirmar_rechazar")}
              </p>
              <div>
                <label className="pt-label">{t("nombre")}</label>
                <input className="pt-input" value={nombre} maxLength={120} onChange={(e) => setNombre(e.target.value)} autoComplete="name" />
              </div>
              {eleccion === "rechazar" && (
                <div>
                  <label className="pt-label">{t("motivo")}</label>
                  <textarea className="pt-input" rows={2} maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
                </div>
              )}
              {error && <p className="pt-error">{error}</p>}
              <div className="flex flex-col gap-3 sm:flex-row">
                <button type="button" className="pt-cta sm:flex-1" disabled={enviando || nombre.trim().length < 3} onClick={responder}>
                  {enviando && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                  {eleccion === "aceptar" ? t("confirmar_boton_aceptar") : t("confirmar_boton_rechazar")}
                </button>
                <button
                  type="button"
                  className="sm:flex-1 rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold hover:bg-slate-50"
                  disabled={enviando}
                  onClick={() => {
                    setEleccion(null);
                    setError(null);
                  }}
                >
                  {t("volver")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {p.estado === "aceptado" && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p>{t("aceptado", { nombre: p.respuesta_nombre || "", fecha: fecha(p.respondido_at) })}</p>
        </div>
      )}
      {p.estado === "rechazado" && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <p>{t("rechazado", { nombre: p.respuesta_nombre || "", fecha: fecha(p.respondido_at) })}</p>
        </div>
      )}
    </div>
  );
}

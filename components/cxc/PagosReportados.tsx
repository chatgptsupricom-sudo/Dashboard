"use client";

import { Aviso, EstadoCarga, Tarjeta, useDatosAdmin } from "@/components/administracion/comunes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { PagoReportado } from "@/lib/cxc/pagosReportados";
import { useAuthStore } from "@/lib/stores/auth.store";
import { CheckCircle2, FileText, Loader2, RotateCcw, Wallet, XCircle } from "lucide-react";
import { useMemo, useState } from "react";

// Pagos que reportan los clientes desde «Mi cuenta» de la tienda web (lib/cxc/pagosReportados.ts): Cuentas por Cobrar
// los revisa contra el banco, los registra en Odoo como siempre y aquí los marca «Aplicado» o «Rechazar» (el motivo
// lo ve el cliente). Si las facturas quedan pagadas en Odoo, el pago se aplica solo.

type Estado = "por_revisar" | "aplicado" | "rechazado" | "";
type Datos = {
  success: true;
  data: { companyIds: number[]; pagos: PagoReportado[]; conteo: Record<"por_revisar" | "aplicado" | "rechazado", number>; odooFallo: boolean };
};

const SEDE: Record<number, string> = { 9: "Valencia", 10: "Caracas", 7: "Panamá" };
const SEDES = [
  { value: "", label: "Todas las sedes" },
  { value: "valencia", label: "Valencia" },
  { value: "caracas", label: "Caracas" },
  { value: "panama", label: "Panamá" },
];
const PESTANAS: { id: Estado; nombre: string }[] = [
  { id: "por_revisar", nombre: "Por revisar" },
  { id: "aplicado", nombre: "Aplicados" },
  { id: "rechazado", nombre: "Rechazados" },
  { id: "", nombre: "Todos" },
];
const COLOR: Record<string, string> = {
  por_revisar: "bg-amber-100 text-amber-800",
  aplicado: "bg-emerald-100 text-emerald-800",
  rechazado: "bg-red-100 text-red-800",
};

const dinero = (n: number, moneda = "USD") =>
  `${moneda === "USD" ? "$" : `${moneda} `}${Number(n || 0).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dia = (f: string) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}${f.length > 10 ? f.slice(10) : ""}` : "");

/** Lo que leyó la IA del comprobante, si no cuadra con lo que escribió el cliente. */
function diferenciasIA(p: PagoReportado): string[] {
  const l = p.leido;
  if (!l) return [];
  const d: string[] = [];
  const ref = (r: unknown) => String(r ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^0+/, "");
  if (l.monto && Math.abs(Number(l.monto) - p.monto) >= 0.01) d.push(`monto ${dinero(Number(l.monto), l.moneda || p.moneda)}`);
  if (l.referencia && ref(l.referencia) !== ref(p.referencia)) d.push(`referencia ${l.referencia}`);
  if (l.fecha && l.fecha !== p.fecha) d.push(`fecha ${dia(l.fecha)}`);
  return d;
}

export default function PagosReportados() {
  const { user } = useAuthStore();
  const eligeSede = String((user as any)?.role || "").toLowerCase().trim() === "superadmin";
  const [empresa, setEmpresa] = useState("");
  const [estado, setEstado] = useState<Estado>("por_revisar");
  const { datos, cargando, error, recargar } = useDatosAdmin<Datos>(
    "/api/superadmin/cuentas-por-cobrar/pagos-reportados",
    eligeSede ? empresa : "",
    "",
    `&estado=${estado}`,
  );
  const pagos = useMemo(() => datos?.data.pagos ?? [], [datos]);
  const conteo = datos?.data.conteo;
  const variasSedes = (datos?.data.companyIds.length ?? 0) > 1;

  const [decision, setDecision] = useState<{ pago: PagoReportado; accion: "aplicar" | "rechazar" } | null>(null);
  const [texto, setTexto] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [falla, setFalla] = useState("");

  const guardar = async (pago: PagoReportado, accion: "aplicar" | "rechazar" | "reabrir", t = "") => {
    setGuardando(true);
    setFalla("");
    try {
      const r = await fetch(`/api/superadmin/cuentas-por-cobrar/pagos-reportados/${pago.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accion, texto: t }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "No se pudo guardar");
      setDecision(null);
      setTexto("");
      recargar();
    } catch (e: any) {
      setFalla(e.message || "No se pudo guardar");
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
            <Wallet className="h-7 w-7 text-blue-600" />
            Pagos reportados
          </h1>
          <p className="text-gray-500 text-sm">
            Los pagos que avisan los clientes desde Mi cuenta de la tienda web, con su comprobante. Revísalos contra el banco, regístralos en Odoo y márcalos aquí.
          </p>
        </div>
        {eligeSede && (
          <select value={empresa} onChange={(e) => setEmpresa(e.target.value)} className="border rounded-lg px-3 py-2 text-sm bg-white" aria-label="Sede">
            {SEDES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        )}
      </div>

      {conteo && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Tarjeta titulo="Por revisar" valor={String(conteo.por_revisar)} tono={conteo.por_revisar ? "ambar" : "neutro"} detalle="Esperan que Cuentas por Cobrar los revise" />
          <Tarjeta titulo="Aplicados" valor={String(conteo.aplicado)} tono="verde" detalle="A mano o porque la factura quedó pagada en Odoo" />
          <Tarjeta titulo="Rechazados" valor={String(conteo.rechazado)} detalle="El cliente ve el motivo en Mi cuenta" />
        </div>
      )}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Estado">
        {PESTANAS.map((p) => (
          <button
            key={p.id || "todos"}
            role="tab"
            aria-selected={estado === p.id}
            onClick={() => setEstado(p.id)}
            className={`px-3.5 py-1.5 rounded-full text-sm font-medium border transition ${estado === p.id ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 hover:bg-slate-50"}`}
          >
            {p.nombre}
            {p.id && conteo ? <span className="ml-1.5 opacity-70">{conteo[p.id]}</span> : null}
          </button>
        ))}
      </div>

      {datos?.data.odooFallo && <Aviso>Odoo no respondió: no se ve el saldo de hoy de las facturas. Lo demás está al día.</Aviso>}

      {(cargando && !datos) || error ? (
        <EstadoCarga cargando={cargando && !datos} error={error} texto="Cargando los pagos reportados…" />
      ) : pagos.length === 0 ? (
          <div className="border rounded-xl bg-white p-10 text-center text-gray-500 text-sm">
            {estado === "por_revisar" ? "No hay pagos por revisar." : "No hay pagos en esta lista."}
          </div>
        ) : (
          <ul className="space-y-3">
            {pagos.map((p) => {
              const difs = diferenciasIA(p);
              const pagadas = p.facturas.filter((f) => f.saldoHoy !== null && Math.abs(f.saldoHoy) < 0.01).length;
              return (
                <li key={p.id} className="border rounded-xl bg-white p-4 sm:p-5 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-gray-500">
                        {p.numero} · reportado el {dia(p.creado)}{variasSedes ? ` · ${SEDE[p.companyId] || p.companyId}` : ""}
                      </p>
                      <p className="font-semibold text-gray-900 break-words">{p.empresa}</p>
                      <p className="text-xs text-gray-500 break-all">{[p.documento, p.correo].filter(Boolean).join(" · ")}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xl font-bold tabular-nums">{dinero(p.monto, p.moneda)}</p>
                      <span className={`inline-block mt-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${COLOR[p.estado] || ""}`}>{p.estadoNombre}</span>
                    </div>
                  </div>

                  <dl className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 text-sm">
                    <div><dt className="text-xs text-gray-500">Método</dt><dd className="font-medium">{p.metodo}{p.banco ? ` · ${p.banco}` : ""}</dd></div>
                    <div><dt className="text-xs text-gray-500">Referencia</dt><dd className="font-medium break-all">{p.referencia || "—"}</dd></div>
                    <div><dt className="text-xs text-gray-500">Fecha del pago</dt><dd className="font-medium">{dia(p.fecha)}</dd></div>
                    <div>
                      <dt className="text-xs text-gray-500">Comprobante</dt>
                      <dd>
                        {p.tieneArchivo ? (
                          <a className="text-blue-600 hover:underline inline-flex items-center gap-1 font-medium" href={`/api/superadmin/cuentas-por-cobrar/pagos-reportados/${p.id}/archivo`} target="_blank" rel="noopener noreferrer">
                            <FileText className="h-4 w-4" /> Ver comprobante
                          </a>
                        ) : (
                          <span className="text-gray-500">Sin comprobante (efectivo)</span>
                        )}
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-3 rounded-lg bg-slate-50 border p-3">
                    <p className="text-xs font-semibold text-gray-600 mb-1.5">
                      {p.facturas.length === 1 ? "Factura" : `${p.facturas.length} facturas`}
                      {p.estado === "por_revisar" && pagadas > 0 ? ` · ${pagadas} ya sin saldo en Odoo` : ""}
                    </p>
                    <ul className="flex flex-wrap gap-2">
                      {p.facturas.map((f) => (
                        <li key={f.id} className="text-xs bg-white border rounded-md px-2 py-1">
                          <span className="font-medium">{f.numero}</span>
                          <span className="text-gray-500"> · saldo al reportar {dinero(f.saldoAlReportar)}</span>
                          {f.saldoHoy !== null && <span className={Math.abs(f.saldoHoy) < 0.01 ? "text-emerald-700" : "text-gray-700"}> · hoy {dinero(f.saldoHoy)}</span>}
                        </li>
                      ))}
                    </ul>
                  </div>

                  {difs.length > 0 && (
                    <p className="mt-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
                      En el comprobante se leyó {difs.join(", ")}: revísalo antes de aplicarlo.
                    </p>
                  )}
                  {p.nota && <p className="mt-2 text-sm text-gray-700"><span className="text-gray-500">Nota del cliente:</span> {p.nota}</p>}
                  {p.estado === "rechazado" && p.motivoRechazo && <p className="mt-2 text-sm text-red-700"><span className="font-medium">Motivo del rechazo:</span> {p.motivoRechazo}</p>}
                  {p.estado === "aplicado" && p.notaCxc && <p className="mt-2 text-sm text-gray-700"><span className="text-gray-500">Nota:</span> {p.notaCxc}</p>}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-gray-500">
                      {p.estado !== "por_revisar" && p.revisadoEl
                        ? p.aplicadoAuto
                          ? `Aplicado solo el ${dia(p.revisadoEl)}: las facturas quedaron sin saldo en Odoo`
                          : `${p.estadoNombre} por ${p.revisadoPor} el ${dia(p.revisadoEl)}`
                        : ""}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {p.estado === "por_revisar" ? (
                        <>
                          <Button size="sm" variant="outline" className="text-red-700 border-red-200 hover:bg-red-50" onClick={() => { setDecision({ pago: p, accion: "rechazar" }); setTexto(""); setFalla(""); }}>
                            <XCircle className="h-4 w-4 mr-1" /> Rechazar
                          </Button>
                          <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => { setDecision({ pago: p, accion: "aplicar" }); setTexto(""); setFalla(""); }}>
                            <CheckCircle2 className="h-4 w-4 mr-1" /> Aplicado
                          </Button>
                        </>
                      ) : (
                        <Button size="sm" variant="ghost" disabled={guardando} onClick={() => guardar(p, "reabrir")}>
                          <RotateCcw className="h-4 w-4 mr-1" /> Volver a revisión
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
      )}

      <Dialog open={!!decision} onOpenChange={(v) => { if (!v) setDecision(null); }}>
        <DialogContent>
          {decision && (
            <>
              <DialogHeader>
                <DialogTitle>{decision.accion === "aplicar" ? `Marcar ${decision.pago.numero} como aplicado` : `Rechazar ${decision.pago.numero}`}</DialogTitle>
                <DialogDescription>
                  {decision.accion === "aplicar"
                    ? "Márcalo cuando el pago ya esté registrado en Odoo. Al cliente le llega un correo de que se aplicó."
                    : "Escribe por qué no procede (no llegó al banco, monto distinto, comprobante ilegible…). El cliente lo ve en Mi cuenta y en el correo."}
                </DialogDescription>
              </DialogHeader>
              <Textarea
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                maxLength={500}
                rows={4}
                placeholder={decision.accion === "aplicar" ? "Nota para el equipo (opcional): número de pago en Odoo…" : "Motivo del rechazo"}
                aria-label={decision.accion === "aplicar" ? "Nota" : "Motivo del rechazo"}
              />
              {falla && <p className="text-sm text-red-600" role="alert">{falla}</p>}
              <DialogFooter>
                <Button variant="outline" onClick={() => setDecision(null)} disabled={guardando}>Cancelar</Button>
                <Button
                  onClick={() => guardar(decision.pago, decision.accion, texto)}
                  disabled={guardando || (decision.accion === "rechazar" && texto.trim().length < 5)}
                  className={decision.accion === "aplicar" ? "bg-emerald-600 hover:bg-emerald-700" : "bg-red-600 hover:bg-red-700"}
                >
                  {guardando && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                  {decision.accion === "aplicar" ? "Marcar aplicado" : "Rechazar pago"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

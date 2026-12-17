"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  ETIQUETA_ESTADO,
  ETIQUETA_TIPO,
  MONEDA,
  PLAZO_RESPUESTA,
  TIPOS_LINEA,
  montoSiRechaza,
  subtotal,
  totalDe,
  type EstadoPresupuesto,
  type TipoLinea,
} from "@/lib/rma/presupuesto/tipos";
import { Calculator, CheckCircle2, FilePlus2, Loader2, Plus, Send, Trash2, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

/**
 * Presupuesto previo del caso (lib/rma/presupuesto): RMA lo arma con el
 * tabulador de su sede, se lo envía al cliente y el equipo no pasa a
 * reparación hasta que lo acepte (por su enlace de seguimiento o, si el caso
 * no tiene enlace, lo anota RMA).
 */

type Linea = {
  tipo: TipoLinea;
  concepto: string;
  cantidad: number | string;
  precio: number | string;
  item_id: number | null;
  tabulador_id: number | null;
};

type Presupuesto = {
  id: number;
  numero: number;
  estado: EstadoPresupuesto;
  total: number;
  cobra_diagnostico: boolean;
  monto_si_rechaza: number;
  nota_cliente: string | null;
  creado_por: string | null;
  created_at: string | null;
  enviado_at: string | null;
  enviado_por: string | null;
  recordatorio_at: string | null;
  respondido_at: string | null;
  respuesta_nombre: string | null;
  respuesta_via: "enlace" | "rma" | null;
  respuesta_registrada_por: string | null;
  motivo_rechazo: string | null;
  anulado_motivo: string | null;
  anulado_por: string | null;
  lineas: (Linea & { cantidad: number; precio: number; subtotal: number })[];
};

type Renglon = { id: number; tipo: TipoLinea; concepto: string; detalle: string | null; precio: number };
type Producto = { id: number; nombre: string; serial: string | null };

const COLOR_ESTADO: Record<EstadoPresupuesto, string> = {
  borrador: "bg-slate-100 text-slate-700 border-slate-200",
  enviado: "bg-amber-50 text-amber-800 border-amber-200",
  aceptado: "bg-emerald-50 text-emerald-700 border-emerald-200",
  rechazado: "bg-red-50 text-red-700 border-red-200",
  anulado: "bg-slate-50 text-slate-500 border-slate-200",
};

const dinero = (n: number) =>
  `${MONEDA} ${n.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (v: number | string) => {
  const s = String(v ?? "").trim().replace(/\s/g, "");
  const c = s.lastIndexOf(","), p = s.lastIndexOf(".");
  const x = Number(c > p ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, ""));
  return Number.isFinite(x) ? x : 0;
};
const fecha = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("es-VE", { timeZone: "America/Caracas", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    : "—";

const lineaVacia = (): Linea => ({ tipo: "mano_obra", concepto: "", cantidad: 1, precio: "", item_id: null, tabulador_id: null });

export default function PresupuestoCaso({ caseId, onCambio }: { caseId: number; onCambio?: () => void }) {
  const [cargando, setCargando] = useState(true);
  const [presupuestos, setPresupuestos] = useState<Presupuesto[]>([]);
  const [tabulador, setTabulador] = useState<Renglon[]>([]);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [enlace, setEnlace] = useState(false);
  const [conCosto, setConCosto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  // Editor del borrador
  const [editando, setEditando] = useState(false);
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [cobraDiagnostico, setCobraDiagnostico] = useState(false);
  const [nota, setNota] = useState("");
  const [borradorId, setBorradorId] = useState<number | null>(null);

  // Diálogos
  const [confirmarEnvio, setConfirmarEnvio] = useState(false);
  const [respuesta, setRespuesta] = useState<{ tipo: "aceptado" | "rechazado"; nombre: string; motivo: string } | null>(null);
  const [anular, setAnular] = useState<{ id: number; motivo: string } | null>(null);
  const [verAnteriores, setVerAnteriores] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const r = await fetch(`/api/rma/${caseId}/presupuesto`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo leer el presupuesto");
      setPresupuestos(j.presupuestos || []);
      setTabulador(j.tabulador || []);
      setProductos(j.productos || []);
      setEnlace(!!j.enlace);
      setConCosto(!!j.conCosto);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  }, [caseId]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const vigente = presupuestos.find((p) => p.estado !== "anulado") || null;
  const anteriores = presupuestos.filter((p) => p !== vigente);

  const abrirEditor = (base?: Presupuesto | null) => {
    setError(null);
    setAviso(null);
    if (base && base.estado === "borrador") {
      setBorradorId(base.id);
      setLineas(base.lineas.map((l) => ({ ...l })));
      setCobraDiagnostico(base.cobra_diagnostico);
      setNota(base.nota_cliente || "");
    } else {
      setBorradorId(null);
      // Uno nuevo después de un rechazo arranca con las líneas del anterior.
      setLineas(base ? base.lineas.map((l) => ({ ...l })) : [lineaVacia()]);
      setCobraDiagnostico(base?.cobra_diagnostico ?? false);
      setNota(base?.nota_cliente || "");
    }
    setEditando(true);
  };

  const cambiarLinea = (i: number, cambio: Partial<Linea>) => setLineas((ls) => ls.map((l, j) => (j === i ? { ...l, ...cambio } : l)));
  const agregarDelTabulador = (id: string) => {
    const r = tabulador.find((x) => String(x.id) === id);
    if (!r) return;
    const nueva: Linea = { tipo: r.tipo, concepto: r.concepto, cantidad: 1, precio: r.precio, item_id: productos.length === 1 ? productos[0].id : null, tabulador_id: r.id };
    setLineas((ls) => (ls.length === 1 && !ls[0].concepto && !String(ls[0].precio) ? [nueva] : [...ls, nueva]));
  };

  const numericas = useMemo(() => lineas.map((l) => ({ ...l, cantidad: num(l.cantidad), precio: num(l.precio) })), [lineas]);
  const total = totalDe(numericas);
  const hayDiagnostico = numericas.some((l) => l.tipo === "diagnostico");
  const siRechaza = montoSiRechaza(numericas, cobraDiagnostico && hayDiagnostico);

  async function post(cuerpo: Record<string, unknown>) {
    const r = await fetch(`/api/rma/${caseId}/presupuesto`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cuerpo),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "No se pudo guardar");
    return j;
  }

  async function guardar(enviarDespues = false) {
    setGuardando(true);
    setError(null);
    setAviso(null);
    try {
      const j = await post({
        accion: "guardar",
        id: borradorId,
        lineas: numericas,
        cobra_diagnostico: cobraDiagnostico && hayDiagnostico,
        nota_cliente: nota,
      });
      setBorradorId(j.id);
      if (enviarDespues) {
        const e = await post({ accion: "enviar", id: j.id });
        setAviso(
          enlace
            ? e.correo
              ? "Presupuesto enviado. Le llegó un correo al cliente con el enlace para responder."
              : "Presupuesto enviado. El cliente lo ve en su enlace de seguimiento (no se pudo mandar el correo)."
            : "Presupuesto enviado. Este caso no tiene enlace del portal: comunícaselo al cliente y anota su respuesta aquí.",
        );
      } else {
        setAviso("Borrador guardado.");
      }
      setEditando(false);
      setConfirmarEnvio(false);
      await cargar();
      onCambio?.();
    } catch (e: any) {
      setError(e.message);
      setConfirmarEnvio(false);
    } finally {
      setGuardando(false);
    }
  }

  async function accion(cuerpo: Record<string, unknown>, ok: string) {
    setGuardando(true);
    setError(null);
    setAviso(null);
    try {
      await post(cuerpo);
      setAviso(ok);
      setRespuesta(null);
      setAnular(null);
      await cargar();
      onCambio?.();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setGuardando(false);
    }
  }

  if (cargando) return null;

  const tabuladorPorTipo = TIPOS_LINEA.map((t) => ({ t, items: tabulador.filter((r) => r.tipo === t) })).filter((g) => g.items.length);
  const nombreProducto = (id: number | null) => (id ? productos.find((p) => p.id === id)?.nombre : null);

  const tablaLineas = (p: Presupuesto) => (
    <div className="overflow-x-auto rounded-2xl border border-slate-100">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-xs uppercase text-slate-500">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Concepto</th>
            <th className="px-3 py-2 text-right font-medium">Cant.</th>
            <th className="px-3 py-2 text-right font-medium">Precio</th>
            <th className="px-3 py-2 text-right font-medium">Subtotal</th>
          </tr>
        </thead>
        <tbody>
          {p.lineas.map((l, i) => (
            <tr key={i} className="border-t border-slate-100">
              <td className="px-3 py-2">
                <span className="text-[11px] font-semibold uppercase text-slate-400">{ETIQUETA_TIPO[l.tipo]}</span>
                <p className="text-slate-800">{l.concepto}</p>
                {nombreProducto(l.item_id) && productos.length > 1 && <p className="text-xs text-slate-500">{nombreProducto(l.item_id)}</p>}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{l.cantidad}</td>
              <td className="px-3 py-2 text-right tabular-nums">{dinero(l.precio)}</td>
              <td className="px-3 py-2 text-right tabular-nums font-medium">{dinero(l.subtotal)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-slate-200 bg-slate-50">
            <td colSpan={3} className="px-3 py-2 text-right font-semibold text-slate-700">Total</td>
            <td className="px-3 py-2 text-right font-bold tabular-nums text-slate-900">{dinero(p.total)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );

  return (
    <Card className="rounded-3xl border-none shadow-sm" id="presupuesto">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-lg font-semibold text-slate-900">
          <Calculator className="h-5 w-5 text-indigo-500" />
          Presupuesto previo
          {vigente && (
            <Badge className={`border text-[11px] ${COLOR_ESTADO[vigente.estado]}`}>
              N.º {vigente.numero} · {ETIQUETA_ESTADO[vigente.estado]}
            </Badge>
          )}
        </CardTitle>
        {!editando && (!vigente || vigente.estado === "rechazado") && (
          <Button size="sm" variant={conCosto ? "default" : "outline"} className="rounded-xl" onClick={() => abrirEditor(vigente)}>
            <FilePlus2 className="mr-1.5 h-4 w-4" />
            {vigente ? "Hacer otro presupuesto" : "Hacer presupuesto"}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {aviso && <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{aviso}</p>}

        {!vigente && !editando && (
          <p className="text-sm text-slate-500">
            {conCosto
              ? "Es un servicio con costo: después del diagnóstico, arma el presupuesto con el tabulador. El equipo no pasa a reparación hasta que el cliente lo acepte."
              : "Si la reparación de este equipo tiene costo para el cliente, arma aquí el presupuesto antes de repararlo."}
          </p>
        )}

        {/* Borrador guardado, sin abrir el editor */}
        {vigente?.estado === "borrador" && !editando && (
          <div className="space-y-3">
            {tablaLineas(vigente)}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" className="rounded-xl" onClick={() => abrirEditor(vigente)}>Editar</Button>
              <Button size="sm" className="rounded-xl" onClick={() => { abrirEditor(vigente); setConfirmarEnvio(true); }}>
                <Send className="mr-1.5 h-4 w-4" /> Enviar al cliente
              </Button>
              <Button size="sm" variant="ghost" className="rounded-xl text-slate-500" onClick={() => setAnular({ id: vigente.id, motivo: "" })}>Descartar</Button>
            </div>
          </div>
        )}

        {/* Editor */}
        {editando && (
          <div className="space-y-4">
            {tabulador.length > 0 ? (
              <div>
                <Label className="text-xs font-medium uppercase text-slate-400">Agregar del tabulador</Label>
                <select
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                  value=""
                  onChange={(e) => agregarDelTabulador(e.target.value)}
                >
                  <option value="">Elige un servicio o repuesto…</option>
                  {tabuladorPorTipo.map((g) => (
                    <optgroup key={g.t} label={ETIQUETA_TIPO[g.t]}>
                      {g.items.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.concepto} — {dinero(r.precio)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
            ) : (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
                El tabulador de esta sede está vacío: escribe las líneas a mano o cárgalo en RMA › Tabulador.
              </p>
            )}

            <div className="space-y-2">
              {lineas.map((l, i) => (
                <div key={i} className="space-y-2 rounded-2xl border border-slate-100 p-3">
                  <div className="flex items-end gap-2">
                    <div className="min-w-0 flex-1">
                      <Label className="text-[11px] text-slate-400">Concepto</Label>
                      <Input value={l.concepto} maxLength={160} onChange={(e) => cambiarLinea(i, { concepto: e.target.value, tabulador_id: null })} />
                    </div>
                    <button
                      type="button"
                      aria-label="Quitar línea"
                      className="mb-1.5 rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      onClick={() => setLineas((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : [lineaVacia()]))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="w-36">
                      <Label className="text-[11px] text-slate-400">Tipo</Label>
                      <select
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"
                        value={l.tipo}
                        onChange={(e) => cambiarLinea(i, { tipo: e.target.value as TipoLinea })}
                      >
                        {TIPOS_LINEA.map((t) => (
                          <option key={t} value={t}>{ETIQUETA_TIPO[t]}</option>
                        ))}
                      </select>
                    </div>
                    {productos.length > 1 && (
                      <div className="w-44">
                        <Label className="text-[11px] text-slate-400">Producto</Label>
                        <select
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm"
                          value={l.item_id ?? ""}
                          onChange={(e) => cambiarLinea(i, { item_id: e.target.value ? Number(e.target.value) : null })}
                        >
                          <option value="">Todo el envío</option>
                          {productos.map((p) => (
                            <option key={p.id} value={p.id}>{p.nombre}</option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div className="w-20">
                      <Label className="text-[11px] text-slate-400">Cant.</Label>
                      <Input inputMode="decimal" value={l.cantidad} onChange={(e) => cambiarLinea(i, { cantidad: e.target.value })} />
                    </div>
                    <div className="w-28">
                      <Label className="text-[11px] text-slate-400">Precio ({MONEDA})</Label>
                      <Input inputMode="decimal" value={l.precio} onChange={(e) => cambiarLinea(i, { precio: e.target.value })} />
                    </div>
                    <p className="ml-auto pb-2 text-sm font-semibold tabular-nums text-slate-800">
                      {dinero(subtotal({ cantidad: num(l.cantidad), precio: num(l.precio) }))}
                    </p>
                  </div>
                </div>
              ))}
              <Button size="sm" variant="ghost" className="rounded-xl" onClick={() => setLineas((ls) => [...ls, lineaVacia()])}>
                <Plus className="mr-1 h-4 w-4" /> Línea a mano
              </Button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-50 px-4 py-3">
              <label className={`flex items-center gap-2 text-sm ${hayDiagnostico ? "text-slate-700" : "text-slate-400"}`}>
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300"
                  disabled={!hayDiagnostico}
                  checked={cobraDiagnostico && hayDiagnostico}
                  onChange={(e) => setCobraDiagnostico(e.target.checked)}
                />
                Si lo rechaza, se cobra el diagnóstico
                {cobraDiagnostico && hayDiagnostico && <span className="font-semibold">({dinero(siRechaza)})</span>}
              </label>
              <p className="text-base font-bold text-slate-900">Total {dinero(total)}</p>
            </div>

            <div>
              <Label className="text-xs font-medium uppercase text-slate-400">Nota para el cliente (opcional)</Label>
              <Textarea
                rows={2}
                maxLength={1000}
                value={nota}
                placeholder="Ej.: tiempo estimado de la reparación, garantía del repuesto…"
                onChange={(e) => setNota(e.target.value)}
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" className="rounded-xl" disabled={guardando} onClick={() => setEditando(false)}>Cancelar</Button>
              <Button variant="outline" className="rounded-xl" disabled={guardando} onClick={() => guardar(false)}>
                {guardando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Guardar borrador
              </Button>
              <Button className="rounded-xl" disabled={guardando || total <= 0} onClick={() => setConfirmarEnvio(true)}>
                <Send className="mr-1.5 h-4 w-4" /> Enviar al cliente
              </Button>
            </div>
          </div>
        )}

        {/* Enviado o respondido */}
        {vigente && vigente.estado !== "borrador" && !editando && (
          <div className="space-y-3">
            {tablaLineas(vigente)}
            {vigente.nota_cliente && <p className="text-sm text-slate-600"><span className="font-medium">Nota al cliente:</span> {vigente.nota_cliente}</p>}
            <div className="grid gap-1 text-sm text-slate-600">
              <p>Enviado el {fecha(vigente.enviado_at)}{vigente.enviado_por ? ` por ${vigente.enviado_por}` : ""}.{vigente.recordatorio_at ? ` Recordatorio el ${fecha(vigente.recordatorio_at)}.` : ""}</p>
              {vigente.cobra_diagnostico && <p>Si lo rechaza, paga el diagnóstico: <strong>{dinero(vigente.monto_si_rechaza)}</strong>.</p>}
            </div>

            {vigente.estado === "enviado" && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                {enlace
                  ? `Esperando que el cliente lo acepte o lo rechace en su enlace de seguimiento (tiene ${PLAZO_RESPUESTA.limite} días hábiles). Mientras tanto el plazo del taller está detenido.`
                  : "Este caso no tiene enlace del portal: comunícale el presupuesto al cliente y anota aquí su respuesta. Mientras tanto el plazo del taller está detenido."}
              </div>
            )}
            {vigente.estado === "aceptado" && (
              <div className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  Aceptado por <strong>{vigente.respuesta_nombre}</strong> el {fecha(vigente.respondido_at)}
                  {vigente.respuesta_via === "rma" ? ` (lo anotó ${vigente.respuesta_registrada_por || "RMA"})` : " desde su enlace"}. Ya se puede pasar a reparación.
                </p>
              </div>
            )}
            {vigente.estado === "rechazado" && (
              <div className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p>
                    Rechazado por <strong>{vigente.respuesta_nombre}</strong> el {fecha(vigente.respondido_at)}
                    {vigente.respuesta_via === "rma" ? ` (lo anotó ${vigente.respuesta_registrada_por || "RMA"})` : " desde su enlace"}.
                  </p>
                  {vigente.motivo_rechazo && <p className="mt-1">Motivo: {vigente.motivo_rechazo}</p>}
                  <p className="mt-1">
                    {vigente.cobra_diagnostico
                      ? `Se le devuelve el equipo cobrando el diagnóstico (${dinero(vigente.monto_si_rechaza)}).`
                      : "Se le devuelve el equipo sin costo."}
                  </p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {vigente.estado === "enviado" && (
                <Button size="sm" variant="outline" className="rounded-xl" onClick={() => setRespuesta({ tipo: "aceptado", nombre: "", motivo: "" })}>
                  Anotar respuesta del cliente
                </Button>
              )}
              <Button size="sm" variant="ghost" className="rounded-xl text-slate-500" onClick={() => setAnular({ id: vigente.id, motivo: "" })}>
                Anular
              </Button>
            </div>
          </div>
        )}

        {anteriores.length > 0 && (
          <div className="border-t border-slate-100 pt-3">
            <button type="button" className="text-xs font-medium text-slate-500 hover:text-slate-700" onClick={() => setVerAnteriores((v) => !v)}>
              {verAnteriores ? "Ocultar" : "Ver"} presupuestos anteriores ({anteriores.length})
            </button>
            {verAnteriores && (
              <ul className="mt-2 space-y-1 text-xs text-slate-600">
                {anteriores.map((p) => (
                  <li key={p.id}>
                    N.º {p.numero} · {ETIQUETA_ESTADO[p.estado]} · {dinero(p.total)}
                    {p.anulado_motivo ? ` · anulado por ${p.anulado_por || "RMA"}: ${p.anulado_motivo}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardContent>

      {/* Confirmar envío */}
      <Dialog open={confirmarEnvio} onOpenChange={(o) => !guardando && setConfirmarEnvio(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Enviar el presupuesto al cliente?</DialogTitle>
            <DialogDescription>
              Total {dinero(total)}.{" "}
              {enlace
                ? "Le llega un correo y lo ve en su enlace de seguimiento para aceptarlo o rechazarlo."
                : "Este caso no tiene enlace del portal: después anotas aquí lo que responda."}{" "}
              Ya enviado no se edita: para cambiarlo hay que anularlo y hacer otro.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" disabled={guardando} onClick={() => setConfirmarEnvio(false)}>Cancelar</Button>
            <Button disabled={guardando} onClick={() => guardar(true)}>
              {guardando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Enviar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Anotar respuesta */}
      <Dialog open={!!respuesta} onOpenChange={(o) => !o && !guardando && setRespuesta(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Respuesta del cliente</DialogTitle>
            <DialogDescription>Anota lo que respondió el cliente (por teléfono, WhatsApp o en persona).</DialogDescription>
          </DialogHeader>
          {respuesta && vigente && (
            <div className="space-y-3">
              <div className="flex gap-2">
                {(["aceptado", "rechazado"] as const).map((t) => (
                  <Button
                    key={t}
                    type="button"
                    variant={respuesta.tipo === t ? "default" : "outline"}
                    className="flex-1 rounded-xl"
                    onClick={() => setRespuesta({ ...respuesta, tipo: t })}
                  >
                    {t === "aceptado" ? "Lo aceptó" : "Lo rechazó"}
                  </Button>
                ))}
              </div>
              <div>
                <Label>¿Quién respondió?</Label>
                <Input value={respuesta.nombre} maxLength={120} placeholder="Nombre de la persona" onChange={(e) => setRespuesta({ ...respuesta, nombre: e.target.value })} />
              </div>
              {respuesta.tipo === "rechazado" && (
                <div>
                  <Label>Motivo (opcional)</Label>
                  <Textarea rows={2} maxLength={500} value={respuesta.motivo} onChange={(e) => setRespuesta({ ...respuesta, motivo: e.target.value })} />
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" disabled={guardando} onClick={() => setRespuesta(null)}>Cancelar</Button>
            <Button
              disabled={guardando || !respuesta || respuesta.nombre.trim().length < 3}
              onClick={() =>
                respuesta &&
                vigente &&
                accion(
                  { accion: "responder", id: vigente.id, respuesta: respuesta.tipo, nombre: respuesta.nombre, motivo: respuesta.motivo },
                  respuesta.tipo === "aceptado" ? "Respuesta anotada: ya se puede pasar a reparación." : "Respuesta anotada: el cliente rechazó el presupuesto.",
                )
              }
            >
              {guardando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Anular */}
      <Dialog open={!!anular} onOpenChange={(o) => !o && !guardando && setAnular(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Anular el presupuesto</DialogTitle>
            <DialogDescription>Queda en el historial del caso. Después puedes hacer otro.</DialogDescription>
          </DialogHeader>
          {anular && (
            <div>
              <Label>¿Por qué lo anulas?</Label>
              <Textarea rows={2} maxLength={300} value={anular.motivo} onChange={(e) => setAnular({ ...anular, motivo: e.target.value })} />
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" disabled={guardando} onClick={() => setAnular(null)}>Cancelar</Button>
            <Button
              variant="destructive"
              disabled={guardando || !anular || anular.motivo.trim().length < 5}
              onClick={() => anular && accion({ accion: "anular", id: anular.id, motivo: anular.motivo }, "Presupuesto anulado.")}
            >
              {guardando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Anular
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

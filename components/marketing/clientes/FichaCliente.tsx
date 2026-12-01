"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { CalendarPlus, ExternalLink, Gift, ImagePlus, Instagram, Loader2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { ClienteLista } from "@/lib/marketing/clientes";
import { REDES_VACIAS, type Accion, type Pais, type Redes } from "@/lib/marketing/clientesTipos";
import { EtiquetaSegmento, pct, usd } from "./ClientesMarketing";

type Top = { nombre: string; monto: number }[];
type Ficha = {
  cliente: ClienteLista;
  meses: string[];
  ticket: number | null;
  facturasOdoo: number;
  plazo: string;
  marcas: Top;
  categorias: Top;
  productos: Top;
  popRecibido: { fecha: string; material: string; marca: string; cantidad: number }[];
  notas: { id: number; autor: string; texto: string; fecha: string }[];
  avisos: string[];
};

const NOMBRE_MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function Bloque({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 rounded-lg border p-3">
      <h3 className="text-sm font-semibold text-blue-950">{titulo}</h3>
      {children}
    </section>
  );
}

function ListaTop({ filas }: { filas: Top }) {
  if (!filas.length) return <p className="text-sm text-slate-500">Sin datos en Odoo.</p>;
  return (
    <ul className="space-y-1 text-sm">
      {filas.map((f) => (
        <li key={f.nombre} className="flex justify-between gap-2">
          <span className="truncate">{f.nombre}</span>
          <span className="shrink-0 text-slate-600">{usd(f.monto)}</span>
        </li>
      ))}
    </ul>
  );
}

export function FichaCliente({ pais, partnerId, onCerrar, onCambio }: { pais: Pais; partnerId: number | null; onCerrar: () => void; onCambio: () => void }) {
  const locale = useLocale();
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [error, setError] = useState("");
  const [redes, setRedes] = useState<Redes>(REDES_VACIAS);
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState("");
  const [mensaje, setMensaje] = useState("");
  const [ig, setIg] = useState<any>(null);

  const cargar = useCallback(async () => {
    if (!partnerId) return;
    setError("");
    try {
      const r = await fetch(`/api/marketing/clientes/${partnerId}?pais=${pais}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo cargar");
      setFicha(j);
      setRedes(j.cliente.redes);
    } catch (e: any) {
      setError(e.message);
    }
  }, [partnerId, pais]);

  useEffect(() => {
    setFicha(null);
    setIg(null);
    setMensaje("");
    cargar();
  }, [cargar]);

  async function enviar(metodo: "PUT" | "POST", cuerpo: object, que: string) {
    setOcupado(que);
    setMensaje("");
    try {
      const r = await fetch(`/api/marketing/clientes/${partnerId}?pais=${pais}`, {
        method: metodo,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cuerpo),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "No se pudo guardar");
      setMensaje(que === "redes" ? "Redes guardadas." : "Nota guardada.");
      if (que === "nota") setNota("");
      await cargar();
      if (que === "redes") onCambio();
    } catch (e: any) {
      setMensaje(e.message);
    } finally {
      setOcupado("");
    }
  }

  async function crearActividad(c: ClienteLista, a: Accion) {
    setOcupado("actividad");
    setMensaje("");
    try {
      const vence = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
      const r = await fetch("/api/activities/panel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: `${a.tipo === "riesgo" ? "Recuperar" : "Impulsar"} a ${c.cliente}`.slice(0, 255),
          description: `${a.texto}. Coordinar con su vendedor (${c.vendedor}): promoción o flyer de ${c.marca || "sus marcas"}. Facturación 90 días ${usd(c.venta90)} (${pct(c.variacion)} contra su promedio).`,
          priority: a.tipo === "riesgo" ? "alta" : "media",
          due_date: vence,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "No se pudo crear la actividad");
      setMensaje("Actividad creada en tus Actividades.");
    } catch (e: any) {
      setMensaje(e.message);
    } finally {
      setOcupado("");
    }
  }

  function armarPop(c: ClienteLista, a: Accion) {
    const p = c.pop.find((x) => x.marca === a.marca);
    try {
      sessionStorage.setItem(
        "pop-salida-preparada",
        JSON.stringify({
          id: a.materialId ?? null,
          cliente: { id: c.partnerId, name: c.cliente, vat: c.rif, email: p?.email || "", phone: p?.telefono || "" },
          vendedor: c.vendedor,
        }),
      );
    } catch {
      /* sin sessionStorage abre Material POP sin armar */
    }
    window.location.href = `/${locale}/adminleads/material-pop`;
  }

  async function verInstagram() {
    setOcupado("ig");
    try {
      const r = await fetch(`/api/marketing/clientes/instagram?usuario=${encodeURIComponent(redes.instagram)}`);
      setIg(await r.json());
    } finally {
      setOcupado("");
    }
  }

  const c = ficha?.cliente;
  const maxMes = Math.max(...(c?.meses ?? [1]), 1);

  return (
    <Sheet open={partnerId !== null} onOpenChange={(o) => !o && onCerrar()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle className="text-blue-950">{c?.cliente || "Cliente"}</SheetTitle>
          <SheetDescription>
            {c ? `${c.rif || "Sin RIF"} · ${c.actividad || "Sin actividad"} · ${c.ciudad || "Sin ciudad"} · Vendedor: ${c.vendedor}` : " "}
          </SheetDescription>
        </SheetHeader>

        {error && <p className="m-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {!ficha && !error && (
          <div className="flex items-center gap-2 p-6 text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin" /> Cargando…
          </div>
        )}

        {ficha && c && (
          <div className="space-y-3 p-4">
            {ficha.avisos.map((a) => (
              <p key={a} className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">{a}</p>
            ))}
            {mensaje && <p className="rounded-md border border-sky-200 bg-sky-50 p-2 text-sm text-sky-900">{mensaje}</p>}

            <div className="flex flex-wrap items-center gap-2">
              <EtiquetaSegmento s={c.segmento} />
              <span className="text-sm text-slate-600">{pct(c.variacion)} en 90 días contra su promedio trimestral</span>
            </div>

            {c.acciones.length > 0 && (
              <Bloque titulo="Qué hacer">
                <ul className="space-y-2">
                  {c.acciones.map((a, i) => (
                    <li key={i} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>{a.texto}</span>
                      {a.tipo === "pop" && (
                        <Button size="sm" onClick={() => armarPop(c, a)}>
                          <Gift className="mr-1 h-4 w-4" /> Armar pedido
                        </Button>
                      )}
                      {(a.tipo === "impulso" || a.tipo === "riesgo") && (
                        <span className="flex gap-2">
                          <Button size="sm" disabled={!!ocupado} onClick={() => crearActividad(c, a)}>
                            <CalendarPlus className="mr-1 h-4 w-4" /> Crear actividad
                          </Button>
                          <Button size="sm" variant="outline" asChild>
                            <a href={`/${locale}/adminleads/banco-imagenes`}>
                              <ImagePlus className="mr-1 h-4 w-4" /> Pedir flyer
                            </a>
                          </Button>
                        </span>
                      )}
                      {a.tipo === "cobranza" && (
                        <span className="flex items-center gap-1 text-red-600">
                          <Wallet className="h-4 w-4" /> {usd(c.vencido)} vencido
                        </span>
                      )}
                      {a.tipo === "redes" && <span className="text-slate-500">Más abajo, en Redes</span>}
                    </li>
                  ))}
                </ul>
              </Bloque>
            )}

            <Bloque titulo="Facturación 12 meses">
              <div className="flex h-28 items-end gap-1">
                {c.meses.map((v, i) => (
                  <div key={ficha.meses[i]} className="flex flex-1 flex-col items-center gap-1" title={`${ficha.meses[i]}: ${usd(v)}`}>
                    <div className="w-full rounded-t bg-sky-500" style={{ height: `${Math.max(0, (v / maxMes) * 90)}px` }} />
                    <span className="text-[10px] text-slate-500">{NOMBRE_MES[Number(ficha.meses[i].slice(5)) - 1]}</span>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
                <div><p className="text-xs text-slate-500">12 meses</p>{usd(c.venta12)}</div>
                <div><p className="text-xs text-slate-500">Ticket promedio (Odoo)</p>{usd(ficha.ticket)}</div>
                <div><p className="text-xs text-slate-500">Compra cada</p>{c.frecuencia ? `${Math.round(c.frecuencia)} días` : "—"}</div>
                <div><p className="text-xs text-slate-500">Última compra</p>{c.ultimaCompra ?? "—"}</div>
              </div>
            </Bloque>

            <div className="grid gap-3 md:grid-cols-3">
              <Bloque titulo="Marcas"><ListaTop filas={ficha.marcas} /></Bloque>
              <Bloque titulo="Categorías"><ListaTop filas={ficha.categorias} /></Bloque>
              <Bloque titulo="Productos"><ListaTop filas={ficha.productos} /></Bloque>
            </div>

            <Bloque titulo="Cómo compra">
              <div className="grid grid-cols-3 gap-2 text-sm">
                <div><p className="text-xs text-slate-500">Plazo</p>{ficha.plazo || "Contado"}</div>
                <div><p className="text-xs text-slate-500">Cupo</p>{c.limite ? usd(c.limite) : "Sin cupo"}</div>
                <div><p className="text-xs text-slate-500">Vencido</p><span className={c.vencido > 0 ? "text-red-600" : ""}>{usd(c.vencido)}</span></div>
              </div>
            </Bloque>

            <Bloque titulo="Material POP">
              {c.pop.length > 0 && (
                <ul className="space-y-1 text-sm">
                  {c.pop.map((p) => (
                    <li key={p.marca}>
                      <span className="font-medium">Sugerido {p.marca}</span> ({p.puntaje} pts){p.material ? ` · ${p.material}` : ""}
                      <span className="block text-xs text-slate-500">{p.porQue}</span>
                    </li>
                  ))}
                </ul>
              )}
              {ficha.popRecibido.length ? (
                <ul className="space-y-1 text-sm">
                  {ficha.popRecibido.map((p, i) => (
                    <li key={i} className="flex justify-between gap-2">
                      <span>{p.fecha} · {p.material}{p.marca ? ` (${p.marca})` : ""}</span>
                      <span className="text-slate-600">{p.cantidad}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">No recibió material POP en 12 meses.</p>
              )}
            </Bloque>

            <Bloque titulo="Redes">
              <div className="grid gap-2 md:grid-cols-2">
                {(["instagram", "facebook", "tiktok", "web"] as const).map((k) => (
                  <label key={k} className="text-xs text-slate-600">
                    {k === "web" ? "Página web" : k[0].toUpperCase() + k.slice(1)}
                    <Input value={redes[k]} onChange={(e) => setRedes({ ...redes, [k]: e.target.value })} placeholder={k === "instagram" ? "usuario" : ""} />
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={!!ocupado} onClick={() => enviar("PUT", redes, "redes")}>
                  {ocupado === "redes" && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Guardar redes
                </Button>
                {redes.instagram && (
                  <Button size="sm" variant="outline" disabled={!!ocupado} onClick={verInstagram}>
                    <Instagram className="mr-1 h-4 w-4" /> Ver Instagram
                  </Button>
                )}
              </div>
              {ig && (
                <p className="text-sm">
                  {ig.ok ? (
                    <a href={ig.enlace} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue-800 underline">
                      @{ig.usuario} · {Number(ig.seguidores).toLocaleString("es-VE")} seguidores <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : (
                    <span className="text-slate-600">{ig.motivo || ig.error}</span>
                  )}
                </p>
              )}
            </Bloque>

            <Bloque titulo="Notas del equipo">
              <Textarea value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Escribe una nota" maxLength={2000} />
              <Button size="sm" disabled={!!ocupado || !nota.trim()} onClick={() => enviar("POST", { texto: nota }, "nota")}>
                Agregar nota
              </Button>
              <ul className="space-y-2 text-sm">
                {ficha.notas.map((n) => (
                  <li key={n.id} className="rounded bg-slate-50 p-2">
                    <p className="whitespace-pre-wrap">{n.texto}</p>
                    <p className="text-xs text-slate-500">{n.autor} · {n.fecha}</p>
                  </li>
                ))}
              </ul>
            </Bloque>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

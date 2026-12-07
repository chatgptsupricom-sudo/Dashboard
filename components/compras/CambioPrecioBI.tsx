"use client";

/**
 * «Cambio de precio / Wilker» de Actualización de precios: el comprador cambia
 * el precio de uno o más productos a pedido de Inteligencia de Negocio, con el
 * motivo, y a Hercilio Camacho le llega un correo con qué cambió, por qué y
 * quién fue (`POST /api/compras/actualizacion-precios/cambio-bi`,
 * `lib/compras/cambioPrecioBI.ts`). Abajo, el historial de esos cambios.
 */

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import {
  distinto,
  leerExcel,
  numero,
  PAISES,
  paisDe,
  usd,
  type Pais,
  type PrecioActual,
} from "@/lib/compras/actualizacionPreciosCliente";
import { Loader2, Mail, MailCheck, Plus, TrendingDown, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

const SOLICITA = "Wilker (Inteligencia de Negocio)";
const AVISA_A = "Hercilio Camacho";
const MOTIVO_MIN = 10;
const MAX_PRODUCTOS = 100;

interface Fila {
  codigo: string;
  precio: string;
  actual?: PrecioActual;
}

const variacion = (antes: number | null, despues: number | null) =>
  antes && despues ? ((despues - antes) / antes) * 100 : null;

function Variacion({ antes, despues }: { antes: number | null; despues: number | null }) {
  const v = variacion(antes, despues);
  if (v == null || Math.abs(v) < 0.05) return null;
  return (
    <span className={`ml-1 text-xs ${v < 0 ? "text-red-600" : "text-emerald-600"}`}>
      ({v > 0 ? "+" : ""}
      {v.toLocaleString("es-VE", { maximumFractionDigits: 1 })} %)
    </span>
  );
}

export function CambioPrecioBI({
  paisInicial,
  disabled,
  onAplicado,
  onExcelGuardado,
  abrirExcel,
}: {
  paisInicial: Pais;
  disabled?: boolean;
  onAplicado: () => void;
  /** Un Excel cargado desde aquí se guarda en «Excels cargados» con la opción Wilker. */
  onExcelGuardado: () => void;
  /** Abre la ventana con un Excel guardado con la opción Wilker (`n` cambia en cada clic). */
  abrirExcel?: { factura: string; n: number } | null;
}) {
  const { toast } = useToast();
  const excel = useRef<HTMLInputElement>(null);
  const [abierto, setAbierto] = useState(false);
  const [pais, setPais] = useState<Pais>(paisInicial);
  const [filas, setFilas] = useState<Fila[]>([]);
  const [nuevo, setNuevo] = useState("");
  const [motivo, setMotivo] = useState("");
  const [leyendo, setLeyendo] = useState(false);
  const [aplicando, setAplicando] = useState(false);
  // Excel guardado del que salen los productos (va en el historial y el correo).
  const [excelActual, setExcelActual] = useState<string | null>(null);
  const datosPais = paisDe(pais);

  const abrir = () => {
    setPais(paisInicial);
    setFilas([]);
    setNuevo("");
    setMotivo("");
    setExcelActual(null);
    setAbierto(true);
  };

  /** Abre un Excel guardado con la opción Wilker: sus productos y precios, con su país. */
  useEffect(() => {
    if (!abrirExcel) return;
    let vivo = true;
    (async () => {
      try {
        const r = await fetch(`/api/compras/actualizacion-precios/facturas?factura=${encodeURIComponent(abrirExcel.factura)}`, { cache: "no-store" });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "No se pudo abrir el Excel");
        if (!vivo) return;
        const p: Pais = j.data.pais === "pa" ? "pa" : "ve";
        const lista: Fila[] = [];
        const ya = new Set<string>();
        for (const f of j.data.filas as { codigo: string; precio: number | null }[]) {
          const codigo = String(f.codigo || "").trim();
          if (!codigo || ya.has(codigo) || lista.length >= MAX_PRODUCTOS) continue;
          ya.add(codigo);
          lista.push({ codigo, precio: f.precio != null && f.precio > 0 ? String(f.precio) : "" });
        }
        setPais(p);
        setFilas(lista);
        setNuevo("");
        setMotivo("");
        setExcelActual(j.data.factura);
        setAbierto(true);
        void leerPrecios(lista.map((f) => f.codigo), p);
      } catch (e: any) {
        toast({ title: `No se pudo abrir ${abrirExcel.factura}`, description: e.message, variant: "destructive" });
      }
    })();
    return () => {
      vivo = false;
    };
  }, [abrirExcel?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Lee de Odoo el precio actual de esos códigos en las listas del país. */
  async function leerPrecios(codigos: string[], p: Pais) {
    if (!codigos.length) return;
    setLeyendo(true);
    try {
      const r = await fetch("/api/compras/actualizacion-precios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codigos, pais: p }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo leer Odoo");
      const porCodigo = new Map((j.data as PrecioActual[]).map((x) => [x.codigo, x]));
      setFilas((fs) => fs.map((f) => (porCodigo.has(f.codigo) ? { ...f, actual: porCodigo.get(f.codigo) } : f)));
    } catch (e: any) {
      toast({ title: "No se pudieron leer los precios de Odoo", description: e.message, variant: "destructive" });
    } finally {
      setLeyendo(false);
    }
  }

  function agregar(lista: { codigo: string; precio?: number | null }[]) {
    const ya = new Set(filas.map((f) => f.codigo));
    const nuevos: Fila[] = [];
    for (const x of lista) {
      const codigo = x.codigo.trim();
      if (!codigo || ya.has(codigo)) continue;
      ya.add(codigo);
      nuevos.push({ codigo, precio: x.precio != null && x.precio > 0 ? String(x.precio) : "" });
    }
    const caben = nuevos.slice(0, Math.max(0, MAX_PRODUCTOS - filas.length));
    if (caben.length < nuevos.length) toast({ title: `Máximo ${MAX_PRODUCTOS} productos por cambio`, variant: "destructive" });
    if (!caben.length) return;
    setFilas((fs) => [...fs, ...caben]);
    void leerPrecios(caben.map((f) => f.codigo), pais);
  }

  function agregarEscritos() {
    const codigos = nuevo.split(/[\s,;]+/).filter(Boolean);
    agregar(codigos.map((codigo) => ({ codigo })));
    setNuevo("");
  }

  /** Lee el Excel, lo guarda en «Excels cargados» con la opción Wilker y agrega sus productos. */
  async function cargarExcel(file: File) {
    try {
      const leido = leerExcel(await file.arrayBuffer(), file.name);
      if (!leido.filas.length) throw new Error("El Excel no trae productos");
      const r = await fetch("/api/compras/actualizacion-precios/facturas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ factura: leido.factura, archivo: file.name, filas: leido.filas, pais, opcion: "wilker" }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo guardar el Excel");
      setExcelActual(j.factura);
      onExcelGuardado();
      agregar(leido.filas.map((f) => ({ codigo: f.codigo, precio: f.precio })));
    } catch (e: any) {
      toast({ title: "No se pudo leer el Excel", description: e.message, variant: "destructive" });
    } finally {
      if (excel.current) excel.current.value = "";
    }
  }

  function cambiarPais(p: Pais) {
    if (p === pais) return;
    setPais(p);
    setFilas((fs) => fs.map((f) => ({ ...f, actual: undefined })));
    void leerPrecios(filas.map((f) => f.codigo), p);
  }

  const precioDe = (f: Fila) => numero(f.precio);
  const listo = (f: Fila) => {
    const n = precioDe(f);
    const a = f.actual;
    return !!a?.productoId && n != null && n > 0 && datosPais.columnas.some((c) => distinto(a[c.clave], n));
  };
  const listos = useMemo(() => filas.filter(listo), [filas, pais]); // eslint-disable-line react-hooks/exhaustive-deps
  const motivoOk = motivo.replace(/\s+/g, " ").trim().length >= MOTIVO_MIN;

  async function aplicar() {
    setAplicando(true);
    try {
      const r = await fetch("/api/compras/actualizacion-precios/cambio-bi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pais,
          motivo,
          excel: excelActual,
          cambios: listos.map((f) => ({ codigo: f.codigo, precio: precioDe(f) })),
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo cambiar el precio");
      const resultados = j.resultados as { codigo: string; ok: boolean; error?: string }[];
      const fallos = resultados.filter((x) => !x.ok);
      const ok = resultados.length - fallos.length;
      if (ok) {
        const aviso = j.aviso as { guardado: boolean; avisado: boolean } | null;
        toast({
          title: `${ok} precio${ok === 1 ? "" : "s"} cambiado${ok === 1 ? "" : "s"} en Odoo`,
          description: aviso?.avisado
            ? `Se le avisó por correo a ${AVISA_A}.`
            : aviso?.guardado
              ? `Ojo: no se pudo mandar el correo a ${AVISA_A}. Avísale tú.`
              : `Ojo: el cambio no quedó registrado ni se avisó a ${AVISA_A}. Avísale tú.`,
          variant: aviso?.avisado ? undefined : "destructive",
        });
        onAplicado();
      }
      if (fallos.length) {
        toast({
          title: `${fallos.length} producto${fallos.length === 1 ? "" : "s"} sin cambiar`,
          description: fallos.slice(0, 5).map((x) => `${x.codigo}: ${x.error}`).join("\n"),
          variant: "destructive",
        });
        // Quedan solo los que fallaron, para reintentar.
        const malos = new Set(fallos.map((x) => x.codigo));
        const data = new Map(((j.data as PrecioActual[] | null) ?? []).map((x) => [x.codigo, x]));
        setFilas((fs) => fs.filter((f) => malos.has(f.codigo)).map((f) => ({ ...f, actual: data.get(f.codigo) ?? f.actual })));
      } else {
        setAbierto(false);
      }
    } catch (e: any) {
      toast({ title: "No se pudo cambiar el precio", description: e.message, variant: "destructive" });
    } finally {
      setAplicando(false);
    }
  }

  return (
    <>
      <Button variant="outline" onClick={abrir} disabled={disabled}>
        <TrendingDown className="mr-2 h-4 w-4" />
        Cambio de precio / Wilker
      </Button>

      <Dialog open={abierto} onOpenChange={(o) => !aplicando && setAbierto(o)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Cambio de precio pedido por {SOLICITA}</DialogTitle>
            <DialogDescription>
              {excelActual && (
                <span className="mb-1 block font-medium text-foreground">
                  Excel: <span className="font-mono">{excelActual}</span>
                </span>
              )}
              El precio se pone en {datosPais.listas} de Odoo, igual que con el Excel. Al aplicarlo le llega un correo a{" "}
              {AVISA_A} con los productos, el precio de antes y el nuevo, el motivo y quién lo cambió.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border p-0.5" role="group" aria-label="País">
                {PAISES.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={pais === p.id}
                    disabled={aplicando}
                    onClick={() => cambiarPais(p.id)}
                    className={`h-8 rounded-md px-3 text-sm transition-colors disabled:opacity-60 ${
                      pais === p.id ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {p.nombre}
                  </button>
                ))}
              </div>
              <Input
                className="w-full sm:w-72"
                placeholder="Código (SKU); varios separados por espacio"
                value={nuevo}
                onChange={(e) => setNuevo(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    agregarEscritos();
                  }
                }}
                disabled={aplicando}
              />
              <Button variant="secondary" onClick={agregarEscritos} disabled={!nuevo.trim() || aplicando}>
                <Plus className="mr-1 h-4 w-4" /> Agregar
              </Button>
              <input
                ref={excel}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && cargarExcel(e.target.files[0])}
              />
              <Button variant="ghost" onClick={() => excel.current?.click()} disabled={aplicando}>
                <Upload className="mr-1 h-4 w-4" /> Desde Excel
              </Button>
              {leyendo && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            </div>

            {filas.length > 0 ? (
              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Código</TableHead>
                      <TableHead>Producto</TableHead>
                      {datosPais.columnas.map((c) => (
                        <TableHead key={c.clave} className="text-right">{c.titulo}</TableHead>
                      ))}
                      <TableHead className="w-36 text-right">Precio nuevo ($)</TableHead>
                      <TableHead className="w-10" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filas.map((f) => {
                      const a = f.actual;
                      const n = precioDe(f);
                      return (
                        <TableRow key={f.codigo}>
                          <TableCell className="font-mono text-xs">{f.codigo}</TableCell>
                          <TableCell className="max-w-[280px]">
                            {!a ? (
                              <span className="text-xs text-muted-foreground">Leyendo Odoo…</span>
                            ) : !a.productoId ? (
                              <Badge variant="destructive">{a.error}</Badge>
                            ) : (
                              <div className="truncate text-sm" title={a.nombreOdoo}>{a.nombreOdoo}</div>
                            )}
                          </TableCell>
                          {datosPais.columnas.map((c) => (
                            <TableCell key={c.clave} className="whitespace-nowrap text-right">
                              {usd(a?.[c.clave] ?? null)}
                              <Variacion antes={a?.[c.clave] ?? null} despues={n} />
                            </TableCell>
                          ))}
                          <TableCell className="text-right">
                            <Input
                              inputMode="decimal"
                              className="h-8 text-right"
                              aria-label={`Precio nuevo de ${f.codigo}`}
                              value={f.precio}
                              disabled={aplicando || !a?.productoId}
                              onChange={(e) => {
                                const v = e.target.value;
                                setFilas((fs) => fs.map((x) => (x.codigo === f.codigo ? { ...x, precio: v } : x)));
                              }}
                            />
                          </TableCell>
                          <TableCell>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8"
                              aria-label={`Quitar ${f.codigo}`}
                              disabled={aplicando}
                              onClick={() => setFilas((fs) => fs.filter((x) => x.codigo !== f.codigo))}
                            >
                              <X className="h-4 w-4" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                Escribe el código del producto (o carga un Excel con CODIGO y PRECIO DEFINITIVO) y ponle el precio nuevo.
              </p>
            )}

            <div className="space-y-1.5">
              <label htmlFor="motivo-cambio-bi" className="text-sm font-medium">
                ¿Por qué se cambia el precio? <span className="text-red-600">*</span>
              </label>
              <Textarea
                id="motivo-cambio-bi"
                rows={3}
                maxLength={1000}
                placeholder="Ej.: Wilker lo baja para que rote; el margen sigue en 18 % con el costo actual."
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                disabled={aplicando}
              />
              <p className="text-xs text-muted-foreground">
                Va en el correo a {AVISA_A} y en la nota del producto en Odoo, junto con tu nombre.
              </p>
            </div>
          </div>

          <DialogFooter className="items-center gap-2 sm:justify-between">
            <span className="text-xs text-muted-foreground">
              {listos.length} de {filas.length} producto{filas.length === 1 ? "" : "s"} con precio nuevo distinto
              {!motivoOk && filas.length > 0 ? " · falta el motivo" : ""}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setAbierto(false)} disabled={aplicando}>
                Cancelar
              </Button>
              <Button onClick={aplicar} disabled={!listos.length || !motivoOk || aplicando || leyendo}>
                {aplicando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}
                Aplicar y avisar a {AVISA_A}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

interface CambioGuardado {
  id: number;
  pais: Pais;
  motivo: string;
  excel: string | null;
  productos: { codigo: string; nombre: string; precio: number; antes: { sede: string; precio: number | null }[] }[];
  aplicadoPor: string;
  aplicadoPorEmail: string;
  creado: string;
  enviado: string | null;
}

const fecha = (iso: string) => new Date(iso).toLocaleString("es-VE", { dateStyle: "short", timeStyle: "short" });

/** Historial de los cambios pedidos por BI; `recarga` cambia cuando se aplica uno nuevo. */
export function HistorialCambiosBI({ recarga }: { recarga: number }) {
  const [cambios, setCambios] = useState<CambioGuardado[] | null>(null);

  useEffect(() => {
    let vivo = true;
    fetch("/api/compras/actualizacion-precios/cambio-bi", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => vivo && j && setCambios(j.data))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [recarga]);

  if (!cambios) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Cambios de precio pedidos por {SOLICITA}</CardTitle>
      </CardHeader>
      <CardContent className="max-h-96 overflow-y-auto">
        {!cambios.length ? (
          <p className="text-sm text-muted-foreground">Todavía no se ha hecho ninguno.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Fecha</TableHead>
                <TableHead>Productos</TableHead>
                <TableHead>Motivo</TableHead>
                <TableHead>Lo cambió</TableHead>
                <TableHead>Correo a {AVISA_A}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cambios.map((c) => (
                <TableRow key={c.id} className="align-top">
                  <TableCell className="whitespace-nowrap text-xs">
                    {fecha(c.creado)}
                    <div className="text-muted-foreground">{paisDe(c.pais).nombre}</div>
                    {c.excel && <div className="font-mono text-muted-foreground">{c.excel}</div>}
                  </TableCell>
                  <TableCell className="min-w-[260px] text-xs">
                    {c.productos.map((p) => (
                      <div key={p.codigo} className="py-0.5">
                        <span className="font-mono font-medium">{p.codigo}</span>{" "}
                        <span className="text-muted-foreground">
                          {p.antes.map((a) => `${a.sede} ${usd(a.precio)}`).join(" · ")} →
                        </span>{" "}
                        <span className="font-semibold">{usd(p.precio)}</span>
                        <Variacion antes={p.antes[0]?.precio ?? null} despues={p.precio} />
                      </div>
                    ))}
                  </TableCell>
                  <TableCell className="max-w-[320px] whitespace-pre-wrap text-xs">{c.motivo}</TableCell>
                  <TableCell className="text-xs" title={c.aplicadoPorEmail}>{c.aplicadoPor}</TableCell>
                  <TableCell className="text-xs">
                    {c.enviado ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600">
                        <MailCheck className="h-4 w-4" /> Enviado
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Sin enviar</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

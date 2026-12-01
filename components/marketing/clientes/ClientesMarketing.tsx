"use client";

/**
 * Clientes de Marketing (/adminleads/clientes): todos los clientes activos
 * del país con su tendencia, segmento y lo que conviene hacer con cada uno.
 * Datos en lib/marketing/clientes.ts; reglas en lib/marketing/clientesTipos.ts.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw, Search, Target, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ClienteLista } from "@/lib/marketing/clientes";
import { SEGMENTOS, aQuienAtacar, tieneRedes, type Pais, type Segmento } from "@/lib/marketing/clientesTipos";
import { FichaCliente } from "./FichaCliente";

export const usd = (n: number | null | undefined) =>
  n == null ? "—" : `$${n.toLocaleString("es-VE", { maximumFractionDigits: 0 })}`;
export const pct = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${Math.round(v * 100)} %`);
export const SEG = Object.fromEntries(SEGMENTOS.map((s) => [s.value, s])) as Record<Segmento, (typeof SEGMENTOS)[number]>;

export function Minigrafico({ valores, ancho = 90, alto = 24 }: { valores: number[]; ancho?: number; alto?: number }) {
  const max = Math.max(...valores, 1);
  const min = Math.min(...valores, 0);
  const paso = ancho / Math.max(valores.length - 1, 1);
  const y = (v: number) => alto - ((v - min) / (max - min || 1)) * (alto - 2) - 1;
  const puntos = valores.map((v, i) => `${(i * paso).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return (
    <svg width={ancho} height={alto} viewBox={`0 0 ${ancho} ${alto}`} aria-hidden className="text-sky-600">
      <polyline points={puntos} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

export function EtiquetaSegmento({ s }: { s: Segmento }) {
  return <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${SEG[s].clase}`}>{SEG[s].label}</span>;
}

function Cifra({ titulo, valor, nota, alerta }: { titulo: string; valor: string; nota?: string; alerta?: boolean }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-slate-500">{titulo}</p>
        <p className={`mt-1 text-2xl font-bold ${alerta ? "text-red-600" : "text-blue-950"}`}>{valor}</p>
        {nota && <p className="text-xs text-slate-500">{nota}</p>}
      </CardContent>
    </Card>
  );
}

const TODOS = "__todos";
const POR_PAGINA = 50;

export default function ClientesMarketing() {
  const [pais, setPais] = useState<Pais>("VE");
  const [datos, setDatos] = useState<{ clientes: ClienteLista[]; avisos: string[] } | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [seg, setSeg] = useState<string>(TODOS);
  const [vendedor, setVendedor] = useState<string>(TODOS);
  const [buscar, setBuscar] = useState("");
  const [pagina, setPagina] = useState(1);
  const [abierto, setAbierto] = useState<number | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError("");
    try {
      const r = await fetch(`/api/marketing/clientes?pais=${pais}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo cargar");
      setDatos(j);
    } catch (e: any) {
      setError(e.message);
      setDatos(null);
    } finally {
      setCargando(false);
    }
  }, [pais]);

  useEffect(() => {
    cargar();
  }, [cargar]);
  useEffect(() => setPagina(1), [pais, seg, vendedor, buscar]);

  const clientes = datos?.clientes ?? [];
  const vendedores = useMemo(() => [...new Set(clientes.map((c) => c.vendedor).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es")), [clientes]);
  const filtrados = useMemo(() => {
    const q = buscar.trim().toUpperCase();
    const qRif = q.replace(/[^A-Z0-9]/g, "");
    return clientes.filter(
      (c) =>
        (seg === TODOS || c.segmento === seg) &&
        (vendedor === TODOS || c.vendedor === vendedor) &&
        (!q || c.cliente.toUpperCase().includes(q) || c.ciudad.toUpperCase().includes(q) || (qRif.length >= 3 && c.rif.toUpperCase().replace(/[^A-Z0-9]/g, "").includes(qRif))),
    );
  }, [clientes, seg, vendedor, buscar]);
  const atacar = useMemo(() => aQuienAtacar(clientes, 8), [clientes]);
  const cuenta = (s: Segmento) => clientes.filter((c) => c.segmento === s).length;
  const visibles = filtrados.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
  const paginas = Math.max(1, Math.ceil(filtrados.length / POR_PAGINA));

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-blue-950">
            <UsersRound className="h-6 w-6 text-sky-600" /> Clientes
          </h1>
          <p className="text-sm text-slate-600">Cómo viene comprando cada cliente y qué conviene hacer con él.</p>
        </div>
        <div className="flex gap-2">
          <Select value={pais} onValueChange={(v) => setPais(v as Pais)}>
            <SelectTrigger className="w-40" aria-label="País">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="VE">Venezuela</SelectItem>
              <SelectItem value="PA">Panamá</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" size="icon" onClick={cargar} disabled={cargando} aria-label="Actualizar">
            <RefreshCw className={`h-4 w-4 ${cargando ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {error && <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {datos?.avisos.map((a) => (
        <p key={a} className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-sm text-amber-800">
          <AlertTriangle className="h-4 w-4" /> {a}
        </p>
      ))}

      {cargando && !datos ? (
        <div className="flex items-center gap-2 py-16 text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" /> Leyendo los clientes (puede tardar un minuto la primera vez)…
        </div>
      ) : datos ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Cifra titulo="Clientes activos" valor={clientes.length.toLocaleString("es-VE")} nota="con compra en 12 meses" />
            <Cifra titulo="Facturación 90 días" valor={usd(clientes.reduce((s, c) => s + c.venta90, 0))} nota="sin IVA" />
            <Cifra titulo="Creciendo" valor={String(cuenta("creciendo"))} />
            <Cifra titulo="Necesitan impulso o en riesgo" valor={String(cuenta("impulso") + cuenta("riesgo"))} nota={`${cuenta("riesgo")} en riesgo`} alerta={cuenta("riesgo") > 0} />
            <Cifra titulo="Sin redes cargadas" valor={String(clientes.filter((c) => !tieneRedes(c.redes)).length)} />
          </div>

          {atacar.length > 0 && (
            <Card>
              <CardContent className="p-4">
                <h2 className="mb-3 flex items-center gap-2 font-semibold text-blue-950">
                  <Target className="h-5 w-5 text-sky-600" /> A quién atacar esta semana
                </h2>
                <ul className="divide-y">
                  {atacar.map(({ fila, accion }, i) => (
                    <li key={`${fila.clave}-${i}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <button className="text-left" onClick={() => setAbierto(fila.partnerId)}>
                        <span className="font-medium text-blue-900 hover:underline">{fila.cliente}</span>
                        <span className="block text-sm text-slate-600">{accion.texto}</span>
                      </button>
                      <span className="text-sm text-slate-500">{usd(fila.venta12)} en 12 meses</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-56 flex-1">
              <Search className="absolute left-2 top-2.5 h-4 w-4 text-slate-400" />
              <Input className="pl-8" placeholder="Buscar por nombre, RIF o ciudad" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
            </div>
            <Select value={seg} onValueChange={setSeg}>
              <SelectTrigger className="w-48" aria-label="Segmento">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={TODOS}>Todos los segmentos</SelectItem>
                {SEGMENTOS.map((s) => (
                  <SelectItem key={s.value} value={s.value}>
                    {s.label} ({cuenta(s.value)})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={vendedor} onValueChange={setVendedor}>
              <SelectTrigger className="w-56" aria-label="Vendedor">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={TODOS}>Todos los vendedores</SelectItem>
                {vendedores.map((v) => (
                  <SelectItem key={v} value={v}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Card>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Cliente</TableHead>
                    <TableHead>Ciudad</TableHead>
                    <TableHead>Vendedor</TableHead>
                    <TableHead className="text-right">Facturación 90 días</TableHead>
                    <TableHead>Tendencia 12 meses</TableHead>
                    <TableHead>Segmento</TableHead>
                    <TableHead>Marca principal</TableHead>
                    <TableHead>Redes</TableHead>
                    <TableHead className="text-right">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibles.map((c) => (
                    <TableRow key={c.clave} className="cursor-pointer hover:bg-sky-50/60" onClick={() => setAbierto(c.partnerId)}>
                      <TableCell>
                        <span className="font-medium text-blue-950">{c.cliente}</span>
                        <span className="block text-xs text-slate-500">{c.actividad || "Sin actividad"}</span>
                      </TableCell>
                      <TableCell>{c.ciudad || "—"}</TableCell>
                      <TableCell className="text-sm">{c.vendedor}</TableCell>
                      <TableCell className="text-right">{usd(c.venta90)}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Minigrafico valores={c.meses} />
                          <span className={`text-xs ${c.variacion != null && c.variacion < -0.4 ? "text-red-600" : "text-slate-600"}`}>{pct(c.variacion)}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <EtiquetaSegmento s={c.segmento} />
                      </TableCell>
                      <TableCell>{c.marca || "—"}</TableCell>
                      <TableCell>{tieneRedes(c.redes) ? "Sí" : <span className="text-slate-400">No</span>}</TableCell>
                      <TableCell className="text-right">{c.acciones.length || "—"}</TableCell>
                    </TableRow>
                  ))}
                  {!visibles.length && (
                    <TableRow>
                      <TableCell colSpan={9} className="py-8 text-center text-slate-500">
                        No hay clientes con esos filtros.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
            {paginas > 1 && (
              <div className="flex items-center justify-end gap-2 border-t p-3 text-sm">
                <Button variant="outline" size="sm" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)}>
                  Anterior
                </Button>
                <span>
                  {pagina} de {paginas}
                </span>
                <Button variant="outline" size="sm" disabled={pagina >= paginas} onClick={() => setPagina(pagina + 1)}>
                  Siguiente
                </Button>
              </div>
            )}
          </Card>
        </>
      ) : null}

      <FichaCliente pais={pais} partnerId={abierto} onCerrar={() => setAbierto(null)} onCambio={cargar} />
    </div>
  );
}

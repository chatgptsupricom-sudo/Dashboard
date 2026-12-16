"use client";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Aviso, BotonExcel, FilaVacia } from "@/components/administracion/comunes";
import ConciliacionBinance, { imprimirComprobantes } from "@/components/administracion/ConciliacionBinance";
import PagadoresBinance, { PagadorConClientes } from "@/components/administracion/PagadoresBinance";
import type { Comprobante, PagoBinance, PosibleOdoo, RegistroOdoo } from "@/lib/administracion/binance";
import { ETIQUETA_ESTADO } from "@/lib/administracion/binanceEstados";
import { Bitcoin, Printer, ChevronLeft, ChevronRight, Loader2, Search, Upload, ClipboardList, FileQuestion } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCallback, useEffect, useMemo, useState } from "react";

// Conciliación Binance para Cuentas por Cobrar, en dos pestañas sobre la misma
// semana: "Cargar comprobantes" (ConciliacionBinance modo "cxc": sube y ve en qué
// quedó cada uno) y "Por registrar en Odoo" (la hoja "Conciliación" del Excel de
// Administración, solo con los conciliados de su sede que faltan en Odoo).

const DIA = 86400_000;
// Valor del selector para ver todas las semanas juntas (TODAS_LAS_SEMANAS de lib/administracion/binance.ts).
const TODAS = "todas";

/** Lunes (YYYY-MM-DD) de las ultimas `n` semanas, la actual primero. */
function semanas(n = 12) {
  const hoy = new Date();
  const lunes = new Date(Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate()));
  lunes.setUTCDate(lunes.getUTCDate() - ((lunes.getUTCDay() + 6) % 7));
  const f = (d: Date) => d.toISOString().slice(0, 10);
  const corto = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(lunes.getTime() - i * 7 * DIA);
    return { value: f(d), label: `${corto(d)} al ${corto(new Date(d.getTime() + 6 * DIA))}/${d.getUTCFullYear()}` };
  });
}

const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString("es-VE", { timeZone: "America/Caracas", dateStyle: "short", timeStyle: "short" });
// Dia (YYYY-MM-DD) en hora de Caracas: el de la fecha del pago en Binance, o la del comprobante.
const diaCaracas = (iso: string) => new Date(Date.parse(iso) - 4 * 3600_000).toISOString().slice(0, 10);
const diaDe = (c: Comprobante) => diaCaracas(c.binance?.fecha || c.fecha);
const NOMBRE_DIA = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

/** Los 7 dias (lunes a domingo) de la semana que empieza en `lunes`. */
function diasDeSemana(lunes: string) {
  const base = Date.parse(`${lunes}T00:00:00Z`);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(base + i * DIA);
    const valor = d.toISOString().slice(0, 10);
    return { valor, label: `${NOMBRE_DIA[i]} ${valor.slice(8, 10)}/${valor.slice(5, 7)}` };
  });
}

// Pago sin comprobante con su cobro de Odoo: null = no está registrado, undefined = Odoo no respondió.
// posibleOdoo: un cobro o asiento que puede ser el suyo sin el ID de orden: no cuenta como registrado.
type PagoSin = PagoBinance & { odoo?: RegistroOdoo | null; posibleOdoo?: PosibleOdoo | null };
type Conciliado = Comprobante & { posibleOdoo?: PosibleOdoo | null };
const ODOO_URL = (process.env.NEXT_PUBLIC_ODOO_URL || "https://supricom2.odoo.com").replace(/\/$/, "");
const textoPosible = (p?: PosibleOdoo | null) =>
  p ? `${p.nombre}${p.cliente ? ` · ${p.cliente}` : ""}${p.companyId && SEDE[p.companyId] ? ` (${SEDE[p.companyId]})` : ""} · ${p.fecha.split("-").reverse().join("/")}: ${p.motivo}` : "";

/** «Posible en Odoo»: lo que puede ser el registro sin el ID de orden, con enlace para revisarlo y corregir el Memo. */
function PosibleEnOdoo({ posible }: { posible?: PosibleOdoo | null }) {
  if (!posible) return null;
  return (
    <div className="mt-0.5 max-w-xs text-xs text-amber-700" title="No cuenta como registrado: revísalo y, si es, corrige el Memo en Odoo con el ID de orden">
      Posible en Odoo:{" "}
      {posible.id ? (
        <a
          href={`${ODOO_URL}/web#id=${posible.id}&model=${posible.modelo}&view_type=form${posible.companyId ? `&cids=${posible.companyId}` : ""}`}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium underline"
        >
          {posible.nombre}
        </a>
      ) : (
        posible.nombre
      )}
      {posible.cliente ? ` · ${posible.cliente}` : ""}
      {posible.companyId && SEDE[posible.companyId] ? ` (${SEDE[posible.companyId]})` : ""} · {posible.fecha.split("-").reverse().join("/")}
      <div className="text-amber-600">{posible.motivo}</div>
    </div>
  );
}
const SEDE: Record<number, string> = { 9: "Valencia", 10: "Caracas", 7: "Panamá" };
const textoOdoo = (p: PagoSin) =>
  p.odoo === undefined ? "Sin dato" : p.odoo ? `Registrado: ${p.odoo.nombre}${p.odoo.cliente ? ` · ${p.odoo.cliente}` : ""}${SEDE[p.odoo.companyId] ? ` (${SEDE[p.odoo.companyId]})` : ""}` : "No registrado";

const cifra = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 8 });

// Id del movimiento del estado de cuenta ("e12" -> 12); los de la API no tienen recorte.
const idMovimiento = (p: PagoBinance | null) => (p && /^e\d+$/.test(p.id) ? p.id.slice(1) : null);

function porMoneda(items: { monto: number; moneda: string }[]) {
  const m = new Map<string, number>();
  items.forEach((i) => m.set(i.moneda, (m.get(i.moneda) || 0) + i.monto));
  return [...m].map(([moneda, monto]) => `${cifra(monto)} ${moneda}`).join(" · ") || "0";
}

/** Recorte de la línea del estado de cuenta; si no hay (PDF o anterior), un texto. */
function Linea({ pago }: { pago: PagoBinance | null }) {
  const [falla, setFalla] = useState(false);
  const id = idMovimiento(pago);
  if (!id || falla) return <span className="text-xs text-gray-400">Sin recorte</span>;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/api/administracion/binance/recorte?id=${id}`}
      alt="Línea del estado de cuenta"
      loading="lazy"
      className="max-h-10 max-w-[320px] rounded border"
      onError={() => setFalla(true)}
    />
  );
}

export default function BinanceCxCPage() {
  const opciones = useMemo(() => semanas(), []);
  const [semana, setSemana] = useState(opciones[0].value);
  const [buscar, setBuscar] = useState("");
  const [dia, setDia] = useState<string | null>(null);
  const [conciliados, setConciliados] = useState<Conciliado[] | null>(null);
  // Conciliados de la semana que ya estan como pago en Odoo (no se muestran).
  const [registrados, setRegistrados] = useState(0);
  // Pagos del estado de cuenta de la sede que ningun comprobante tomo.
  const [sinComprobante, setSinComprobante] = useState<PagoSin[]>([]);
  const [buscarSin, setBuscarSin] = useState("");
  const [filtroOdoo, setFiltroOdoo] = useState<"todos" | "registrado" | "no" | "posible">("todos");
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      // vista=cxc: solo los conciliados que todavia no estan registrados en Odoo
      // (el ID de orden en el Memo del pago). Igual para el SuperAdmin.
      const json = await (await fetch(`/api/administracion/binance?semana=${semana}&vista=cxc`)).json();
      if (json.success) {
        setConciliados(json.conciliados || []);
        setRegistrados(json.registrados || 0);
        setSinComprobante(json.sinComprobante || []);
      } else {
        setConciliados([]);
        setSinComprobante([]);
        setError(json.error || "No se pudo cargar");
      }
    } catch {
      setError("No se pudo cargar");
    }
    setCargando(false);
  }, [semana]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  // Otra semana: se vuelve a "Todos los días".
  useEffect(() => {
    setDia(null);
  }, [semana]);

  const todas = semana === TODAS;
  const semanaCompleta = conciliados || [];
  // Con todas las semanas no hay filtro por día.
  const dias = todas ? [] : diasDeSemana(semana);
  const lista = dia ? semanaCompleta.filter((c) => diaDe(c) === dia) : semanaCompleta;
  const texto = buscar.trim().toLowerCase();
  const filtrados = texto
    ? lista.filter((c) =>
        [c.cliente, c.orderId, c.binance?.pagador || "", String(c.monto)].some((v) => v.toLowerCase().includes(texto)),
      )
    : lista;
  const textoSin = buscarSin.trim().toLowerCase();
  const porOdoo =
    filtroOdoo === "todos"
      ? sinComprobante
      : sinComprobante.filter((p) =>
          filtroOdoo === "registrado" ? !!p.odoo : filtroOdoo === "posible" ? p.odoo === null && !!p.posibleOdoo : p.odoo === null,
        );
  const pagosSin = textoSin
    ? porOdoo.filter((p) =>
        [p.pagador, ...(p.clientes || []), String(p.monto), cifra(p.monto), fechaHora(p.fecha), textoOdoo(p)].some((v) => v.toLowerCase().includes(textoSin)),
      )
    : porOdoo;
  const registradosSin = pagosSin.filter((p) => p.odoo).length;
  const etiquetaSemana = todas ? "todas" : opciones.find((o) => o.value === semana)?.label;

  // Las semanas van de la mas nueva a la mas vieja: "anterior" es el indice siguiente.
  const indice = opciones.findIndex((o) => o.value === semana);

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2">
            <Bitcoin className="h-7 w-7 text-amber-500" />
            Conciliación Binance
          </h1>
          <p className="text-gray-500 text-sm">
            Sube los comprobantes de la semana; Administración los concilia con el estado de cuenta.
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border bg-white p-1 w-fit">
          <button
            type="button"
            onClick={() => setSemana(opciones[indice + 1].value)}
            disabled={todas || indice >= opciones.length - 1}
            className="rounded-md p-1.5 text-gray-600 hover:bg-gray-100 disabled:opacity-30"
            aria-label="Semana anterior"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <select
            value={semana}
            onChange={(e) => setSemana(e.target.value)}
            className="bg-transparent px-1 py-1 text-sm font-medium outline-none"
            aria-label="Semana"
          >
            <option value={TODAS}>Todas las semanas</option>
            {opciones.map((o) => (
              <option key={o.value} value={o.value}>
                Semana {o.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setSemana(opciones[indice - 1].value)}
            disabled={todas || indice <= 0}
            className="rounded-md p-1.5 text-gray-600 hover:bg-gray-100 disabled:opacity-30"
            aria-label="Semana siguiente"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {error && <Aviso tono="rojo">{error}</Aviso>}

      <Tabs defaultValue="cargar" className="space-y-4">
        <TabsList className="h-auto flex-wrap justify-start gap-1 bg-slate-100 p-1">
          <TabsTrigger value="cargar" className="gap-2 px-3 py-2">
            <Upload className="h-4 w-4" />
            Cargar comprobantes
          </TabsTrigger>
          <TabsTrigger value="odoo" className="gap-2 px-3 py-2">
            <ClipboardList className="h-4 w-4" />
            Por registrar en Odoo
            {conciliados && conciliados.length > 0 && (
              <Badge variant="secondary" className="ml-1">{conciliados.length}</Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="sin" className="gap-2 px-3 py-2">
            <FileQuestion className="h-4 w-4" />
            Sin comprobante
            {sinComprobante.length > 0 && (
              <Badge variant="secondary" className="ml-1">{sinComprobante.length}</Badge>
            )}
          </TabsTrigger>
        </TabsList>

        {/* forceMount: cambiar de pestaña no corta una carga que va por la mitad. */}
        <TabsContent value="cargar" forceMount className="mt-0 data-[state=inactive]:hidden">
          <ConciliacionBinance modo="cxc" semana={semana} />
        </TabsContent>

        <TabsContent value="odoo" className="mt-0 space-y-3 min-w-0">
          <div className={`flex gap-1 overflow-x-auto ${todas ? "hidden" : ""}`} role="group" aria-label="Filtrar por día">
            {[{ valor: null as string | null, label: "Todos" }, ...dias].map((d) => {
              const n = d.valor ? semanaCompleta.filter((c) => diaDe(c) === d.valor).length : semanaCompleta.length;
              const activo = dia === d.valor;
              return (
                <button
                  key={d.label}
                  onClick={() => setDia(d.valor)}
                  aria-pressed={activo}
                  className={`whitespace-nowrap rounded-full border px-3 py-1.5 text-sm ${
                    activo ? "border-blue-600 bg-blue-50 text-blue-700 font-medium" : "bg-white text-gray-700 hover:bg-gray-50"
                  } ${n === 0 && !activo ? "opacity-50" : ""}`}
                >
                  {d.label} <span className="text-xs text-gray-400">({n})</span>
                </button>
              );
            })}
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-sm text-gray-600">
              {dia ? "Día" : todas ? "" : "Semana"}{" "}
              <span className="font-medium">{dia ? dias.find((d) => d.valor === dia)?.label : todas ? "Todas las semanas" : etiquetaSemana}</span> ·{" "}
              {lista.length} por registrar ·{" "}
              {porMoneda(lista)}
              {registrados > 0 && <span className="text-gray-400"> · {registrados} ya registrados en Odoo</span>}
            </p>
            <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              onClick={() =>
                imprimirComprobantes(
                  filtrados,
                  `Conciliación Binance · ${dia ? dias.find((d) => d.valor === dia)?.label : todas ? "Todas las semanas" : `Semana ${etiquetaSemana}`}`,
                  "Sin cliente",
                )
              }
              disabled={cargando || filtrados.length === 0}
              title="Una hoja carta por comprobante, con el cliente, la imagen, sus datos y la firma de Administración"
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border bg-white px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              <Printer className="h-4 w-4" /> Imprimir ({filtrados.length})
            </button>
            <div className="relative w-full sm:w-72">
              <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                value={buscar}
                onChange={(e) => setBuscar(e.target.value)}
                placeholder="Buscar cliente, ID, pagador o monto"
                aria-label="Buscar"
                className="border rounded-lg pl-9 pr-3 py-2 text-sm bg-white w-full"
              />
            </div>
            </div>
          </div>

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              {cargando ? (
                <div className="flex justify-center py-16">
                  <Loader2 className="h-7 w-7 animate-spin text-blue-600" />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Fecha</TableHead>
                      <TableHead>Cliente</TableHead>
                      <TableHead>ID de orden</TableHead>
                      <TableHead className="text-right">Monto</TableHead>
                      <TableHead>Moneda</TableHead>
                      <TableHead>Estado</TableHead>
                      <TableHead>Pagador</TableHead>
                      <TableHead>Comprobante</TableHead>
                      <TableHead>Línea del estado de cuenta</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtrados.length === 0 && <FilaVacia columnas={9} texto={dia ? "No hay conciliados por registrar ese día." : registrados > 0 ? "Todos los conciliados de esta semana ya están registrados en Odoo." : "No hay conciliados en esta semana."} />}
                    {filtrados.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="whitespace-nowrap">{fechaHora(c.binance?.fecha || c.fecha)}</TableCell>
                        <TableCell>{c.cliente || "—"}</TableCell>
                        <TableCell className="font-mono text-xs">{c.orderId}</TableCell>
                        <TableCell className="text-right whitespace-nowrap">{cifra(c.monto)}</TableCell>
                        <TableCell>{c.moneda}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="border-0 bg-emerald-100 text-emerald-800">
                            {ETIQUETA_ESTADO[c.estado]}
                          </Badge>
                          <PosibleEnOdoo posible={c.posibleOdoo} />
                        </TableCell>
                        <TableCell>{c.binance?.pagador || "—"}</TableCell>
                        <TableCell>
                          <a
                            href={`/api/administracion/binance/imagen?id=${c.id}`}
                            target="_blank"
                            rel="noreferrer"
                            title="Abrir el comprobante"
                          >
                            {/\.pdf$/i.test(c.archivoNombre || "") ? (
                              <span className="text-blue-600 hover:underline text-xs">Ver PDF</span>
                            ) : (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={`/api/administracion/binance/imagen?id=${c.id}`}
                                alt={`Comprobante ${c.orderId}`}
                                loading="lazy"
                                className="h-16 w-auto rounded border hover:ring-2 hover:ring-blue-300"
                              />
                            )}
                          </a>
                        </TableCell>
                        <TableCell>
                          <Linea pago={c.binance} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="sin" className="mt-0 space-y-3 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-sm text-gray-600">
              Pagos del estado de cuenta de Binance (uno para las tres sedes) que todavía no tienen comprobante · {pagosSin.length} ·{" "}
              {porMoneda(pagosSin)}
              {registradosSin > 0 && <span className="text-gray-400"> · {registradosSin} ya registrados en Odoo</span>}
            </p>
            <div className="flex items-center gap-2">
              <select
                value={filtroOdoo}
                onChange={(e) => setFiltroOdoo(e.target.value as typeof filtroOdoo)}
                className="border rounded-lg px-2 py-2 text-sm bg-white"
                aria-label="Filtrar por Odoo"
              >
                <option value="todos">Todos ({sinComprobante.length})</option>
                <option value="registrado">Registrado en Odoo ({sinComprobante.filter((p) => p.odoo).length})</option>
                <option value="no">No registrado ({sinComprobante.filter((p) => p.odoo === null).length})</option>
                <option value="posible">Posible en Odoo, revisar ({sinComprobante.filter((p) => p.odoo === null && p.posibleOdoo).length})</option>
              </select>
              <div className="relative w-full sm:w-72">
                <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  value={buscarSin}
                  onChange={(e) => setBuscarSin(e.target.value)}
                  placeholder="Buscar pagador, cliente, monto o pago de Odoo"
                  aria-label="Buscar pagos sin comprobante"
                  className="border rounded-lg pl-9 pr-3 py-2 text-sm bg-white w-full"
                />
              </div>
              <PagadoresBinance alCambiar={cargar} />
              <BotonExcel
                archivo={`binance-sin-comprobante-${semana}`}
                hojas={() => [
                  {
                    nombre: "Sin comprobante",
                    filas: pagosSin.map((p) => ({
                      Fecha: fechaHora(p.fecha),
                      Pagador: p.pagador,
                      "Cliente del pagador": (p.clientes || []).join(" · "),
                      Monto: p.monto,
                      Moneda: p.moneda,
                      Odoo: p.odoo === undefined ? "Sin dato" : p.odoo ? "Registrado" : "No registrado",
                      "Posible en Odoo (revisar)": p.odoo ? "" : textoPosible(p.posibleOdoo),
                      "Pago en Odoo": p.odoo?.nombre || "",
                      "Cliente en Odoo": p.odoo?.cliente || "",
                      Sede: p.odoo ? SEDE[p.odoo.companyId] || "" : "",
                    })),
                  },
                ]}
              />
            </div>
          </div>
          <Card>
            <CardContent className="p-0 overflow-x-auto">
              {cargando ? (
                <div className="flex justify-center py-16">
                  <Loader2 className="h-7 w-7 animate-spin text-blue-600" />
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Fecha</TableHead>
                      <TableHead>Pagador</TableHead>
                      <TableHead className="text-right">Monto</TableHead>
                      <TableHead>Moneda</TableHead>
                      <TableHead>Odoo</TableHead>
                      <TableHead>Línea del estado de cuenta</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pagosSin.length === 0 && (
                      <FilaVacia
                        columnas={6}
                        texto={textoSin || filtroOdoo !== "todos" ? "Ningún pago coincide con el filtro." : "Todos los pagos del estado de cuenta tienen comprobante (o no hay estado de cuenta cargado)."}
                      />
                    )}
                    {pagosSin.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="whitespace-nowrap">{fechaHora(p.fecha)}</TableCell>
                        <TableCell>
                          <PagadorConClientes pagador={p.pagador} clientes={p.clientes} />
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">{cifra(p.monto)}</TableCell>
                        <TableCell>{p.moneda}</TableCell>
                        <TableCell>
                          {p.odoo ? (
                            <div className="space-y-0.5">
                              <Badge variant="outline" className="border-0 bg-amber-100 text-amber-800">
                                Registrado en Odoo, sin comprobante
                              </Badge>
                              <div className="text-xs text-gray-500">
                                {p.odoo.nombre}
                                {p.odoo.cliente ? ` · ${p.odoo.cliente}` : ""}
                                {SEDE[p.odoo.companyId] ? ` (${SEDE[p.odoo.companyId]})` : ""}
                              </div>
                            </div>
                          ) : (
                            <>
                              <span className="text-xs text-gray-400">{p.odoo === null ? "No registrado en Odoo" : "Sin dato"}</span>
                              <PosibleEnOdoo posible={p.posibleOdoo} />
                            </>
                          )}
                        </TableCell>
                        <TableCell>
                          <Linea pago={p} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

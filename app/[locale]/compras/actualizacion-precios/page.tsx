"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { Input } from "@/components/ui/input";
import { CheckCircle2, FileSpreadsheet, Loader2, Search, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { distinto, leerExcel, PAISES, paisDe, usd, type FilaExcel, type Pais, type PrecioActual } from "@/lib/compras/actualizacionPreciosCliente";
import { CambioPrecioBI, HistorialCambiosBI } from "@/components/compras/CambioPrecioBI";

/** Por qué botón entró el Excel: «Cargar Excel» o «Cambio de precio / Wilker». */
type Opcion = "excel" | "wilker";
const OPCIONES: { id: Opcion | "todos"; nombre: string }[] = [
  { id: "todos", nombre: "Todos" },
  { id: "excel", nombre: "Cargar Excel" },
  { id: "wilker", nombre: "Cambio de precio / Wilker" },
];

interface ResumenFactura {
  factura: string;
  pais: Pais;
  opcion: Opcion;
  archivo: string;
  productos: number;
  cargadoPor: string;
  actualizado: string;
}

const fecha = (iso: string) => new Date(iso).toLocaleString("es-VE", { dateStyle: "short", timeStyle: "short" });

export default function ActualizacionPreciosPage() {
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [archivo, setArchivo] = useState("");
  const [factura, setFactura] = useState("");
  const [facturas, setFacturas] = useState<ResumenFactura[]>([]);
  const [buscar, setBuscar] = useState("");
  const [filas, setFilas] = useState<FilaExcel[]>([]);
  const [precios, setPrecios] = useState<Map<string, PrecioActual>>(new Map());
  const [cargando, setCargando] = useState(false);
  const [aplicando, setAplicando] = useState<Set<string>>(new Set());
  const [confirmarTodos, setConfirmarTodos] = useState(false);
  const [aBorrar, setABorrar] = useState<string | null>(null);
  const [recargaBI, setRecargaBI] = useState(0);
  const [verOpcion, setVerOpcion] = useState<Opcion | "todos">("todos");
  const [abrirWilker, setAbrirWilker] = useState<{ factura: string; n: number } | null>(null);
  // El país con que se carga el próximo Excel; al abrir uno guardado, el suyo.
  const [pais, setPais] = useState<Pais>("ve");
  const datosPais = paisDe(pais);

  const cerrar = () => {
    setFactura("");
    setArchivo("");
    setFilas([]);
    setPrecios(new Map());
  };

  async function borrar(numero: string) {
    try {
      const r = await fetch(`/api/compras/actualizacion-precios/facturas?factura=${encodeURIComponent(numero)}`, { method: "DELETE" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo borrar");
      if (numero === factura) cerrar();
      toast({ title: `${numero} eliminada` });
      await listar();
    } catch (e: any) {
      toast({ title: `No se pudo eliminar ${numero}`, description: e.message, variant: "destructive" });
    }
  }

  const pendiente = (f: FilaExcel) => {
    const p = precios.get(f.codigo);
    return !!p?.productoId && f.precio != null && f.precio > 0 && datosPais.columnas.some((c) => distinto(p[c.clave], f.precio));
  };
  const pendientes = useMemo(() => filas.filter(pendiente), [filas, precios, pais]); // eslint-disable-line react-hooks/exhaustive-deps

  const guardarPrecios = (data: PrecioActual[] | null) => {
    if (!data) return;
    setPrecios((prev) => {
      const m = new Map(prev);
      for (const p of data) m.set(p.codigo, p);
      return m;
    });
  };

  async function listar() {
    try {
      const r = await fetch("/api/compras/actualizacion-precios/facturas", { cache: "no-store" });
      const j = await r.json();
      if (r.ok) setFacturas(j.data);
    } catch {
      /* la lista queda como estaba */
    }
  }
  useEffect(() => {
    listar();
  }, []);

  /** Abre una factura guardada y lee sus precios actuales en Odoo, en las listas de su país. */
  async function abrir(numero: string) {
    setCargando(true);
    setFactura(numero);
    setFilas([]);
    setPrecios(new Map());
    try {
      const rf = await fetch(`/api/compras/actualizacion-precios/facturas?factura=${encodeURIComponent(numero)}`, { cache: "no-store" });
      const jf = await rf.json();
      if (!rf.ok) throw new Error(jf.error || "No se pudo abrir la factura");
      const suPais: Pais = jf.data.pais === "pa" ? "pa" : "ve";
      setPais(suPais);
      setFilas(jf.data.filas);
      setArchivo(jf.data.archivo);
      const r = await fetch("/api/compras/actualizacion-precios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codigos: jf.data.filas.map((f: FilaExcel) => f.codigo), pais: suPais }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo leer Odoo");
      guardarPrecios(j.data);
    } catch (e: any) {
      toast({ title: `No se pudo abrir ${numero}`, description: e.message, variant: "destructive" });
    } finally {
      setCargando(false);
    }
  }

  /** Lee el Excel, lo guarda por su factura (la misma factura reemplaza la carga anterior) y lo abre. */
  async function cargar(file: File) {
    setCargando(true);
    try {
      const leido = leerExcel(await file.arrayBuffer(), file.name);
      if (!leido.filas.length) throw new Error("El Excel no trae productos");
      const r = await fetch("/api/compras/actualizacion-precios/facturas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ factura: leido.factura, archivo: file.name, filas: leido.filas, pais }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo guardar el Excel");
      toast({ title: j.reemplazada ? `${j.factura}: se reemplazó la carga anterior` : `${j.factura} guardada` });
      await listar();
      await abrir(j.factura);
    } catch (e: any) {
      toast({ title: "No se pudo cargar el Excel", description: e.message, variant: "destructive" });
      setCargando(false);
    } finally {
      if (input.current) input.current.value = "";
    }
  }

  const facturasFiltradas = useMemo(() => {
    const q = buscar.trim().toUpperCase();
    return facturas.filter(
      (f) =>
        (verOpcion === "todos" || f.opcion === verOpcion) &&
        (!q || f.factura.includes(q) || f.archivo.toUpperCase().includes(q)),
    );
  }, [facturas, buscar, verOpcion]);
  const cuantos = (o: Opcion | "todos") => (o === "todos" ? facturas.length : facturas.filter((f) => f.opcion === o).length);

  async function aplicar(lista: FilaExcel[]) {
    const codigos = lista.map((f) => f.codigo);
    setAplicando((s) => new Set([...s, ...codigos]));
    try {
      const r = await fetch("/api/compras/actualizacion-precios", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cambios: lista.map((f) => ({ codigo: f.codigo, precio: f.precio })), referencia: `la factura ${factura}`, pais }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo actualizar");
      guardarPrecios(j.data);
      const fallos = (j.resultados as { codigo: string; ok: boolean; error?: string }[]).filter((x) => !x.ok);
      const ok = j.resultados.length - fallos.length;
      toast({
        title: fallos.length ? `${ok} actualizados, ${fallos.length} con error` : `${ok} precio${ok === 1 ? "" : "s"} actualizado${ok === 1 ? "" : "s"}`,
        description: fallos.slice(0, 5).map((x) => `${x.codigo}: ${x.error}`).join("\n") || undefined,
        variant: fallos.length ? "destructive" : undefined,
      });
    } catch (e: any) {
      toast({ title: "No se pudo actualizar", description: e.message, variant: "destructive" });
    } finally {
      setAplicando((s) => {
        const n = new Set(s);
        codigos.forEach((c) => n.delete(c));
        return n;
      });
    }
  }

  const ocupado = aplicando.size > 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Actualización de precios</h1>
        <p className="text-sm text-muted-foreground">
          Carga el Excel de asignación por sede: se busca cada código en Odoo y el precio definitivo se pone en la lista de
          precios de Valencia («Lista de Precios») y de Caracas («Lista de Precios O») o, si es de Panamá, en la de Panamá.
        </p>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 pt-6">
          <input
            ref={input}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => e.target.files?.[0] && cargar(e.target.files[0])}
          />
          <div className="inline-flex rounded-lg border p-0.5" role="group" aria-label="País del Excel">
            {PAISES.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={pais === p.id}
                disabled={cargando || ocupado || filas.length > 0}
                onClick={() => setPais(p.id)}
                className={`px-3 h-8 rounded-md text-sm transition-colors disabled:opacity-60 ${
                  pais === p.id ? "bg-primary text-primary-foreground font-medium" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {p.nombre}
              </button>
            ))}
          </div>
          <Button onClick={() => input.current?.click()} disabled={cargando || ocupado}>
            {cargando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
            Cargar Excel de {datosPais.nombre}
          </Button>
          <CambioPrecioBI
            paisInicial={pais}
            disabled={cargando || ocupado}
            onExcelGuardado={listar}
            abrirExcel={abrirWilker}
            onAplicado={() => {
              setRecargaBI((n) => n + 1);
              // Si hay un Excel abierto, sus precios de Odoo pueden haber cambiado.
              if (factura) abrir(factura);
            }}
          />
          <span className="text-sm text-muted-foreground">
            {filas.length > 0
              ? "Cierra el Excel abierto para cambiar de país."
              : `Los precios van a ${datosPais.listas}. Se guarda por su número de factura (ej. INV00965).`}
          </span>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <CardTitle className="text-base">Excels cargados ({facturas.length})</CardTitle>
            <div className="inline-flex rounded-lg border p-0.5" role="group" aria-label="Opción con que se cargó">
              {OPCIONES.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={verOpcion === o.id}
                  onClick={() => setVerOpcion(o.id)}
                  className={`h-7 rounded-md px-2.5 text-xs transition-colors ${
                    verOpcion === o.id ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {o.nombre} ({cuantos(o.id)})
                </button>
              ))}
            </div>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input placeholder="Buscar factura…" value={buscar} onChange={(e) => setBuscar(e.target.value)} className="pl-8" />
          </div>
        </CardHeader>
        <CardContent className="max-h-72 overflow-y-auto">
          {!facturas.length ? (
            <p className="text-sm text-muted-foreground">Todavía no se ha cargado ningún Excel.</p>
          ) : !facturasFiltradas.length ? (
            <p className="text-sm text-muted-foreground">
              {buscar.trim() ? `Ninguna factura coincide con «${buscar}».` : "No hay Excels cargados con esta opción."}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Factura</TableHead>
                  <TableHead>País</TableHead>
                  <TableHead>Opción</TableHead>
                  <TableHead>Archivo</TableHead>
                  <TableHead className="text-right">Productos</TableHead>
                  <TableHead>Cargado por</TableHead>
                  <TableHead>Última carga</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {facturasFiltradas.map((f) => (
                  <TableRow
                    key={f.factura}
                    onClick={() => {
                      if (cargando || ocupado) return;
                      // Uno de Wilker se abre en su ventana: se aplica con motivo y aviso a Hercilio.
                      if (f.opcion === "wilker") {
                        if (f.factura === factura) cerrar();
                        setAbrirWilker({ factura: f.factura, n: Date.now() });
                      } else if (f.factura === factura) cerrar();
                      else abrir(f.factura);
                    }}
                    className={`cursor-pointer ${f.factura === factura ? "bg-muted" : ""}`}
                  >
                    <TableCell className="font-mono font-semibold">{f.factura}</TableCell>
                    <TableCell className="text-xs">{paisDe(f.pais).nombre}</TableCell>
                    <TableCell>
                      {f.opcion === "wilker" ? (
                        <Badge variant="outline" className="whitespace-nowrap border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
                          Wilker
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="whitespace-nowrap">Cargar Excel</Badge>
                      )}
                    </TableCell>
                    <TableCell className="max-w-[280px] truncate" title={f.archivo}>
                      <span className="inline-flex items-center gap-1.5"><FileSpreadsheet className="h-4 w-4 shrink-0" /> {f.archivo}</span>
                    </TableCell>
                    <TableCell className="text-right">{f.productos}</TableCell>
                    <TableCell className="text-xs">{f.cargadoPor}</TableCell>
                    <TableCell className="text-xs">{fecha(f.actualizado)}</TableCell>
                    <TableCell>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        aria-label={`Eliminar ${f.factura}`}
                        title="Eliminar factura"
                        disabled={cargando || ocupado}
                        onClick={(e) => {
                          e.stopPropagation();
                          setABorrar(f.factura);
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {cargando && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Leyendo precios en Odoo…
        </p>
      )}

      {filas.length > 0 && !cargando && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle className="text-base">
              <span className="font-mono">{factura}</span> · {datosPais.nombre} · {filas.length} productos · {pendientes.length} con precio distinto
              <span className="block text-xs font-normal text-muted-foreground">{archivo}</span>
            </CardTitle>
            <Button onClick={() => setConfirmarTodos(true)} disabled={!pendientes.length || ocupado}>
              {ocupado && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Aplicar todos los cambios ({pendientes.length})
            </Button>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Código (SKU)</TableHead>
                  <TableHead>Descripción</TableHead>
                  {datosPais.columnas.map((c) => (
                    <TableHead key={c.clave} className="text-right">{c.titulo}</TableHead>
                  ))}
                  <TableHead className="text-right">Precio Definitivo</TableHead>
                  <TableHead className="text-center">Acción</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filas.map((f, i) => {
                  const p = precios.get(f.codigo);
                  const marca = (v: number | null | undefined) =>
                    p?.productoId && distinto(v ?? null, f.precio) ? "text-amber-600 font-medium" : "";
                  return (
                    <TableRow key={`${f.codigo}-${i}`}>
                      <TableCell className="font-mono text-xs">{f.codigo}</TableCell>
                      <TableCell className="max-w-[360px]">
                        <div className="truncate" title={f.descripcion}>{f.descripcion}</div>
                        {p?.nombreOdoo && <div className="truncate text-xs text-muted-foreground" title={p.nombreOdoo}>Odoo: {p.nombreOdoo}</div>}
                      </TableCell>
                      {datosPais.columnas.map((c) => (
                        <TableCell key={c.clave} className={`text-right ${marca(p?.[c.clave])}`}>{usd(p?.[c.clave] ?? null)}</TableCell>
                      ))}
                      <TableCell className="text-right font-semibold">{usd(f.precio)}</TableCell>
                      <TableCell className="text-center">
                        {!p ? null : !p.productoId ? (
                          <Badge variant="destructive">{p.error}</Badge>
                        ) : f.precio == null || f.precio <= 0 ? (
                          <Badge variant="outline">Sin precio definitivo</Badge>
                        ) : pendiente(f) ? (
                          <Button size="sm" variant="outline" disabled={aplicando.has(f.codigo)} onClick={() => aplicar([f])}>
                            {aplicando.has(f.codigo) && <Loader2 className="mr-2 h-3 w-3 animate-spin" />}
                            Aplicar cambio de precio
                          </Button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-600">
                            <CheckCircle2 className="h-4 w-4" /> Al día
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <HistorialCambiosBI recarga={recargaBI} />

      <AlertDialog open={confirmarTodos} onOpenChange={setConfirmarTodos}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Aplicar {pendientes.length} cambios de precio?</AlertDialogTitle>
            <AlertDialogDescription>
              Se pondrá el precio definitivo en {datosPais.listas} de Odoo para cada producto con precio distinto.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => aplicar(pendientes)}>Aplicar todos</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!aBorrar} onOpenChange={(o) => !o && setABorrar(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar {aBorrar}?</AlertDialogTitle>
            <AlertDialogDescription>
              Se borra el Excel guardado de esta factura y no se puede deshacer. Los precios que ya se aplicaron en Odoo no cambian.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => aBorrar && borrar(aBorrar)}
            >
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

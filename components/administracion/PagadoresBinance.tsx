"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Aviso, FilaVacia } from "@/components/administracion/comunes";
import type { Pagador } from "@/lib/administracion/binancePagadores";
import { Loader2, Search, Users } from "lucide-react";
import { useEffect, useState } from "react";

const ORIGEN: Record<Pagador["origen"], string> = {
  comprobante: "De un comprobante conciliado",
  odoo: "De un cobro de Odoo",
  manual: "A mano",
};
const POR_PAGINA = 50;

/**
 * «pagador (cliente)»: el cliente que se sabe que es suyo (primero el de Odoo); si
 * tiene más formas del nombre, «+N» se abre con todas.
 */
export function PagadorConClientes({ pagador, clientes }: { pagador: string; clientes?: string[] }) {
  const [primero, ...otros] = clientes || [];
  return (
    <>
      {pagador || "—"}
      {primero && (
        <span className="text-gray-500">
          {" "}({primero})
          {otros.length > 0 && (
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  onClick={(e) => e.stopPropagation()}
                  className="ml-1 rounded bg-gray-100 px-1 text-xs text-blue-700 hover:bg-gray-200 hover:underline"
                  aria-label={`Ver los ${otros.length + 1} nombres del cliente`}
                >
                  +{otros.length}
                </button>
              </PopoverTrigger>
              <PopoverContent className="z-[210] w-72 p-3 text-sm" align="start">
                <p className="mb-1 font-medium text-gray-700">Nombres del cliente de {pagador}</p>
                <ul className="list-disc space-y-0.5 pl-4 text-gray-700">
                  {(clientes || []).map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </PopoverContent>
            </Popover>
          )}
        </span>
      )}
    </>
  );
}

/**
 * Botón «Pagadores»: quién paga en Binance y de qué cliente es. Se aprende sola
 * de lo conciliado y de los cobros de Odoo; aquí se agrega a mano o se descarta
 * lo que no corresponde.
 */
export default function PagadoresBinance({ alCambiar }: { alCambiar?: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const [lista, setLista] = useState<Pagador[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [buscar, setBuscar] = useState("");
  const [pagina, setPagina] = useState(0);
  const [nuevo, setNuevo] = useState({ pagador: "", cliente: "" });
  const [guardando, setGuardando] = useState(false);
  const [cambio, setCambio] = useState(false);

  async function pedir(metodo: "GET" | "POST" | "PATCH", cuerpo?: object) {
    setError(null);
    setGuardando(metodo !== "GET");
    try {
      const r = await fetch("/api/administracion/binance/pagadores", {
        method: metodo,
        headers: cuerpo ? { "Content-Type": "application/json" } : undefined,
        body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "No se pudo cargar");
      setLista(j.pagadores);
      if (metodo !== "GET") setCambio(true);
      return true;
    } catch (e: any) {
      setError(e.message);
      return false;
    } finally {
      setGuardando(false);
    }
  }

  useEffect(() => {
    if (abierto) pedir("GET");
  }, [abierto]);

  const texto = buscar.trim().toLowerCase();
  const filtrados = (lista || []).filter(
    (p) => !texto || p.pagador.toLowerCase().includes(texto) || p.cliente.toLowerCase().includes(texto),
  );
  const visibles = filtrados.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA);
  const paginas = Math.ceil(filtrados.length / POR_PAGINA);

  return (
    <>
      <Button size="sm" variant="outline" className="h-9" onClick={() => setAbierto(true)}>
        <Users className="h-4 w-4 mr-2" />
        Pagadores
      </Button>
      <Dialog
        open={abierto}
        onOpenChange={(a) => {
          setAbierto(a);
          if (!a && cambio) {
            setCambio(false);
            alCambiar?.();
          }
        }}
      >
        <DialogContent className="sm:max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Pagadores de Binance</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-gray-600">
            Cada usuario de Binance y de qué cliente es. Se aprende solo de los comprobantes conciliados y de los cobros de
            Odoo; con eso, un pago de ese usuario se concilia aunque su nombre no se parezca al del cliente. Si uno no
            corresponde, descártalo.
          </p>
          {error && <Aviso tono="rojo">{error}</Aviso>}
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await pedir("POST", nuevo)) setNuevo({ pagador: "", cliente: "" });
            }}
          >
            <label className="text-xs text-gray-600">
              Usuario de Binance
              <input
                value={nuevo.pagador}
                onChange={(e) => setNuevo({ ...nuevo, pagador: e.target.value })}
                className="block border rounded-lg px-3 py-2 text-sm w-56"
                placeholder="monsalvespc"
                maxLength={120}
              />
            </label>
            <label className="text-xs text-gray-600">
              Cliente
              <input
                value={nuevo.cliente}
                onChange={(e) => setNuevo({ ...nuevo, cliente: e.target.value })}
                className="block border rounded-lg px-3 py-2 text-sm w-72"
                placeholder="INVERSIONES SUMINISTROS MONSALVES PC"
                maxLength={190}
              />
            </label>
            <Button type="submit" size="sm" className="h-9" disabled={guardando || !nuevo.pagador.trim() || !nuevo.cliente.trim()}>
              Agregar
            </Button>
          </form>
          <div className="relative w-full sm:w-80">
            <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={buscar}
              onChange={(e) => {
                setBuscar(e.target.value);
                setPagina(0);
              }}
              placeholder="Buscar usuario o cliente"
              aria-label="Buscar pagador"
              className="border rounded-lg pl-9 pr-3 py-2 text-sm w-full"
            />
          </div>
          {!lista ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Usuario de Binance</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>De dónde salió</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibles.length === 0 && (
                  <FilaVacia columnas={4} texto={texto ? "Nada coincide con la búsqueda." : "Todavía no hay pagadores."} />
                )}
                {visibles.map((p) => (
                  <TableRow key={p.id} className={p.descartado ? "opacity-50" : ""}>
                    <TableCell className="whitespace-normal break-words">
                      {p.pagador}
                      {p.suelto && (
                        <Badge variant="outline" className="ml-2 border-0 bg-amber-100 text-amber-800" title="Paga por varios clientes: no se le asigna ninguno">
                          Suelto
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-normal break-words">
                      {p.cliente}
                      {p.descartado && (
                        <Badge variant="outline" className="ml-2 border-0 bg-slate-100 text-slate-600">
                          Descartado
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-gray-500 whitespace-normal">
                      {ORIGEN[p.origen] || p.origen}
                      {p.creadoPor && ` · ${p.creadoPor}`}
                    </TableCell>
                    <TableCell className="text-right whitespace-normal">
                      {p.suelto ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={guardando}
                          title="Vuelve a aprender sus clientes; los descartados se reactivan uno por uno"
                          onClick={() => pedir("PATCH", { pagador: p.pagador, suelto: false })}
                        >
                          Ya no está suelto
                        </Button>
                      ) : (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={guardando}
                            onClick={() => pedir("PATCH", { id: p.id, descartado: !p.descartado })}
                          >
                            {p.descartado ? "Volver a usar" : "No es de este cliente"}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={guardando}
                            title="Paga por varios clientes (un cambista): no se le asigna ninguno"
                            onClick={() => pedir("PATCH", { pagador: p.pagador, suelto: true })}
                          >
                            Dejar suelto
                          </Button>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {paginas > 1 && (
            <div className="flex items-center justify-end gap-2 text-sm">
              <Button size="sm" variant="outline" disabled={pagina === 0} onClick={() => setPagina(pagina - 1)}>
                Anterior
              </Button>
              {pagina + 1} de {paginas}
              <Button size="sm" variant="outline" disabled={pagina + 1 >= paginas} onClick={() => setPagina(pagina + 1)}>
                Siguiente
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

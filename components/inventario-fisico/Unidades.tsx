"use client";

import { useState } from "react";
import { Loader2, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import type { Jornada, NotaUnidad } from "@/lib/inventario-fisico/datos";
import { pedir, useAccion } from "@/components/inventario-fisico/comunes";

/**
 * «Cómo se cuenta»: la nota que el contador ve debajo del producto (ej. el
 * papel va por bulto). Se puede escribir en la preparación y durante el conteo.
 */

type Props = { jornada: Jornada; recargar: () => Promise<void> | void };

type ProductoBuscado = { id: number; codigo: string; nombre: string; unidad: string; activo: boolean };

export function TabUnidades({ jornada, unidades, recargar }: Props & { unidades: NotaUnidad[] }) {
  const { toast } = useToast();
  const { ocupado, correr } = useAccion();
  const [q, setQ] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [resultados, setResultados] = useState<ProductoBuscado[]>([]);
  const [elegido, setElegido] = useState<ProductoBuscado | null>(null);
  const [nota, setNota] = useState("");
  const editable = jornada.estado === "preparacion" || jornada.estado === "conteo";

  const buscar = async () => {
    if (q.trim().length < 2) return;
    setBuscando(true);
    try {
      const r = await pedir<{ productos: ProductoBuscado[] }>(
        `/api/inventario-fisico/unidades?jornada=${jornada.id}&buscar=${encodeURIComponent(q.trim())}`,
      );
      setResultados(r.productos);
      if (!r.productos.length) toast({ title: "No se encontró nada" });
    } catch (e: any) {
      toast({ title: "No se pudo buscar", description: e?.message, variant: "destructive" });
    } finally {
      setBuscando(false);
    }
  };

  const elegir = (p: ProductoBuscado) => {
    setElegido(p);
    const existente = unidades.find((u) => u.product_id === p.id);
    setNota(existente?.nota ?? (/\b(papel|resma|bond)\b/i.test(p.nombre) ? "1 = un bulto de 10 resmas" : ""));
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">
        Lo que el contador ve debajo del producto al elegirlo. Sirve para que todos cuenten en la misma unidad que Odoo (ej. el papel va
        por bulto, no por resma ni por hoja).
      </p>
      {editable && (
        <Card>
          <CardContent className="p-4 space-y-3">
            <div className="flex gap-2">
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && buscar()}
                placeholder="Buscar en Odoo por código o nombre"
                maxLength={80}
              />
              <Button variant="outline" onClick={buscar} disabled={buscando || q.trim().length < 2}>
                {buscando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              </Button>
            </div>
            {resultados.length > 0 && !elegido && (
              <div className="max-h-64 overflow-y-auto divide-y border rounded-md">
                {resultados.map((p) => (
                  <button key={p.id} className="w-full text-left px-3 py-2 text-sm hover:bg-slate-50" onClick={() => elegir(p)}>
                    <span className="font-mono text-xs text-gray-500 mr-2">{p.codigo || "sin código"}</span>
                    {p.nombre}
                    <span className="text-xs text-gray-400 ml-2">{p.unidad}</span>
                    {!p.activo && <span className="text-xs text-amber-700 ml-2">archivado</span>}
                  </button>
                ))}
              </div>
            )}
            {elegido && (
              <div className="space-y-2 rounded-md border bg-slate-50 p-3">
                <p className="text-sm">
                  <span className="font-mono text-xs text-gray-500 mr-2">{elegido.codigo}</span>
                  {elegido.nombre} <span className="text-xs text-gray-500">({elegido.unidad})</span>
                </p>
                <div className="flex gap-2">
                  <Input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="1 = un bulto de 10 resmas" maxLength={120} autoFocus />
                  <Button
                    disabled={nota.trim().length < 3 || ocupado === "guardar"}
                    onClick={() =>
                      correr("guardar", async () => {
                        await pedir("/api/inventario-fisico/unidades", {
                          method: "POST",
                          json: { jornada: jornada.id, accion: "guardar", product_id: elegido.id, codigo: elegido.codigo, nombre: elegido.nombre, nota },
                        });
                        setElegido(null);
                        setResultados([]);
                        setQ("");
                        await recargar();
                      }, "Guardado")
                    }
                  >
                    Guardar
                  </Button>
                  <Button variant="ghost" onClick={() => setElegido(null)}>
                    Volver
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}
      <Card>
        <CardContent className="p-0">
          {unidades.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-gray-500">Sin notas todavía.</p>
          ) : (
            <ul className="divide-y">
              {unidades.map((u) => (
                <li key={u.product_id} className="flex items-center gap-3 px-4 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate">
                      <span className="font-mono text-xs text-gray-500 mr-2">{u.codigo}</span>
                      {u.nombre}
                    </p>
                    <p className="text-blue-700 font-medium">{u.nota}</p>
                  </div>
                  {editable && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-red-600"
                      aria-label="Borrar nota"
                      onClick={() =>
                        correr(`b-${u.product_id}`, async () => {
                          await pedir("/api/inventario-fisico/unidades", {
                            method: "POST",
                            json: { jornada: jornada.id, accion: "borrar", product_id: u.product_id },
                          });
                          await recargar();
                        })
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

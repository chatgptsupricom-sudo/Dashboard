"use client";

import { useEffect, useState } from "react";
import { FileSignature, Plus, Printer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { htmlActa, situacionActa, type Firmante } from "@/lib/inventario-fisico/acta";
import type { ResultadoFinal } from "@/lib/inventario-fisico/resultado";
import { nombreResponsable, type MovidoEnOdoo } from "@/lib/inventario-fisico/tipos";

/**
 * Botón «Acta para firmar» de la pestaña Resultado: un diálogo para poner
 * quiénes firman y las observaciones, y la imprime (o se guarda en PDF desde
 * el diálogo de impresión). El HTML lo arma `htmlActa` de
 * lib/inventario-fisico/acta.ts. No se guarda en el panel: firmantes y
 * observaciones quedan solo en este navegador, por jornada, para reimprimirla.
 */

type Opciones = { firmantes: Firmante[]; observaciones: string; firmaParticipantes: boolean; conCosto: boolean };

const MAX_FIRMANTES = 8;
const llave = (id: number) => `inventario-acta-${id}`;

function porDefecto(datos: ResultadoFinal): Opciones {
  const j = datos.jornada;
  return {
    firmantes: [
      { cargo: "Dirigió el inventario", nombre: nombreResponsable(j.corte_por ?? j.creada_por) },
      { cargo: "Jefe de Almacén", nombre: "" },
      { cargo: "Auditoría", nombre: "" },
      { cargo: "Administración", nombre: "" },
    ],
    observaciones: "",
    firmaParticipantes: true,
    conCosto: false,
  };
}

function leerGuardadas(datos: ResultadoFinal): Opciones {
  const base = porDefecto(datos);
  try {
    const g = JSON.parse(localStorage.getItem(llave(datos.jornada.id)) || "null");
    if (!g || typeof g !== "object") return base;
    const firmantes = Array.isArray(g.firmantes)
      ? g.firmantes
          .slice(0, MAX_FIRMANTES)
          .map((f: any) => ({ cargo: String(f?.cargo ?? "").slice(0, 80), nombre: String(f?.nombre ?? "").slice(0, 80) }))
      : base.firmantes;
    return {
      firmantes,
      observaciones: String(g.observaciones ?? "").slice(0, 3000),
      firmaParticipantes: g.firmaParticipantes !== false,
      conCosto: g.conCosto === true,
    };
  } catch {
    return base;
  }
}

/** Imprime (o guarda como PDF) una página HTML desde un iframe oculto. */
function imprimirHtml(html: string) {
  const marco = document.createElement("iframe");
  marco.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(marco);
  const doc = marco.contentDocument!;
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    marco.contentWindow!.focus();
    marco.contentWindow!.print();
    setTimeout(() => marco.remove(), 1000);
  }, 400);
}

export type EstadoMovidos = "cargando" | "error" | "listo";

export function BotonActa({
  datos,
  movidos,
  estadoMovidos,
}: {
  datos: ResultadoFinal;
  /** Lo movido en Odoo durante el conteo (null mientras se lee o si falló). */
  movidos: Record<number, MovidoEnOdoo> | null;
  estadoMovidos: EstadoMovidos;
}) {
  const [abierto, setAbierto] = useState(false);
  const [op, setOp] = useState<Opciones>(() => porDefecto(datos));

  useEffect(() => {
    // Solo al abrir: mientras está abierto no se pisa lo que se escribe.
    if (abierto) setOp(leerGuardadas(datos));
  }, [abierto, datos.jornada.id]);

  const cambiar = (o: Partial<Opciones>) =>
    setOp((x) => {
      const n = { ...x, ...o };
      try {
        localStorage.setItem(llave(datos.jornada.id), JSON.stringify(n));
      } catch {
        /* sin localStorage: no se recuerda */
      }
      return n;
    });

  const cambiarFirmante = (i: number, f: Partial<Firmante>) =>
    cambiar({ firmantes: op.firmantes.map((x, k) => (k === i ? { ...x, ...f } : x)) });

  const imprimir = () => {
    imprimirHtml(
      htmlActa({
        jornada: datos.jornada,
        resumen: datos.resumen,
        filas: datos.filas.map((f) => ({ ...f, costo: datos.con_costo && op.conCosto ? f.costo : null })),
        participantes: datos.participantes,
        conCosto: datos.con_costo && op.conCosto,
        firmaParticipantes: op.firmaParticipantes,
        firmantes: op.firmantes,
        observaciones: op.observaciones,
        movidos,
        generada: { por: datos.quien_mira, at: new Date().toISOString() },
      }),
    );
  };

  const situacion = situacionActa(datos.jornada.estado);

  return (
    <>
      <Button variant="outline" onClick={() => setAbierto(true)}>
        <FileSignature className="h-4 w-4 mr-1" /> Acta para firmar
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Acta del inventario</DialogTitle>
            <DialogDescription>
              Sale con el resumen, las diferencias y cómo se resolvió cada una, los dañados, los sin código, los participantes y las
              firmas. Se imprime o se guarda en PDF desde el diálogo de impresión.
            </DialogDescription>
          </DialogHeader>

          {situacion === "borrador" && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
              El inventario todavía no se cerró: el acta sale marcada como <b>borrador</b>.
            </p>
          )}
          {situacion === "cancelada" && (
            <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">La jornada se canceló: el acta sale marcada como cancelada.</p>
          )}

          <div className="space-y-2">
            <p className="text-sm font-medium">Firmas</p>
            {op.firmantes.map((f, i) => (
              <div key={i} className="flex gap-2">
                <Input
                  value={f.cargo}
                  onChange={(e) => cambiarFirmante(i, { cargo: e.target.value.slice(0, 80) })}
                  placeholder="Cargo"
                  className="w-2/5"
                  aria-label={`Cargo de la firma ${i + 1}`}
                />
                <Input
                  value={f.nombre}
                  onChange={(e) => cambiarFirmante(i, { nombre: e.target.value.slice(0, 80) })}
                  placeholder="Nombre (vacío = se escribe a mano)"
                  className="flex-1"
                  aria-label={`Nombre de la firma ${i + 1}`}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => cambiar({ firmantes: op.firmantes.filter((_, k) => k !== i) })}
                  aria-label={`Quitar la firma ${i + 1}`}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ))}
            {op.firmantes.length < MAX_FIRMANTES && (
              <Button variant="ghost" size="sm" onClick={() => cambiar({ firmantes: [...op.firmantes, { cargo: "", nombre: "" }] })}>
                <Plus className="h-4 w-4 mr-1" /> Agregar firma
              </Button>
            )}
          </div>

          <div className="space-y-1">
            <p className="text-sm font-medium">Observaciones</p>
            <Textarea
              value={op.observaciones}
              onChange={(e) => cambiar({ observaciones: e.target.value.slice(0, 3000) })}
              rows={4}
              placeholder="Vacío = salen líneas para escribir a mano"
            />
          </div>

          <div className="space-y-2 text-sm">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={op.firmaParticipantes}
                onChange={(e) => cambiar({ firmaParticipantes: e.target.checked })}
              />
              <span>Lista de participantes con espacio para que cada uno firme ({datos.participantes.length})</span>
            </label>
            {datos.con_costo && (
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5" checked={op.conCosto} onChange={(e) => cambiar({ conCosto: e.target.checked })} />
                <span>Incluir los valores al costo de Odoo (solo los ve el SuperAdmin)</span>
              </label>
            )}
            {estadoMovidos !== "listo" && (
              <p className="text-xs text-gray-500">
                {estadoMovidos === "cargando"
                  ? "Todavía se está revisando en Odoo qué se movió durante el conteo; si imprimes ya, sale sin esa marca."
                  : "No se pudo revisar en Odoo qué se movió durante el conteo: el acta sale sin esa marca."}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setAbierto(false)}>
              Cerrar
            </Button>
            <Button onClick={imprimir}>
              <Printer className="h-4 w-4 mr-1" /> Imprimir o guardar en PDF
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

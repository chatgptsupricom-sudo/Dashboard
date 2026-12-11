"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Info, Loader2, Camera, XCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ResultadoChequeo } from "@/lib/inventario-fisico/chequeo";
import type { Jornada } from "@/lib/inventario-fisico/datos";
import { INTENTOS_CORTE, nombreAlmacen, sedeInventario, type ItemChequeo, type NivelChequeo } from "@/lib/inventario-fisico/tipos";
import { ErrorApi, fechaHora, haceCuanto, pedir } from "@/components/inventario-fisico/comunes";

export type JornadaUI = Jornada & { corte_en_curso: boolean };

const ESTILO: Record<NivelChequeo, { icono: typeof Info; color: string; etiqueta: string }> = {
  bloquea: { icono: XCircle, color: "text-red-600 border-red-200 bg-red-50", etiqueta: "No deja cortar" },
  aviso: { icono: AlertTriangle, color: "text-amber-700 border-amber-200 bg-amber-50", etiqueta: "Revisar" },
  info: { icono: Info, color: "text-blue-700 border-blue-200 bg-blue-50", etiqueta: "Para saber" },
  ok: { icono: CheckCircle2, color: "text-emerald-700 border-emerald-200 bg-emerald-50", etiqueta: "Bien" },
};
const ORDEN: NivelChequeo[] = ["bloquea", "aviso", "info", "ok"];

/**
 * Chequeo previo y corte. El corte toma la foto de Odoo del almacén de la sede y desde
 * ahí se puede contar; en una jornada real congela los movimientos de ese almacén
 * que salen del panel. El servidor vuelve a revisar el chequeo al cortar.
 */
export function TabChequeo({ jornada, onCambio }: { jornada: JornadaUI; onCambio: () => void }) {
  const [res, setRes] = useState<ResultadoChequeo | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialogo, setDialogo] = useState(false);

  const revisar = async () => {
    setCargando(true);
    setError(null);
    try {
      setRes(await pedir<ResultadoChequeo>(`/api/inventario-fisico/chequeo?jornada=${jornada.id}`));
    } catch (e: any) {
      setError(e?.message || "No se pudo revisar");
    } finally {
      setCargando(false);
    }
  };

  const items = res ? [...res.items].sort((a, b) => ORDEN.indexOf(a.nivel) - ORDEN.indexOf(b.nivel)) : [];

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4 space-y-3">
          <p className="text-sm text-gray-700">
            Antes del corte se revisa que todo esté listo: los grupos armados, nada a medias en Odoo ni en el panel (recepciones,
            despachos, ajustes) y los productos que suelen dar problemas. El corte toma la foto de lo que dice Odoo en{" "}
            <b>{sedeInventario(jornada.company_id)?.lugar}</b> y desde ese momento los teléfonos pueden contar.
            {!jornada.es_prueba && ` En una jornada real, además, el panel deja de mover el ${nombreAlmacen(jornada.company_id)} (recepciones y despachos) hasta cerrar.`}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={revisar} disabled={cargando} variant={res ? "outline" : "default"}>
              {cargando ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-2" />}
              {res ? "Revisar otra vez" : "Revisar"}
            </Button>
            {res && (
              <Button onClick={() => setDialogo(true)} disabled={!res.puedeCortar} className="bg-blue-700 hover:bg-blue-800">
                <Camera className="h-4 w-4 mr-2" /> Hacer el corte
              </Button>
            )}
          </div>
          {cargando && <p className="text-xs text-gray-500">Leyendo Odoo y el panel… tarda unos segundos.</p>}
          {error && <p className="text-sm text-red-600">{error}</p>}
          {res && (
            <p className="text-sm">
              {res.bloqueos ? (
                <span className="text-red-700 font-medium">
                  {res.bloqueos} {res.bloqueos === 1 ? "punto no deja" : "puntos no dejan"} cortar.{" "}
                </span>
              ) : (
                <span className="text-emerald-700 font-medium">Se puede cortar. </span>
              )}
              {res.avisos > 0 && <span className="text-amber-700">{res.avisos} para revisar antes. </span>}
              <span className="text-gray-500">Revisado {haceCuanto(res.revisado_at)}.</span>
            </p>
          )}
        </CardContent>
      </Card>

      {items.length > 0 && (
        <div className="space-y-2">
          {items.map((i) => (
            <ItemVista key={i.id} item={i} />
          ))}
        </div>
      )}

      {res && (
        <DialogoCorte
          abierto={dialogo}
          jornada={jornada}
          avisos={res.items.filter((i) => i.nivel === "aviso")}
          onCerrar={() => setDialogo(false)}
          onHecho={() => {
            setDialogo(false);
            onCambio();
          }}
          onChequeoCambio={revisar}
        />
      )}
    </div>
  );
}

function ItemVista({ item }: { item: ItemChequeo }) {
  const [abierto, setAbierto] = useState(item.nivel === "bloquea");
  const e = ESTILO[item.nivel];
  const Icono = e.icono;
  const conLista = !!item.lista?.length;
  return (
    <div className={`rounded-lg border p-3 ${e.color}`}>
      <button className="w-full text-left flex items-start gap-2" onClick={() => conLista && setAbierto((v) => !v)}>
        <Icono className="h-5 w-5 shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-gray-900">
            {item.titulo} <span className="text-xs font-normal opacity-80">· {e.etiqueta}</span>
          </p>
          <p className="text-sm text-gray-700">{item.detalle}</p>
        </div>
        {conLista && (abierto ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />)}
      </button>
      {conLista && abierto && (
        <ul className="mt-2 ml-7 max-h-64 overflow-y-auto text-sm text-gray-800 space-y-0.5 list-disc pl-4">
          {item.lista!.map((l, k) => (
            <li key={k}>{l}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function DialogoCorte({
  abierto,
  jornada,
  avisos,
  onCerrar,
  onHecho,
  onChequeoCambio,
}: {
  abierto: boolean;
  jornada: JornadaUI;
  avisos: ItemChequeo[];
  onCerrar: () => void;
  onHecho: () => void;
  onChequeoCambio: () => void;
}) {
  const [confirmo, setConfirmo] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cortar = async () => {
    setEnviando(true);
    setError(null);
    try {
      await pedir("/api/inventario-fisico", { method: "POST", json: { accion: "corte", id: jornada.id, confirmo_avisos: confirmo } });
      setConfirmo(false);
      onHecho();
    } catch (e: any) {
      if (e instanceof ErrorApi && (e.codigo === "chequeo_bloquea" || e.codigo === "confirmar_avisos")) {
        const lista: string[] = e.datos?.bloqueos ?? e.datos?.avisos ?? [];
        setError(`${e.message}${lista.length ? `: ${lista.join(" · ")}` : ""}. Se volvió a revisar el chequeo.`);
        setConfirmo(false);
        onChequeoCambio();
      } else {
        setError(e?.message || "No se pudo");
      }
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Dialog open={abierto} onOpenChange={(v) => !v && !enviando && onCerrar()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>¿Hacer el corte ahora?</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2 text-sm text-gray-700">
              <p>
                Se toma la foto de Odoo del {nombreAlmacen(jornada.company_id)}. Tiene que haber <b>2 minutos sin movimientos</b> en ese almacén: si alguien valida
                algo mientras se lee, se vuelve a leer (hasta {INTENTOS_CORTE} veces, esperando 30 s entre intentos).
              </p>
              {jornada.es_prueba ? (
                <p className="text-amber-800">Es una práctica: no se congela nada ni se cambia Odoo.</p>
              ) : (
                <p className="text-red-800 font-medium">
                  Desde el corte el panel no deja cargar recepciones a Odoo ni validar despachos del {nombreAlmacen(jornada.company_id)} hasta cerrar el
                  inventario. Pide que paren los movimientos en Odoo también (nadie valide transferencias de ese almacén).
                </p>
              )}
              <p>Cuando termine, los teléfonos de los grupos pueden empezar a contar.</p>
            </div>
          </DialogDescription>
        </DialogHeader>
        {avisos.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
            <p className="text-sm font-medium text-amber-900">Puntos para revisar:</p>
            <ul className="text-sm list-disc pl-5 text-amber-900">
              {avisos.map((a) => (
                <li key={a.id}>{a.titulo}</li>
              ))}
            </ul>
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={confirmo} onChange={(e) => setConfirmo(e.target.checked)} className="h-4 w-4" />
              Los revisé y se puede cortar igual
            </label>
          </div>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar} disabled={enviando}>
            Volver
          </Button>
          <Button onClick={cortar} disabled={enviando || (avisos.length > 0 && !confirmo)} className="bg-blue-700 hover:bg-blue-800">
            {enviando && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Hacer el corte
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Mientras se toma la foto (o si se cortó a medias por un reinicio del servidor). */
export function EstadoCorte({ jornada, onCambio }: { jornada: JornadaUI; onCambio: () => void }) {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trabado = !jornada.corte_en_curso;

  const reintentar = async () => {
    setEnviando(true);
    setError(null);
    try {
      await pedir("/api/inventario-fisico", { method: "POST", json: { accion: "corte", id: jornada.id, confirmo_avisos: true } });
      onCambio();
    } catch (e: any) {
      const lista: string[] = e instanceof ErrorApi ? e.datos?.bloqueos ?? [] : [];
      setError(`${e?.message || "No se pudo"}${lista.length ? `: ${lista.join(" · ")}` : ""}`);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Card>
      <CardContent className="p-6 space-y-3 text-center">
        {trabado ? (
          <>
            <AlertTriangle className="h-10 w-10 text-amber-600 mx-auto" />
            <p className="font-semibold">La foto de Odoo se interrumpió</p>
            <p className="text-sm text-gray-600">
              Pasa si el servidor se reinició mientras leía Odoo. Nadie puede contar todavía. Vuelve a intentarlo: se revisa el chequeo y se
              lee todo de nuevo.
            </p>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <Button onClick={reintentar} disabled={enviando}>
              {enviando && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Reintentar el corte
            </Button>
          </>
        ) : (
          <>
            <Loader2 className="h-10 w-10 animate-spin text-blue-600 mx-auto" />
            <p className="font-semibold">Tomando la foto de Odoo…</p>
            <p className="text-sm text-gray-600">
              Empezó {fechaHora(jornada.corte_iniciado_at)} ({haceCuanto(jornada.corte_iniciado_at)})
              {jornada.corte_intentos > 1 ? ` · intento ${jornada.corte_intentos} de ${INTENTOS_CORTE}: hubo movimientos en el ${nombreAlmacen(jornada.company_id)}` : ""}.
            </p>
            <p className="text-xs text-gray-500">No hace falta quedarse en esta pantalla. Que nadie valide nada del {nombreAlmacen(jornada.company_id)} en Odoo.</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

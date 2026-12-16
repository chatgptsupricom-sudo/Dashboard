"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, usePathname } from "next/navigation";
import { FileUp, History, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CANAL } from "@/lib/inteligencia-negocio/comercial/puente";
import { rutaDeVista, vistaDeRuta } from "@/lib/inteligencia-negocio/comercial/secciones";

const API = "/api/inteligencia-negocio/comercial";

interface Version {
  id: number;
  archivo: string;
  nota: string;
  bytes: number;
  activa: boolean;
  creado_por: string | null;
  created_at: string;
}

const fecha = (v: string) =>
  new Date(v).toLocaleString("es-VE", { timeZone: "America/Caracas", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Una carga viaja como formulario: los datos en JSON y el archivo original, si lo hay. */
function cuerpoCarga(d: any): FormData {
  const f = new FormData();
  f.append("datos", JSON.stringify(d?.datos ?? null));
  if (d?.archivo instanceof Blob) f.append("archivo", d.archivo);
  return f;
}

/** Lo único que puede pedir el tablero: cada acción es una API del panel. */
async function atender(accion: string, d: any): Promise<any> {
  const json = { "Content-Type": "application/json" };
  const q = (o: Record<string, unknown>) => new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v ?? "")])).toString();
  const pedido: [string, RequestInit] | null =
    accion === "odoo" ? [`${API}/odoo`, { method: "POST", headers: json, body: JSON.stringify({ query: d?.query }) }]
    : accion === "usdt" ? [`${API}/usdt`, {}]
    : accion === "leer" ? [`${API}/docs?${q({ coleccion: d?.coleccion })}`, {}]
    : accion === "guardar" ? [`${API}/docs`, { method: "PUT", headers: json, body: JSON.stringify({ coleccion: d?.coleccion, id: d?.id, datos: d?.datos }) }]
    : accion === "borrar" ? [`${API}/docs?${q({ coleccion: d?.coleccion, id: d?.id })}`, { method: "DELETE" }]
    : accion === "cargas" ? [`${API}/cargas`, {}]
    : accion === "cargar" ? [`${API}/cargas`, { method: "POST", body: cuerpoCarga(d) }]
    : accion === "carga_renglones" ? [`${API}/cargas?${q({ id: d?.id, que: "renglones" })}`, {}]
    : accion === "carga_original" ? [`${API}/cargas?${q({ id: d?.id, que: "original" })}`, {}]
    : null;
  if (!pedido) throw { code: "invalid_argument", message: "acción desconocida" };
  let r: Response;
  try {
    r = await fetch(pedido[0], { cache: "no-store", ...pedido[1] });
  } catch {
    throw { code: "server_unavailable", message: "El panel no respondió.", retryable: true };
  }
  // El archivo original vuelve tal cual; todo lo demás es JSON.
  if (accion === "carga_original" && r.ok) return r.blob();
  const j = await r.json().catch(() => null);
  if (r.ok && j) return j.valor;
  // Los guards del panel responden {error: "texto"}; las APIs del tablero, {error: {code, message}}.
  throw j?.error?.code ? j.error : { code: r.status === 403 ? "invalid_argument" : "server_unavailable", message: String(j?.error || "Error del panel") };
}

/**
 * Inteligencia comercial: el tablero HTML que se sube al panel, en un iframe
 * aislado: el aislamiento lo pone el servidor con la cabecera CSP_TABLERO
 * (lib/inteligencia-negocio/comercial/puente.ts), no el atributo `sandbox`, que
 * en algunos navegadores no deja cargar la página. Mientras no haya
 * ninguna versión subida se ve el tablero anterior (public/inteligencia-precios).
 * La sección sale de la dirección (menú «Inteligencia de Mercado»): va en el
 * layout de /inteligencia_negocio/precios para que el iframe no se recargue.
 */
export default function TableroComercial() {
  const marco = useRef<HTMLIFrameElement>(null);
  const [versiones, setVersiones] = useState<Version[] | null>(null);
  const [puedeSubir, setPuedeSubir] = useState(false);
  const [error, setError] = useState("");
  const [abierto, setAbierto] = useState(false);
  const [anterior, setAnterior] = useState(false);
  const locale = String(useParams()?.locale || "es");
  const vista = vistaDeRuta(usePathname() || "");
  const vistaActual = useRef(vista);
  // Solo para abrir: después se cambia por mensaje, sin tocar el `src`.
  const [vistaInicial] = useState(vista);

  useEffect(() => {
    // Si el tablero ya pasó a otra sección mientras esto se dibujaba, manda la dirección de ahora.
    if (vista === vistaActual.current || vista !== vistaDeRuta(window.location.pathname)) return;
    vistaActual.current = vista;
    setAnterior(false);
    marco.current?.contentWindow?.postMessage({ canal: CANAL, ir: vista }, "*");
  }, [vista]);

  const cargar = useCallback(async () => {
    try {
      const r = await fetch(API, { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setVersiones(j.versiones);
      setPuedeSubir(!!j.puedeSubir);
      setError("");
    } catch (e: any) {
      setError(e?.message || "No se pudo abrir el tablero.");
    }
  }, []);
  useEffect(() => void cargar(), [cargar]);

  useEffect(() => {
    const oir = async (ev: MessageEvent) => {
      const w = marco.current?.contentWindow;
      const m = ev.data;
      if (!w || ev.source !== w || m?.canal !== CANAL) return;
      if (m.lista) return w.postMessage({ canal: CANAL, ir: vistaActual.current }, "*");
      if (typeof m.vista === "string") {
        // Se cambió de sección desde adentro (una tarjeta, la presentación): el menú la sigue.
        const ruta = rutaDeVista(m.vista || "inicio");
        if (!ruta || m.vista === vistaActual.current) return;
        vistaActual.current = vistaDeRuta(ruta);
        // Solo cambia la dirección (Next la sigue y el menú marca la sección): no hay nada que cargar.
        window.history.replaceState(null, "", `/${locale}${ruta}`);
        return;
      }
      if (typeof m.id !== "number") return;
      const responder = (x: object) => w.postMessage({ canal: CANAL, id: m.id, ...x }, "*");
      try {
        responder({ valor: await atender(m.accion, m.datos) });
      } catch (e: any) {
        responder({ error: { code: e?.code || "server_unavailable", message: e?.message || "Error del panel", retryable: !!e?.retryable } });
      }
    };
    window.addEventListener("message", oir);
    return () => window.removeEventListener("message", oir);
  }, [locale]);

  const activa = versiones?.find((v) => v.activa);
  if (error) {
    return (
      <div className="flex flex-col items-center gap-3 py-24 text-sm">
        <p>{error}</p>
        <Button variant="outline" size="sm" onClick={() => void cargar()}>Reintentar</Button>
      </div>
    );
  }
  if (!versiones) return <div className="flex justify-center py-24"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>;

  const verAnterior = !activa || anterior;
  return (
    <div className="-m-4 flex flex-col md:-m-8" style={{ height: "calc(100dvh - 4rem)" }}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-background px-4 py-1.5 text-xs text-muted-foreground">
        <span>
          {!activa ? "Todavía no se ha subido el tablero de Inteligencia Comercial: este es el anterior."
            : anterior ? "Estás viendo el tablero anterior."
            : `Versión del ${fecha(activa.created_at)}${activa.nota ? ` · ${activa.nota}` : ""}`}
        </span>
        <span className="flex gap-1">
          {activa && (
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setAnterior((v) => !v)}>
              {anterior ? "Volver al tablero actual" : "Ver el tablero anterior"}
            </Button>
          )}
          {puedeSubir && (
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setAbierto(true)}>
              {activa ? <History className="size-3.5" /> : <FileUp className="size-3.5" />}
              {activa ? "Versiones" : "Subir tablero"}
            </Button>
          )}
        </span>
      </div>
      {verAnterior ? (
        <iframe src="/inteligencia-precios/index.html" title="Inteligencia de precios (anterior)" className="block w-full flex-1 border-0 bg-[#f3f4f6]" />
      ) : (
        <iframe
          key={activa!.id}
          ref={marco}
          src={`${API}/tablero?v=${activa!.id}#${vistaInicial}`}
          title="Inteligencia de Mercado"
          className="block w-full flex-1 border-0 bg-[#f3f4f6]"
        />
      )}
      {puedeSubir && <Versiones abierto={abierto} cerrar={() => setAbierto(false)} versiones={versiones} recargar={cargar} />}
    </div>
  );
}

function Versiones({ abierto, cerrar, versiones, recargar }: { abierto: boolean; cerrar: () => void; versiones: Version[]; recargar: () => Promise<void> }) {
  const [archivo, setArchivo] = useState<File | null>(null);
  const [nota, setNota] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");

  const hacer = async (pedir: () => Promise<Response>) => {
    setOcupado(true);
    setError("");
    try {
      const r = await pedir();
      const j = await r.json().catch(() => null);
      if (!r.ok) throw new Error(j?.error || "No se pudo guardar.");
      await recargar();
      setArchivo(null);
      setNota("");
      cerrar();
    } catch (e: any) {
      setError(e?.message || "No se pudo guardar.");
    } finally {
      setOcupado(false);
    }
  };
  const subir = () =>
    hacer(async () => {
      // Va comprimido: el tablero pesa más de 9 MB y así viaja en unos 2.
      const gz = await new Response(archivo!.stream().pipeThrough(new CompressionStream("gzip"))).blob();
      return fetch(`${API}?${new URLSearchParams({ archivo: archivo!.name, nota })}`, { method: "POST", headers: { "Content-Type": "application/gzip" }, body: gz });
    });

  return (
    <Dialog open={abierto} onOpenChange={(v) => !v && !ocupado && cerrar()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Versiones del tablero</DialogTitle>
          <DialogDescription>
            Sube el HTML del tablero y reemplaza al que se ve ahora. Las listas cargadas y los cruces revisados en el panel se conservan. Quedan guardadas las últimas cinco versiones.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="tc-archivo">Archivo HTML</Label>
            <Input id="tc-archivo" type="file" accept=".html,.htm,text/html" disabled={ocupado} onChange={(e) => setArchivo(e.target.files?.[0] || null)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tc-nota">Qué cambió (opcional)</Label>
            <Input id="tc-nota" value={nota} maxLength={300} disabled={ocupado} onChange={(e) => setNota(e.target.value)} />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button onClick={() => void subir()} disabled={!archivo || ocupado} className="w-full">
            {ocupado ? <Loader2 className="size-4 animate-spin" /> : <FileUp className="size-4" />} Subir y usar esta versión
          </Button>
        </div>
        {versiones.length > 0 && (
          <ul className="max-h-64 divide-y overflow-y-auto border-t text-sm">
            {versiones.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate font-medium">{v.nota || v.archivo || `Versión ${v.id}`}</p>
                  <p className="truncate text-xs text-muted-foreground">{fecha(v.created_at)} · {(v.bytes / 1048576).toFixed(1)} MB{v.creado_por ? ` · ${v.creado_por}` : ""}</p>
                </div>
                {v.activa ? (
                  <span className="shrink-0 text-xs text-muted-foreground">En uso</span>
                ) : (
                  <Button variant="outline" size="sm" disabled={ocupado} onClick={() => void hacer(() => fetch(API, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ activar: v.id }) }))}>
                    Usar esta
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

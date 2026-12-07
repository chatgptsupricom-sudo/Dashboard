"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  CloudOff,
  Hand,
  Loader2,
  PackagePlus,
  QrCode,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  aCantidad,
  buscarProductos,
  errorCantidad,
  errorDescripcion,
  errorMotivo,
  errorPersona,
  indexarCatalogo,
  pideConfirmar,
  totalCajas,
  type ProductoCatalogo,
  type ProductoIndexado,
} from "@/lib/inventario-fisico/tipos";
import * as cola from "@/lib/inventario-fisico/cola";
import type { EntradaVista, EstadoTelefono, TareaTelefono } from "@/lib/inventario-fisico/tareas";
import { ErrorApi, fechaHora, numero, pedir } from "@/components/inventario-fisico/comunes";

/**
 * El teléfono de quien cuenta. No tiene usuario del panel: entra con el QR
 * que muestra quien dirige y escribe su nombre. Después espera su grupo y,
 * cuando empieza el conteo, ve la lista de su grupo por marca:
 *
 * - Contador: toca un producto para contarlo (queda a su nombre y nadie más
 *   lo cuenta), anota cantidades y dice «Listo». Lo anotado se guarda primero
 *   en el teléfono (lib/inventario-fisico/cola.ts) y se manda cuando hay señal.
 * - Almacenista: ve la lista y el avance; guía al grupo, no anota.
 *
 * Nunca muestra lo que dice Odoo ni lo que contó otra persona.
 */

const SONDEO_MS = 5000;
const ENVIO_MS = 4000;

type Llave = { codigo: string; mensaje: string };

export default function PantallaTelefono() {
  const { toast } = useToast();
  const [fatal, setFatal] = useState<string | null>(null);
  const [sinQr, setSinQr] = useState(false);
  const [sesion, setSesion] = useState<cola.SesionTelefono | null>(null);
  const [estado, setEstado] = useState<EstadoTelefono | null>(null);
  const [sinRed, setSinRed] = useState(false);
  const [llave, setLlave] = useState<Llave | null>(null);
  const [huerfanas, setHuerfanas] = useState<cola.Huerfana[]>([]);
  const [catalogo, setCatalogo] = useState<{ version: number; productos: ProductoIndexado[] } | null>(null);
  const [abierta, setAbierta] = useState<number | null>(null);
  const [, setTick] = useState(0);

  // ─── Entrar con el QR ──────────────────────────────────────────────────
  useEffect(() => {
    void (async () => {
      setHuerfanas(cola.huerfanas());
      if (!cola.puedeGuardar()) {
        setFatal("Este navegador no deja guardar datos (modo privado o incógnito). Abre el QR con el navegador normal del teléfono (Chrome o Safari).");
        return;
      }
      const url = new URL(window.location.href);
      const r = url.searchParams.get("r");
      let s = cola.leerSesion();
      if (r) {
        try {
          const res = await pedir<{ token: string; nuevo: boolean; jornada_id: number }>("/api/inventario-fisico/telefono", {
            method: "POST",
            json: { accion: "entrar", r },
            headers: cola.cabeceras(s),
          });
          if (!s || s.token !== res.token) {
            if (s) setHuerfanas((h) => [...h, ...cola.abandonarSesion()]);
            s = { token: res.token, jornada_id: res.jornada_id, entro_at: new Date().toISOString() };
            cola.guardarSesion(s);
          }
        } catch (e: any) {
          if (!s) {
            setFatal(e instanceof ErrorApi ? e.message : "Sin señal: conéctate al wifi del galpón y vuelve a escanear el QR.");
            return;
          }
          // Ya tenía su llave: sigue con ella (el registro pudo cerrarse después).
        }
        url.searchParams.delete("r");
        window.history.replaceState(null, "", url.toString());
      }
      if (!s) {
        setSinQr(true);
        return;
      }
      setEstado(cola.estadoGuardado<EstadoTelefono>(s.token));
      setSesion(s);
    })();
  }, []);

  const perderLlave = useCallback((l: Llave) => {
    setLlave(l);
    if (l.codigo !== "sacada") {
      // Sin llave o el inventario terminó: lo que no se envió ya no entra.
      setHuerfanas((h) => [...h, ...cola.abandonarSesion()]);
      setSesion(null);
      setEstado(null);
    }
  }, []);

  // ─── Estado del servidor ───────────────────────────────────────────────
  const refrescar = useCallback(async () => {
    if (!sesion) return;
    try {
      const r = await fetch("/api/inventario-fisico/telefono", { cache: "no-store", headers: cola.cabeceras(sesion) });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) return perderLlave({ codigo: String(d?.codigo || "sin_llave"), mensaje: String(d?.error || "") });
      if (!r.ok) throw new Error(d?.error);
      setEstado(d);
      setLlave(null);
      setSinRed(false);
      cola.guardarEstado(sesion.token, d);
    } catch {
      setSinRed(true);
    }
  }, [sesion, perderLlave]);

  useEffect(() => {
    if (!sesion) return;
    void refrescar();
    const t = setInterval(() => document.visibilityState === "visible" && void refrescar(), SONDEO_MS);
    const alVolver = () => document.visibilityState === "visible" && void refrescar();
    document.addEventListener("visibilitychange", alVolver);
    window.addEventListener("online", alVolver);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", alVolver);
      window.removeEventListener("online", alVolver);
    };
  }, [sesion, refrescar]);

  // ─── Envío de la cola ──────────────────────────────────────────────────
  const enviando = useRef(false);
  const enviar = useCallback(async () => {
    if (!sesion || enviando.current) return;
    if (!cola.leerCola(sesion.token).length && !(await cola.fotosPendientes(sesion.token)).length) return;
    enviando.current = true;
    try {
      const r = await cola.enviarCola(sesion);
      if (r.error === "llave") return perderLlave({ codigo: r.codigo || "sin_llave", mensaje: r.mensaje || "" });
      setSinRed(r.error === "sin_red");
      if (r.rechazadas) toast({ title: "Algo no entró", description: "Revisa «Lo que no entró» arriba.", variant: "destructive" });
      if (!r.error) await cola.subirFotos(sesion);
      if (r.enviadas) void refrescar();
    } finally {
      enviando.current = false;
    }
  }, [sesion, perderLlave, refrescar, toast]);

  useEffect(() => {
    if (!sesion) return;
    const t = setInterval(() => void enviar(), ENVIO_MS);
    const quita = cola.alCambiarCola(() => setTick((x) => x + 1));
    return () => {
      clearInterval(t);
      quita();
    };
  }, [sesion, enviar]);

  // ─── Catálogo (para los nombres y para buscar sin señal) ───────────────
  const enConteo = estado?.jornada.estado === "conteo" || estado?.jornada.estado === "revision";
  const version = estado?.jornada.catalogo_version;
  const corteAt = estado?.jornada.corte_at ?? null;
  useEffect(() => {
    if (!sesion || !enConteo || version === undefined || catalogo?.version === version) return;
    let vivo = true;
    void (async () => {
      const guardado = await cola.catalogoGuardado(sesion.jornada_id, corteAt);
      if (guardado && guardado.version === version) {
        if (vivo) setCatalogo({ version, productos: indexarCatalogo(guardado.productos) });
        return;
      }
      try {
        const r = await pedir<{ version: number; productos: ProductoCatalogo[]; listo: boolean }>("/api/inventario-fisico/telefono/catalogo", {
          headers: cola.cabeceras(sesion),
        });
        if (!r.listo) return;
        await cola.guardarCatalogo(sesion.jornada_id, corteAt, r.version, r.productos);
        if (vivo) setCatalogo({ version: r.version, productos: indexarCatalogo(r.productos) });
      } catch {
        if (guardado && vivo && !catalogo) setCatalogo({ version: guardado.version, productos: indexarCatalogo(guardado.productos) });
      }
    })();
    return () => {
      vivo = false;
    };
  }, [sesion, enConteo, version, corteAt, catalogo]);

  const porId = useMemo(() => new Map((catalogo?.productos ?? []).map((p) => [p.id, p])), [catalogo]);

  // ─── Pantallas ─────────────────────────────────────────────────────────
  if (fatal) {
    return (
      <Marco>
        <Mensaje icono={<AlertTriangle className="h-10 w-10 text-amber-600" />} titulo="No se pudo entrar">
          {fatal}
        </Mensaje>
        <ListaHuerfanas lista={huerfanas} onOlvidar={() => (cola.olvidarHuerfanas(), setHuerfanas([]))} />
      </Marco>
    );
  }
  if (llave && !sesion) {
    return (
      <Marco>
        <Mensaje
          icono={llave.codigo === "terminada" ? <CheckCircle2 className="h-10 w-10 text-emerald-600" /> : <QrCode className="h-10 w-10 text-slate-500" />}
          titulo={llave.codigo === "terminada" ? "El inventario terminó" : "Escanea el QR otra vez"}
        >
          {llave.mensaje || "Este teléfono ya no está registrado en el inventario."}
        </Mensaje>
        <ListaHuerfanas lista={huerfanas} onOlvidar={() => (cola.olvidarHuerfanas(), setHuerfanas([]))} />
      </Marco>
    );
  }
  if (sinQr) {
    return (
      <Marco>
        <Mensaje icono={<QrCode className="h-10 w-10 text-slate-500" />} titulo="Escanea el QR del inventario">
          Abre la cámara del teléfono y apunta al código QR que muestra quien dirige el inventario.
        </Mensaje>
        <ListaHuerfanas lista={huerfanas} onOlvidar={() => (cola.olvidarHuerfanas(), setHuerfanas([]))} />
      </Marco>
    );
  }
  if (!sesion || !estado) {
    return (
      <Marco>
        <div className="flex flex-col items-center gap-3 py-20 text-gray-600">
          <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
          {sinRed ? "Sin señal. Buscando conexión…" : "Entrando…"}
        </div>
      </Marco>
    );
  }

  const pendientes = cola.leerCola(sesion.token).length;
  const rechazadas = cola.leerRechazadas(sesion.token).filter((r) => !r.visto).length;
  const cabecera = (
    <Cabecera estado={estado} sinRed={sinRed} pendientes={pendientes} rechazadas={rechazadas} token={sesion.token} onReintentar={() => void enviar()} />
  );

  if (llave?.codigo === "sacada") {
    return (
      <Marco>
        <Mensaje icono={<AlertTriangle className="h-10 w-10 text-red-600" />} titulo="Te sacaron del inventario">
          {llave.mensaje} Si es un error, habla con quien lo dirige: cuando te devuelva, este teléfono vuelve a funcionar.
        </Mensaje>
        <Button variant="outline" className="w-full h-12" onClick={() => void refrescar()}>
          <RefreshCw className="h-4 w-4 mr-2" /> Ya me devolvieron
        </Button>
      </Marco>
    );
  }

  if (!estado.persona.nombre) {
    return (
      <Marco>
        <PonerNombre sesion={sesion} onListo={refrescar} />
      </Marco>
    );
  }

  if (!estado.grupo) {
    return (
      <Marco>
        {cabecera}
        <Mensaje icono={<Users className="h-10 w-10 text-blue-600" />} titulo={`Hola, ${estado.persona.nombre}`}>
          Ya estás registrado{estado.persona.rol === "almacenista" ? " como almacenista" : ""}.{" "}
          {estado.jornada.estado === "preparacion"
            ? "Espera: quien dirige el inventario está armando los grupos."
            : "Todavía no tienes grupo: avísale a quien dirige el inventario para que te ponga en uno."}{" "}
          Deja esta página abierta; se actualiza sola.
        </Mensaje>
      </Marco>
    );
  }

  if (!enConteo) {
    return (
      <Marco>
        {cabecera}
        <Mensaje icono={<Users className="h-10 w-10 text-blue-600" />} titulo={`Estás en el Grupo ${estado.grupo.numero}`}>
          {estado.jornada.estado === "corte"
            ? "Se está tomando la foto de Odoo y repartiendo los productos. Empiezan en un momento."
            : "Espera a que empiece el conteo. Deja esta página abierta; se actualiza sola."}
        </Mensaje>
        <TarjetaGrupo estado={estado} />
      </Marco>
    );
  }

  const tarea = abierta !== null ? estado.tareas.find((t) => t.id === abierta) ?? null : null;
  if (tarea) {
    return (
      <Marco>
        {cabecera}
        <PantallaTarea
          tarea={tarea}
          producto={tarea.product_id ? porId.get(tarea.product_id) ?? null : null}
          estado={estado}
          sesion={sesion}
          sinRed={sinRed}
          onVolver={() => setAbierta(null)}
          onCambio={refrescar}
          onEnviar={enviar}
        />
      </Marco>
    );
  }

  return (
    <Marco>
      {cabecera}
      <ListaGrupo
        estado={estado}
        catalogo={catalogo?.productos ?? null}
        porId={porId}
        sesion={sesion}
        sinRed={sinRed}
        onAbrir={setAbierta}
        onCambio={refrescar}
      />
    </Marco>
  );
}

// ─── Piezas ──────────────────────────────────────────────────────────────

function Marco({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-slate-50"><div className="mx-auto max-w-md space-y-3 p-3 pb-24">{children}</div></div>;
}

function Mensaje({ icono, titulo, children }: { icono: React.ReactNode; titulo: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border bg-white p-6 text-center space-y-3 mt-6">
      <div className="flex justify-center">{icono}</div>
      <p className="text-xl font-semibold">{titulo}</p>
      <p className="text-gray-600">{children}</p>
    </div>
  );
}

function ListaHuerfanas({ lista, onOlvidar }: { lista: cola.Huerfana[]; onOlvidar: () => void }) {
  if (!lista.length) return null;
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-4 space-y-2 text-sm">
      <p className="font-semibold text-red-800">Esto quedó anotado en el teléfono y no llegó:</p>
      <ul className="space-y-1">
        {lista.map((h, i) => (
          <li key={i}>
            {h.texto} <span className="text-xs text-gray-500">({fechaHora(h.at)})</span>
          </li>
        ))}
      </ul>
      <p className="text-red-800">Díselo a quien dirige para que lo revise.</p>
      <Button size="sm" variant="outline" onClick={onOlvidar}>
        Ya avisé, borrar
      </Button>
    </div>
  );
}

function Cabecera({
  estado,
  sinRed,
  pendientes,
  rechazadas,
  token,
  onReintentar,
}: {
  estado: EstadoTelefono;
  sinRed: boolean;
  pendientes: number;
  rechazadas: number;
  token: string;
  onReintentar: () => void;
}) {
  const [verRechazadas, setVerRechazadas] = useState(false);
  return (
    <div className="sticky top-0 z-10 -mx-3 -mt-3 bg-slate-900 px-4 py-3 text-white shadow">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold truncate">{estado.persona.nombre}</p>
          <p className="text-xs text-slate-300">
            {estado.grupo ? `Grupo ${estado.grupo.numero}` : "Sin grupo todavía"} ·{" "}
            {estado.persona.rol === "almacenista" ? "Almacenista" : "Contador"}
            {estado.jornada.es_prueba ? " · práctica" : ""}
          </p>
        </div>
        <button onClick={onReintentar} className="shrink-0 text-right text-xs">
          {sinRed ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 py-1 font-medium text-slate-900">
              <CloudOff className="h-3.5 w-3.5" /> Sin señal{pendientes ? ` · ${pendientes} guardado${pendientes === 1 ? "" : "s"}` : ""}
            </span>
          ) : pendientes ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-500 px-2 py-1 font-medium">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Enviando {pendientes}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-1 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5" /> Todo enviado
            </span>
          )}
        </button>
      </div>
      {rechazadas > 0 && (
        <button onClick={() => setVerRechazadas(true)} className="mt-2 w-full rounded-lg bg-red-600 px-3 py-2 text-left text-sm font-medium">
          <AlertTriangle className="inline h-4 w-4 mr-1 -mt-0.5" /> {rechazadas} cosa{rechazadas === 1 ? "" : "s"} no entr{rechazadas === 1 ? "ó" : "aron"}: tócalo
        </button>
      )}
      <DialogoRechazadas abierto={verRechazadas} token={token} onCerrar={() => setVerRechazadas(false)} />
    </div>
  );
}

function DialogoRechazadas({ abierto, token, onCerrar }: { abierto: boolean; token: string; onCerrar: () => void }) {
  const lista = useMemo(() => (abierto ? cola.leerRechazadas(token).slice().reverse() : []), [abierto, token]);
  return (
    <Dialog
      open={abierto}
      onOpenChange={(v) => {
        if (!v) {
          cola.marcarRechazadasVistas(token);
          onCerrar();
        }
      }}
    >
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Lo que no entró</DialogTitle>
          <DialogDescription>Esto no cuenta. Díselo a quien dirige: puede devolverte el producto o anotarlo él.</DialogDescription>
        </DialogHeader>
        <ul className="space-y-2">
          {lista.map((r) => (
            <li key={r.uuid} className={`rounded-lg border p-2 text-sm ${r.visto ? "opacity-60" : "border-red-300 bg-red-50"}`}>
              <p>{r.texto}</p>
              <p className="text-red-700 text-xs">{r.error}</p>
              <p className="text-[11px] text-gray-500">{fechaHora(r.at)}</p>
            </li>
          ))}
          {!lista.length && <p className="text-sm text-gray-500">Nada.</p>}
        </ul>
        <DialogFooter>
          <Button
            onClick={() => {
              cola.marcarRechazadasVistas(token);
              onCerrar();
            }}
          >
            Entendido
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PonerNombre({ sesion, onListo }: { sesion: cola.SesionTelefono; onListo: () => Promise<void> }) {
  const [nombre, setNombre] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const guardar = async () => {
    const e = errorPersona(nombre);
    if (e) return setError(e);
    setEnviando(true);
    setError(null);
    try {
      await pedir("/api/inventario-fisico/telefono", { method: "POST", json: { accion: "nombre", nombre }, headers: cola.cabeceras(sesion) });
      await onListo();
    } catch (err: any) {
      setError(err instanceof ErrorApi ? err.message : "Sin señal: vuelve a intentar");
    } finally {
      setEnviando(false);
    }
  };
  return (
    <div className="rounded-2xl border bg-white p-6 space-y-4 mt-6">
      <div className="text-center space-y-1">
        <p className="text-2xl font-bold">Inventario físico</p>
        <p className="text-gray-600">Escribe tu nombre para entrar.</p>
      </div>
      <Input
        value={nombre}
        onChange={(e) => setNombre(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && guardar()}
        placeholder="Nombre y apellido"
        maxLength={80}
        autoFocus
        autoComplete="name"
        className="h-14 text-lg"
      />
      {error && <p className="text-sm text-red-600">{error}</p>}
      <Button className="w-full h-14 text-lg" onClick={guardar} disabled={enviando}>
        {enviando && <Loader2 className="h-5 w-5 mr-2 animate-spin" />}
        Entrar
      </Button>
    </div>
  );
}

function TarjetaGrupo({ estado }: { estado: EstadoTelefono }) {
  const g = estado.grupo!;
  return (
    <div className="rounded-xl border bg-white p-4 space-y-2 text-sm">
      <p className="font-semibold">Grupo {g.numero}</p>
      <p>
        <span className="text-gray-500">Almacenista:</span> {g.almacenista ?? "—"}
      </p>
      <p>
        <span className="text-gray-500">Contadores:</span> {g.contadores.map((c) => (c.yo ? `${c.nombre} (tú)` : c.nombre)).join(", ") || "—"}
      </p>
    </div>
  );
}

const nombreTarea = (t: TareaTelefono, p: ProductoIndexado | null | undefined) =>
  p ? { codigo: p.c || "sin código", nombre: p.n } : { codigo: t.product_id ? `#${t.product_id}` : "sin código", nombre: t.descripcion ?? "Producto" };

// ─── Lista del grupo ─────────────────────────────────────────────────────

type FiltroLista = "contar" | "otros" | "listos";

function ListaGrupo({
  estado,
  catalogo,
  porId,
  sesion,
  sinRed,
  onAbrir,
  onCambio,
}: {
  estado: EstadoTelefono;
  catalogo: ProductoIndexado[] | null;
  porId: Map<number, ProductoIndexado>;
  sesion: cola.SesionTelefono;
  sinRed: boolean;
  onAbrir: (id: number) => void;
  onCambio: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [filtro, setFiltro] = useState<FiltroLista>("contar");
  const [tomando, setTomando] = useState<number | null>(null);
  const [encontrar, setEncontrar] = useState(false);
  const esContador = estado.persona.rol === "contador";
  const abierto = estado.jornada.estado === "conteo";
  const p = estado.progreso;

  const mias = estado.tareas.filter((t) => t.mia && t.estado === "tomada");
  const visibles = useMemo(() => {
    const texto = q
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "");
    return estado.tareas.filter((t) => {
      if (t.mia && t.estado === "tomada") return false;
      const okFiltro = filtro === "contar" ? t.estado === "pendiente" : filtro === "otros" ? t.estado === "tomada" : t.estado === "lista";
      if (!okFiltro) return false;
      if (!texto) return true;
      const prod = t.product_id ? porId.get(t.product_id) : null;
      const s = `${prod?.c ?? ""} ${prod?.n ?? ""} ${t.descripcion ?? ""} ${t.bloque}`
        .toLowerCase()
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "");
      return s.includes(texto);
    });
  }, [estado.tareas, filtro, q, porId]);

  const bloques = useMemo(() => {
    const m = new Map<string, TareaTelefono[]>();
    for (const t of visibles) {
      const k = t.tipo === "reconteo" ? "Reconteos (otro grupo ya lo contó)" : t.bloque;
      m.set(k, [...(m.get(k) ?? []), t]);
    }
    return [...m.entries()];
  }, [visibles]);

  const cuenta = (f: FiltroLista) =>
    estado.tareas.filter((t) => !(t.mia && t.estado === "tomada") && (f === "contar" ? t.estado === "pendiente" : f === "otros" ? t.estado === "tomada" : t.estado === "lista")).length;

  const tomar = async (t: TareaTelefono) => {
    if (sinRed) {
      toast({ title: "Sin señal", description: "Para tomar un producto hace falta señal. Lo que ya tienes en mano lo puedes seguir anotando.", variant: "destructive" });
      return;
    }
    setTomando(t.id);
    try {
      await pedir("/api/inventario-fisico/telefono", { method: "POST", json: { accion: "tomar", tarea_id: t.id }, headers: cola.cabeceras(sesion) });
      await onCambio();
      onAbrir(t.id);
    } catch (e: any) {
      toast({ title: "No se pudo", description: e instanceof ErrorApi ? e.message : "Sin señal", variant: "destructive" });
      void onCambio();
    } finally {
      setTomando(null);
    }
  };

  return (
    <div className="space-y-3">
      {p && (
        <div className="rounded-xl border bg-white p-3 space-y-1.5">
          <div className="flex justify-between text-sm">
            <span className="font-medium">Tu grupo</span>
            <span className="tabular-nums">
              <b>{numero(p.listas)}</b> de {numero(p.total)} listos
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
            <div className="h-full bg-emerald-600 transition-all" style={{ width: `${p.total ? Math.round((p.listas / p.total) * 100) : 0}%` }} />
          </div>
          {p.listas === p.total && p.total > 0 && (
            <p className="text-sm text-emerald-700 font-medium">¡Tu grupo terminó su lista! Puede que lleguen reconteos: deja la página abierta.</p>
          )}
        </div>
      )}

      {!abierto && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          El conteo terminó. ¡Gracias! Quien dirige está revisando los resultados.
        </div>
      )}

      {!esContador && abierto && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Eres el almacenista del grupo: guía a los contadores por el galpón hasta cada marca y ayuda con las cajas. Los contadores anotan; tú
          ves aquí lo que falta.
        </div>
      )}

      {esContador && mias.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-blue-900">En tus manos ({mias.length})</p>
          {mias.map((t) => {
            const n = nombreTarea(t, t.product_id ? porId.get(t.product_id) : null);
            const anotado = cola.anotadoEnTarea(sesion.token, t.id).reduce((s, e) => s + e.cantidad, 0);
            return (
              <button key={t.id} onClick={() => onAbrir(t.id)} className="w-full rounded-xl border-2 border-blue-500 bg-white p-3 text-left">
                <p className="font-mono text-sm font-semibold">{n.codigo}</p>
                <p className="text-sm leading-snug">{n.nombre}</p>
                <p className="text-xs text-blue-700 mt-1">
                  {t.tipo === "reconteo" ? "Reconteo · " : ""}Anotado: {numero(Math.max(anotado, t.total ?? 0))} · toca para seguir
                </p>
              </button>
            );
          })}
        </div>
      )}

      <div className="relative">
        <Search className="absolute left-3 top-3.5 h-4 w-4 text-gray-400" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar en la lista (código, nombre, marca)" className="h-11 pl-9 bg-white" />
      </div>
      <div className="grid grid-cols-3 rounded-xl border bg-white p-1 text-sm">
        {(
          [
            ["contar", "Por contar"],
            ["otros", "Contando"],
            ["listos", "Listos"],
          ] as Array<[FiltroLista, string]>
        ).map(([f, t]) => (
          <button key={f} onClick={() => setFiltro(f)} className={`rounded-lg py-2 font-medium ${filtro === f ? "bg-slate-900 text-white" : "text-gray-600"}`}>
            {t} ({cuenta(f)})
          </button>
        ))}
      </div>

      {!catalogo && (
        <p className="text-xs text-gray-500 flex items-center gap-1">
          <Loader2 className="h-3 w-3 animate-spin" /> Cargando los nombres de los productos…
        </p>
      )}

      {bloques.map(([bloque, lista]) => (
        <div key={bloque} className="space-y-1.5">
          <p className="sticky top-[68px] z-[5] -mx-1 bg-slate-50/95 px-1 py-1 text-xs font-semibold uppercase tracking-wide text-gray-600">
            {bloque} <span className="font-normal">({lista.length})</span>
          </p>
          {lista.map((t) => {
            const n = nombreTarea(t, t.product_id ? porId.get(t.product_id) : null);
            return (
              <div key={t.id} className="flex items-center gap-3 rounded-xl border bg-white p-3">
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-sm font-semibold">{n.codigo}</p>
                  <p className="text-sm leading-snug">{n.nombre}</p>
                  {t.encontrada && <p className="text-[11px] text-amber-700">Encontrado fuera de lista</p>}
                  {t.estado === "tomada" && <p className="text-xs text-blue-700">Lo cuenta {t.persona ?? "otra persona"}</p>}
                  {t.estado === "lista" && (
                    <p className="text-xs text-emerald-700">
                      Listo{t.persona ? ` · ${t.persona}` : ""}
                      {t.mia && t.total !== null ? ` · anotaste ${numero(t.total)}` : ""}
                    </p>
                  )}
                </div>
                {esContador && abierto && t.estado === "pendiente" && (
                  <Button className="h-11 shrink-0" onClick={() => tomar(t)} disabled={tomando !== null || mias.length >= estado.max_tomadas}>
                    {tomando === t.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Hand className="h-4 w-4 mr-1" />}
                    Contar
                  </Button>
                )}
                {esContador && t.estado === "lista" && t.mia && (
                  <Button variant="outline" className="h-11 shrink-0" onClick={() => onAbrir(t.id)}>
                    Ver
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      ))}
      {!bloques.length && (
        <p className="py-8 text-center text-sm text-gray-500">
          {q ? "Nada con esa búsqueda en tu lista. Si el producto está en el galpón, usa «Encontré un producto»." : filtro === "contar" ? "No queda nada por contar." : "Nada aquí."}
        </p>
      )}
      {esContador && mias.length >= estado.max_tomadas && (
        <p className="text-xs text-amber-700">Tienes {estado.max_tomadas} productos en mano: termina alguno antes de tomar otro.</p>
      )}

      {esContador && abierto && (
        <div className="fixed bottom-0 left-0 right-0 border-t bg-white p-3">
          <div className="mx-auto max-w-md">
            <Button variant="outline" className="w-full h-12" onClick={() => setEncontrar(true)}>
              <PackagePlus className="h-5 w-5 mr-2" /> Encontré un producto que no está en mi lista
            </Button>
          </div>
        </div>
      )}
      <DialogoEncontrado
        abierto={encontrar}
        estado={estado}
        catalogo={catalogo}
        sesion={sesion}
        sinRed={sinRed}
        onCerrar={() => setEncontrar(false)}
        onAbrir={(id) => {
          setEncontrar(false);
          onAbrir(id);
        }}
        onCambio={onCambio}
      />
    </div>
  );
}

function DialogoEncontrado({
  abierto,
  estado,
  catalogo,
  sesion,
  sinRed,
  onCerrar,
  onAbrir,
  onCambio,
}: {
  abierto: boolean;
  estado: EstadoTelefono;
  catalogo: ProductoIndexado[] | null;
  sesion: cola.SesionTelefono;
  sinRed: boolean;
  onCerrar: () => void;
  onAbrir: (id: number) => void;
  onCambio: () => Promise<void>;
}) {
  const [q, setQ] = useState("");
  const [describir, setDescribir] = useState(false);
  const [descripcion, setDescripcion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  useEffect(() => {
    if (!abierto) return;
    setQ("");
    setDescribir(false);
    setDescripcion("");
    setError(null);
  }, [abierto]);

  const resultados = useMemo(() => (catalogo && q.trim().length >= 2 ? buscarProductos(catalogo, q, 25) : []), [catalogo, q]);
  const miGrupo = estado.grupo?.numero ?? 0;

  const agregar = async (cuerpo: { product_id?: number; descripcion?: string }) => {
    if (sinRed) return setError("Sin señal: para agregar un producto hace falta señal.");
    setEnviando(true);
    setError(null);
    try {
      const r = await pedir<{ estado: string; tarea_id: number }>("/api/inventario-fisico/telefono", {
        method: "POST",
        json: { accion: "encontrado", ...cuerpo },
        headers: cola.cabeceras(sesion),
      });
      await onCambio();
      if (r.estado === "ya_en_tu_lista") {
        // Está en la lista de su grupo: si está libre, lo toma.
        const t = estado.tareas.find((x) => x.id === r.tarea_id);
        if (t?.estado === "pendiente") {
          await pedir("/api/inventario-fisico/telefono", { method: "POST", json: { accion: "tomar", tarea_id: r.tarea_id }, headers: cola.cabeceras(sesion) }).catch(
            () => undefined,
          );
          await onCambio();
        }
      }
      onAbrir(r.tarea_id);
    } catch (e: any) {
      setError(e instanceof ErrorApi ? e.message : "Sin señal: vuelve a intentar");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Dialog open={abierto} onOpenChange={(v) => !v && !enviando && onCerrar()}>
      <DialogContent className="sm:max-w-md max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-left">Encontré un producto</DialogTitle>
          <DialogDescription className="text-left">
            Búscalo por código o nombre. Si lo cuenta otro grupo, no lo cuentes tú.
          </DialogDescription>
        </DialogHeader>
        {!describir ? (
          <div className="space-y-3">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Código, nombre o marca" className="h-12" autoFocus />
            {!catalogo && <p className="text-xs text-gray-500">Cargando el catálogo…</p>}
            <ul className="space-y-1.5">
              {resultados.map((p) => (
                <li key={p.id} className="rounded-lg border p-2.5">
                  <p className="font-mono text-sm font-semibold">{p.c || "sin código"}</p>
                  <p className="text-sm leading-snug">{p.n}</p>
                  <div className="mt-1.5">
                    {p.g && p.g !== miGrupo ? (
                      <p className="text-sm font-medium text-red-700">Lo cuenta el Grupo {p.g}: no lo cuentes tú.</p>
                    ) : (
                      <Button size="sm" className="h-9" disabled={enviando} onClick={() => agregar({ product_id: p.id })}>
                        {enviando && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                        {p.g === miGrupo ? "Está en mi lista: contarlo" : "Agregarlo y contarlo"}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {q.trim().length >= 2 && catalogo && !resultados.length && <p className="text-sm text-gray-500">No aparece en el catálogo.</p>}
            <Button variant="outline" className="w-full h-11" onClick={() => setDescribir(true)}>
              No aparece: describirlo
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <Textarea
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              placeholder="Marca, modelo, código de la caja… lo que diga la etiqueta"
              rows={3}
              maxLength={300}
              autoFocus
            />
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" className="h-11" onClick={() => setDescribir(false)} disabled={enviando}>
                Volver
              </Button>
              <Button
                className="h-11"
                disabled={enviando}
                onClick={() => {
                  const e = errorDescripcion(descripcion);
                  if (e) return setError(e);
                  void agregar({ descripcion: descripcion.trim() });
                }}
              >
                {enviando && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                Agregar y contar
              </Button>
            </div>
          </div>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}

// ─── Un producto ─────────────────────────────────────────────────────────

type FilaEntrada = {
  uuid: string;
  cantidad: number;
  danado: boolean;
  nota: string | null;
  cajas: number | null;
  por_caja: number | null;
  sueltas: number | null;
  at: string | null;
  anulada: boolean;
  sinEnviar: boolean;
};

function PantallaTarea({
  tarea,
  producto,
  estado,
  sesion,
  sinRed,
  onVolver,
  onCambio,
  onEnviar,
}: {
  tarea: TareaTelefono;
  producto: ProductoIndexado | null;
  estado: EstadoTelefono;
  sesion: cola.SesionTelefono;
  sinRed: boolean;
  onVolver: () => void;
  onCambio: () => Promise<void>;
  onEnviar: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [servidor, setServidor] = useState<EntradaVista[]>([]);
  const [anotar, setAnotar] = useState(false);
  const [anular, setAnular] = useState<FilaEntrada | null>(null);
  const [motivo, setMotivo] = useState("");
  const [ocupado, setOcupado] = useState<null | "listo" | "soltar" | "reabrir" | "anular">(null);
  const [confirmarCero, setConfirmarCero] = useState(false);
  const [, setTick] = useState(0);
  const n = nombreTarea(tarea, producto);
  const enMano = tarea.mia && tarea.estado === "tomada";
  const abierto = estado.jornada.estado === "conteo";
  const etiqueta = `[${n.codigo}] ${n.nombre}`.slice(0, 160);

  const leerServidor = useCallback(async () => {
    if (!tarea.mia) return;
    try {
      const r = await pedir<{ entradas: EntradaVista[] }>(`/api/inventario-fisico/telefono/tarea?id=${tarea.id}`, { headers: cola.cabeceras(sesion) });
      setServidor(r.entradas);
    } catch {
      // sin señal: queda lo del teléfono
    }
  }, [tarea.id, tarea.mia, sesion]);
  useEffect(() => {
    void leerServidor();
  }, [leerServidor, tarea.entradas, tarea.estado]);
  useEffect(() => cola.alCambiarCola(() => setTick((x) => x + 1)), []);

  // Lo del teléfono y lo del servidor juntos (el servidor manda si la tiene).
  const reg = cola.registroTarea(sesion.token, tarea.id);
  const enCola = new Set(cola.leerCola(sesion.token).map((o) => o.uuid));
  const filas = new Map<string, FilaEntrada>();
  for (const e of Object.values(reg.creadas)) {
    filas.set(e.uuid, {
      uuid: e.uuid,
      cantidad: e.cantidad,
      danado: e.danado,
      nota: e.nota,
      cajas: e.cajas,
      por_caja: e.por_caja,
      sueltas: e.sueltas,
      at: e.contado_at,
      anulada: !!reg.anuladas[e.uuid],
      sinEnviar: enCola.has(e.uuid) || (!!reg.anuladas[e.uuid] && enCola.has(reg.anuladas[e.uuid].uuid)),
    });
  }
  for (const e of servidor) {
    if (!e.mia) continue;
    const local = filas.get(e.uuid);
    filas.set(e.uuid, {
      uuid: e.uuid,
      cantidad: e.cantidad,
      danado: e.danado,
      nota: e.nota,
      cajas: e.cajas,
      por_caja: e.por_caja,
      sueltas: e.sueltas,
      at: e.contado_at,
      anulada: e.anulada || !!local?.anulada,
      sinEnviar: !!local?.sinEnviar && !e.anulada && !!local?.anulada,
    });
  }
  const lista = [...filas.values()].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const total = lista.filter((f) => !f.anulada).reduce((s, f) => s + f.cantidad, 0);
  const vivas = lista.filter((f) => !f.anulada).length;

  const guardarEntrada = async (d: DatosEntrada) => {
    const op: cola.OpEntrada = {
      tipo: "entrada",
      uuid: cola.nuevoUuid(),
      tarea_id: tarea.id,
      cantidad: d.cantidad,
      danado: d.danado,
      nota: d.nota,
      cajas: d.cajas,
      por_caja: d.por_caja,
      sueltas: d.sueltas,
      contado_at: new Date().toISOString(),
      etiqueta,
    };
    cola.agregarEntrada(sesion.token, op);
    if (d.foto) {
      try {
        const blob = await cola.achicarFoto(d.foto);
        await cola.guardarFotoPendiente({
          id: cola.nuevoUuid(),
          dueno: cola.duenoFoto(sesion.token),
          entrada_uuid: op.uuid,
          tarea_id: tarea.id,
          blob,
          at: new Date().toISOString(),
        });
      } catch (e: any) {
        toast({ title: "La cantidad se guardó, la foto no", description: e?.message, variant: "destructive" });
      }
    }
    setAnotar(false);
    toast({ title: `Anotado: ${numero(d.cantidad)}` });
    void onEnviar();
  };

  const listo = async (cero = false) => {
    setOcupado("listo");
    try {
      if (sinRed) throw new Error("Sin señal: lo anotado está guardado en el teléfono. Di «Listo» cuando vuelva la señal.");
      const env = await cola.enviarCola(sesion);
      if (env.error === "sin_red") throw new Error("Sin señal: lo anotado está guardado en el teléfono. Di «Listo» cuando vuelva la señal.");
      for (let intento = 0; intento < 3; intento++) {
        if (cola.pendientesDeTarea(sesion.token, tarea.id)) {
          await cola.enviarCola(sesion);
          if (cola.pendientesDeTarea(sesion.token, tarea.id)) throw new Error("Quedan cantidades sin enviar. Espera a que diga «Todo enviado» y vuelve a intentar.");
        }
        const r = await pedir<{ estado: string; faltantes?: { faltanCrear: string[]; faltanAnular: string[] } }>("/api/inventario-fisico/telefono", {
          method: "POST",
          json: { accion: "listo", tarea_id: tarea.id, ...cola.resumenRegistro(sesion.token, tarea.id), cero },
          headers: cola.cabeceras(sesion),
        });
        if (r.estado === "lista") {
          toast({ title: "¡Listo!", description: `${n.codigo}: ${numero(total)}` });
          await onCambio();
          onVolver();
          return;
        }
        if (r.estado === "confirmar_cero") {
          setConfirmarCero(true);
          return;
        }
        if (r.estado === "no_cuadra" && r.faltantes) {
          cola.reencolar(sesion.token, tarea.id, r.faltantes.faltanCrear, r.faltantes.faltanAnular);
          await cola.enviarCola(sesion);
          continue;
        }
        throw new Error("Respuesta inesperada del servidor");
      }
      throw new Error("Lo del teléfono no cuadra con el servidor. Avisa a quien dirige.");
    } catch (e: any) {
      toast({ title: "Todavía no", description: e instanceof ErrorApi ? e.message : e?.message || "Sin señal", variant: "destructive" });
      if (e instanceof ErrorApi) void onCambio();
    } finally {
      setOcupado(null);
    }
  };

  const accion = async (cual: "soltar" | "reabrir", exito: string) => {
    setOcupado(cual);
    try {
      await pedir("/api/inventario-fisico/telefono", { method: "POST", json: { accion: cual, tarea_id: tarea.id }, headers: cola.cabeceras(sesion) });
      toast({ title: exito });
      await onCambio();
      if (cual === "soltar") onVolver();
    } catch (e: any) {
      toast({ title: "No se pudo", description: e instanceof ErrorApi ? e.message : "Sin señal", variant: "destructive" });
    } finally {
      setOcupado(null);
    }
  };

  return (
    <div className="space-y-3">
      <button onClick={onVolver} className="flex items-center gap-1 text-sm text-blue-700 py-1">
        <ArrowLeft className="h-4 w-4" /> Volver a la lista
      </button>

      <div className="rounded-2xl border bg-white p-4 space-y-3">
        <div className="flex gap-3">
          {tarea.product_id && <ImagenProducto id={tarea.product_id} />}
          <div className="min-w-0">
            <p className="font-mono font-bold">{n.codigo}</p>
            <p className="leading-snug">{n.nombre}</p>
            <p className="text-xs text-gray-500">{producto?.m || tarea.bloque}</p>
          </div>
        </div>
        {tarea.tipo === "reconteo" && (
          <p className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-900">
            <b>Reconteo:</b> otro grupo lo contó y no cuadró. Cuéntalo de nuevo con cuidado, todas las unidades de este producto.
          </p>
        )}
        {producto?.u && (
          <div className="rounded-lg bg-blue-50 border border-blue-200 px-3 py-2 text-blue-900">
            <p className="text-xs">Cómo se cuenta</p>
            <p className="font-semibold">{producto.u}</p>
          </div>
        )}
        {producto && !producto.a && <p className="text-xs text-amber-700">Está archivado en Odoo. Si está aquí, cuéntalo igual.</p>}
        {producto?.t === "serial" && <p className="text-xs text-gray-600">Lleva serial: cuenta las unidades.</p>}

        <div className="text-center py-2">
          <p className="text-sm text-gray-500">{tarea.estado === "lista" ? "Contaste" : "Llevas anotado"}</p>
          <p className="text-5xl font-bold tabular-nums">{numero(total)}</p>
          {!tarea.mia && <p className="text-sm text-gray-500 mt-1">{tarea.estado === "tomada" ? `Lo cuenta ${tarea.persona ?? "otra persona"}` : tarea.estado === "lista" ? `Lo terminó ${tarea.persona ?? "otra persona"}` : "Nadie lo cuenta todavía"}</p>}
        </div>

        {enMano && abierto && (
          <div className="space-y-2">
            <Button className="w-full h-14 text-lg" onClick={() => setAnotar(true)}>
              Anotar cantidad
            </Button>
            <Button className="w-full h-14 text-lg bg-emerald-600 hover:bg-emerald-700" onClick={() => listo(false)} disabled={ocupado !== null}>
              {ocupado === "listo" ? <Loader2 className="h-5 w-5 mr-2 animate-spin" /> : <CheckCircle2 className="h-5 w-5 mr-2" />}
              Listo: ya conté todo
            </Button>
            <p className="text-xs text-gray-500 text-center">
              Puedes anotar varias veces (por estante, por caja): se suma. Di «Listo» cuando hayas contado todas las unidades de este producto.
            </p>
            {vivas === 0 && (
              <Button variant="ghost" className="w-full text-gray-600" onClick={() => accion("soltar", "Lo soltaste: vuelve a la lista")} disabled={ocupado !== null}>
                Soltar: que lo cuente otro
              </Button>
            )}
          </div>
        )}
        {tarea.mia && tarea.estado === "lista" && abierto && (
          <Button variant="outline" className="w-full h-12" onClick={() => accion("reabrir", "Reabierto: puedes anotar más")} disabled={ocupado !== null}>
            {ocupado === "reabrir" && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Encontré más de este producto
          </Button>
        )}
      </div>

      {lista.length > 0 && (
        <div className="rounded-2xl border bg-white">
          <p className="px-4 pt-3 text-sm font-semibold">Lo que anotaste</p>
          <ul className="divide-y">
            {lista.map((f) => (
              <li key={f.uuid} className={`flex items-center gap-3 px-4 py-2.5 ${f.anulada ? "opacity-50" : ""}`}>
                <div className="min-w-0 flex-1">
                  <p className={`text-lg font-semibold tabular-nums ${f.anulada ? "line-through" : ""}`}>{numero(f.cantidad)}</p>
                  <p className="text-xs text-gray-500">
                    {f.cajas !== null && f.por_caja !== null ? `${f.cajas} cajas × ${f.por_caja}${f.sueltas ? ` + ${f.sueltas}` : ""} · ` : ""}
                    {fechaHora(f.at, false)}
                    {f.danado && <span className="text-red-700"> · dañado</span>}
                    {f.sinEnviar && <span className="text-amber-700"> · sin enviar</span>}
                    {f.anulada && " · anulada"}
                  </p>
                  {f.nota && <p className="text-xs text-gray-700">{f.nota}</p>}
                </div>
                {enMano && abierto && !f.anulada && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-600"
                    onClick={() => {
                      setMotivo("");
                      setAnular(f);
                    }}
                  >
                    Anular
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <DialogoEntrada abierto={anotar} producto={producto} nombre={n} yaAnotado={total} onCerrar={() => setAnotar(false)} onGuardar={guardarEntrada} />

      <Dialog open={!!anular} onOpenChange={(v) => !v && setAnular(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>¿Anular {anular ? numero(anular.cantidad) : ""}?</DialogTitle>
            <DialogDescription>Deja de sumar. Escribe por qué (ej. «lo anoté dos veces»).</DialogDescription>
          </DialogHeader>
          <Input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo" maxLength={300} autoFocus className="h-12" />
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setAnular(null)}>
              Volver
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                const e = errorMotivo(motivo);
                if (e) return toast({ title: e, variant: "destructive" });
                try {
                  cola.agregarAnulacion(sesion.token, {
                    tipo: "anular",
                    uuid: cola.nuevoUuid(),
                    entrada_uuid: anular!.uuid,
                    motivo: motivo.trim(),
                    tarea_id: tarea.id,
                    at: new Date().toISOString(),
                  });
                  setAnular(null);
                  void onEnviar();
                } catch (err: any) {
                  toast({ title: "No se pudo", description: err?.message, variant: "destructive" });
                }
              }}
            >
              Anular
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmarCero} onOpenChange={(v) => !v && setConfirmarCero(false)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>¿No hay ninguno?</DialogTitle>
            <DialogDescription>
              No anotaste nada. Si buscaste bien y este producto no está en el galpón, confirma que hay 0.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setConfirmarCero(false)}>
              Volver a buscar
            </Button>
            <Button
              onClick={() => {
                setConfirmarCero(false);
                void listo(true);
              }}
            >
              Sí, hay 0
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ImagenProducto({ id }: { id: number }) {
  const [falla, setFalla] = useState(false);
  if (falla) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/api/image/product/${id}`} alt="" className="h-20 w-20 shrink-0 rounded-lg border bg-white object-contain" onError={() => setFalla(true)} />
  );
}

// ─── Anotar una cantidad ─────────────────────────────────────────────────

type DatosEntrada = {
  cantidad: number;
  danado: boolean;
  nota: string | null;
  cajas: number | null;
  por_caja: number | null;
  sueltas: number | null;
  foto: File | null;
};

function DialogoEntrada({
  abierto,
  producto,
  nombre,
  yaAnotado,
  onCerrar,
  onGuardar,
}: {
  abierto: boolean;
  producto: ProductoIndexado | null;
  nombre: { codigo: string; nombre: string };
  yaAnotado: number;
  onCerrar: () => void;
  onGuardar: (d: DatosEntrada) => Promise<void>;
}) {
  const [modo, setModo] = useState<"unidades" | "cajas">("unidades");
  const [cantidad, setCantidad] = useState("");
  const [cajas, setCajas] = useState("");
  const [porCaja, setPorCaja] = useState("");
  const [sueltas, setSueltas] = useState("");
  const [danado, setDanado] = useState(false);
  const [nota, setNota] = useState("");
  const [foto, setFoto] = useState<File | null>(null);
  const [vista, setVista] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    setModo("unidades");
    setCantidad("");
    setCajas("");
    setPorCaja("");
    setSueltas("");
    setDanado(false);
    setNota("");
    setFoto(null);
    setConfirmando(false);
    setError(null);
  }, [abierto]);

  useEffect(() => {
    if (!foto) {
      setVista(null);
      return;
    }
    const url = URL.createObjectURL(foto);
    setVista(url);
    return () => URL.revokeObjectURL(url);
  }, [foto]);

  const total = useMemo((): { total: number } | { error: string } => {
    if (modo === "cajas") return totalCajas(cajas, porCaja, sueltas);
    const e = errorCantidad(cantidad);
    return e ? { error: e } : { total: aCantidad(cantidad)! };
  }, [modo, cantidad, cajas, porCaja, sueltas]);

  const guardar = async () => {
    setError(null);
    if ("error" in total) return setError(total.error);
    if (!confirmando && pideConfirmar(total.total, producto?.t)) {
      setConfirmando(true);
      return;
    }
    setGuardando(true);
    try {
      await onGuardar({
        cantidad: total.total,
        danado,
        nota: nota.trim() || null,
        cajas: modo === "cajas" ? (cajas === "" ? 0 : Number(cajas)) : null,
        por_caja: modo === "cajas" ? (porCaja === "" ? null : Number(porCaja)) : null,
        sueltas: modo === "cajas" ? (sueltas === "" ? 0 : Number(sueltas)) : null,
        foto: danado ? foto : null,
      });
    } catch (e: any) {
      setError(e?.message || "No se pudo guardar");
      setConfirmando(false);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open={abierto} onOpenChange={(v) => !v && !guardando && onCerrar()}>
      <DialogContent className="sm:max-w-md max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-left">¿Cuántos hay?</DialogTitle>
          <DialogDescription className="text-left text-xs text-gray-500">
            {nombre.codigo} · {nombre.nombre}
          </DialogDescription>
        </DialogHeader>

        {confirmando && "total" in total ? (
          <div className="space-y-4 text-center py-2">
            <p className="text-sm text-gray-600">Revisa antes de guardar:</p>
            <p className="text-5xl font-bold tabular-nums">{numero(total.total)}</p>
            <p className="text-xs text-amber-700">Es una cantidad grande: confirma que contaste bien y que es en la unidad correcta.</p>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" className="h-12" onClick={() => setConfirmando(false)} disabled={guardando}>
                Corregir
              </Button>
              <Button className="h-12" onClick={guardar} disabled={guardando}>
                {guardando && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Sí, guardar
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {producto?.u && (
              <div className="rounded-lg bg-blue-50 border border-blue-200 px-3 py-2 text-blue-900">
                <p className="text-xs">Cómo se cuenta</p>
                <p className="font-semibold">{producto.u}</p>
              </div>
            )}
            {yaAnotado > 0 && (
              <p className="text-xs rounded bg-violet-50 border border-violet-200 px-2 py-1 text-violet-900">
                Ya anotaste {numero(yaAnotado)}. Lo que pongas ahora se <b>suma</b>: no anotes dos veces la misma mercancía.
              </p>
            )}

            <div className="grid grid-cols-2 rounded-lg border p-1 text-sm">
              {(["unidades", "cajas"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setModo(m)}
                  className={`rounded-md py-2 font-medium ${modo === m ? "bg-blue-600 text-white" : "text-gray-600"}`}
                >
                  {m === "unidades" ? "Unidades" : "Por cajas"}
                </button>
              ))}
            </div>

            {modo === "unidades" ? (
              <Input
                value={cantidad}
                onChange={(e) => setCantidad(e.target.value.replace(/[^\d]/g, ""))}
                inputMode="numeric"
                pattern="[0-9]*"
                placeholder="0"
                className="h-16 text-4xl text-center font-bold tabular-nums"
                autoFocus
                onKeyDown={(e) => e.key === "Enter" && guardar()}
              />
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-2">
                  <CampoNumero etiqueta="Cajas" valor={cajas} onCambio={setCajas} autoFocus />
                  <CampoNumero etiqueta="Unid. por caja" valor={porCaja} onCambio={setPorCaja} />
                  <CampoNumero etiqueta="Sueltas" valor={sueltas} onCambio={setSueltas} />
                </div>
                <p className="text-center text-lg">
                  Total: <b className="tabular-nums">{"total" in total ? numero(total.total) : "—"}</b>
                </p>
                <p className="text-xs text-gray-500">Solo cajas cerradas que sepas cuánto traen. Las abiertas, cuéntalas como sueltas.</p>
              </div>
            )}

            <label className="flex items-center gap-3 rounded-lg border px-3 py-3">
              <input type="checkbox" checked={danado} onChange={(e) => setDanado(e.target.checked)} className="h-5 w-5" />
              <span className="text-sm">Está dañado, mojado o abierto</span>
            </label>
            {danado && (
              <div className="space-y-2">
                <label className="flex items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-3 text-sm text-blue-700 cursor-pointer">
                  <Camera className="h-4 w-4" /> {foto ? "Cambiar la foto" : "Tomar foto (opcional)"}
                  <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => setFoto(e.target.files?.[0] ?? null)} />
                </label>
                {vista && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={vista} alt="Foto de lo dañado" className="max-h-40 mx-auto rounded" />
                )}
              </div>
            )}
            <Input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Nota (opcional)" maxLength={300} />

            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" className="h-12" onClick={onCerrar} disabled={guardando}>
                Cancelar
              </Button>
              <Button className="h-12" onClick={guardar} disabled={guardando}>
                {guardando && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Guardar
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CampoNumero({ etiqueta, valor, onCambio, autoFocus }: { etiqueta: string; valor: string; onCambio: (v: string) => void; autoFocus?: boolean }) {
  return (
    <label className="space-y-1 block">
      <span className="text-xs text-gray-600">{etiqueta}</span>
      <Input
        value={valor}
        onChange={(e) => onCambio(e.target.value.replace(/[^\d]/g, ""))}
        inputMode="numeric"
        pattern="[0-9]*"
        className="h-12 text-xl text-center tabular-nums"
        autoFocus={autoFocus}
      />
    </label>
  );
}

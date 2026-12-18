"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, ClipboardList, Loader2, Lock, LockOpen, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { Aviso, Pestanas } from "@/components/administracion/comunes";
import type { Jornada, NotaUnidad } from "@/lib/inventario-fisico/datos";
import { ESTADOS_CONGELAN, ETIQUETA_ESTADO, nombreAlmacen, sedeInventario, zonaSede } from "@/lib/inventario-fisico/tipos";
import {
  Cargando,
  DialogoMotivo,
  ErrorApi,
  EstadoJornadaBadge,
  fechaHora,
  numero,
  pedir,
  fijarZonaInventario,
  useInventarioEnVivo,
} from "@/components/inventario-fisico/comunes";
import { TabGrupos, TabRegistro, type DatosRegistro } from "@/components/inventario-fisico/Registro";
import { TabUnidades } from "@/components/inventario-fisico/Unidades";
import { EstadoCorte, TabChequeo, type JornadaUI } from "@/components/inventario-fisico/Chequeo";
import { Historial, Monitor } from "@/components/inventario-fisico/Monitor";
import { TabChat, type ResumenChat } from "@/components/inventario-fisico/Chat";
import { TabResultado } from "@/components/inventario-fisico/Resultado";
import { VideoInduccion } from "@/components/inventario-fisico/VideoInduccion";

/**
 * Inventario físico del almacén principal de cada sede (quien dirige). Una
 * jornada abierta a la vez:
 * preparación (registro por QR, almacenistas, grupos, cómo se cuenta) →
 * chequeo y corte (foto de Odoo y reparto de los productos por marca) →
 * conteo en los teléfonos con monitor en vivo, reconteos y decisiones →
 * revisión → cerrada, con el resumen y el inventario final en la pestaña
 * «Resultado» (no se pasa nada a Odoo). En todas las etapas, un chat por
 * grupo con los teléfonos (pestaña «Chat»).
 */

type SedeElegible = { company_id: number; abierta: { id: number; estado: Jornada["estado"]; es_prueba: boolean } | null };
/** `sede` = la de su `cids`; `sedes` solo para quien elige sede (la inducción). */
type Datos = { sede: number; sedes: SedeElegible[] | null; jornada: JornadaUI | null; historial: Jornada[]; yo: string };

const CLAVE_SEDE = "inventario-fisico-sede";
type Tab = "resultado" | "registro" | "grupos" | "unidades" | "chequeo" | "corte" | "monitor" | "chat" | "historial";

const ETIQUETA_TAB: Record<Tab, string> = {
  registro: "Registro (QR)",
  grupos: "Grupos",
  unidades: "Cómo se cuenta",
  chequeo: "Chequeo y corte",
  corte: "Corte",
  monitor: "Monitor",
  chat: "Chat",
  resultado: "Resultado",
  historial: "Historial",
};

function tabsDe(estado: Jornada["estado"]): Tab[] {
  if (estado === "preparacion") return ["registro", "grupos", "unidades", "chequeo", "chat", "historial"];
  if (estado === "corte") return ["corte", "registro", "grupos", "unidades", "chat", "historial"];
  if (estado === "revision") return ["resultado", "monitor", "registro", "grupos", "unidades", "chat", "historial"];
  return ["monitor", "registro", "grupos", "unidades", "chat", "historial"];
}

/** Lo que cambia solo la lista de personas y grupos (no hace falta releer la jornada). */
const AVISOS_REGISTRO = new Set(["registro", "personas", "grupos"]);
/** Lo que maneja el monitor por su cuenta. */
const AVISOS_MONITOR = new Set(["tareas", "entradas", "decisiones"]);

export default function PantallaInventario() {
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [registro, setRegistro] = useState<DatosRegistro | null>(null);
  const [unidades, setUnidades] = useState<NotaUnidad[]>([]);
  const [chat, setChat] = useState<ResumenChat | null>(null);
  const [tab, setTab] = useState<Tab | null>(null);
  const [verPasada, setVerPasada] = useState<Jornada | null>(null);
  // Solo quien hace la inducción elige sede (`CORREOS_ELIGEN_SEDE`); a los demás
  // el servidor les ignora `sede` y les da la de su `cids`.
  const [sedeElegida, setSedeElegida] = useState<number | null>(() => {
    if (typeof window === "undefined") return null;
    const n = Number(window.localStorage.getItem(CLAVE_SEDE));
    return sedeInventario(n) ? n : null;
  });
  const elegirSede = (c: number) => {
    window.localStorage.setItem(CLAVE_SEDE, String(c));
    setVerPasada(null);
    setTab(null);
    setDatos(null);
    setSedeElegida(c);
  };

  const cargarRegistro = useCallback(async (id: number) => {
    setRegistro(await pedir<DatosRegistro>(`/api/inventario-fisico/registro?jornada=${id}`));
  }, []);
  const cargarUnidades = useCallback(async (id: number) => {
    setUnidades((await pedir<{ unidades: NotaUnidad[] }>(`/api/inventario-fisico/unidades?jornada=${id}`)).unidades);
  }, []);
  const cargarChat = useCallback(async (id: number) => {
    setChat(await pedir<ResumenChat>(`/api/inventario-fisico/chat?jornada=${id}`));
  }, []);

  const cargar = useCallback(async () => {
    try {
      const d = await pedir<Datos>(`/api/inventario-fisico${sedeElegida ? `?sede=${sedeElegida}` : ""}`);
      if (d.jornada) {
        await Promise.all([cargarRegistro(d.jornada.id), cargarUnidades(d.jornada.id), cargarChat(d.jornada.id).catch(() => undefined)]);
      } else {
        setRegistro(null);
        setUnidades([]);
        setChat(null);
      }
      setDatos(d);
      setError(null);
    } catch (e: any) {
      setError(e?.message || "No se pudo cargar el inventario");
    }
  }, [cargarRegistro, cargarUnidades, cargarChat, sedeElegida]);

  useEffect(() => {
    void cargar();
    const t = setInterval(() => document.visibilityState === "visible" && void cargar(), 60_000);
    return () => clearInterval(t);
  }, [cargar]);

  useInventarioEnVivo((_ultimo, todos) => {
    const j = datos?.jornada;
    const deEsta = j ? todos.filter((a) => a?.jornada_id === j.id) : todos;
    if (!deEsta.length) return;
    const tipos = new Set(deEsta.map((a) => a.tipo));
    if (j && [...tipos].every((t) => AVISOS_REGISTRO.has(t) || AVISOS_MONITOR.has(t) || t === "unidades" || t === "chat")) {
      if ([...tipos].some((t) => AVISOS_REGISTRO.has(t))) {
        void cargarRegistro(j.id).catch(() => undefined);
        void cargarChat(j.id).catch(() => undefined); // cambian los miembros de cada chat
      }
      if (tipos.has("unidades")) void cargarUnidades(j.id).catch(() => undefined);
      if (tipos.has("chat")) void cargarChat(j.id).catch(() => undefined);
      return;
    }
    void cargar();
  }, 1000);

  // Mensaje nuevo de un grupo: aviso, salvo que ya se esté mirando el chat.
  const { toast } = useToast();
  const antes = useRef<number | null>(null);
  const tabAbierta = useRef<Tab | null>(null);
  useEffect(() => {
    const n = chat?.sin_leer ?? null;
    if (n !== null && antes.current !== null && n > antes.current && tabAbierta.current !== "chat") {
      const s = chat!.salas.filter((x) => x.sin_leer && x.ultimo).sort((a, b) => String(b.ultimo!.at).localeCompare(String(a.ultimo!.at)))[0];
      toast({
        title: s ? `Mensaje nuevo · ${s.titulo}` : "Mensaje nuevo en el chat",
        description: s?.ultimo ? `${s.ultimo.nombre}: ${s.ultimo.texto.slice(0, 140)}` : undefined,
        action: (
          <ToastAction altText="Ver el chat" onClick={() => setTab("chat")}>
            Ver
          </ToastAction>
        ),
      });
    }
    antes.current = n;
  }, [chat, toast]);

  // Mientras se toma la foto de Odoo.
  const estado = datos?.jornada?.estado;
  useEffect(() => {
    if (estado !== "corte") return;
    const t = setInterval(() => void cargar(), 3000);
    return () => clearInterval(t);
  }, [estado, cargar]);

  // Al cambiar de etapa se abre la pestaña principal de la nueva.
  useEffect(() => {
    setTab(null);
  }, [estado]);

  if (!datos) {
    return error ? <Aviso tono="rojo">{error}</Aviso> : <Cargando />;
  }
  fijarZonaInventario(zonaSede(datos.sede));

  if (verPasada) {
    return <VistaPasada jornada={verPasada} onVolver={() => setVerPasada(null)} />;
  }

  const j = datos.jornada;
  if (!j) {
    return (
      <div className="space-y-6">
        <Titulo datos={datos} onSede={elegirSede} />
        {error && <Aviso tono="rojo">{error}</Aviso>}
        <NuevaJornada sede={datos.sede} historial={datos.historial} onCreada={cargar} />
        <ListaHistorial historial={datos.historial} onVer={setVerPasada} />
      </div>
    );
  }

  const tabs = tabsDe(j.estado);
  const actual: Tab = tab && tabs.includes(tab) ? tab : tabs[0];
  tabAbierta.current = actual;
  const reg = registro?.registro;

  return (
    <div className="space-y-4">
      <Titulo datos={datos} onSede={elegirSede} />
      {error && <Aviso tono="rojo">{error} (se muestra lo último)</Aviso>}
      <CabeceraJornada jornada={j} onCambio={cargar} />
      {j.estado === "preparacion" && reg && <PasosPreparacion registro={registro!} onIr={setTab} actual={actual} />}
      <Pestanas
        opciones={tabs.map((t) => ({
          value: t,
          label: ETIQUETA_TAB[t],
          contador:
            t === "registro"
              ? reg?.revision.registradas
              : t === "grupos"
                ? reg?.armados
                  ? reg.grupos.length
                  : undefined
                : t === "unidades"
                  ? unidades.length || undefined
                  : undefined,
          aviso: t === "chat" ? chat?.sin_leer : undefined,
        }))}
        valor={actual}
        onChange={setTab}
      />
      {(actual === "registro" || actual === "grupos") && !registro && <Cargando />}
      {actual === "registro" && registro && <TabRegistro jornada={j} datos={registro} recargar={() => cargarRegistro(j.id)} />}
      {actual === "grupos" && registro && <TabGrupos jornada={j} datos={registro} recargar={() => cargarRegistro(j.id)} />}
      {actual === "unidades" && <TabUnidades jornada={j} unidades={unidades} recargar={() => cargarUnidades(j.id)} />}
      {actual === "chequeo" && <TabChequeo jornada={j} onCambio={cargar} />}
      {actual === "corte" && <EstadoCorte jornada={j} onCambio={cargar} />}
      {actual === "resultado" && <TabResultado jornada={j} onIrMonitor={() => setTab("monitor")} />}
      {actual === "monitor" && <Monitor jornadaId={j.id} />}
      {actual === "chat" && <TabChat jornada={j} resumen={chat} recargar={() => cargarChat(j.id)} />}
      {actual === "historial" && <Historial jornadaId={j.id} />}
    </div>
  );
}

function Titulo({ datos, onSede }: { datos: Datos; onSede: (c: number) => void }) {
  const sede = sedeInventario(datos.sede);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <ClipboardList className="h-6 w-6 text-blue-600" /> Inventario físico · {sede?.nombre}
          </h1>
          <p className="text-sm text-gray-600">
            Almacén {sede?.almacen} ({sede?.lugar}). Los demás almacenes de la sede (Mal Estado, Exhibición, Consumo Interno, Demo,
            RMA…) no se cuentan.
          </p>
        </div>
        <VideoInduccion />
      </div>
      {datos.sedes && datos.sedes.length > 1 && (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Sede">
          {datos.sedes.map((s) => {
            const activa = s.company_id === datos.sede;
            return (
              <button
                key={s.company_id}
                type="button"
                role="tab"
                aria-selected={activa}
                onClick={() => !activa && onSede(s.company_id)}
                className={`rounded-lg border px-3 py-2 text-left text-sm transition ${
                  activa ? "border-blue-600 bg-blue-50 text-blue-900" : "border-gray-200 bg-white hover:bg-gray-50"
                }`}
              >
                <span className="block font-semibold">{sedeInventario(s.company_id)?.nombre}</span>
                <span className="block text-xs text-gray-600">
                  {s.abierta ? `${ETIQUETA_ESTADO[s.abierta.estado]}${s.abierta.es_prueba ? " · práctica" : ""}` : "Sin jornada abierta"}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Pasos de la preparación ─────────────────────────────────────────────

function PasosPreparacion({ registro, actual, onIr }: { registro: DatosRegistro; actual: string; onIr: (t: Tab) => void }) {
  const r = registro.registro;
  const pasos: Array<{ texto: string; hecho: boolean; tab: Tab }> = [
    { texto: "Abrir el registro y mostrar el QR", hecho: r.personas.length > 0, tab: "registro" },
    { texto: "Esperar a todos y marcar los almacenistas", hecho: r.revision.almacenistas > 0 && r.revision.sinNombre === 0, tab: "registro" },
    { texto: "Armar los grupos", hecho: r.armados, tab: "grupos" },
    { texto: "Chequeo y corte (reparte los productos por marca)", hecho: false, tab: "chequeo" },
  ];
  const siguiente = pasos.findIndex((p) => !p.hecho);
  return (
    <ol className="grid gap-2 sm:grid-cols-4">
      {pasos.map((p, i) => (
        <li key={p.texto}>
          <button
            onClick={() => onIr(p.tab)}
            className={`w-full h-full text-left rounded-lg border px-3 py-2 text-sm flex gap-2 ${
              p.hecho
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : i === siguiente
                  ? "border-blue-400 bg-blue-50 text-blue-900 font-medium"
                  : "border-slate-200 bg-white text-gray-600"
            } ${actual === p.tab && i === siguiente ? "ring-1 ring-blue-400" : ""}`}
          >
            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs ${
                p.hecho ? "bg-emerald-600 text-white" : i === siguiente ? "bg-blue-600 text-white" : "bg-slate-200"
              }`}
            >
              {p.hecho ? <Check className="h-3 w-3" /> : i + 1}
            </span>
            {p.texto}
          </button>
        </li>
      ))}
    </ol>
  );
}

// ─── Cabecera de la jornada abierta ──────────────────────────────────────

function CabeceraJornada({ jornada: j, onCambio }: { jornada: JornadaUI; onCambio: () => Promise<void> | void }) {
  const almacenJ = sedeInventario(j.company_id)?.almacen ?? "Almacén";
  const elAlmacen = `el ${nombreAlmacen(j.company_id)}`;
  const { toast } = useToast();
  const [dialogo, setDialogo] = useState<null | "cancelar" | "reabrir" | "terminar" | "cerrar" | "congelar" | "descongelar" | "editar">(null);
  const congelable = ESTADOS_CONGELAN.includes(j.estado) && !j.es_prueba;

  const accion = async (cuerpo: Record<string, unknown>, exito: string) => {
    await pedir("/api/inventario-fisico", { method: "POST", json: { id: j.id, ...cuerpo } });
    toast({ title: exito });
    await onCambio();
  };

  return (
    <Card>
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">{j.nombre}</h2>
              <EstadoJornadaBadge estado={j.estado} />
              {j.es_prueba ? (
                <span className="text-xs rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-800">Práctica</span>
              ) : (
                <span className="text-xs rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5">Inventario real</span>
              )}
              {congelable &&
                (j.congelar ? (
                  <span className="text-xs rounded-full border border-blue-300 bg-blue-50 px-2 py-0.5 text-blue-800 inline-flex items-center gap-1">
                    <Lock className="h-3 w-3" /> {almacenJ} congelado
                  </span>
                ) : (
                  <span className="text-xs rounded-full border border-red-300 bg-red-50 px-2 py-0.5 text-red-700 inline-flex items-center gap-1">
                    <LockOpen className="h-3 w-3" /> {almacenJ} sin congelar
                  </span>
                ))}
            </div>
            <p className="text-xs text-gray-500">
              Creada {fechaHora(j.creada_at)} por {j.creada_por ?? "?"}
              {j.corte_at && (
                <>
                  {" "}
                  · corte {fechaHora(j.corte_at)} por {j.corte_por ?? "?"}
                  {j.foto ? ` · foto: ${numero(j.foto.productos)} productos con existencia, ${numero(j.foto.unidades)} unidades` : ""}
                </>
              )}
              {j.terminado_at && ` · conteo terminado ${fechaHora(j.terminado_at)} por ${j.terminado_por ?? "?"}`}
            </p>
            {j.notas && <p className="text-sm text-gray-700 whitespace-pre-line">{j.notas}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {j.estado === "preparacion" && (
              <Button size="sm" variant="outline" onClick={() => setDialogo("editar")}>
                <Pencil className="h-4 w-4 mr-1" /> Editar
              </Button>
            )}
            {j.estado === "conteo" && (
              <Button size="sm" onClick={() => setDialogo("terminar")} className="bg-emerald-600 hover:bg-emerald-700">
                Terminar el conteo
              </Button>
            )}
            {j.estado === "revision" && (
              <Button size="sm" variant="outline" onClick={() => setDialogo("reabrir")}>
                Reabrir el conteo
              </Button>
            )}
            {j.estado === "revision" && (
              <Button size="sm" onClick={() => setDialogo("cerrar")}>
                {j.es_prueba ? "Cerrar la práctica" : "Cerrar el inventario"}
              </Button>
            )}
            {congelable && j.congelar && (
              <Button size="sm" variant="outline" onClick={() => setDialogo("descongelar")}>
                <LockOpen className="h-4 w-4 mr-1" /> Descongelar
              </Button>
            )}
            {congelable && !j.congelar && (
              <Button size="sm" variant="outline" onClick={() => setDialogo("congelar")}>
                <Lock className="h-4 w-4 mr-1" /> Congelar
              </Button>
            )}
            {["preparacion", "conteo", "revision"].includes(j.estado) && (
              <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setDialogo("cancelar")}>
                Cancelar
              </Button>
            )}
          </div>
        </div>

        {j.estado === "preparacion" && j.corte_error && <Aviso tono="rojo">El último corte falló: {j.corte_error}</Aviso>}
        {j.estado === "preparacion" && !j.es_prueba && (
          <Aviso tono="azul">
            Al hacer el corte, el panel deja de cargar recepciones en Odoo y de validar despachos que toquen {elAlmacen} hasta cerrar el
            inventario. Avisa a Compras, Almacén y Seguridad antes.
          </Aviso>
        )}
        {j.estado === "revision" && (
          <Aviso tono="ambar">
            Todos los productos están terminados. Lo que quede «por decidir» se decide en el monitor; después se cierra. El resumen
            y el inventario final están en «Resultado» (no se pasa nada a Odoo).
          </Aviso>
        )}
        {j.corte_avisos.length > 0 && j.estado !== "preparacion" && (
          <details className="text-xs text-gray-600">
            <summary className="cursor-pointer">Avisos del chequeo que se aceptaron al cortar ({j.corte_avisos.length})</summary>
            <ul className="list-disc pl-5 mt-1">
              {j.corte_avisos.map((a, i) => (
                <li key={i}>{a}</li>
              ))}
            </ul>
          </details>
        )}
        {j.congelar_motivo && congelable && (
          <p className="text-xs text-gray-500">
            Último cambio del congelamiento: {j.congelar_motivo} ({j.congelar_por ?? "?"}, {fechaHora(j.congelar_at)})
          </p>
        )}
      </CardContent>

      <DialogoMotivo
        abierto={dialogo === "cancelar"}
        titulo="¿Cancelar la jornada?"
        descripcion={
          j.estado === "preparacion"
            ? "Se descarta lo preparado y los teléfonos dejan de servir. Queda en el historial."
            : `Lo contado queda guardado en el historial pero la jornada no sigue: los teléfonos dejan de servir y ${elAlmacen} se descongela.`
        }
        accion="Cancelar la jornada"
        peligro
        onCerrar={() => setDialogo(null)}
        onConfirmar={(motivo) => accion({ accion: "cancelar", motivo }, "Jornada cancelada")}
      />
      <DialogoMotivo
        abierto={dialogo === "reabrir"}
        titulo="¿Reabrir el conteo?"
        descripcion="Vuelve a «Contando»: puedes reabrir productos y los teléfonos anotan de nuevo."
        accion="Reabrir"
        onCerrar={() => setDialogo(null)}
        onConfirmar={(motivo) => accion({ accion: "reabrir_conteo", motivo }, "Conteo reabierto")}
      />
      <DialogoMotivo
        abierto={dialogo === "terminar"}
        titulo="¿Terminar el conteo?"
        descripcion="Los teléfonos ya no podrán anotar y se cierra el registro; pasa a revisión. Si quedan productos o reconteos sin terminar, el panel no deja: termínalos (o suéltalos y pásalos a otro grupo) desde el monitor."
        accion="Terminar el conteo"
        sinMotivo
        onCerrar={() => setDialogo(null)}
        onConfirmar={async () => {
          try {
            await accion({ accion: "terminar_conteo" }, "Conteo terminado");
          } catch (e) {
            if (e instanceof ErrorApi && e.codigo === "faltan_tareas") await onCambio();
            throw e;
          }
        }}
      />
      <DialogoMotivo
        abierto={dialogo === "cerrar"}
        titulo={j.es_prueba ? "¿Cerrar la práctica?" : "¿Cerrar el inventario?"}
        descripcion={
          j.es_prueba
            ? "Termina la práctica (no cambia nada en Odoo). Después se puede abrir otra jornada, copiando las notas de cómo se cuenta."
            : `Termina el inventario: no cambia nada en Odoo y ${elAlmacen} se descongela. El resumen y el inventario final quedan en «Jornadas anteriores» y se pueden bajar en Excel.`
        }
        accion={j.es_prueba ? "Cerrar la práctica" : "Cerrar el inventario"}
        sinMotivo
        onCerrar={() => setDialogo(null)}
        onConfirmar={() => accion({ accion: "cerrar" }, j.es_prueba ? "Práctica cerrada" : "Inventario cerrado")}
      />
      <DialogoMotivo
        abierto={dialogo === "descongelar"}
        titulo={`¿Descongelar ${elAlmacen}?`}
        descripcion={`El panel vuelve a cargar recepciones y validar despachos del ${nombreAlmacen(j.company_id)}. Lo que se mueva desde ahora cambia lo que dice Odoo contra lo contado: anótalo para el resultado.`}
        accion="Descongelar"
        peligro
        onCerrar={() => setDialogo(null)}
        onConfirmar={(motivo) => accion({ accion: "congelar", congelar: false, motivo }, `${almacenJ} descongelado`)}
      />
      <DialogoMotivo
        abierto={dialogo === "congelar"}
        titulo={`¿Volver a congelar ${elAlmacen}?`}
        descripcion={`El panel deja otra vez de cargar recepciones y validar despachos que toquen ${elAlmacen}.`}
        accion="Congelar"
        onCerrar={() => setDialogo(null)}
        onConfirmar={(motivo) => accion({ accion: "congelar", congelar: true, motivo }, `${almacenJ} congelado`)}
      />
      <EditarJornada abierto={dialogo === "editar"} jornada={j} onCerrar={() => setDialogo(null)} onGuardado={onCambio} />
    </Card>
  );
}

function EditarJornada({
  abierto,
  jornada: j,
  onCerrar,
  onGuardado,
}: {
  abierto: boolean;
  jornada: JornadaUI;
  onCerrar: () => void;
  onGuardado: () => Promise<void> | void;
}) {
  const [nombre, setNombre] = useState(j.nombre);
  const [notas, setNotas] = useState(j.notas ?? "");
  const [esPrueba, setEsPrueba] = useState(j.es_prueba);
  useEffect(() => {
    if (!abierto) return;
    setNombre(j.nombre);
    setNotas(j.notas ?? "");
    setEsPrueba(j.es_prueba);
  }, [abierto, j]);

  return (
    <DialogoMotivo
      abierto={abierto}
      titulo="Editar la jornada"
      accion="Guardar"
      sinMotivo
      onCerrar={onCerrar}
      onConfirmar={async () => {
        await pedir("/api/inventario-fisico", {
          method: "POST",
          json: { accion: "editar", id: j.id, nombre, notas, ...(esPrueba !== j.es_prueba ? { es_prueba: esPrueba } : {}) },
        });
        await onGuardado();
      }}
    >
      <div className="space-y-3">
        <Input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={120} placeholder="Nombre" />
        <Textarea value={notas} onChange={(e) => setNotas(e.target.value)} rows={3} maxLength={2000} placeholder="Notas" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={esPrueba} onChange={(e) => setEsPrueba(e.target.checked)} className="h-4 w-4" />
          Práctica (no congela ni cambia Odoo)
        </label>
      </div>
    </DialogoMotivo>
  );
}

// ─── Sin jornada abierta ─────────────────────────────────────────────────

function NuevaJornada({ sede, historial, onCreada }: { sede: number; historial: Jornada[]; onCreada: () => Promise<void> | void }) {
  const elAlmacen = `el ${nombreAlmacen(sede)}`;
  const { toast } = useToast();
  const hoy = new Date().toLocaleDateString("es-VE", { month: "long", year: "numeric", timeZone: "America/Caracas" });
  const [nombre, setNombre] = useState(`Inventario ${hoy}`);
  const [tipo, setTipo] = useState<"practica" | "real" | null>(null);
  const [notas, setNotas] = useState("");
  const [copiarDe, setCopiarDe] = useState<string>("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const origenes = historial.filter((h) => h.estado === "cerrada" || h.estado === "cancelada");

  const crear = async () => {
    if (!tipo) return setError("Elige si es una práctica o el inventario real");
    setEnviando(true);
    setError(null);
    try {
      await pedir("/api/inventario-fisico", {
        method: "POST",
        json: { accion: "crear", sede, nombre, es_prueba: tipo === "practica", notas, ...(copiarDe ? { copiar_de: Number(copiarDe) } : {}) },
      });
      toast({ title: "Jornada creada" });
      await onCreada();
    } catch (e: any) {
      setError(e?.message || "No se pudo crear");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Card>
      <CardContent className="p-5 space-y-4">
        <div>
          <p className="font-semibold text-lg">Nueva jornada</p>
          <p className="text-sm text-gray-600">
            Pasos: abrir el registro y mostrar el QR → cada uno escanea y pone su nombre → marcar los almacenistas → armar los grupos →
            chequeo y corte (el panel reparte los productos por marca) → los contadores anotan en su teléfono → reconteos y decisiones →
            terminar el conteo.
          </p>
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Nombre</label>
          <Input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={120} />
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <button
            onClick={() => setTipo("practica")}
            className={`rounded-xl border-2 p-3 text-left ${tipo === "practica" ? "border-amber-500 bg-amber-50" : "border-slate-200"}`}
          >
            <p className="font-semibold">Práctica</p>
            <p className="text-xs text-gray-600">Para ensayar con la gente. No congela {elAlmacen} ni cambia nada en Odoo.</p>
          </button>
          <button
            onClick={() => setTipo("real")}
            className={`rounded-xl border-2 p-3 text-left ${tipo === "real" ? "border-blue-600 bg-blue-50" : "border-slate-200"}`}
          >
            <p className="font-semibold">Inventario real</p>
            <p className="text-xs text-gray-600">
              Desde el corte el panel congela los movimientos del {nombreAlmacen(sede)} (recepciones y despachos) hasta cerrar.
            </p>
          </button>
        </div>
        <div className="space-y-1.5">
          <label className="text-sm font-medium">Notas (opcional)</label>
          <Textarea value={notas} onChange={(e) => setNotas(e.target.value)} rows={2} maxLength={2000} placeholder="Fecha, horario, a quién se avisó…" />
        </div>
        {origenes.length > 0 && (
          <div className="space-y-2 rounded-lg border p-3">
            <label className="text-sm font-medium">Copiar «cómo se cuenta» de una jornada anterior (opcional)</label>
            <select value={copiarDe} onChange={(e) => setCopiarDe(e.target.value)} className="w-full border rounded-md px-2 py-2 text-sm bg-white">
              <option value="">No copiar</option>
              {origenes.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.nombre} ({h.es_prueba ? "práctica" : "real"}, {fechaHora(h.creada_at)})
                </option>
              ))}
            </select>
          </div>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button onClick={crear} disabled={enviando || nombre.trim().length < 3}>
          {enviando ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Plus className="h-4 w-4 mr-2" />}
          Crear la jornada
        </Button>
      </CardContent>
    </Card>
  );
}

function ListaHistorial({ historial, onVer }: { historial: Jornada[]; onVer: (j: Jornada) => void }) {
  if (!historial.length) return null;
  return (
    <div className="space-y-2">
      <p className="font-semibold">Jornadas anteriores</p>
      <Card>
        <CardContent className="p-0">
          <ul className="divide-y">
            {historial.map((h) => (
              <li key={h.id} className="px-4 py-3 flex flex-wrap items-center gap-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium flex flex-wrap items-center gap-2">
                    {h.nombre} <EstadoJornadaBadge estado={h.estado} />
                    {h.es_prueba && <span className="text-xs text-amber-700">práctica</span>}
                  </p>
                  <p className="text-xs text-gray-500">
                    Creada {fechaHora(h.creada_at)}
                    {h.corte_at ? ` · corte ${fechaHora(h.corte_at)}` : ""}
                    {h.cerrada_at ? ` · cerrada ${fechaHora(h.cerrada_at)}` : ""}
                    {h.cancelada_at ? ` · cancelada ${fechaHora(h.cancelada_at)} por ${h.cancelada_por ?? "?"}: ${h.motivo_cancelacion ?? ""}` : ""}
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => onVer(h)}>
                  Ver
                </Button>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

function VistaPasada({ jornada, onVolver }: { jornada: Jornada; onVolver: () => void }) {
  const [tab, setTab] = useState<"resultado" | "monitor" | "chat" | "historial">(jornada.corte_at ? "resultado" : "historial");
  // El chat queda de registro: la pestaña sale solo si alguien escribió.
  const [chat, setChat] = useState<ResumenChat | null>(null);
  const cargarChat = useCallback(async () => {
    setChat(await pedir<ResumenChat>(`/api/inventario-fisico/chat?jornada=${jornada.id}`));
  }, [jornada.id]);
  useEffect(() => {
    void cargarChat().catch(() => undefined);
  }, [cargarChat]);
  const mensajes = chat?.salas.reduce((n, s) => n + s.total, 0) ?? 0;
  const opciones = useMemo(
    () => [
      ...(jornada.corte_at
        ? [
            { value: "resultado" as const, label: "Resultado" },
            { value: "monitor" as const, label: "Lo contado" },
          ]
        : []),
      ...(mensajes ? [{ value: "chat" as const, label: "Chat", contador: mensajes }] : []),
      { value: "historial" as const, label: "Historial" },
    ],
    [jornada.corte_at, mensajes],
  );
  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onVolver}>
        <ArrowLeft className="h-4 w-4 mr-1" /> Volver
      </Button>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-semibold">{jornada.nombre}</h2>
        <EstadoJornadaBadge estado={jornada.estado} />
        {jornada.es_prueba && <span className="text-xs text-amber-700">práctica</span>}
      </div>
      <Pestanas opciones={opciones} valor={tab} onChange={setTab} />
      {tab === "resultado" && <TabResultado jornada={jornada} />}
      {tab === "monitor" && <Monitor jornadaId={jornada.id} soloLectura />}
      {tab === "chat" && <TabChat jornada={jornada} resumen={chat} recargar={cargarChat} />}
      {tab === "historial" && <Historial jornadaId={jornada.id} />}
    </div>
  );
}

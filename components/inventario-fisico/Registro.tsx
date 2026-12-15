"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as EventoPuntero } from "react";
import {
  AlertTriangle,
  Copy,
  GripVertical,
  Hand,
  Loader2,
  Maximize2,
  Pencil,
  QrCode,
  RefreshCw,
  Search,
  Shuffle,
  Smartphone,
  Undo2,
  UserMinus,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { Aviso } from "@/components/administracion/comunes";
import type { Jornada } from "@/lib/inventario-fisico/datos";
import type { EstadoRegistro, PersonaVista } from "@/lib/inventario-fisico/registro";
import { ETIQUETA_ROL, MAX_GRUPOS, MAX_PERSONAS, MINUTOS_REINGRESO, type RolPersona } from "@/lib/inventario-fisico/tipos";
import { SalaRegistro } from "@/components/inventario-fisico/SalaRegistro";
import { colorGrupo } from "@/lib/inventario-fisico/sala";
import {
  DialogoMotivo,
  ErrorApi,
  cuantos,
  fechaHora,
  haceCuanto,
  numero,
  pedir,
  useAccion,
} from "@/components/inventario-fisico/comunes";

/**
 * Registro por QR y grupos (quien dirige).
 *
 * El QR lleva a la página del teléfono, sin usuario del panel: quien lo
 * escanea entra y escribe su nombre. Aquí se ve quién entró, se marca quién
 * es almacenista (los demás son contadores), se saca a quien no es y, cuando
 * están todos, se arman los grupos: uno por almacenista y los contadores al
 * azar y parejo. Armar los grupos cierra el QR.
 */

export type DatosRegistro = { registro: EstadoRegistro; enlace: string | null; qr: string | null };

type Props = { jornada: Jornada; datos: DatosRegistro; recargar: () => Promise<void> | void };

const ESTADOS_ABRE = ["preparacion", "conteo"];

const COLOR_ROL: Record<RolPersona, string> = {
  almacenista: "bg-amber-100 text-amber-900 border-amber-300",
  contador: "bg-blue-50 text-blue-800 border-blue-200",
};

const enviar = (jornadaId: number, accion: string, extra: Record<string, unknown> = {}) =>
  pedir("/api/inventario-fisico/registro", { method: "POST", json: { jornada: jornadaId, accion, ...extra } });

// ─── QR ──────────────────────────────────────────────────────────────────

function Qr({ svg, className = "" }: { svg: string; className?: string }) {
  // SVG que arma el servidor con la librería qrcode: solo rectángulos y paths.
  return <div className={`bg-white [&>svg]:h-full [&>svg]:w-full ${className}`} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** El QR a pantalla completa, para mostrarlo en una TV o un portátil en la entrada del galpón. */
function QrPantallaCompleta({ datos, onCerrar }: { datos: DatosRegistro; onCerrar: () => void }) {
  const { registro } = datos;
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && onCerrar();
    window.addEventListener("keydown", tecla);
    document.documentElement.requestFullscreen?.().catch(() => undefined);
    return () => {
      window.removeEventListener("keydown", tecla);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => undefined);
    };
  }, [onCerrar]);
  const r = registro.revision;
  return (
    <div className="fixed inset-0 z-[100] bg-white flex flex-col items-center justify-center gap-4 p-6">
      <button className="absolute top-4 right-4 rounded-full p-2 hover:bg-slate-100" onClick={onCerrar} aria-label="Cerrar">
        <X className="h-7 w-7" />
      </button>
      <p className="text-3xl font-bold text-center">Escanea con la cámara del teléfono</p>
      <p className="text-lg text-gray-600 text-center">Entras al inventario y escribes tu nombre.</p>
      {registro.abierto && datos.qr ? (
        <Qr svg={datos.qr} className="w-[min(70vh,85vw)] h-[min(70vh,85vw)] p-3 rounded-2xl border-4 border-slate-900" />
      ) : (
        <p className="text-2xl text-red-700 font-semibold">El registro está cerrado</p>
      )}
      <p className="text-2xl font-semibold tabular-nums">
        {registro.esperadas ? `${numero(r.registradas)} de ${numero(registro.esperadas)} registrados` : cuantos(r.registradas, "registrado", "registrados")}
        {r.sinNombre > 0 && <span className="text-amber-700"> · {numero(r.sinNombre)} sin nombre</span>}
      </p>
    </div>
  );
}

// ─── Pestaña Registro ────────────────────────────────────────────────────

type Filtro = "todos" | "almacenista" | "contador" | "sin_nombre";

export function TabRegistro({ jornada, datos, recargar }: Props) {
  const { toast } = useToast();
  const { ocupado, correr } = useAccion();
  const { registro } = datos;
  const r = registro.revision;
  const [grande, setGrande] = useState(false);
  const [dialogo, setDialogo] = useState<null | "llave" | "cerrar">(null);
  const [esperadas, setEsperadas] = useState(registro.esperadas ? String(registro.esperadas) : "");
  const [q, setQ] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [sacar, setSacar] = useState<PersonaVista | null>(null);
  const [renombrar, setRenombrar] = useState<PersonaVista | null>(null);
  const [nombreNuevo, setNombreNuevo] = useState("");
  // QR de «Volver a entrar» de una persona (se le cerró el navegador).
  const [reingreso, setReingreso] = useState<{ persona: PersonaVista; enlace: string; qr: string } | null>(null);
  const daReingreso = ["preparacion", "corte", "conteo"].includes(jornada.estado);
  const pedirReingreso = (p: PersonaVista) =>
    correr(`re-${p.id}`, async () => {
      const r = await pedir<{ enlace: string; qr: string }>("/api/inventario-fisico/registro", {
        method: "POST",
        json: { jornada: jornada.id, accion: "reingreso", persona_id: p.id },
      });
      setReingreso({ persona: p, enlace: r.enlace, qr: r.qr });
    });
  const puedeAbrir = ESTADOS_ABRE.includes(jornada.estado);
  const editaPersonas = ["preparacion", "conteo", "revision"].includes(jornada.estado);

  useEffect(() => {
    setEsperadas(registro.esperadas ? String(registro.esperadas) : "");
  }, [registro.esperadas]);

  const activas = registro.personas.filter((p) => p.activa);
  const sacadas = registro.personas.filter((p) => !p.activa);
  const visibles = useMemo(() => {
    const t = q.trim().toLowerCase();
    return activas
      .filter((p) =>
        filtro === "todos" ? true : filtro === "sin_nombre" ? !p.nombre : !!p.nombre && p.rol === filtro,
      )
      .filter((p) => !t || (p.nombre ?? "").toLowerCase().includes(t))
      .sort((a, b) => {
        if (!a.nombre !== !b.nombre) return a.nombre ? -1 : 1;
        return (a.nombre ?? "").localeCompare(b.nombre ?? "", "es");
      });
  }, [activas, q, filtro]);

  const guardarEsperadas = () => {
    const v = esperadas.trim() === "" ? null : Number(esperadas);
    if (v === registro.esperadas) return;
    void correr("esperadas", async () => {
      await enviar(jornada.id, "configurar", { esperadas: v });
      await recargar();
    });
  };

  const cambiarRol = (p: PersonaVista, rol: RolPersona) =>
    correr(`rol-${p.id}`, async () => {
      await enviar(jornada.id, "rol", { persona_id: p.id, rol });
      await recargar();
    });

  return (
    <div className="space-y-4">
      {grande && <QrPantallaCompleta datos={datos} onCerrar={() => setGrande(false)} />}

      <Card>
        <CardContent className="p-4">
          {registro.abierto && datos.qr ? (
            <div className="flex flex-col sm:flex-row gap-5">
              <Qr svg={datos.qr} className="h-56 w-56 shrink-0 self-center rounded-xl border p-2" />
              <div className="min-w-0 space-y-3">
                <p className="font-semibold text-lg flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" /> Registro abierto
                </p>
                <p className="text-sm text-gray-700">
                  Quien escanea este QR entra al inventario desde su teléfono, sin usuario del panel, y escribe su nombre. Solo funciona
                  mientras el registro está abierto.
                  {registro.armados && " Los grupos ya están armados: quien entre ahora queda sin grupo y lo asignas en «Grupos»."}
                </p>
                {datos.enlace && (
                  <div className="flex items-center gap-2 text-xs text-gray-500">
                    <span className="truncate font-mono">{datos.enlace}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 shrink-0"
                      onClick={() => {
                        navigator.clipboard?.writeText(datos.enlace!);
                        toast({ title: "Enlace copiado" });
                      }}
                    >
                      <Copy className="h-3.5 w-3.5 mr-1" /> Copiar
                    </Button>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => setGrande(true)}>
                    <Maximize2 className="h-4 w-4 mr-2" /> Mostrar en pantalla completa
                  </Button>
                  <Button variant="outline" onClick={() => setDialogo("cerrar")}>
                    Cerrar el registro
                  </Button>
                  <Button variant="ghost" onClick={() => setDialogo("llave")}>
                    <RefreshCw className="h-4 w-4 mr-2" /> Cambiar el QR
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-4">
              <QrCode className="h-12 w-12 text-slate-400" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">Registro cerrado</p>
                <p className="text-sm text-gray-600">
                  {!puedeAbrir
                    ? "El registro solo se abre en la preparación o mientras se cuenta."
                    : registro.armados
                      ? "Se cerró al armar los grupos. Si llega alguien más, ábrelo: entra sin grupo y lo asignas en «Grupos»."
                      : "Ábrelo para mostrar el QR. Cada persona lo escanea con la cámara de su teléfono."}
                </p>
              </div>
              {puedeAbrir && (
                <Button
                  disabled={ocupado === "abrir"}
                  onClick={() =>
                    correr("abrir", async () => {
                      await enviar(jornada.id, "abrir");
                      await recargar();
                    })
                  }
                >
                  {ocupado === "abrir" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <QrCode className="h-4 w-4 mr-2" />}
                  Abrir el registro
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <label className="block text-sm font-medium">¿Cuántas personas vienen?</label>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_PERSONAS}
                value={esperadas}
                onChange={(e) => setEsperadas(e.target.value)}
                onBlur={guardarEsperadas}
                onKeyDown={(e) => e.key === "Enter" && guardarEsperadas()}
                className="w-28"
                disabled={jornada.estado !== "preparacion"}
              />
            </div>
            <div className="min-w-[220px] flex-1 space-y-1">
              <p className="text-sm">
                <b className="text-lg tabular-nums">{numero(r.registradas)}</b>
                {registro.esperadas ? (
                  <>
                    {" "}
                    de <b className="tabular-nums">{numero(registro.esperadas)}</b> personas registradas
                    {r.registradas < registro.esperadas && (
                      <span className="text-gray-500"> · faltan {numero(registro.esperadas - r.registradas)}</span>
                    )}
                  </>
                ) : (
                  " personas registradas"
                )}
              </p>
              {!registro.esperadas && <p className="text-xs text-gray-500">Escribe cuántas vienen para ver cuántas faltan.</p>}
            </div>
          </div>
          <SalaRegistro registro={registro} registradas={r.registradas} sinNombre={r.sinNombre} />
          <div className="flex flex-wrap gap-2 text-sm">
            <span className={`rounded-full border px-2.5 py-0.5 ${COLOR_ROL.almacenista}`}>{cuantos(r.almacenistas, "almacenista", "almacenistas")}</span>
            <span className={`rounded-full border px-2.5 py-0.5 ${COLOR_ROL.contador}`}>{cuantos(r.contadores, "contador", "contadores")}</span>
            {r.sinNombre > 0 && (
              <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-amber-800">
                {r.sinNombre === 1 ? "1 escaneó y no ha puesto su nombre" : `${numero(r.sinNombre)} escanearon y no han puesto su nombre`}
              </span>
            )}
          </div>
          {!registro.armados && (
            <p className="text-xs text-gray-500">
              Todos entran como contador. Marca como <b>almacenista</b> a uno por grupo: guía al grupo por el galpón y queda registrado como
              el almacenista encargado; los contadores anotan.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-gray-400" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre" className="pl-8" />
            </div>
            {(
              [
                ["todos", `Todos (${activas.length})`],
                ["almacenista", "Almacenistas"],
                ["contador", "Contadores"],
                ["sin_nombre", `Sin nombre (${r.sinNombre})`],
              ] as Array<[Filtro, string]>
            ).map(([v, t]) => (
              <button
                key={v}
                onClick={() => setFiltro(v)}
                className={`rounded-full border px-3 py-1 text-xs ${filtro === v ? "bg-slate-900 text-white border-slate-900" : "bg-white"}`}
              >
                {t}
              </button>
            ))}
          </div>
          {visibles.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-gray-500">
              {activas.length ? "Nadie con ese filtro." : "Todavía no entró nadie. Abre el registro y muestra el QR."}
            </p>
          ) : (
            <ul className="divide-y">
              {visibles.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${p.sin_senal ? "bg-slate-300" : "bg-emerald-500"}`}
                    title={p.sin_senal ? `Sin señal (visto ${haceCuanto(p.visto_at)})` : `Visto ${haceCuanto(p.visto_at)}`}
                  />
                  <div className="min-w-0 flex-1">
                    {p.nombre ? (
                      <p className="font-medium truncate">
                        {p.nombre}
                        {p.sin_senal && jornada.estado === "conteo" && (
                          <span className="ml-2 text-xs font-normal text-red-600">Sin señal · visto {haceCuanto(p.visto_at)}</span>
                        )}
                      </p>
                    ) : (
                      <p className="italic text-gray-500">Escaneó, falta su nombre</p>
                    )}
                    <p className="text-xs text-gray-500">
                      Entró {fechaHora(p.entro_at, false)}
                      {p.grupo_numero !== null && ` · Grupo ${p.grupo_numero}`}
                      {p.tomadas > 0 && ` · contando ${cuantos(p.tomadas, "producto", "productos")}`}
                    </p>
                  </div>
                  {p.nombre && (
                    <div className="inline-flex rounded-lg border p-0.5" role="group" aria-label="Papel">
                      {(["contador", "almacenista"] as RolPersona[]).map((rol) => (
                        <button
                          key={rol}
                          disabled={p.grupo_id !== null || ocupado === `rol-${p.id}` || !["preparacion", "conteo"].includes(jornada.estado)}
                          onClick={() => p.rol !== rol && cambiarRol(p, rol)}
                          title={p.grupo_id !== null ? "Ya está en un grupo: para cambiarle el papel, deshaz los grupos o sácala del grupo" : undefined}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed ${
                            p.rol === rol ? COLOR_ROL[rol] + " border" : "text-gray-500 hover:bg-slate-50 disabled:hover:bg-transparent"
                          }`}
                        >
                          {ETIQUETA_ROL[rol]}
                        </button>
                      ))}
                    </div>
                  )}
                  {editaPersonas && (
                    <div className="flex gap-1">
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8"
                        aria-label="Corregir el nombre"
                        onClick={() => {
                          setRenombrar(p);
                          setNombreNuevo(p.nombre ?? "");
                        }}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      {daReingreso && p.nombre && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8"
                          aria-label="Volver a entrar"
                          title="Volver a entrar: un QR para que entre de nuevo si se le cerró el navegador o cambió de teléfono"
                          disabled={ocupado === `re-${p.id}`}
                          onClick={() => void pedirReingreso(p)}
                        >
                          {ocupado === `re-${p.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Smartphone className="h-4 w-4" />}
                        </Button>
                      )}
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-red-600" aria-label="Sacar" onClick={() => setSacar(p)}>
                        <UserMinus className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {sacadas.length > 0 && (
        <details className="rounded-lg border bg-white">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Sacados del inventario ({sacadas.length})</summary>
          <ul className="divide-y border-t">
            {sacadas.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="text-gray-700">{p.nombre ?? <i>sin nombre</i>}</p>
                  <p className="text-xs text-gray-500">
                    {fechaHora(p.sacada_at)} por {p.sacada_por ?? "?"} · {p.motivo_sacada}
                  </p>
                </div>
                {["preparacion", "conteo"].includes(jornada.estado) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={ocupado === `dev-${p.id}`}
                    onClick={() =>
                      correr(
                        `dev-${p.id}`,
                        async () => {
                          await enviar(jornada.id, "devolver", { persona_id: p.id });
                          await recargar();
                        },
                        "Volvió al inventario, sin grupo",
                      )
                    }
                  >
                    <Undo2 className="h-4 w-4 mr-1" /> Devolver
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      <DialogoMotivo
        abierto={!!sacar}
        titulo={`¿Sacar a ${sacar?.nombre ?? "esta persona"}?`}
        descripcion="Su teléfono deja de servir y lo que tenía en mano vuelve a la lista de su grupo. Lo que ya anotó se queda (se puede anular desde el monitor)."
        accion="Sacar"
        peligro
        onCerrar={() => setSacar(null)}
        onConfirmar={async (motivo) => {
          await enviar(jornada.id, "sacar", { persona_id: sacar!.id, motivo });
          await recargar();
        }}
      />
      <DialogoMotivo
        abierto={!!renombrar}
        titulo="Corregir el nombre"
        accion="Guardar"
        sinMotivo
        onCerrar={() => setRenombrar(null)}
        onConfirmar={async () => {
          await enviar(jornada.id, "nombre", { persona_id: renombrar!.id, nombre: nombreNuevo });
          await recargar();
        }}
      >
        <Input value={nombreNuevo} onChange={(e) => setNombreNuevo(e.target.value)} maxLength={80} placeholder="Nombre y apellido" autoFocus />
      </DialogoMotivo>
      <DialogoMotivo
        abierto={!!reingreso}
        titulo={`Volver a entrar: ${reingreso?.persona.nombre ?? ""}`}
        descripcion={
          <>
            Que escanee este código con su teléfono. Sirve una sola vez y por {MINUTOS_REINGRESO} minutos. Lo que ya envió y los
            productos que tiene en la mano siguen siendo suyos. Si su teléfono viejo todavía tenía anotaciones sin enviar, esas ya no
            entran.
          </>
        }
        accion="Listo"
        sinMotivo
        onCerrar={() => setReingreso(null)}
        onConfirmar={async () => undefined}
      >
        {reingreso && (
          <div className="space-y-2">
            <Qr svg={reingreso.qr} className="mx-auto h-56 w-56" />
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => {
                void navigator.clipboard?.writeText(reingreso.enlace);
                toast({ title: "Enlace copiado", description: "Mándaselo por WhatsApp si no puede escanear." });
              }}
            >
              <Copy className="h-4 w-4 mr-1" /> Copiar el enlace
            </Button>
          </div>
        )}
      </DialogoMotivo>
      <DialogoMotivo
        abierto={dialogo === "llave"}
        titulo="¿Cambiar el QR?"
        descripcion="El QR de antes deja de servir (por si una foto salió del galpón). Los que ya entraron siguen con su teléfono."
        accion="Cambiar el QR"
        sinMotivo
        onCerrar={() => setDialogo(null)}
        onConfirmar={async () => {
          await enviar(jornada.id, "nueva_llave");
          await recargar();
        }}
      />
      <DialogoMotivo
        abierto={dialogo === "cerrar"}
        titulo="¿Cerrar el registro?"
        descripcion="El QR ya no deja entrar a gente nueva. Los que ya entraron siguen. Puedes volver a abrirlo."
        accion="Cerrar el registro"
        sinMotivo
        onCerrar={() => setDialogo(null)}
        onConfirmar={async () => {
          await enviar(jornada.id, "cerrar");
          await recargar();
        }}
      />
    </div>
  );
}

// ─── Pestaña Grupos ──────────────────────────────────────────────────────

export function TabGrupos({ jornada, datos, recargar }: Props) {
  const { ocupado, correr } = useAccion();
  const { registro } = datos;
  const r = registro.revision;
  const [grupos, setGrupos] = useState(registro.num_grupos ? String(registro.num_grupos) : "");
  const [dialogo, setDialogo] = useState<null | "armar" | "desarmar">(null);
  const [avisosArmar, setAvisosArmar] = useState<string[]>([]);
  const [confirmo, setConfirmo] = useState(false);
  // "a_mano": se crean los grupos vacíos y quien dirige pone a cada uno (dic-2026).
  const [modo, setModo] = useState<"a_mano" | "azar">("a_mano");
  // Arrastrar a una persona de un grupo a otro, con el mouse o con el dedo (por la manito
  // de la izquierda). También está el selector de grupo al lado de cada nombre.
  type Arrastre = { id: number; nombre: string | null; desde: number | null; x0: number; y0: number; x: number; y: number; activo: boolean };
  const [arrastrando, setArrastrando] = useState<Arrastre | null>(null);
  const [sobre, setSobre] = useState<number | "sin" | null>(null);
  const arrastreRef = useRef<Arrastre | null>(null);
  arrastreRef.current = arrastrando;
  const enPreparacion = jornada.estado === "preparacion";
  const mueve = ["preparacion", "conteo"].includes(jornada.estado);

  useEffect(() => {
    setGrupos(registro.num_grupos ? String(registro.num_grupos) : "");
  }, [registro.num_grupos]);

  const guardarGrupos = () => {
    const v = grupos.trim() === "" ? null : Number(grupos);
    if (v === registro.num_grupos) return;
    void correr("grupos", async () => {
      await enviar(jornada.id, "configurar", { num_grupos: v });
      await recargar();
    });
  };

  const mover = (p: { id: number; nombre: string | null }, grupoId: number | null) =>
    correr(
      `mov-${p.id}`,
      async () => {
        await enviar(jornada.id, "mover", { persona_id: p.id, grupo_id: grupoId });
        await recargar();
      },
      grupoId === null ? `${p.nombre} quedó sin grupo` : `${p.nombre} pasó al Grupo ${registro.grupos.find((g) => g.id === grupoId)?.numero ?? ""}`,
    );

  const selectorGrupo = (p: { id: number; nombre: string | null }, actual: number | null) =>
    mueve ? (
      <select
        value={actual ?? ""}
        disabled={ocupado === `mov-${p.id}`}
        onChange={(e) => void mover(p, e.target.value === "" ? null : Number(e.target.value))}
        className="border rounded-md px-1.5 py-1 text-xs bg-white"
        aria-label={`Grupo de ${p.nombre}`}
      >
        <option value="">{actual === null ? "Elegir grupo…" : "Sin grupo"}</option>
        {registro.grupos.map((g) => (
          <option key={g.id} value={g.id}>
            Grupo {g.numero}
          </option>
        ))}
      </select>
    ) : null;

  // Dónde está el puntero: un grupo (su id), «Sin grupo» o fuera de todo.
  const zonaEn = (x: number, y: number): number | "sin" | null => {
    const z = document.elementFromPoint(x, y)?.closest("[data-zona]")?.getAttribute("data-zona");
    return z === "sin" ? "sin" : z ? Number(z) : null;
  };

  const empezarArrastre = (e: EventoPuntero, p: { id: number; nombre: string | null }, desde: number | null) => {
    if (!mueve || ocupado === `mov-${p.id}` || e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t.closest("select")) return;
    // Con el dedo solo desde la manito: así se puede seguir bajando la página.
    if (e.pointerType !== "mouse" && !t.closest("[data-asa]")) return;
    setArrastrando({ id: p.id, nombre: p.nombre, desde, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, activo: false });
  };

  const arrastrandoId = arrastrando?.id ?? null;
  useEffect(() => {
    if (arrastrandoId === null) return;
    const mov = (e: PointerEvent) => {
      const a = arrastreRef.current;
      if (!a) return;
      const activo = a.activo || Math.hypot(e.clientX - a.x0, e.clientY - a.y0) > 6;
      if (!activo) return;
      e.preventDefault();
      setArrastrando({ ...a, x: e.clientX, y: e.clientY, activo: true });
      setSobre(zonaEn(e.clientX, e.clientY));
    };
    const soltar = (e: PointerEvent) => {
      const a = arrastreRef.current;
      setArrastrando(null);
      setSobre(null);
      if (!a?.activo || e.type === "pointercancel") return;
      const z = zonaEn(e.clientX, e.clientY);
      if (z === null) return;
      const destino = z === "sin" ? null : z;
      if (destino !== a.desde) void mover(a, destino);
    };
    window.addEventListener("pointermove", mov, { passive: false });
    window.addEventListener("pointerup", soltar);
    window.addEventListener("pointercancel", soltar);
    return () => {
      window.removeEventListener("pointermove", mov);
      window.removeEventListener("pointerup", soltar);
      window.removeEventListener("pointercancel", soltar);
    };
  }, [arrastrandoId]);

  // Lugar donde se suelta a una persona: un grupo o «Sin grupo» (null).
  const zona = (destino: number | null) => (mueve ? { "data-zona": destino === null ? "sin" : String(destino) } : {});

  // Una persona que se puede arrastrar, con su selector de grupo al lado.
  const ficha = (p: { id: number; nombre: string | null }, rol: RolPersona, desde: number | null) => (
    <div
      onPointerDown={(e) => empezarArrastre(e, p, desde)}
      className={`flex items-center justify-between gap-2 rounded-md border bg-white px-2 py-1.5 text-sm select-none ${
        mueve ? "cursor-grab" : ""
      } ${arrastrando?.activo && arrastrando.id === p.id ? "opacity-40" : ""}`}
    >
      <span className="flex items-center gap-1.5 min-w-0">
        {mueve && (
          <span data-asa className="touch-none -my-1.5 -ml-2 py-1.5 pl-2 pr-0.5" aria-hidden>
            <GripVertical className="h-4 w-4 shrink-0 text-gray-400" />
          </span>
        )}
        <span className="truncate font-medium">{p.nombre}</span>
        {desde === null && rol === "almacenista" && (
          <span className={`text-[11px] rounded border px-1.5 shrink-0 ${COLOR_ROL[rol]}`}>{ETIQUETA_ROL[rol]}</span>
        )}
      </span>
      {ocupado === `mov-${p.id}` ? <Loader2 className="h-4 w-4 animate-spin text-gray-400" /> : selectorGrupo(p, desde)}
    </div>
  );

  if (!registro.armados) {
    const n = Number(grupos);
    return (
      <div className="space-y-4">
        <Card>
          <CardContent className="p-4 space-y-4">
            <p className="text-sm text-gray-700">
              Cuando estén todos registrados y marcados los almacenistas, arma los grupos: cada grupo lleva <b>un almacenista</b>. Puedes{" "}
              <b>elegir tú</b> quién va en cada grupo (se crean los grupos vacíos y arrastras a cada persona al suyo) o dejar que el panel
              reparta a los contadores <b>al azar y parejo</b>. Después, al hacer el corte, el panel le reparte a cada grupo los productos
              del almacén <b>por marca</b>, con el mismo trabajo para todos.
            </p>
            <div className="flex flex-wrap items-end gap-4">
              <div className="space-y-1.5">
                <label className="block text-sm font-medium">¿Cuántos grupos?</label>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={MAX_GRUPOS}
                  value={grupos}
                  onChange={(e) => setGrupos(e.target.value)}
                  onBlur={guardarGrupos}
                  onKeyDown={(e) => e.key === "Enter" && guardarGrupos()}
                  className="w-28"
                  disabled={!enPreparacion}
                />
              </div>
              {Number.isInteger(n) && n > 0 && r.contadores > 0 && (
                <p className="text-sm text-gray-600 pb-2">
                  Quedarían {cuantos(n, "grupo", "grupos")} de {Math.floor(r.contadores / n)}
                  {r.contadores % n ? ` o ${Math.floor(r.contadores / n) + 1}` : ""} contadores + 1 almacenista.
                </p>
              )}
            </div>
            {r.errores.length > 0 && (
              <ul className="space-y-1.5">
                {r.errores.map((e) => (
                  <li key={e} className="flex gap-2 text-sm text-red-700">
                    <XCircle className="h-4 w-4 shrink-0 mt-0.5" /> {e}
                  </li>
                ))}
              </ul>
            )}
            {r.avisos.length > 0 && (
              <ul className="space-y-1.5">
                {r.avisos.map((e) => (
                  <li key={e} className="flex gap-2 text-sm text-amber-800">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" /> {e}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={!enPreparacion || r.errores.length > 0}
                onClick={() => {
                  setModo("a_mano");
                  setAvisosArmar(r.avisos);
                  setConfirmo(false);
                  setDialogo("armar");
                }}
                className="bg-blue-700 hover:bg-blue-800"
              >
                <Hand className="h-4 w-4 mr-2" /> Terminar el registro y elegir yo los grupos
              </Button>
              <Button
                variant="outline"
                disabled={!enPreparacion || r.errores.length > 0}
                onClick={() => {
                  setModo("azar");
                  setAvisosArmar(r.avisos);
                  setConfirmo(false);
                  setDialogo("armar");
                }}
              >
                <Shuffle className="h-4 w-4 mr-2" /> Armarlos al azar
              </Button>
            </div>
            {!enPreparacion && <p className="text-xs text-gray-500">Los grupos se arman en la preparación.</p>}
          </CardContent>
        </Card>
        <DialogoMotivo
          abierto={dialogo === "armar"}
          titulo={`¿Armar ${cuantos(Number(grupos) || 0, "grupo", "grupos")}?`}
          descripcion={
            <div className="space-y-2">
              <p>
                Se cierra el registro: el QR ya no deja entrar a gente nueva. Si alguien llega después, abres el registro otra vez y lo
                metes en un grupo a mano.
              </p>
              <p>
                {cuantos(r.almacenistas, "almacenista", "almacenistas")} y {cuantos(r.contadores, "contador", "contadores")}.
              </p>
              <p>
                {modo === "a_mano"
                  ? "Los grupos se crean vacíos y todos quedan «Sin grupo»: después arrastras a cada persona a su grupo (o se lo eliges en la lista). Cada grupo lleva un almacenista y al menos un contador."
                  : "Cada almacenista va a un grupo y los contadores se reparten al azar y parejo. Después puedes mover a quien quieras."}
              </p>
            </div>
          }
          accion={modo === "a_mano" ? "Crear los grupos vacíos" : "Armarlos al azar"}
          sinMotivo
          onCerrar={() => setDialogo(null)}
          onConfirmar={async () => {
            if (avisosArmar.length && !confirmo) throw new Error("Marca que revisaste los avisos");
            try {
              await enviar(jornada.id, "armar", { num_grupos: Number(grupos), confirmar_avisos: confirmo || !avisosArmar.length, modo });
            } catch (e) {
              if (e instanceof ErrorApi && e.codigo === "confirmar_avisos") {
                setAvisosArmar(e.datos?.avisos ?? []);
                await recargar();
                throw new Error("Hay avisos nuevos: revísalos y confirma");
              }
              await recargar();
              throw e;
            }
            await recargar();
          }}
        >
          {avisosArmar.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
              <ul className="text-sm list-disc pl-5 text-amber-900 space-y-1">
                {avisosArmar.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" checked={confirmo} onChange={(e) => setConfirmo(e.target.checked)} className="h-4 w-4" />
                Lo revisé, armar igual
              </label>
            </div>
          )}
        </DialogoMotivo>
      </div>
    );
  }

  const sinGrupo = registro.personas.filter((p) => p.activa && p.nombre && p.grupo_id === null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-gray-600">
          <Users className="inline h-4 w-4 mr-1 -mt-0.5" />
          {cuantos(registro.grupos.length, "grupo armado", "grupos armados")} el {fechaHora(registro.armados_at)} por{" "}
          {registro.armados_por ?? "?"}.
          {jornada.estado === "conteo" && " Si cambias a un contador de grupo, suelta lo que tenía en mano."}
        </p>
        {enPreparacion && (
          <Button size="sm" variant="outline" onClick={() => setDialogo("desarmar")}>
            <Undo2 className="h-4 w-4 mr-1" /> Deshacer los grupos
          </Button>
        )}
      </div>

      {mueve && (
        <p className="text-sm text-gray-600">
          <Hand className="inline h-4 w-4 mr-1 -mt-0.5" />
          Arrastra a cada persona al grupo que quieras (o elígeselo en la lista de al lado). Cada grupo lleva un almacenista y al menos un
          contador; para cambiar el almacenista de un grupo, pasa primero el que tiene a «Sin grupo».
        </p>
      )}

      {(mueve || sinGrupo.length > 0) && (
        <div
          {...zona(null)}
          className={`rounded-xl border-2 border-dashed p-3 transition-colors ${
            sobre === "sin" ? "border-blue-500 bg-blue-50" : sinGrupo.length ? "border-amber-300 bg-amber-50" : "border-gray-200 bg-gray-50"
          }`}
        >
          <p className={`text-sm font-medium mb-2 ${sinGrupo.length ? "text-amber-900" : "text-gray-500"}`}>
            Sin grupo{sinGrupo.length ? ` (${sinGrupo.length})` : ""}
            {sinGrupo.length > 0 && <span className="font-normal"> · arrástralos a su grupo: sin grupo no pueden contar</span>}
          </p>
          {sinGrupo.length ? (
            <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
              {sinGrupo.map((p) => (
                <div key={p.id}>{ficha(p, p.rol, null)}</div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-gray-500">Todos tienen grupo. Suelta aquí a alguien para sacarlo de su grupo.</p>
          )}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {registro.grupos.map((g) => (
          <Card
            key={g.id}
            {...zona(g.id)}
            className={`transition-shadow ${sobre === g.id ? "ring-2 ring-blue-500 shadow-lg" : ""}`}
            style={{ borderTop: `6px solid ${colorGrupo(g.numero)}` }}
          >
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-lg font-bold">Grupo {g.numero}</p>
                <span className="text-xs text-gray-500">{cuantos(g.contadores.length + (g.almacenista ? 1 : 0), "persona", "personas")}</span>
              </div>
              <div className={`rounded-lg border px-3 py-2 ${g.almacenista ? COLOR_ROL.almacenista : "border-red-200 bg-red-50"}`}>
                <p className="text-[11px] uppercase tracking-wide opacity-70 mb-1">Almacenista</p>
                {g.almacenista ? ficha(g.almacenista, "almacenista", g.id) : <p className="text-sm text-red-700">Sin almacenista: arrastra uno aquí</p>}
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wide text-gray-500 mb-1">Contadores</p>
                {g.contadores.length ? (
                  <div className="space-y-1">
                    {g.contadores.map((c) => (
                      <div key={c.id}>{ficha(c, "contador", g.id)}</div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-red-700">Sin contadores: arrastra al menos uno aquí.</p>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {arrastrando?.activo && (
        <div
          className="fixed z-50 pointer-events-none rounded-md border border-blue-400 bg-white px-3 py-1.5 text-sm font-medium shadow-xl"
          style={{ left: arrastrando.x + 12, top: arrastrando.y + 8 }}
        >
          {arrastrando.nombre}
        </div>
      )}
      <DialogoMotivo
        abierto={dialogo === "desarmar"}
        titulo="¿Deshacer los grupos?"
        descripcion="Todos quedan sin grupo y puedes cambiar papeles, sacar gente o armarlos otra vez (eligiéndolos tú o al azar). El registro no se abre solo."
        accion="Deshacer los grupos"
        sinMotivo
        onCerrar={() => setDialogo(null)}
        onConfirmar={async () => {
          await enviar(jornada.id, "desarmar");
          await recargar();
        }}
      />
      {ocupado?.startsWith("mov-") && (
        <p className="text-xs text-gray-500 flex items-center gap-1">
          <Loader2 className="h-3 w-3 animate-spin" /> Moviendo…
        </p>
      )}
    </div>
  );
}

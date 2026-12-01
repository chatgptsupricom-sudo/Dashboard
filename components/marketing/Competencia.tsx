"use client";

/**
 * Competencia en redes (/adminleads/competencia): nuestra cuenta de Instagram
 * frente a la de los competidores, con sus datos públicos. Datos y cálculos en
 * lib/marketing/competencia.ts; API /api/marketing/competencia.
 */
import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Loader2, Plus, Radar, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuthStore } from "@/lib/stores/auth.store";
import { esRolBI } from "@/lib/auth/inteligenciaNegocio";
import type { PublicacionIg } from "@/lib/marketing/competenciaTipos";

type Puesto = { puesto: number; de: number } | null;
type Cuenta = {
  id: number;
  usuario: string;
  nombre: string;
  propia: boolean;
  foto: string | null;
  publicacionesTotales: number | null;
  ultimaFoto: string | null;
  error: string | null;
  metricas: { seguidores: number | null; ganados: number | null; porSemana: number; interaccion: number | null; publicacionesPeriodo: number; top: PublicacionIg[] };
  puestos: Record<"seguidores" | "ganados" | "porSemana" | "interaccion", Puesto>;
};
type Datos = { dias: number; desde: string; hasta: string; cuentas: Cuenta[] };

const fmt = (n: number | null | undefined, dec = 0) =>
  n == null ? "—" : n.toLocaleString("es-VE", { minimumFractionDigits: dec, maximumFractionDigits: dec });
const conSigno = (n: number | null) => (n == null ? "—" : `${n > 0 ? "+" : ""}${fmt(n)}`);

function Avatar({ c }: { c: Cuenta }) {
  const [rota, setRota] = useState(false);
  return (
    <span className={`inline-flex shrink-0 rounded-full p-[3px] ${c.propia ? "bg-gradient-to-tr from-blue-900 via-blue-600 to-sky-400" : "bg-gradient-to-tr from-sky-300 to-blue-500"}`}>
      <span className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-full border-2 border-white bg-sky-50 text-sm font-semibold text-blue-900">
        {c.foto && !rota ? (
          // La foto la sirve Instagram con una URL firmada que vence: si falla, iniciales.
          <img src={c.foto} alt="" className="h-full w-full object-cover" onError={() => setRota(true)} />
        ) : (
          c.usuario.slice(0, 2).toUpperCase()
        )}
      </span>
    </span>
  );
}

const MEDIDAS: { k: keyof Cuenta["puestos"]; n: string; d: (c: Cuenta, dias: number) => string }[] = [
  { k: "seguidores", n: "Seguidores", d: (c) => `${fmt(c.metricas.seguidores)} seguidores` },
  { k: "ganados", n: "Crecimiento", d: (c, dias) => (c.metricas.ganados == null ? "Falta otro día de datos" : `${conSigno(c.metricas.ganados)} en ${dias} días`) },
  { k: "porSemana", n: "Frecuencia", d: (c) => `${fmt(c.metricas.porSemana, 1)} publicaciones por semana` },
  { k: "interaccion", n: "Interacción", d: (c) => `${fmt(c.metricas.interaccion)} por publicación` },
];

export default function Competencia() {
  const rol = useAuthStore((s) => s.user?.role);
  const soloLee = esRolBI(rol);
  const [dias, setDias] = useState("30");
  const [datos, setDatos] = useState<Datos | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [abierto, setAbierto] = useState(false);
  const [usuario, setUsuario] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [errorAlta, setErrorAlta] = useState("");

  const cargar = useCallback(async () => {
    setCargando(true);
    setError("");
    try {
      const r = await fetch(`/api/marketing/competencia?dias=${dias}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo cargar");
      setDatos(j);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  }, [dias]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  async function agregar() {
    setGuardando(true);
    setErrorAlta("");
    try {
      const r = await fetch("/api/marketing/competencia", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: usuario }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "No se pudo agregar");
      setAbierto(false);
      setUsuario("");
      cargar();
    } catch (e: any) {
      setErrorAlta(e.message);
    } finally {
      setGuardando(false);
    }
  }

  async function quitar(c: Cuenta) {
    if (!confirm(`¿Dejar de seguir a @${c.usuario}?`)) return;
    const r = await fetch(`/api/marketing/competencia?id=${c.id}`, { method: "DELETE" });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      alert(j.error || "No se pudo quitar");
      return;
    }
    cargar();
  }

  const cuentas = datos?.cuentas ?? [];
  const propia = cuentas.find((c) => c.propia);

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-blue-950">
            <Radar className="h-6 w-6 text-sky-600" /> Competencia en redes
          </h1>
          <p className="text-sm text-slate-600">Tu cuenta frente a la de tus competidores en Instagram, con sus datos públicos.</p>
        </div>
        <div className="flex gap-2">
          <Select value={dias} onValueChange={setDias}>
            <SelectTrigger className="w-44" aria-label="Período">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="30">Últimos 30 días</SelectItem>
              <SelectItem value="90">Últimos 90 días</SelectItem>
            </SelectContent>
          </Select>
          {!soloLee && (
            <Button onClick={() => setAbierto(true)} className="bg-blue-900 hover:bg-blue-800">
              <Plus className="mr-1 h-4 w-4" /> Agregar competidor
            </Button>
          )}
        </div>
      </div>

      {error && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {cargando && !datos ? (
        <div className="flex items-center gap-2 text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin" /> Leyendo Instagram…
        </div>
      ) : (
        <>
          {propia && (
            <div className="rounded-xl bg-gradient-to-r from-blue-950 via-blue-800 to-sky-600 p-5 text-white">
              <h2 className="text-lg font-semibold">Dónde estás frente a {Math.max(cuentas.length - 1, 0)} competidores</h2>
              <p className="text-sm text-sky-100">
                Puesto de @{propia.usuario} en cada medida, últimos {datos?.dias} días.
              </p>
              <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
                {MEDIDAS.map((m) => {
                  const p = propia.puestos[m.k];
                  return (
                    <div key={m.k} className="rounded-lg bg-white/10 p-3">
                      <span className="text-xs uppercase tracking-wide text-sky-100">{m.n}</span>
                      <b className="block text-2xl tabular-nums">
                        {p ? `${p.puesto}.º` : "—"} {p && <small className="text-sm font-normal text-sky-100">de {p.de}</small>}
                      </b>
                      <em className="text-xs not-italic text-sky-100">{m.d(propia, datos!.dias)}</em>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {cuentas.map((c) => (
              <Card key={c.id} className={c.propia ? "border-blue-600 ring-1 ring-blue-600" : ""}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-center gap-3">
                    <Avatar c={c} />
                    <div className="min-w-0 flex-1">
                      <a href={`https://www.instagram.com/${c.usuario}/`} target="_blank" rel="noopener noreferrer" className="block truncate font-semibold text-blue-950 hover:underline">
                        @{c.usuario}
                      </a>
                      <span className="block truncate text-xs text-slate-500">{c.nombre}</span>
                    </div>
                    {c.propia ? (
                      <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium text-blue-900">Tú</span>
                    ) : (
                      !soloLee && (
                        <Button variant="ghost" size="icon" aria-label={`Quitar @${c.usuario}`} onClick={() => quitar(c)}>
                          <Trash2 className="h-4 w-4 text-slate-500" />
                        </Button>
                      )
                    )}
                  </div>

                  {c.error && (
                    <p className="rounded-md bg-red-50 p-2 text-xs text-red-700">No se pudo leer hoy: {c.error}</p>
                  )}

                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                    <dt className="text-slate-500">Seguidores</dt>
                    <dd className="text-right font-medium tabular-nums">{fmt(c.metricas.seguidores)}</dd>
                    <dt className="text-slate-500">Ganados en {datos?.dias} días</dt>
                    <dd className="text-right font-medium tabular-nums text-blue-700">{conSigno(c.metricas.ganados)}</dd>
                    <dt className="text-slate-500">Publicaciones por semana</dt>
                    <dd className="text-right font-medium tabular-nums">{c.ultimaFoto ? fmt(c.metricas.porSemana, 1) : "—"}</dd>
                    <dt className="text-slate-500">Interacción promedio</dt>
                    <dd className="text-right font-medium tabular-nums">{fmt(c.metricas.interaccion)}</dd>
                  </dl>

                  <div>
                    <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Top publicaciones</h3>
                    {c.metricas.top.length === 0 ? (
                      <p className="text-xs text-slate-500">Sin publicaciones en el período.</p>
                    ) : (
                      <ul className="space-y-1">
                        {c.metricas.top.slice(0, 3).map((p) => (
                          <li key={p.id} className="flex items-center gap-2 text-xs">
                            <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-900">{p.media_type === "VIDEO" ? "Video" : p.media_type === "CAROUSEL_ALBUM" ? "Carrusel" : "Imagen"}</span>
                            <span className="min-w-0 flex-1 truncate text-slate-700">{p.caption || "Sin texto"}</span>
                            <span className="tabular-nums text-slate-600" title="me gusta + comentarios">
                              {p.like_count == null ? `— · ${fmt(p.comments_count)}` : fmt(p.like_count + p.comments_count)}
                            </span>
                            {p.permalink && (
                              <a href={p.permalink} target="_blank" rel="noopener noreferrer" aria-label="Ver en Instagram" className="text-sky-700 hover:text-blue-900">
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <p className="text-xs text-slate-500">
            Instagram no da el alcance ni las vistas de cuentas ajenas, y solo deja leer cuentas de empresa o creador. «—» en los me gusta = la cuenta los oculta. Se toma una foto por cuenta cada día.
          </p>
        </>
      )}

      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Agregar competidor</DialogTitle>
            <DialogDescription>Escribe el @usuario de Instagram o pega el enlace de la cuenta.</DialogDescription>
          </DialogHeader>
          <Input value={usuario} onChange={(e) => setUsuario(e.target.value)} placeholder="@cuenta" onKeyDown={(e) => e.key === "Enter" && usuario.trim() && agregar()} />
          {errorAlta && <p className="text-sm text-red-700">{errorAlta}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAbierto(false)}>
              Cancelar
            </Button>
            <Button onClick={agregar} disabled={guardando || !usuario.trim()} className="bg-blue-900 hover:bg-blue-800">
              {guardando && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Agregar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

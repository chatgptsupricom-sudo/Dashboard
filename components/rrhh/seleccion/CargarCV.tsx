"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CV_EN_PARALELO, MAX_CV_BYTES, notasDeCV, yaEsta, type LecturaCV } from "@/lib/seleccion/cvTipos";
import { FUENTES, SEDES_SELECCION, type Candidato, type Requisicion } from "@/lib/seleccion/tipos";
import { AlertTriangle, CheckCircle2, FileUp, Loader2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { inputCls } from "./comunes";

type Fila = {
  clave: string;
  archivo: File;
  estado: "esperando" | "leyendo" | "listo" | "error" | "agregado";
  error?: string;
  cv_id?: number;
  lectura?: LecturaCV;
  nombre: string;
  telefono: string;
  correo: string;
  incluir: boolean;
  /** Tiene aviso de repetido y RRHH lo marcó igual. */
  forzar?: boolean;
};

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Lee un PDF en el servidor; reintenta si la IA está ocupada (429). */
async function leer(archivo: File): Promise<{ cv_id: number; lectura: LecturaCV }> {
  for (let intento = 0; ; intento++) {
    const form = new FormData();
    form.append("archivo", archivo);
    const r = await fetch("/api/rrhh/seleccion/cv", { method: "POST", body: form });
    const j = await r.json().catch(() => ({}));
    if (r.status === 429 && intento < 3) {
      await esperar(4000 * (intento + 1));
      continue;
    }
    if (!r.ok) throw new Error(j?.error || "No se pudo leer");
    return j;
  }
}

/**
 * Paso 1 (Filtrado inicial): RRHH sube los CV en PDF que bajó del portal, la
 * IA lee nombre, teléfono y correo, se revisa y se agregan como candidatos de
 * la requisición, cada uno con su CV.
 */
export function CargarCV({
  abierto,
  requisiciones,
  candidatos,
  requisicionInicial,
  onCerrar,
  onGuardado,
}: {
  abierto: boolean;
  requisiciones: Requisicion[];
  candidatos: Candidato[];
  requisicionInicial: number | null;
  onCerrar: () => void;
  onGuardado: () => void;
}) {
  const [reqId, setReqId] = useState<number | "">("");
  const [fuente, setFuente] = useState("Computrabajo");
  const [filas, setFilas] = useState<Fila[]>([]);
  const [agregando, setAgregando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [encima, setEncima] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const activas = requisiciones.filter((r) => r.estado !== "cancelada");

  useEffect(() => {
    if (!abierto) return;
    setReqId(requisicionInicial ?? activas[0]?.id ?? "");
    setFuente("Computrabajo");
    setFilas([]);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto]);

  const cambiarFila = (clave: string, cambios: Partial<Fila>) =>
    setFilas((fs) => fs.map((f) => (f.clave === clave ? { ...f, ...cambios } : f)));

  /** Lee los nuevos de a CV_EN_PARALELO. */
  const agregarArchivos = async (lista: FileList | File[]) => {
    const nuevos: Fila[] = [];
    const rechazados: string[] = [];
    for (const a of Array.from(lista)) {
      if (a.type !== "application/pdf" && !/\.pdf$/i.test(a.name)) rechazados.push(`${a.name}: no es PDF`);
      else if (a.size > MAX_CV_BYTES) rechazados.push(`${a.name}: pesa más de 10 MB`);
      else
        nuevos.push({
          clave: `${a.name}-${a.size}-${a.lastModified}-${Math.random()}`,
          archivo: a,
          estado: "esperando",
          nombre: "",
          telefono: "",
          correo: "",
          incluir: true,
        });
    }
    setError(rechazados.length ? rechazados.join(" · ") : null);
    if (!nuevos.length) return;
    setFilas((fs) => [...fs, ...nuevos]);
    const cola = [...nuevos];
    const trabajador = async () => {
      for (let f = cola.shift(); f; f = cola.shift()) {
        cambiarFila(f.clave, { estado: "leyendo" });
        try {
          const r = await leer(f.archivo);
          cambiarFila(f.clave, {
            estado: "listo",
            cv_id: r.cv_id,
            lectura: r.lectura,
            nombre: r.lectura.nombre,
            telefono: r.lectura.telefono,
            correo: r.lectura.correo,
            incluir: r.lectura.es_cv,
          });
        } catch (e: any) {
          cambiarFila(f.clave, { estado: "error", error: e.message, incluir: false });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CV_EN_PARALELO, nuevos.length) }, trabajador));
  };

  // Aviso por fila: ya está en esta requisición, o se repite en la misma carga.
  const avisos = useMemo(() => {
    const deReq = candidatos.filter((c) => c.requisicion_id === reqId);
    const m = new Map<string, string>();
    filas.forEach((f, i) => {
      if (f.estado !== "listo") return;
      const previo = yaEsta(f, deReq);
      if (previo) return m.set(f.clave, `Ya está en esta requisición como ${previo.nombre}`);
      const antes = filas.slice(0, i).filter((x) => x.estado === "listo" && x.incluir);
      const repetido = yaEsta(f, antes);
      if (repetido) m.set(f.clave, `Se repite con ${repetido.nombre || "otro CV"} de esta carga`);
    });
    return m;
  }, [filas, candidatos, reqId]);

  const leyendo = filas.some((f) => f.estado === "esperando" || f.estado === "leyendo");
  // Un repetido no se agrega salvo que lo marquen a propósito.
  const marcada = (f: Fila) => f.incluir && (!avisos.has(f.clave) || !!f.forzar);
  const paraAgregar = filas.filter((f) => f.estado === "listo" && marcada(f));
  const faltaNombre = paraAgregar.some((f) => !f.nombre.trim());

  const agregar = async () => {
    if (!reqId) return setError("Elige la requisición.");
    if (faltaNombre) return setError("Hay CV marcados sin nombre: escríbelo o desmárcalos.");
    setAgregando(true);
    setError(null);
    const fallas: string[] = [];
    for (const f of paraAgregar) {
      try {
        const r = await fetch("/api/rrhh/seleccion/candidatos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requisicion_id: reqId,
            nombre: f.nombre.trim(),
            telefono: f.telefono.trim(),
            correo: f.correo.trim(),
            fuente,
            notas: f.lectura ? notasDeCV(f.lectura) : "",
            estatus: "en_proceso",
            cv_id: f.cv_id,
          }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j?.error || "No se pudo agregar");
        cambiarFila(f.clave, { estado: "agregado", incluir: false });
      } catch (e: any) {
        fallas.push(`${f.nombre}: ${e.message}`);
      }
    }
    setAgregando(false);
    if (fallas.length) setError(fallas.join(" · "));
    else onGuardado();
  };

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && !agregando && onCerrar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Cargar CV en PDF</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-slate-500">
          Paso 1, filtrado inicial: sube los CV que bajaste del portal. La IA lee nombre, teléfono y correo; revísalos y se agregan como
          candidatos de la requisición, cada uno con su CV.
        </p>

        <div className="grid gap-3 sm:grid-cols-[1fr_220px]">
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-600">Requisición</span>
            <select className={inputCls} value={reqId} onChange={(e) => setReqId(Number(e.target.value) || "")}>
              {activas.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.codigo} · {r.cargo} {r.unidad_solicitante ? `(${r.unidad_solicitante})` : ""} · {SEDES_SELECCION[r.sede]}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-600">Fuente de reclutamiento</span>
            <input className={inputCls} list="cv-fuentes" value={fuente} onChange={(e) => setFuente(e.target.value)} />
            <datalist id="cv-fuentes">
              {FUENTES.map((x) => (
                <option key={x} value={x} />
              ))}
            </datalist>
          </label>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setEncima(true);
          }}
          onDragLeave={() => setEncima(false)}
          onDrop={(e) => {
            e.preventDefault();
            setEncima(false);
            agregarArchivos(e.dataTransfer.files);
          }}
          onClick={() => input.current?.click()}
          className={`flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed p-6 text-center text-sm ${
            encima ? "border-blue-400 bg-blue-50" : "border-slate-300 bg-slate-50 hover:border-blue-300"
          }`}
        >
          <FileUp className="h-6 w-6 text-slate-400" />
          <span className="font-semibold text-slate-700">Arrastra los PDF aquí o haz clic para elegirlos</span>
          <span className="text-xs text-slate-500">Varios a la vez · hasta 10 MB cada uno</span>
          <input
            ref={input}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) agregarArchivos(e.target.files);
              e.target.value = "";
            }}
          />
        </div>

        {filas.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-2 py-2">Agregar</th>
                  <th className="px-2 py-2">Archivo</th>
                  <th className="px-2 py-2">Nombre</th>
                  <th className="px-2 py-2">Teléfono</th>
                  <th className="px-2 py-2">Correo</th>
                  <th className="px-2 py-2">Del CV</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => {
                  const aviso = avisos.get(f.clave);
                  const editable = f.estado === "listo";
                  return (
                    <tr key={f.clave} className="border-t border-slate-100 align-top">
                      <td className="px-2 py-2">
                        <input
                          type="checkbox"
                          checked={marcada(f)}
                          disabled={!editable}
                          onChange={(e) => cambiarFila(f.clave, { incluir: e.target.checked, forzar: e.target.checked })}
                          aria-label={`Agregar ${f.nombre || f.archivo.name}`}
                        />
                      </td>
                      <td className="max-w-[160px] px-2 py-2 text-xs text-slate-600">
                        <div className="truncate" title={f.archivo.name}>
                          {f.archivo.name}
                        </div>
                        {(f.estado === "esperando" || f.estado === "leyendo") && (
                          <span className="mt-1 inline-flex items-center gap-1 text-slate-400">
                            <Loader2 className="h-3 w-3 animate-spin" /> {f.estado === "leyendo" ? "Leyendo…" : "En cola"}
                          </span>
                        )}
                        {f.estado === "agregado" && (
                          <span className="mt-1 inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" /> Agregado
                          </span>
                        )}
                        {f.estado === "error" && <span className="mt-1 block text-red-600">{f.error}</span>}
                        {f.lectura && !f.lectura.es_cv && <span className="mt-1 block text-amber-700">No parece un CV</span>}
                        {aviso && (
                          <span className="mt-1 flex items-start gap-1 text-amber-700">
                            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {aviso}
                          </span>
                        )}
                      </td>
                      {(["nombre", "telefono", "correo"] as const).map((k) => (
                        <td key={k} className="px-2 py-2">
                          <input
                            className={`${inputCls} min-w-[140px] py-1 text-xs ${k === "nombre" && editable && marcada(f) && !f.nombre.trim() ? "border-red-300" : ""}`}
                            value={f[k]}
                            disabled={!editable}
                            onChange={(e) => cambiarFila(f.clave, { [k]: e.target.value } as Partial<Fila>)}
                          />
                        </td>
                      ))}
                      <td className="max-w-[240px] px-2 py-2 text-xs text-slate-500">
                        {f.lectura ? notasDeCV(f.lectura) || "—" : ""}
                      </td>
                      <td className="px-2 py-2">
                        {f.estado !== "agregado" && (
                          <button
                            type="button"
                            onClick={() => setFilas((fs) => fs.filter((x) => x.clave !== f.clave))}
                            className="text-slate-400 hover:text-red-600"
                            aria-label="Quitar"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onCerrar} disabled={agregando}>
            Cerrar
          </Button>
          <Button onClick={agregar} disabled={agregando || leyendo || !paraAgregar.length || !reqId}>
            {agregando && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {leyendo ? "Leyendo los CV…" : `Agregar ${paraAgregar.length} candidato${paraAgregar.length === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

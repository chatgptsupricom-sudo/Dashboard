"use client";

import { BotonExcel } from "@/components/administracion/comunes";
import { RecorridoGuiado, useRecorrido, type PasoRecorrido } from "@/components/ui/recorrido-guiado";
import {
  CAMPOS_CANDIDATO,
  PASO_POR_CLAVE,
  REGISTROS,
  SEDES_SELECCION,
  esNoElegible,
  estadoRequisicion,
  hoyCaracas,
  indicadores,
  opcion,
  situacion,
  slaCandidato,
  type Candidato,
  type Registro,
  type Requisicion,
} from "@/lib/seleccion/tipos";
import { diasEntre } from "@/lib/seleccion/tipos";
import type { OrigenSolicitud } from "@/lib/solicitudes-personal/tipos";
import { CircleHelp, ClipboardList, FileUp, Loader2, UserPlus, X } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CargarCV } from "./CargarCV";
import { FormCandidato, FormRequisicion, MotivoNoElegible } from "./Formularios";
import { Indicadores } from "./Indicadores";
import { Matriz, type Grupo } from "./Matriz";
import { TONO } from "./comunes";

type Vista = "matriz" | "indicadores";
type FiltroEstado = "todas" | "activas" | "cubierta" | "cancelada";

const selCls = "rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700";

// Recorrido guiado: sale cada vez que se entra, hasta "No volver a mostrar".
function pasosSeleccion(setVista: (v: Vista) => void): PasoRecorrido[] {
  const matriz = () => setVista("matriz");
  return [
    {
      titulo: "Selección de personal",
      texto:
        "La matriz donde RRHH sigue cada búsqueda, de la requisición al ingreso: una fila por candidato, fase por fase, como en el flujograma de captación y selección.",
      antes: matriz,
    },
    {
      selector: '[data-tour="sel-acciones"]',
      titulo: "De dónde salen las requisiciones",
      texto:
        "No se crean aquí: nacen solas cuando el SuperAdmin aprueba una Solicitud de personal (botón azul). «Cargar CV» sube los PDF que bajaste del portal: la IA lee nombre, teléfono y correo, los revisas y quedan como candidatos con su CV. «Candidato» agrega a uno a mano y Excel baja lo que estás viendo.",
      antes: matriz,
    },
    {
      selector: '[data-tour="sel-filtros"]',
      antes: matriz,
      titulo: "Filtrar",
      texto:
        "Por sede, estado de la requisición y año; el buscador mira requisición, cargo y nombre del candidato. Abajo, los registros: Elegibles, No elegibles, Contratables, Contratados y Banco de elegibles, con cuántos hay en cada uno.",
    },
    {
      selector: '[data-tour="sel-requisicion"]',
      antes: matriz,
      titulo: "La requisición",
      texto:
        "Código, estado, vacantes cubiertas y días contra la meta (el punto se pone rojo al pasarla). Abajo del cargo: la solicitud de donde viene (SP-n), su urgencia y quién la pidió. Clic en el código para cambiar meta, vacantes o estado: pausarla o cancelarla pide el motivo y le avisa al gerente.",
    },
    {
      selector: '[data-tour="sel-agregar"]',
      antes: matriz,
      titulo: "Agregar candidatos",
      texto: "Cada requisición tiene su botón para agregar candidatos: nombre, contacto y por qué fuente llegó.",
    },
    {
      selector: '[data-tour="sel-matriz"]',
      antes: matriz,
      titulo: "Los cinco pasos",
      texto:
        "1. Filtrado inicial (al bajar la data), 2. Preselección de conducta (prueba psicotécnica), 3. Sondeo (llamada de RRHH), 4. Entrevista formal de RRHH y 5. Entrevista técnica de área. En cada paso: Elegible sigue al próximo; No elegible pide el motivo y lo pasa al registro de No elegibles. Se guarda solo y queda en el historial. Desde que pasa el paso 4 el gerente lo ve y anota la entrevista técnica.",
    },
    {
      selector: '[data-tour="sel-matriz"]',
      antes: matriz,
      titulo: "Cerrar",
      texto:
        "Quien pasa los cinco pasos queda Contratable: ahí se anotan referencias, terna, oferta y exámenes médicos. Contratado pide la fecha de ingreso. Cuando los contratados llegan a las vacantes la requisición queda «Cubierta» sola y al gerente le llega el aviso. Los que sirven para otra vacante: banco de elegibles.",
    },
    {
      selector: '[data-tour="sel-vistas"]',
      titulo: "Indicadores de tiempo",
      texto:
        "Tiempo promedio de cobertura, % dentro de la meta, el embudo por paso, en qué paso quedan fuera los No elegibles, qué fuente trae mejores candidatos y cuánto esperan las solicitudes por la aprobación.",
      antes: () => setVista("indicadores"),
    },
    {
      titulo: "Listo",
      texto: "Este recorrido sale cada vez que entras, hasta que marques «No volver a mostrar». También lo abres con «¿Cómo funciona?».",
      antes: matriz,
    },
  ];
}

export default function PantallaSeleccion() {
  const { locale } = useParams<{ locale: string }>();
  const [requisiciones, setRequisiciones] = useState<Requisicion[]>([]);
  const [origenes, setOrigenes] = useState<Record<number, OrigenSolicitud>>({});
  const [candidatos, setCandidatos] = useState<Candidato[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [vista, setVista] = useState<Vista>("matriz");
  const recorrido = useRecorrido("tour-seleccion-v3", !cargando, { cadaVez: true });
  const pasosTour = useMemo(() => pasosSeleccion(setVista), []);
  const [sede, setSede] = useState("todas");
  const [estado, setEstado] = useState<FiltroEstado>("activas");
  const [anio, setAnio] = useState("todos");
  const [registro, setRegistro] = useState<Registro | "todos">("todos");
  const [porMotivo, setPorMotivo] = useState<{ c: Candidato; cambios: Partial<Candidato>; paso: string } | null>(null);
  const [busqueda, setBusqueda] = useState("");

  const [formReq, setFormReq] = useState<{ abierto: boolean; req: Requisicion | null }>({ abierto: false, req: null });
  const [cargarCV, setCargarCV] = useState(false);
  const [formCand, setFormCand] = useState<{ abierto: boolean; cand: Candidato | null; reqId: number | null }>({
    abierto: false,
    cand: null,
    reqId: null,
  });

  const cargar = useCallback(async () => {
    try {
      const r = await fetch("/api/rrhh/seleccion");
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error || "No se pudo cargar la matriz");
      setRequisiciones(j.requisiciones || []);
      setCandidatos(j.candidatos || []);
      setOrigenes(j.solicitudes || {});
    } catch (e: any) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  /** Cambio en línea desde la matriz: se pinta ya y se deshace si el servidor lo rechaza. */
  const cambiar = async (c: Candidato, cambios: Partial<Candidato>) => {
    // Marcar un paso como No elegible pide el motivo antes de guardar.
    const paso = Object.keys(cambios).find((k) => esNoElegible(k, (cambios as any)[k]));
    if (paso && !("motivo_no_elegible" in cambios)) {
      const p = PASO_POR_CLAVE.get(paso)!;
      setPorMotivo({ c, cambios, paso: `el paso ${p.numero}: ${p.etiqueta}` });
      return;
    }
    setCandidatos((cs) => cs.map((x) => (x.id === c.id ? { ...x, ...cambios } : x)));
    try {
      const r = await fetch(`/api/rrhh/seleccion/candidatos/${c.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cambios),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error || "No se pudo guardar");
      setCandidatos((cs) => cs.map((x) => (x.id === c.id ? j.candidato : x)));
    } catch (e: any) {
      setCandidatos((cs) => cs.map((x) => (x.id === c.id ? c : x)));
      setError(`${c.nombre}: ${e.message}`);
    }
  };

  const hoy = hoyCaracas();
  const anios = useMemo(
    () => [...new Set(requisiciones.map((r) => r.fecha_recepcion.slice(0, 4)))].sort().reverse(),
    [requisiciones],
  );

  // Requisiciones del filtro (sede, año, estado): sobre estas salen los indicadores.
  const reqsFiltradas = useMemo(
    () =>
      requisiciones.filter((r) => {
        if (sede !== "todas" && String(r.sede) !== sede) return false;
        if (anio !== "todos" && !r.fecha_recepcion.startsWith(anio)) return false;
        if (estado === "todas") return true;
        const e = estadoRequisicion(r, candidatos, hoy).estado;
        return estado === "activas" ? e === "abierta" || e === "pausada" : e === estado;
      }),
    [requisiciones, candidatos, sede, anio, estado, hoy],
  );

  const grupos: Grupo[] = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return reqsFiltradas.flatMap((r) => {
      let cs = candidatos.filter((c) => c.requisicion_id === r.id);
      if (registro !== "todos") cs = cs.filter((c) => situacion(c).registro === registro);
      if (q) {
        const reqCoincide = [r.codigo, r.cargo, r.unidad_solicitante].some((t) => t.toLowerCase().includes(q));
        if (!reqCoincide) cs = cs.filter((c) => [c.nombre, c.correo, c.telefono].some((t) => t.toLowerCase().includes(q)));
        if (!reqCoincide && !cs.length) return [];
      }
      if (registro !== "todos" && !cs.length) return [];
      return [{ requisicion: r, estado: estadoRequisicion(r, candidatos, hoy), candidatos: cs }];
    });
  }, [reqsFiltradas, candidatos, busqueda, registro, hoy]);

  const datosIndicadores = useMemo(() => indicadores(reqsFiltradas, candidatos, hoy), [reqsFiltradas, candidatos, hoy]);

  // Días que esperaron las solicitudes por la aprobación del SuperAdmin (antes de llegar a RRHH).
  const espera = useMemo(() => {
    const dias = reqsFiltradas
      .map((r) => origenes[r.id])
      .filter(Boolean)
      .map((o) => diasEntre(o.created_at?.slice(0, 10) ?? null, o.decidido_at?.slice(0, 10) ?? null))
      .filter((d): d is number => d != null);
    return { promedio: dias.length ? Math.round((dias.reduce((a, b) => a + b, 0) / dias.length) * 10) / 10 : null, n: dias.length };
  }, [reqsFiltradas, origenes]);

  const hojasExcel = () => {
    const filas = grupos.flatMap(({ requisicion: r, estado: e, candidatos: cs }) => {
      const vacante = {
        "ID requisición": r.codigo,
        "Fecha de recepción": r.fecha_recepcion,
        "Unidad solicitante": r.unidad_solicitante,
        "Cargo vacante": r.cargo,
        Sede: SEDES_SELECCION[r.sede],
        "Estado requisición": e.etiqueta,
      };
      if (!cs.length) return [vacante];
      return cs.map((c) => {
        const fila: Record<string, any> = { ...vacante };
        for (const campo of CAMPOS_CANDIDATO) {
          const v = c[campo.clave];
          fila[campo.etiqueta] = campo.opciones ? (opcion(campo, v as string)?.etiqueta ?? "") : (v ?? "");
        }
        const s = situacion(c);
        fila["Días totales (SLA)"] = slaCandidato(c, r) ?? "";
        fila["Registro"] = REGISTROS.find((x) => x.valor === s.registro)?.etiqueta ?? "";
        fila["Situación"] = s.texto;
        fila["Quedó fuera en"] = s.donde ?? "";
        return fila;
      });
    });
    const reqs = reqsFiltradas.map((r) => {
      const e = estadoRequisicion(r, candidatos, hoy);
      return {
        "ID requisición": r.codigo,
        "Fecha de recepción": r.fecha_recepcion,
        "Unidad solicitante": r.unidad_solicitante,
        "Cargo vacante": r.cargo,
        Sede: SEDES_SELECCION[r.sede],
        Vacantes: r.vacantes,
        Contratados: e.contratados,
        Estado: e.etiqueta,
        Días: e.dias ?? "",
        "Meta (días)": r.meta_dias,
        "En meta": e.dias == null ? "" : e.dias <= r.meta_dias ? "Sí" : "No",
      };
    });
    const fuentes = datosIndicadores.porFuente.map((f) => ({
      Fuente: f.fuente,
      Candidatos: f.candidatos,
      "En terna": f.terna,
      Contratados: f.contratados,
      "Efectividad %": f.efectividad,
    }));
    return [
      { nombre: "Matriz", filas },
      { nombre: "Requisiciones", filas: reqs },
      { nombre: "Por fuente", filas: fuentes },
      { nombre: "Embudo", filas: datosIndicadores.embudo.map((e) => ({ Paso: e.etiqueta, Candidatos: e.cantidad })) },
      {
        nombre: "No elegibles por paso",
        filas: datosIndicadores.noElegiblesPorPaso.map((n) => ({ "Quedó fuera en": n.donde, Candidatos: n.cantidad })),
      },
    ];
  };

  const unidades = useMemo(() => [...new Set(requisiciones.map((r) => r.unidad_solicitante).filter(Boolean))], [requisiciones]);
  const sedeInicial = sede !== "todas" ? Number(sede) : 9;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-600">
            <ClipboardList className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="flex flex-wrap items-center gap-2 text-2xl font-black text-slate-900">
              Selección de personal
              <button
                type="button"
                onClick={recorrido.abrir}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-blue-50 hover:text-blue-700"
              >
                <CircleHelp className="h-4 w-4" /> ¿Cómo funciona?
              </button>
            </h1>
            <p className="text-sm text-slate-500">Matriz de rastreo y seguimiento: de la requisición al ingreso</p>
          </div>
        </div>
        <div data-tour="sel-acciones" className="flex flex-wrap gap-2">
          <BotonExcel archivo={`seleccion-personal-${hoy}`} hojas={hojasExcel} />
          <button
            onClick={() => setCargarCV(true)}
            disabled={!requisiciones.length}
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-blue-300 disabled:opacity-50"
          >
            <FileUp className="h-4 w-4" /> Cargar CV
          </button>
          <button
            onClick={() => setFormCand({ abierto: true, cand: null, reqId: null })}
            disabled={!requisiciones.length}
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-blue-300 disabled:opacity-50"
          >
            <UserPlus className="h-4 w-4" /> Candidato
          </button>
          <Link
            href={`/${locale}/solicitudes-personal`}
            className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            Solicitudes de personal
          </Link>
        </div>
      </div>

      <div data-tour="sel-filtros" className="flex flex-wrap items-center gap-2">
        <div data-tour="sel-vistas" className="flex rounded-xl border border-slate-200 bg-white p-1">
          {(
            [
              ["matriz", "Matriz"],
              ["indicadores", "Indicadores de tiempo"],
            ] as const
          ).map(([v, t]) => (
            <button
              key={v}
              onClick={() => setVista(v)}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${vista === v ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}
            >
              {t}
            </button>
          ))}
        </div>
        <select className={selCls} value={sede} onChange={(e) => setSede(e.target.value)} aria-label="Sede">
          <option value="todas">Todas las sedes</option>
          {Object.entries(SEDES_SELECCION).map(([id, n]) => (
            <option key={id} value={id}>
              {n}
            </option>
          ))}
        </select>
        <select className={selCls} value={estado} onChange={(e) => setEstado(e.target.value as FiltroEstado)} aria-label="Estado">
          <option value="activas">Abiertas y en pausa</option>
          <option value="cubierta">Cubiertas</option>
          <option value="cancelada">Canceladas</option>
          <option value="todas">Todas las requisiciones</option>
        </select>
        <select className={selCls} value={anio} onChange={(e) => setAnio(e.target.value)} aria-label="Año">
          <option value="todos">Todos los años</option>
          {anios.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        {vista === "matriz" && (
          <>
            <input
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar requisición, cargo o candidato…"
              className={`${selCls} w-full sm:w-72`}
            />
          </>
        )}
      </div>

      {vista === "matriz" && !cargando && requisiciones.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" aria-label="Registros de candidatos">
          <button
            onClick={() => setRegistro("todos")}
            className={`rounded-full border px-3 py-1 text-xs font-semibold ${
              registro === "todos" ? "border-slate-800 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
            }`}
          >
            Todos · {datosIndicadores.candidatos}
          </button>
          {REGISTROS.map((r) => (
            <button
              key={r.valor}
              title={r.ayuda}
              onClick={() => setRegistro(r.valor)}
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                registro === r.valor ? `${TONO[r.tono]} ring-2 ring-offset-1 ring-slate-300` : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
              }`}
            >
              {r.etiqueta} · {datosIndicadores.porRegistro[r.valor]}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="flex items-start justify-between gap-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">
          <span>{error}</span>
          <button onClick={() => setError(null)} aria-label="Cerrar">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {cargando ? (
        <Loader2 className="mx-auto h-6 w-6 animate-spin text-slate-400" />
      ) : !requisiciones.length ? (
        <div className="mx-auto max-w-lg rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <ClipboardList className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 text-lg font-bold text-slate-800">Todavía no hay requisiciones</h2>
          <p className="mt-1 text-sm text-slate-500">
            Cada requisición nace sola cuando el SuperAdmin aprueba una solicitud de personal. Luego agrega a los
            candidatos para seguirlos fase por fase.
          </p>
          <Link
            href={`/${locale}/solicitudes-personal`}
            className="mx-auto mt-5 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            Ver solicitudes de personal
          </Link>
        </div>
      ) : vista === "matriz" ? (
        <Matriz
          grupos={grupos}
          origenes={origenes}
          puedeEditar
          onCambiar={cambiar}
          onEditarCandidato={(c) => setFormCand({ abierto: true, cand: c, reqId: c.requisicion_id })}
          onNuevoCandidato={(id) => setFormCand({ abierto: true, cand: null, reqId: id })}
          onEditarRequisicion={(r) => setFormReq({ abierto: true, req: r })}
        />
      ) : (
        <Indicadores datos={datosIndicadores} espera={espera} />
      )}

      <RecorridoGuiado
        pasos={pasosTour}
        abierto={recorrido.abierto}
        onCerrar={(nuncaMas) => {
          recorrido.cerrar(nuncaMas);
          setVista("matriz");
        }}
      />

      <FormRequisicion
        abierto={formReq.abierto}
        requisicion={formReq.req}
        unidades={unidades}
        sedeInicial={sedeInicial}
        onCerrar={() => setFormReq({ abierto: false, req: null })}
        onGuardado={() => {
          setFormReq({ abierto: false, req: null });
          cargar();
        }}
      />
      <CargarCV
        abierto={cargarCV}
        requisiciones={requisiciones}
        candidatos={candidatos}
        requisicionInicial={grupos.length === 1 ? grupos[0].requisicion.id : null}
        onCerrar={() => setCargarCV(false)}
        onGuardado={() => {
          setCargarCV(false);
          cargar();
        }}
      />
      <MotivoNoElegible
        pendiente={porMotivo ? { nombre: porMotivo.c.nombre, paso: porMotivo.paso, motivo: porMotivo.c.motivo_no_elegible } : null}
        onCancelar={() => setPorMotivo(null)}
        onConfirmar={(motivo) => {
          const p = porMotivo!;
          setPorMotivo(null);
          cambiar(p.c, { ...p.cambios, motivo_no_elegible: motivo });
        }}
      />
      <FormCandidato
        abierto={formCand.abierto}
        candidato={formCand.cand}
        requisiciones={requisiciones}
        requisicionInicial={formCand.reqId}
        onCerrar={() => setFormCand({ abierto: false, cand: null, reqId: null })}
        onGuardado={() => {
          setFormCand({ abierto: false, cand: null, reqId: null });
          cargar();
        }}
      />
    </div>
  );
}

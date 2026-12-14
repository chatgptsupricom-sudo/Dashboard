import { db } from "@/lib/db";
import {
  ESTADOS_PRODUCTO,
  MINUTOS_SIN_SENAL,
  progresoTareas,
  sinSenal,
  utcAIso,
  type EstadoProducto,
  type EstadoTarea,
  type ProgresoTareas,
  sedeDeJornada,
} from "@/lib/inventario-fisico/tipos";
import { fechaCol, filas, leerJornada, type Jornada } from "@/lib/inventario-fisico/datos";
import { corteEnCurso } from "@/lib/inventario-fisico/corte";
import { estadoRegistro, type EstadoRegistro } from "@/lib/inventario-fisico/registro";
import { resultadosJornada, sinOdooReal, type ResultadoProducto } from "@/lib/inventario-fisico/tareas";
import { movimientosDesde, type MovimientoOdoo } from "@/lib/inventario-fisico/odoo";

/**
 * Monitor en vivo de la jornada para quien dirige: cómo va cada grupo, quién
 * tiene qué tomado, reconteos, lo que hay que decidir y la actividad. La
 * cantidad de Odoo de un producto sale desde que su grupo lo terminó de contar
 * (`ESTADOS_SIN_ODOO`): mientras se cuenta no, para no influir.
 */

export type TomadaMonitor = { tarea_id: number; tipo: "conteo" | "reconteo"; producto: string; desde: string | null };

export type PersonaMonitor = {
  id: number;
  nombre: string;
  visto_at: string | null;
  sin_senal: boolean;
  tomadas: TomadaMonitor[];
  listas: number;
};

export type BloqueMonitor = { nombre: string; total: number; listas: number; tomadas: number; pendientes: number; ids_pendientes: number[] };

export type GrupoMonitor = {
  id: number;
  numero: number;
  almacenista: { id: number; nombre: string; sin_senal: boolean } | null;
  contadores: PersonaMonitor[];
  conteo: ProgresoTareas;
  reconteo: ProgresoTareas;
  /** Trabajo (peso) que le queda y el que tenía. */
  peso_total: number;
  peso_pendiente: number;
  bloques: BloqueMonitor[];
  reconteos_pendientes: number[];
};

export type ActividadMonitor = {
  uuid: string;
  at: string | null;
  persona: string | null;
  cargada_por: string | null;
  grupo: number | null;
  producto: string;
  tipo: "conteo" | "reconteo";
  cantidad: number;
  danado: boolean;
  anulada: boolean;
};

export type Alerta = { nivel: "aviso" | "info"; texto: string };

export type RepartoGuardado = Array<{ grupo_id: number; numero: number; peso: number; productos: number; bloques: string[] }>;

export type Monitor = {
  jornada: Jornada & { corte_en_curso: boolean };
  registro: EstadoRegistro;
  reparto: RepartoGuardado;
  grupos: GrupoMonitor[];
  totales: {
    conteo: ProgresoTareas;
    reconteo: ProgresoTareas;
    estados: Record<EstadoProducto, number>;
    productos: number;
    encontrados: number;
    entradas: number;
    danadas: number;
  };
  productos: Omit<ResultadoProducto, "odoo_real">[];
  actividad: ActividadMonitor[];
  alertas: Alerta[];
};

const etiqueta = (codigo: string | null, nombre: string | null, descripcion: string | null) =>
  codigo || nombre ? `${codigo ? `[${codigo}] ` : ""}${nombre ?? ""}`.trim() : descripcion || "Producto sin código";

export async function monitor(jornadaId: number): Promise<Monitor | null> {
  const j = await leerJornada(jornadaId);
  if (!j) return null;
  const ahora = new Date();
  const [registro, tareas, actividad, totalesEnt, repartoFila, productos] = await Promise.all([
    estadoRegistro(j),
    filas(
      db,
      `SELECT t.id, t.grupo_id, t.tipo, t.estado, t.bloque, t.peso, t.persona_id, t.lista_persona_id, t.product_id, t.descripcion,
              ${fechaCol("t.tomada_at", "tomada_at")}, c.codigo, c.nombre
         FROM inv_tareas t LEFT JOIN inv_catalogo c ON c.jornada_id = t.jornada_id AND c.product_id = t.product_id
        WHERE t.jornada_id = ? AND t.anulada_at IS NULL`,
      [jornadaId],
    ),
    filas(
      db,
      `SELECT e.uuid, ${fechaCol("e.recibido_at", "at")}, p.nombre AS persona, e.cargada_por, g.numero AS grupo, t.tipo,
              c.codigo, c.nombre, e.descripcion, e.cantidad, e.danado, e.anulada_at
         FROM inv_entradas e
         JOIN inv_tareas t ON t.id = e.tarea_id
         LEFT JOIN inv_grupos g ON g.id = e.grupo_id
         LEFT JOIN inv_personas p ON p.id = e.persona_id
         LEFT JOIN inv_catalogo c ON c.jornada_id = e.jornada_id AND c.product_id = e.product_id
        WHERE e.jornada_id = ?
        ORDER BY e.id DESC LIMIT 40`,
      [jornadaId],
    ),
    filas(
      db,
      `SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN danado = 1 THEN cantidad ELSE 0 END), 0) AS danadas
         FROM inv_entradas WHERE jornada_id = ? AND anulada_at IS NULL`,
      [jornadaId],
    ),
    filas(db, "SELECT reparto_json FROM inv_jornadas WHERE id = ?", [jornadaId]),
    resultadosJornada(jornadaId),
  ]);

  let reparto: RepartoGuardado = [];
  try {
    const r = JSON.parse(String(repartoFila[0]?.reparto_json || "[]"));
    if (Array.isArray(r)) reparto = r;
  } catch {
    reparto = [];
  }

  const personas = new Map(registro.personas.map((p) => [p.id, p]));
  const grupos: GrupoMonitor[] = registro.grupos.map((g) => {
    const deGrupo = tareas.filter((t) => Number(t.grupo_id) === g.id);
    const conteo = deGrupo.filter((t) => t.tipo === "conteo");
    const reconteo = deGrupo.filter((t) => t.tipo === "reconteo");
    const est = (l: any[]) => l.map((t) => ({ estado: String(t.estado) as EstadoTarea }));
    const bloques = new Map<string, BloqueMonitor>();
    for (const t of conteo) {
      const b = bloques.get(t.bloque) ?? { nombre: String(t.bloque), total: 0, listas: 0, tomadas: 0, pendientes: 0, ids_pendientes: [] };
      b.total++;
      if (t.estado === "lista") b.listas++;
      else if (t.estado === "tomada") b.tomadas++;
      else {
        b.pendientes++;
        b.ids_pendientes.push(Number(t.id));
      }
      bloques.set(b.nombre, b);
    }
    const alm = g.almacenista ? personas.get(g.almacenista.id) : undefined;
    return {
      id: g.id,
      numero: g.numero,
      almacenista: g.almacenista ? { ...g.almacenista, sin_senal: alm ? alm.sin_senal : true } : null,
      contadores: g.contadores.map((c) => {
        const p = personas.get(c.id);
        return {
          id: c.id,
          nombre: c.nombre,
          visto_at: p?.visto_at ?? null,
          sin_senal: p ? p.sin_senal : true,
          tomadas: deGrupo
            .filter((t) => t.estado === "tomada" && Number(t.persona_id) === c.id)
            .map((t) => ({
              tarea_id: Number(t.id),
              tipo: t.tipo === "reconteo" ? ("reconteo" as const) : ("conteo" as const),
              producto: etiqueta(t.codigo ?? null, t.nombre ?? null, t.descripcion ?? null),
              desde: utcAIso(t.tomada_at),
            })),
          listas: tareas.filter((t) => t.estado === "lista" && Number(t.lista_persona_id) === c.id).length,
        };
      }),
      conteo: progresoTareas(est(conteo)),
      reconteo: progresoTareas(est(reconteo)),
      peso_total: Math.round(deGrupo.reduce((s, t) => s + Number(t.peso || 0), 0)),
      peso_pendiente: Math.round(deGrupo.filter((t) => t.estado !== "lista").reduce((s, t) => s + Number(t.peso || 0), 0)),
      bloques: [...bloques.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
      reconteos_pendientes: reconteo.filter((t) => t.estado === "pendiente").map((t) => Number(t.id)),
    };
  });

  const estados = Object.fromEntries(ESTADOS_PRODUCTO.map((e) => [e, 0])) as Record<EstadoProducto, number>;
  for (const p of productos) estados[p.estado]++;
  const est = (tipo: string) => tareas.filter((t) => t.tipo === tipo).map((t) => ({ estado: String(t.estado) as EstadoTarea }));

  const alertas: Alerta[] = [];
  if (j.estado === "conteo") {
    for (const g of grupos) {
      const quedan = g.conteo.pendientes + g.reconteo.pendientes;
      if (!g.contadores.length && quedan) alertas.push({ nivel: "aviso", texto: `El Grupo ${g.numero} no tiene contadores y le quedan productos.` });
      if (!g.almacenista) alertas.push({ nivel: "info", texto: `El Grupo ${g.numero} no tiene almacenista.` });
      for (const c of g.contadores) {
        if (sinSenal(c.visto_at, new Date(), MINUTOS_SIN_SENAL * 60) && c.tomadas.length) {
          alertas.push({
            nivel: "aviso",
            texto: `${c.nombre} (Grupo ${g.numero}) no da señal hace más de ${MINUTOS_SIN_SENAL} min y tiene ${c.tomadas.length} producto${c.tomadas.length === 1 ? "" : "s"} tomado${c.tomadas.length === 1 ? "" : "s"}.`,
          });
        }
      }
    }
    if (registro.sin_grupo) {
      alertas.push({
        nivel: "aviso",
        texto: `${registro.sin_grupo} persona${registro.sin_grupo === 1 ? "" : "s"} llegó tarde y espera${registro.sin_grupo === 1 ? "" : "n"} que le${registro.sin_grupo === 1 ? "" : "s"} asignes grupo.`,
      });
    }
    if (registro.abierto) alertas.push({ nivel: "info", texto: "El registro está abierto: el QR deja entrar a gente nueva." });
  }
  if (estados.decidir) {
    alertas.push({
      nivel: "aviso",
      texto: `${estados.decidir} producto${estados.decidir === 1 ? "" : "s"} por decidir: conteo, reconteo y Odoo dan números distintos.`,
    });
  }
  if (estados.sin_codigo) {
    alertas.push({ nivel: "info", texto: `${estados.sin_codigo} producto${estados.sin_codigo === 1 ? "" : "s"} sin código: se revisa${estados.sin_codigo === 1 ? "" : "n"} al final.` });
  }

  return {
    jornada: { ...j, corte_en_curso: corteEnCurso(j.id) },
    registro,
    reparto,
    grupos,
    totales: {
      conteo: progresoTareas(est("conteo")),
      reconteo: progresoTareas(est("reconteo")),
      estados,
      productos: productos.length,
      encontrados: productos.filter((p) => p.encontrada).length,
      entradas: Number(totalesEnt[0]?.n || 0),
      danadas: Number(totalesEnt[0]?.danadas || 0),
    },
    productos: sinOdooReal(productos),
    actividad: actividad.map((a) => ({
      uuid: String(a.uuid),
      at: utcAIso(a.at),
      persona: a.persona ?? null,
      cargada_por: a.cargada_por ?? null,
      grupo: a.grupo === null || a.grupo === undefined ? null : Number(a.grupo),
      producto: etiqueta(a.codigo ?? null, a.nombre ?? null, a.descripcion ?? null),
      tipo: a.tipo === "reconteo" ? "reconteo" : "conteo",
      cantidad: Number(a.cantidad),
      danado: Number(a.danado) === 1,
      anulada: !!a.anulada_at,
    })),
    alertas,
  };
}

// ─── Movimientos en Odoo después del corte ───────────────────────────────

const cacheMovs = new Map<number, { at: number; datos: MovimientoOdoo[] }>();

/**
 * Lo que se movió en Odoo en el almacén de la sede después de la foto. Con
 * el almacén congelado no debería haber nada; si hay, quien lea el resultado tiene que
 * tomarlo en cuenta. Un minuto en memoria.
 */
export async function movimientosTrasCorte(j: Jornada, refrescar = false): Promise<MovimientoOdoo[]> {
  if (!j.corte_at) return [];
  const c = cacheMovs.get(j.id);
  if (!refrescar && c && Date.now() - c.at < 60_000) return c.datos;
  const desde = j.corte_at.replace("T", " ").replace(/Z$/, "").slice(0, 19);
  const datos = await movimientosDesde(sedeDeJornada(j), desde, 300, new Set(j.ubicaciones));
  cacheMovs.set(j.id, { at: Date.now(), datos });
  return datos;
}

/** Detalle de un producto para quien dirige: sus tareas y todas sus entradas. */
export async function detalleTarea(jornadaId: number, tareaId: number) {
  const t = (
    await filas(
      db,
      `SELECT t.id, t.tipo, t.estado, t.product_id, t.descripcion, t.bloque, t.encontrada, t.reaperturas, t.origen_tarea_id,
              ${fechaCol("t.tomada_at", "tomada_at")}, ${fechaCol("t.lista_at", "lista_at")}, g.numero AS grupo,
              p.nombre AS persona, c.codigo, c.nombre, c.marca, c.categoria, u.nota
         FROM inv_tareas t
         JOIN inv_grupos g ON g.id = t.grupo_id
         LEFT JOIN inv_personas p ON p.id = COALESCE(t.persona_id, t.lista_persona_id)
         LEFT JOIN inv_catalogo c ON c.jornada_id = t.jornada_id AND c.product_id = t.product_id
         LEFT JOIN inv_unidades u ON u.jornada_id = t.jornada_id AND u.product_id = t.product_id
        WHERE t.id = ? AND t.jornada_id = ?`,
      [tareaId, jornadaId],
    )
  )[0];
  if (!t) return null;
  return {
    id: Number(t.id),
    tipo: t.tipo === "reconteo" ? "reconteo" : "conteo",
    estado: String(t.estado),
    product_id: t.product_id === null ? null : Number(t.product_id),
    descripcion: t.descripcion ?? null,
    codigo: t.codigo ?? null,
    nombre: t.nombre ?? null,
    marca: t.marca ?? null,
    categoria: t.categoria ?? null,
    nota_unidad: t.nota ?? null,
    bloque: String(t.bloque),
    encontrada: Number(t.encontrada) === 1,
    reaperturas: Number(t.reaperturas || 0),
    grupo: Number(t.grupo),
    persona: t.persona ?? null,
    tomada_at: utcAIso(t.tomada_at),
    lista_at: utcAIso(t.lista_at),
  };
}


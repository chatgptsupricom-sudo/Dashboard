/**
 * Matriz de rastreo de selección de personal (RRHH, /recursos_humanos/seleccion).
 *
 * Diseño de la directora de RRHH (oct-2026), sobre el flujograma de
 * captación, reclutamiento y selección (`ejemploReclutamiento` de
 * lib/flujogramas/tipos.ts). Bloques: datos de la vacante (requisición),
 * datos del candidato, los cinco pasos de selección (dic-2026: filtrado
 * inicial, preselección de conducta, sondeo, entrevista formal de RRHH y
 * entrevista técnica de área; en cada uno Elegible / No elegible con motivo),
 * Contratables (referencias, terna, oferta, exámenes) y cierre. Una
 * requisición tiene varios candidatos; la matriz es una fila por candidato.
 *
 * Todo lo de aquí es puro (sin base): lo usan la API para validar y la
 * pantalla para pintar e indicadores.
 */

/** Rol que trabaja la matriz (el SuperAdmin entra siempre por requireRoles). */
export const ROLES_SELECCION = ["recursos humanos"];

export const SEDES_SELECCION: Record<number, string> = { 9: "Valencia", 10: "Caracas", 7: "Panamá" };

export const FUENTES = [
  "LinkedIn",
  "Computrabajo",
  "Bumeran",
  "Indeed",
  "Portal interno",
  "Referido",
  "Redes sociales",
  "Otro",
];

/**
 * Áreas / unidades solicitantes. Una sola lista para Solicitudes de personal y
 * la matriz: escrita a mano, "Ventas" y "ventas" partían el indicador por unidad.
 */
export const UNIDADES = [
  "Administración",
  "Almacén",
  "Compras",
  "Cuentas por Cobrar",
  "Gerencia General",
  "Marketing",
  "Operaciones",
  "Recursos Humanos",
  "RMA / Servicio Técnico",
  "Seguridad",
  "Tecnología",
  "Ventas",
];

/** Meta de tiempo de cobertura por defecto (días calendario). */
export const META_DIAS_DEFECTO = 30;

export type Tono = "verde" | "rojo" | "ambar" | "azul" | "gris";
export type Opcion = { valor: string; etiqueta: string; tono: Tono };

/*
 * Los cinco pasos (dic-2026, como los explicó RRHH): en cada uno el candidato
 * queda Elegible (sigue al próximo) o No elegible (con el motivo). Los valores
 * guardados de antes se quedan como estaban (cumple, apto, favorable…): solo
 * cambia lo que dice la pantalla, así no hay que migrar nada.
 */
const ELEGIBLE: Opcion[] = [
  { valor: "elegible", etiqueta: "Elegible", tono: "verde" },
  { valor: "no_elegible", etiqueta: "No elegible", tono: "rojo" },
];
const SONDEO: Opcion[] = [
  { valor: "cumple", etiqueta: "Elegible", tono: "verde" },
  { valor: "no_cumple", etiqueta: "No elegible", tono: "rojo" },
  { valor: "pendiente", etiqueta: "Pendiente", tono: "ambar" },
];
const APTO: Opcion[] = [
  { valor: "apto", etiqueta: "Elegible", tono: "verde" },
  { valor: "no_apto", etiqueta: "No elegible", tono: "rojo" },
];
const FAVORABLE: Opcion[] = [
  { valor: "favorable", etiqueta: "Elegible", tono: "verde" },
  { valor: "no_favorable", etiqueta: "No elegible", tono: "rojo" },
];
const REFERENCIAS: Opcion[] = [
  { valor: "verificado", etiqueta: "Verificado (OK)", tono: "verde" },
  { valor: "con_observaciones", etiqueta: "Con observaciones", tono: "ambar" },
];
const TERNA: Opcion[] = [
  { valor: "si", etiqueta: "Sí", tono: "verde" },
  { valor: "no", etiqueta: "No", tono: "gris" },
];
const OFERTA: Opcion[] = [
  { valor: "aceptada", etiqueta: "Aceptada", tono: "verde" },
  { valor: "negociacion", etiqueta: "En negociación", tono: "ambar" },
  { valor: "rechazada", etiqueta: "Rechazada", tono: "rojo" },
];
const EXAMENES: Opcion[] = [
  { valor: "apto", etiqueta: "Apto", tono: "verde" },
  { valor: "apto_restricciones", etiqueta: "Apto con restricciones", tono: "ambar" },
  { valor: "no_apto", etiqueta: "No apto", tono: "rojo" },
];
/** «descalificado» es el No elegible (el valor guardado de antes). */
export const ESTATUS_FINAL: Opcion[] = [
  { valor: "en_proceso", etiqueta: "En proceso", tono: "azul" },
  { valor: "contratado", etiqueta: "Contratado", tono: "verde" },
  { valor: "descalificado", etiqueta: "No elegible", tono: "rojo" },
  { valor: "banco_elegibles", etiqueta: "Banco de elegibles", tono: "ambar" },
];
/** "Cubierta" no se guarda: sale de los contratados (ver estadoRequisicion). */
export const ESTADOS_REQUISICION: Opcion[] = [
  { valor: "abierta", etiqueta: "Abierta", tono: "azul" },
  { valor: "pausada", etiqueta: "En pausa", tono: "ambar" },
  { valor: "cancelada", etiqueta: "Cancelada", tono: "gris" },
];

export type Bloque = "vacante" | "candidato" | "pasos" | "contratables" | "cierre";
export const BLOQUES: { clave: Bloque; titulo: string }[] = [
  { clave: "vacante", titulo: "1. Aspectos básicos de la vacante" },
  { clave: "candidato", titulo: "2. Aspectos básicos del candidato" },
  { clave: "pasos", titulo: "3. Pasos de selección (Elegible / No elegible)" },
  { clave: "contratables", titulo: "4. Contratables" },
  { clave: "cierre", titulo: "5. Cierre y control" },
];

export type Requisicion = {
  id: number;
  codigo: string;
  fecha_recepcion: string; // YYYY-MM-DD
  unidad_solicitante: string;
  cargo: string;
  sede: number;
  vacantes: number;
  meta_dias: number;
  estado: string;
  notas: string;
  created_by: string | null;
  created_at: string | null;
};

export type Candidato = {
  id: number;
  requisicion_id: number;
  nombre: string;
  telefono: string;
  correo: string;
  fuente: string;
  filtrado: string | null;
  sondeo: string | null;
  entrevista_rrhh_fecha: string | null;
  entrevista_rrhh: string | null;
  evaluacion: string | null;
  evaluacion_puntaje: string;
  entrevista_tecnica_fecha: string | null;
  entrevista_tecnica: string | null;
  entrevista_tecnica_concepto: string;
  motivo_no_elegible: string;
  referencias: string | null;
  referencias_nota: string;
  terna: string | null;
  oferta: string | null;
  examenes: string | null;
  estatus: string;
  fecha_ingreso: string | null;
  notas: string;
  updated_by: string | null;
  updated_at: string | null;
  /** Su CV en PDF (lib/seleccion/cv.ts), si se cargó; no es un campo editable. */
  cv_id: number | null;
};

export type TipoCampo = "texto" | "textoLargo" | "fecha" | "opcion" | "fuente";
export type CampoCandidato = {
  clave: keyof Candidato;
  etiqueta: string;
  bloque: Bloque;
  tipo: TipoCampo;
  opciones?: Opcion[];
  max?: number;
  /** Descripción de la columna en el diseño de RRHH (ayuda en el formulario). */
  ayuda?: string;
  /** Va en la matriz como columna (los textos largos solo en el detalle). */
  enMatriz?: boolean;
};

/** Campos editables del candidato, en el orden de la matriz. */
export const CAMPOS_CANDIDATO: CampoCandidato[] = [
  { clave: "nombre", etiqueta: "Nombre del candidato", bloque: "candidato", tipo: "texto", max: 160, enMatriz: true, ayuda: "Nombre y apellido. Ej.: José Rodríguez" },
  { clave: "telefono", etiqueta: "Teléfono", bloque: "candidato", tipo: "texto", max: 40, enMatriz: true, ayuda: "Ej.: 0414-1234567" },
  { clave: "correo", etiqueta: "Correo", bloque: "candidato", tipo: "texto", max: 160, enMatriz: true, ayuda: "Ej.: jose.rodriguez@gmail.com" },
  { clave: "fuente", etiqueta: "Fuente de reclutamiento", bloque: "candidato", tipo: "fuente", max: 60, enMatriz: true, ayuda: "Permite evaluar qué portal de empleo es más efectivo." },
  { clave: "filtrado", etiqueta: "Paso 1 · Filtrado inicial", bloque: "pasos", tipo: "opcion", opciones: ELEGIBLE, enMatriz: true, ayuda: "Revisión del CV cuando se baja la data del portal." },
  { clave: "evaluacion", etiqueta: "Paso 2 · Preselección de conducta", bloque: "pasos", tipo: "opcion", opciones: FAVORABLE, enMatriz: true, ayuda: "Resultado de la prueba psicotécnica." },
  { clave: "evaluacion_puntaje", etiqueta: "Puntuación / diagnóstico", bloque: "pasos", tipo: "texto", max: 120, enMatriz: true, ayuda: "Resultado de la prueba psicotécnica. Ej.: 82/100, perfil analítico" },
  { clave: "sondeo", etiqueta: "Paso 3 · Sondeo", bloque: "pasos", tipo: "opcion", opciones: SONDEO, enMatriz: true, ayuda: "Entrevista de RRHH por llamada: datos personales y laborales." },
  { clave: "entrevista_rrhh_fecha", etiqueta: "Entrevista formal RRHH (fecha)", bloque: "pasos", tipo: "fecha", enMatriz: true, ayuda: "El día de la entrevista presencial con RRHH." },
  { clave: "entrevista_rrhh", etiqueta: "Paso 4 · Entrevista formal RRHH", bloque: "pasos", tipo: "opcion", opciones: APTO, enMatriz: true, ayuda: "Como el sondeo, pero presencial y formal." },
  { clave: "entrevista_tecnica_fecha", etiqueta: "Entrevista técnica (fecha)", bloque: "pasos", tipo: "fecha", enMatriz: true, ayuda: "El día de la entrevista con el jefe del área (también la puede anotar él desde su solicitud)." },
  { clave: "entrevista_tecnica", etiqueta: "Paso 5 · Entrevista técnica de área", bloque: "pasos", tipo: "opcion", opciones: APTO, enMatriz: true, ayuda: "Preguntas técnicas o prueba técnica con la unidad solicitante." },
  { clave: "entrevista_tecnica_concepto", etiqueta: "Concepto del jefe inmediato", bloque: "pasos", tipo: "textoLargo", max: 2000, ayuda: "Lo que opina el jefe del área. Ej.: Conoce bien la zona, le falta experiencia en cobranza" },
  { clave: "motivo_no_elegible", etiqueta: "Motivo de no elegible", bloque: "pasos", tipo: "textoLargo", max: 2000, ayuda: "Obligatorio al marcar un paso como No elegible. Ej.: No tiene la experiencia en ventas que pide el cargo" },
  { clave: "referencias", etiqueta: "Chequeo de referencias", bloque: "contratables", tipo: "opcion", opciones: REFERENCIAS, enMatriz: true, ayuda: "Referencias laborales y otros datos." },
  { clave: "referencias_nota", etiqueta: "Observaciones de referencias", bloque: "contratables", tipo: "textoLargo", max: 2000, ayuda: "Qué dijeron. Ej.: Ex jefe en Farmatodo: puntual, salió por reducción de personal" },
  { clave: "terna", etiqueta: "Terna (top 3)", bloque: "contratables", tipo: "opcion", opciones: TERNA, enMatriz: true, ayuda: "Si entra al grupo de los 3 finalistas." },
  { clave: "oferta", etiqueta: "Oferta salarial", bloque: "contratables", tipo: "opcion", opciones: OFERTA, enMatriz: true, ayuda: "Si aceptó la oferta, la está negociando o la rechazó." },
  { clave: "examenes", etiqueta: "Exámenes médicos", bloque: "contratables", tipo: "opcion", opciones: EXAMENES, enMatriz: true, ayuda: "Evaluaciones médicas pre-empleo." },
  { clave: "estatus", etiqueta: "Estatus final", bloque: "cierre", tipo: "opcion", opciones: ESTATUS_FINAL, enMatriz: true, ayuda: "En proceso mientras avanza; pasa solo a No elegible al marcar un paso así. Contratado pide la fecha de ingreso. Banco de elegibles = sirve para una vacante futura." },
  { clave: "fecha_ingreso", etiqueta: "Fecha de ingreso", bloque: "cierre", tipo: "fecha", enMatriz: true, ayuda: "Fecha efectiva de contratación; detona el onboarding." },
  { clave: "notas", etiqueta: "Notas", bloque: "cierre", tipo: "textoLargo", max: 4000, ayuda: "Cualquier otro dato del proceso." },
];

export const CAMPO_POR_CLAVE = new Map(CAMPOS_CANDIDATO.map((c) => [c.clave as string, c]));

export function opcion(campo: CampoCandidato | undefined, valor: string | null | undefined): Opcion | null {
  if (!valor) return null;
  return campo?.opciones?.find((o) => o.valor === valor) ?? null;
}

/* ------------------------------------------------------------------ pasos */

export type Paso = {
  numero: number;
  /** Columna del candidato donde se anota el paso. */
  clave: keyof Candidato & string;
  etiqueta: string;
  /** Valores guardados que cuentan como Elegible y como No elegible. */
  elegible: string[];
  noElegible: string[];
};

/** Los cinco pasos, en orden. */
export const PASOS: Paso[] = [
  { numero: 1, clave: "filtrado", etiqueta: "Filtrado inicial", elegible: ["elegible"], noElegible: ["no_elegible"] },
  { numero: 2, clave: "evaluacion", etiqueta: "Preselección de conducta", elegible: ["favorable"], noElegible: ["no_favorable"] },
  { numero: 3, clave: "sondeo", etiqueta: "Sondeo", elegible: ["cumple"], noElegible: ["no_cumple"] },
  { numero: 4, clave: "entrevista_rrhh", etiqueta: "Entrevista formal RRHH", elegible: ["apto"], noElegible: ["no_apto"] },
  { numero: 5, clave: "entrevista_tecnica", etiqueta: "Entrevista técnica de área", elegible: ["apto"], noElegible: ["no_apto"] },
];

export const PASO_POR_CLAVE = new Map(PASOS.map((p) => [p.clave as string, p]));

/** Compatibilidad: el embudo y el avance que ve el gerente cuentan los pasos. */
export const FASES = PASOS;

/** true = Elegible, false = No elegible, null = todavía no (o Pendiente). */
export function resultadoPaso(p: Paso, c: Candidato): boolean | null {
  const v = c[p.clave] as string | null;
  if (v && p.elegible.includes(v)) return true;
  if (v && p.noElegible.includes(v)) return false;
  return null;
}

/** ¿Este cambio deja un paso en No elegible? */
export const esNoElegible = (clave: string, valor: unknown) => !!PASO_POR_CLAVE.get(clave)?.noElegible.includes(String(valor));

/**
 * Resultado de cada paso. Un paso sin anotar cuenta como pasado si ya hay uno
 * posterior anotado: los candidatos de antes no tienen el filtrado inicial y
 * hacían la prueba psicotécnica después del sondeo.
 */
export function resultadosPasos(c: Candidato): (boolean | null)[] {
  const rs = PASOS.map((p) => resultadoPaso(p, c));
  let posterior = false;
  for (let i = rs.length - 1; i >= 0; i--) {
    if (rs[i] === null && posterior) rs[i] = true;
    if (rs[i] !== null) posterior = true;
  }
  return rs;
}

/** En qué registro está el candidato. */
export type Registro = "elegible" | "no_elegible" | "contratable" | "contratado" | "banco";

export const REGISTROS: { valor: Registro; etiqueta: string; tono: Tono; ayuda: string }[] = [
  { valor: "elegible", etiqueta: "Elegibles", tono: "azul", ayuda: "Pasaron los pasos que llevan y siguen en proceso." },
  { valor: "no_elegible", etiqueta: "No elegibles", tono: "rojo", ayuda: "Quedaron fuera en algún paso, con el motivo." },
  { valor: "contratable", etiqueta: "Contratables", tono: "verde", ayuda: "Pasaron los cinco pasos: referencias, oferta y exámenes antes de contratar." },
  { valor: "contratado", etiqueta: "Contratados", tono: "verde", ayuda: "Con fecha de ingreso." },
  { valor: "banco", etiqueta: "Banco de elegibles", tono: "ambar", ayuda: "Sirven para una vacante futura." },
];

export type Situacion = {
  texto: string;
  tono: Tono;
  registro: Registro;
  /** Pasos pasados, de PASOS.length. */
  avance: number;
  /** Dónde quedó fuera (paso o etapa de Contratables), si es No elegible. */
  donde: string | null;
  /** Lo que le falta a un Contratable antes de contratarlo. */
  falta: string[];
};

/** Dónde está el candidato: el paso que le toca, dónde quedó fuera, o Contratable. */
export function situacion(c: Candidato): Situacion {
  const rs = resultadosPasos(c);
  let avance = 0;
  while (avance < rs.length && rs[avance] === true) avance++;
  const base = { avance, falta: [] as string[] };

  if (c.estatus === "contratado") return { ...base, texto: "Contratado", tono: "verde", registro: "contratado", donde: null };
  if (c.estatus === "banco_elegibles") return { ...base, texto: "Banco de elegibles", tono: "ambar", registro: "banco", donde: null };

  if (rs[avance] === false) {
    const p = PASOS[avance];
    return { ...base, texto: `No elegible · Paso ${p.numero}`, tono: "rojo", registro: "no_elegible", donde: `Paso ${p.numero}: ${p.etiqueta}` };
  }
  if (avance === PASOS.length) {
    if (c.oferta === "rechazada") {
      return { ...base, texto: "Rechazó la oferta", tono: "rojo", registro: "no_elegible", donde: "Contratables: oferta salarial" };
    }
    if (c.examenes === "no_apto") {
      return { ...base, texto: "No apto en exámenes", tono: "rojo", registro: "no_elegible", donde: "Contratables: exámenes médicos" };
    }
  }
  if (c.estatus === "descalificado") return { ...base, texto: "No elegible", tono: "rojo", registro: "no_elegible", donde: null };

  if (avance === PASOS.length) {
    const falta = [
      !c.referencias && "referencias",
      c.oferta !== "aceptada" && "oferta",
      (!c.examenes || c.examenes === "no_apto") && "exámenes",
    ].filter(Boolean) as string[];
    return { ...base, falta, texto: "Contratable", tono: "verde", registro: "contratable", donde: null };
  }
  const p = PASOS[avance];
  return { ...base, texto: `Elegible · en paso ${p.numero}`, tono: "azul", registro: "elegible", donde: null };
}

/* ----------------------------------------------------------------- tiempos */

/** Días calendario entre dos fechas YYYY-MM-DD (b − a). */
export function diasEntre(a: string | null, b: string | null): number | null {
  if (!a || !b) return null;
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.round(ms / 86_400_000) : null;
}

/** Hoy en Caracas (YYYY-MM-DD). */
export function hoyCaracas(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Caracas" });
}

/** SLA del candidato: Fecha de ingreso − Fecha de recepción de la requisición. */
export function slaCandidato(c: Candidato, r: Requisicion | undefined): number | null {
  return r ? diasEntre(r.fecha_recepcion, c.fecha_ingreso) : null;
}

export type EstadoReq = {
  estado: "abierta" | "pausada" | "cancelada" | "cubierta";
  etiqueta: string;
  tono: Tono;
  contratados: number;
  /** Días de la requisición: hasta el último ingreso si está cubierta, si no hasta hoy. */
  dias: number | null;
  /** verde = dentro de la meta, ambar = pasó el 80 %, rojo = la pasó. */
  semaforo: Tono;
};

export function estadoRequisicion(r: Requisicion, candidatos: Candidato[], hoy = hoyCaracas()): EstadoReq {
  const contratados = candidatos.filter((c) => c.requisicion_id === r.id && c.estatus === "contratado");
  const cubierta = contratados.length >= Math.max(1, r.vacantes);
  const ingresos = contratados.map((c) => c.fecha_ingreso).filter(Boolean).sort() as string[];
  const hasta = cubierta ? (ingresos[ingresos.length - 1] ?? null) : r.estado === "cancelada" ? null : hoy;
  const dias = diasEntre(r.fecha_recepcion, hasta);
  const meta = r.meta_dias || META_DIAS_DEFECTO;
  let semaforo: Tono = "gris";
  if (dias != null) semaforo = dias > meta ? "rojo" : !cubierta && dias > meta * 0.8 ? "ambar" : "verde";
  if (cubierta) return { estado: "cubierta", etiqueta: "Cubierta", tono: "verde", contratados: contratados.length, dias, semaforo };
  const o = ESTADOS_REQUISICION.find((e) => e.valor === r.estado) ?? ESTADOS_REQUISICION[0];
  return { estado: o.valor as EstadoReq["estado"], etiqueta: o.etiqueta, tono: o.tono, contratados: contratados.length, dias, semaforo };
}

/* -------------------------------------------------------------- indicadores */

export type Indicadores = {
  requisiciones: number;
  abiertas: number;
  cubiertas: number;
  vencidas: number;
  candidatos: number;
  enProceso: number;
  contratados: number;
  /** Promedio de días de cobertura de las requisiciones cubiertas. */
  promedioCobertura: number | null;
  /** % de cubiertas dentro de su meta. */
  dentroDeMeta: number | null;
  embudo: { etiqueta: string; cantidad: number }[];
  porFuente: { fuente: string; candidatos: number; terna: number; contratados: number; efectividad: number }[];
  porUnidad: { unidad: string; requisiciones: number; cubiertas: number; promedio: number | null }[];
  /** Candidatos en cada registro (Elegibles, No elegibles, Contratables…). */
  porRegistro: Record<Registro, number>;
  /** Dónde quedan fuera los No elegibles. */
  noElegiblesPorPaso: { donde: string; cantidad: number }[];
};

const prom = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

export function indicadores(reqs: Requisicion[], cands: Candidato[], hoy = hoyCaracas()): Indicadores {
  const estados = new Map(reqs.map((r) => [r.id, estadoRequisicion(r, cands, hoy)]));
  const ids = new Set(reqs.map((r) => r.id));
  const cs = cands.filter((c) => ids.has(c.requisicion_id));
  const cubiertas = reqs.filter((r) => estados.get(r.id)!.estado === "cubierta");
  const diasCubiertas = cubiertas.map((r) => estados.get(r.id)!.dias).filter((d): d is number => d != null);
  const enMeta = cubiertas.filter((r) => {
    const d = estados.get(r.id)!.dias;
    return d != null && d <= (r.meta_dias || META_DIAS_DEFECTO);
  });

  // Embudo: cuántos pasaron cada paso (cada uno cuenta en todos los anteriores).
  const sits = cs.map((c) => situacion(c));
  const avances = sits.map((s) => s.avance);
  const embudo = [
    { etiqueta: "Candidatos", cantidad: cs.length },
    ...PASOS.map((p, i) => ({ etiqueta: `${p.numero}. ${p.etiqueta}`, cantidad: avances.filter((a) => a > i).length })),
    { etiqueta: "Contratados", cantidad: cs.filter((c) => c.estatus === "contratado").length },
  ];
  const porRegistro = Object.fromEntries(REGISTROS.map((r) => [r.valor, 0])) as Record<Registro, number>;
  const dondes = new Map<string, number>();
  for (const s of sits) {
    porRegistro[s.registro]++;
    if (s.registro === "no_elegible") dondes.set(s.donde ?? "Sin paso marcado", (dondes.get(s.donde ?? "Sin paso marcado") ?? 0) + 1);
  }

  const fuentes = new Map<string, { candidatos: number; terna: number; contratados: number }>();
  for (const c of cs) {
    const k = c.fuente || "Sin fuente";
    const f = fuentes.get(k) ?? { candidatos: 0, terna: 0, contratados: 0 };
    f.candidatos++;
    if (c.terna === "si") f.terna++;
    if (c.estatus === "contratado") f.contratados++;
    fuentes.set(k, f);
  }

  const unidades = new Map<string, Requisicion[]>();
  for (const r of reqs) {
    const k = r.unidad_solicitante || "Sin unidad";
    unidades.set(k, [...(unidades.get(k) ?? []), r]);
  }

  return {
    requisiciones: reqs.length,
    abiertas: reqs.filter((r) => ["abierta", "pausada"].includes(estados.get(r.id)!.estado)).length,
    cubiertas: cubiertas.length,
    vencidas: reqs.filter((r) => {
      const e = estados.get(r.id)!;
      return e.estado === "abierta" && e.semaforo === "rojo";
    }).length,
    candidatos: cs.length,
    enProceso: cs.filter((c) => c.estatus === "en_proceso").length,
    contratados: cs.filter((c) => c.estatus === "contratado").length,
    promedioCobertura: prom(diasCubiertas),
    dentroDeMeta: cubiertas.length ? Math.round((enMeta.length / cubiertas.length) * 100) : null,
    embudo,
    porFuente: [...fuentes.entries()]
      .map(([fuente, f]) => ({ fuente, ...f, efectividad: f.candidatos ? Math.round((f.contratados / f.candidatos) * 100) : 0 }))
      .sort((a, b) => b.contratados - a.contratados || b.candidatos - a.candidatos),
    porUnidad: [...unidades.entries()]
      .map(([unidad, rs]) => {
        const cub = rs.filter((r) => estados.get(r.id)!.estado === "cubierta");
        return {
          unidad,
          requisiciones: rs.length,
          cubiertas: cub.length,
          promedio: prom(cub.map((r) => estados.get(r.id)!.dias).filter((d): d is number => d != null)),
        };
      })
      .sort((a, b) => b.requisiciones - a.requisiciones),
    porRegistro,
    noElegiblesPorPaso: [...dondes.entries()].map(([donde, cantidad]) => ({ donde, cantidad })).sort((a, b) => a.donde.localeCompare(b.donde)),
  };
}

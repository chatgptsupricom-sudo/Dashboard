import ExcelJS from "exceljs";
import {
  nombreAlmacen,
  sedeInventario,
  zonaSede,
  diferenciaFinal,
  nombreResponsable,
  textoMovido,
  type MovidoEnOdoo,
  type ResumenResultado,
} from "@/lib/inventario-fisico/tipos";
import { fechaActa, resolucion, situacionActa, type FilaActa, type JornadaActa } from "@/lib/inventario-fisico/acta";

/**
 * Excel del resultado del inventario físico, para quien dirige y para
 * repartirlo (decidido dic-2026: corto y fácil de leer, sin la cocina del
 * conteo). Tres hojas:
 *   - «Resumen»: cuánto quedó igual que Odoo, cuánto falta y cuánto sobra, lo
 *     que hay que tener en cuenta (solo si pasó) y cómo leer las otras hojas;
 *   - «Diferencias»: solo lo que no quedó igual que Odoo, primero lo que falta;
 *   - «Inventario completo»: todos los productos, por marca.
 * Los valores al costo solo si los pide el SuperAdmin (`conCosto`).
 *
 * `armarExcel` es puro (lo prueba `scripts/check-inventario-fisico.cjs`) y
 * `libroExcel` lo escribe con exceljs. Lo arma el servidor:
 * `GET /api/inventario-fisico/resultado/excel?jornada=`.
 */

export type FilaExcel = FilaActa & { categoria: string | null };

export type DatosExcel = {
  jornada: JornadaActa;
  resumen: ResumenResultado;
  filas: FilaExcel[];
  participantes: { grupo: number | null }[];
  conCosto: boolean;
  /** Lo movido en Odoo durante el conteo por product_id; null = no se pudo revisar. */
  movidos: Record<number, MovidoEnOdoo> | null;
  /** Quién lo baja y cuándo (ISO). */
  generada: { por: string; at: string };
};

/** Cómo se escribe un número en la hoja. */
export type Formato = "texto" | "unidades" | "signo" | "usd" | "usd_signo";

export type LineaResumen =
  | { tipo: "titulo" | "subtitulo" | "aviso" | "seccion" | "nota" | "pie" | "blanco"; texto: string }
  | { tipo: "dato"; etiqueta: string; valor: number | string; formato: Formato; detalle?: string };

export type Columna = { titulo: string; ancho: number; formato: Formato; ajustar?: boolean };
export type Tabla = { nombre: string; columnas: Columna[]; filas: Array<Array<string | number | null>>; vacia: string };

export type PlanExcel = { archivo: string; encabezado: string; resumen: LineaResumen[]; tablas: Tabla[] };

// ─── Textos ──────────────────────────────────────────────────────────────

const CARACAS = "America/Caracas";
const CERO = 1e-6;

const plural = (n: number, uno: string, varios: string) => (n === 1 ? uno : varios);
const num = (n: number) => n.toLocaleString("es-VE", { maximumFractionDigits: 4 });
const persona = (por: string | null | undefined) => (por ? nombreResponsable(por) : "—");
const producto = (f: FilaExcel) => f.nombre ?? f.descripcion ?? "Producto sin código";
const centavos = (n: number) => Math.round(n * 100) / 100;

/** «Panamá» → «panama» (nombre de archivo sin acentos). */
const archivoSede = (n: string) => n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** «2026-12-08» en la hora de la sede (para el nombre del archivo). */
function diaSede(iso: string | null | undefined, zona = CARACAS): string {
  const d = iso ? new Date(iso) : new Date();
  return (Number.isNaN(d.getTime()) ? new Date() : d).toLocaleDateString("en-CA", { timeZone: zona });
}

/** En qué quedó cada producto, en una palabra o dos (columna «Estado»). */
export function estadoExcel(f: Pick<FilaExcel, "estado" | "odoo" | "resultado">): string {
  if (f.estado === "sin_codigo") return "Sin código";
  if (f.estado === "decidir") return "Por decidir";
  const d = diferenciaFinal(f);
  if (d === null) return "Sin terminar";
  if (Math.abs(d) < CERO) return "Igual que Odoo";
  return d > 0 ? "Sobra" : "Falta";
}

/** «Grupo 2 · Ana» y, si hubo reconteo, «reconteo: Grupo 4 · Luis». */
export function quienConto(f: Pick<FilaExcel, "conteo_grupo" | "conteo_persona" | "reconteo_grupo" | "reconteo_persona" | "reconteo">): string {
  const uno = (g: number | null, p: string | null) => [g !== null ? `Grupo ${g}` : null, p].filter(Boolean).join(" · ");
  const conto = uno(f.conteo_grupo, f.conteo_persona);
  const reconto = f.reconteo !== null ? uno(f.reconteo_grupo, f.reconteo_persona) : "";
  return [conto, reconto && `reconteo: ${reconto}`].filter(Boolean).join(" / ");
}

/** Notas cortas de un producto con diferencia (dañadas, fuera de lista, movido en Odoo, sin costo). */
export function observacion(f: FilaExcel, movido: MovidoEnOdoo | null, conCosto: boolean): string {
  const partes: string[] = [];
  if (f.danadas > 0) partes.push(`Incluye ${num(f.danadas)} ${plural(f.danadas, "dañada", "dañadas")}`);
  if (f.encontrada) partes.push("Lo encontraron fuera de su lista");
  if (movido) {
    const refs = movido.referencias.slice(0, 3).join(", ");
    partes.push(`Se movió en Odoo durante el conteo: ${textoMovido(movido)}${refs ? ` (${refs})` : ""}`);
  }
  if (conCosto && f.costo === null) partes.push("Sin costo en Odoo");
  return partes.join(". ");
}

/** Lo que falta primero y después lo que sobra, cada uno de lo más grande a lo más chico. */
export function ordenDiferencias(filas: FilaExcel[], conCosto: boolean): FilaExcel[] {
  const peso = (f: FilaExcel) => {
    const d = Math.abs(diferenciaFinal(f) ?? 0);
    return conCosto && f.costo !== null ? d * f.costo : d;
  };
  return filas
    .filter((f) => Math.abs(diferenciaFinal(f) ?? 0) > CERO)
    .sort((a, b) => {
      const lado = (f: FilaExcel) => ((diferenciaFinal(f) ?? 0) < 0 ? 0 : 1);
      return lado(a) - lado(b) || peso(b) - peso(a) || producto(a).localeCompare(producto(b), "es");
    });
}

// ─── Plan (puro) ─────────────────────────────────────────────────────────

export function armarExcel(d: DatosExcel): PlanExcel {
  const j = d.jornada;
  const r = d.resumen;
  const situacion = situacionActa(j.estado);
  const movidoDe = (f: FilaExcel) => (d.movidos && f.product_id !== null ? d.movidos[f.product_id] ?? null : null);
  const cid = j.company_id ?? 9;
  const sede = sedeInventario(cid);
  const zona = zonaSede(cid);
  const fa = (iso: string | null | undefined) => fechaActa(iso, true, zona);

  // ── Resumen
  const L: LineaResumen[] = [];
  const dato = (etiqueta: string, valor: number | string, formato: Formato, detalle?: string) =>
    L.push({ tipo: "dato", etiqueta, valor, formato, detalle });

  const titulo = `Inventario físico · ${nombreAlmacen(cid)}`;
  L.push({ tipo: "titulo", texto: titulo });
  L.push({ tipo: "subtitulo", texto: `${j.nombre} · ${sede?.lugar ?? ""} · foto de Odoo del ${fa(j.corte_at)}` });
  if (j.es_prueba) L.push({ tipo: "aviso", texto: "PRÁCTICA: no es el inventario real." });
  if (situacion === "cancelada") {
    L.push({ tipo: "aviso", texto: `INVENTARIO CANCELADO${j.motivo_cancelacion ? `: ${j.motivo_cancelacion}` : "."}` });
  } else if (situacion === "borrador") {
    L.push({ tipo: "aviso", texto: "BORRADOR: el inventario todavía no se cerró; las cifras pueden cambiar." });
  }

  L.push({ tipo: "blanco", texto: "" });
  L.push({ tipo: "seccion", texto: "Resultado" });
  dato("Productos contados", r.resueltos, "unidades");
  dato(
    "Quedaron igual que Odoo",
    r.cuadran,
    "unidades",
    r.exactitud !== null ? `${r.exactitud.toLocaleString("es-VE", { maximumFractionDigits: 1 })} % de exactitud` : undefined,
  );
  dato("Con diferencia", r.con_diferencia, "unidades", r.con_diferencia ? "ver la hoja «Diferencias»" : undefined);
  dato("Unidades que faltan", -r.faltantes.unidades, "signo", `en ${num(r.faltantes.productos)} ${plural(r.faltantes.productos, "producto", "productos")}`);
  dato("Unidades que sobran", r.sobrantes.unidades, "signo", `en ${num(r.sobrantes.productos)} ${plural(r.sobrantes.productos, "producto", "productos")}`);
  dato("Unidades según Odoo", r.unidades_odoo, "unidades");
  dato("Unidades contadas", r.unidades_final, "unidades");

  if (d.conCosto) {
    L.push({ tipo: "blanco", texto: "" });
    L.push({ tipo: "seccion", texto: "Al costo de Odoo (USD)" });
    dato("Valor según Odoo", r.valor_odoo, "usd");
    dato("Valor contado", r.valor_final, "usd");
    dato("Lo que falta", -r.faltantes.valor, "usd_signo");
    dato("Lo que sobra", r.sobrantes.valor, "usd_signo");
    dato("Diferencia neta", centavos(r.sobrantes.valor - r.faltantes.valor), "usd_signo");
    if (r.sin_costo) {
      L.push({
        tipo: "nota",
        texto: `${num(r.sin_costo)} ${plural(r.sin_costo, "producto no tiene", "productos no tienen")} costo en Odoo y no suma${r.sin_costo === 1 ? "" : "n"} en los valores.`,
      });
    }
  }

  // Lo que hay que tener en cuenta: solo si pasó.
  const cuenta: Array<[string, number | string, Formato, string?]> = [];
  const sinTerminar = r.pendientes + r.por_decidir;
  if (sinTerminar) {
    cuenta.push(["Productos sin terminar", sinTerminar, "unidades", r.por_decidir ? `${num(r.por_decidir)} por decidir` : undefined]);
  }
  if (r.sin_codigo) {
    cuenta.push([
      "Productos sin código (para revisar)",
      r.sin_codigo,
      "unidades",
      `${num(r.unidades_sin_codigo)} ${plural(r.unidades_sin_codigo, "unidad", "unidades")}; no entran en las cifras de arriba`,
    ]);
  }
  if (r.danadas) cuenta.push(["Unidades dañadas", r.danadas, "unidades", "ya están dentro de lo contado"]);
  if (r.encontrados) cuenta.push(["Encontrados fuera de su lista", r.encontrados, "unidades"]);
  if (d.movidos === null) {
    cuenta.push(["Movidos en Odoo durante el conteo", "No se pudo revisar", "texto"]);
  } else {
    const ids = Object.keys(d.movidos).map(Number);
    if (ids.length) {
      const conDif = d.filas.filter((f) => f.product_id !== null && ids.includes(f.product_id) && Math.abs(diferenciaFinal(f) ?? 0) > CERO).length;
      cuenta.push([
        "Movidos en Odoo durante el conteo",
        ids.length,
        "unidades",
        conDif ? `${num(conDif)} con diferencia: revisar si la diferencia viene de ahí` : "ninguno quedó con diferencia",
      ]);
    }
  }
  if (cuenta.length) {
    L.push({ tipo: "blanco", texto: "" });
    L.push({ tipo: "seccion", texto: "A tener en cuenta" });
    for (const c of cuenta) dato(...c);
  }

  L.push({ tipo: "blanco", texto: "" });
  L.push({ tipo: "seccion", texto: "Datos" });
  dato("Dirigió", persona(j.corte_por ?? j.creada_por), "texto");
  dato("Empezó (foto de Odoo)", fa(j.corte_at), "texto");
  if (j.terminado_at) dato("Terminó el conteo", fa(j.terminado_at), "texto");
  if (situacion === "cerrada") dato("Cerrado", `${fa(j.cerrada_at)} por ${persona(j.cerrada_por)}`, "texto");
  if (situacion === "cancelada") dato("Cancelado", `${fa(j.cancelada_at)} por ${persona(j.cancelada_por)}`, "texto");
  const grupos = new Set(d.participantes.map((p) => p.grupo).filter((g) => g !== null)).size;
  dato(
    "Participaron",
    `${num(d.participantes.length)} ${plural(d.participantes.length, "persona", "personas")}${
      grupos ? ` en ${num(grupos)} ${plural(grupos, "grupo", "grupos")}` : ""
    }`,
    "texto",
  );

  L.push({ tipo: "blanco", texto: "" });
  L.push({ tipo: "seccion", texto: "Cómo leer las otras hojas" });
  L.push({ tipo: "nota", texto: "«Según Odoo» es lo que decía Odoo al empezar el conteo (la foto del corte)." });
  L.push({ tipo: "nota", texto: "«Contado» es la cantidad que vale, ya con el reconteo o la decisión de quien dirigió." });
  L.push({ tipo: "nota", texto: "«Diferencia» es Contado menos Según Odoo: en rojo lo que falta y en verde lo que sobra." });
  L.push({ tipo: "nota", texto: "«Diferencias» trae solo lo que no quedó igual que Odoo, primero lo que falta." });
  L.push({ tipo: "nota", texto: "«Inventario completo» trae todos los productos, ordenados por marca." });
  L.push({ tipo: "blanco", texto: "" });
  L.push({
    tipo: "pie",
    // La hora termina en «p. m.»: sin otro punto detrás.
    texto: `Generado por ${persona(d.generada.por)} el ${fa(d.generada.at)} · Este inventario no modifica Odoo.`,
  });

  // ── Diferencias
  const colsDif: Columna[] = [
    { titulo: "Código", ancho: 18, formato: "texto" },
    { titulo: "Producto", ancho: 52, formato: "texto" },
    { titulo: "Marca", ancho: 16, formato: "texto" },
    { titulo: "Según Odoo", ancho: 11, formato: "unidades" },
    { titulo: "Contado", ancho: 11, formato: "unidades" },
    { titulo: "Diferencia", ancho: 11, formato: "signo" },
    ...(d.conCosto ? [{ titulo: "Valor de la diferencia (USD)", ancho: 15, formato: "usd_signo" as Formato }] : []),
    { titulo: "Cómo se resolvió", ancho: 34, formato: "texto", ajustar: true },
    { titulo: "Quién contó", ancho: 34, formato: "texto", ajustar: true },
    { titulo: "Observación", ancho: 36, formato: "texto", ajustar: true },
  ];
  const filasDif = ordenDiferencias(d.filas, d.conCosto).map((f) => {
    const dif = diferenciaFinal(f) ?? 0;
    return [
      f.codigo ?? "",
      producto(f),
      f.marca ?? "",
      f.odoo,
      f.resultado,
      dif,
      ...(d.conCosto ? [f.costo !== null ? centavos(dif * f.costo) : null] : []),
      resolucion(f),
      quienConto(f),
      observacion(f, movidoDe(f), d.conCosto),
    ];
  });

  // ── Inventario completo: por marca y nombre; los sin código al final.
  const hayDanadas = d.filas.some((f) => f.danadas > 0);
  const colsInv: Columna[] = [
    { titulo: "Código", ancho: 18, formato: "texto" },
    { titulo: "Producto", ancho: 52, formato: "texto" },
    { titulo: "Marca", ancho: 16, formato: "texto" },
    { titulo: "Categoría", ancho: 24, formato: "texto" },
    { titulo: "Según Odoo", ancho: 11, formato: "unidades" },
    { titulo: "Contado", ancho: 11, formato: "unidades" },
    { titulo: "Diferencia", ancho: 11, formato: "signo" },
    { titulo: "Estado", ancho: 15, formato: "texto" },
    ...(hayDanadas ? [{ titulo: "Dañadas", ancho: 9, formato: "unidades" as Formato }] : []),
    ...(d.conCosto
      ? [
          { titulo: "Costo unitario (USD)", ancho: 13, formato: "usd" as Formato },
          { titulo: "Valor contado (USD)", ancho: 14, formato: "usd" as Formato },
        ]
      : []),
  ];
  const clave = (f: FilaExcel) => [f.estado === "sin_codigo" ? 1 : 0, f.marca ? 0 : 1, f.marca ?? "", producto(f)] as const;
  const ordenadas = [...d.filas].sort((a, b) => {
    const x = clave(a);
    const y = clave(b);
    return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2], "es") || x[3].localeCompare(y[3], "es");
  });
  const filasInv = ordenadas.map((f) => {
    const dif = diferenciaFinal(f);
    return [
      f.codigo ?? (f.estado === "sin_codigo" ? "Sin código" : ""),
      producto(f),
      f.marca ?? "",
      f.categoria ?? "",
      f.odoo,
      f.resultado,
      dif,
      estadoExcel(f),
      ...(hayDanadas ? [f.danadas || null] : []),
      ...(d.conCosto ? [f.costo, f.costo !== null && f.resultado !== null && dif !== null ? centavos(f.resultado * f.costo) : null] : []),
    ];
  });

  const sufijo = [j.es_prueba ? "practica" : null, situacion === "borrador" ? "borrador" : null, situacion === "cancelada" ? "cancelado" : null]
    .filter(Boolean)
    .join("-");
  return {
    archivo: `inventario-fisico-${archivoSede(sede?.nombre ?? "valencia")}-${diaSede(j.corte_at, zona)}${sufijo ? `-${sufijo}` : ""}.xlsx`,
    encabezado: `${titulo} · ${j.nombre}${j.es_prueba ? " (práctica)" : ""}`,
    resumen: L,
    tablas: [
      { nombre: "Diferencias", columnas: colsDif, filas: filasDif, vacia: "No hubo diferencias: todo quedó igual que Odoo." },
      { nombre: "Inventario completo", columnas: colsInv, filas: filasInv, vacia: "No hay productos en este inventario." },
    ],
  };
}

// ─── Escritura con exceljs ───────────────────────────────────────────────

const OSCURO = "FF1E293B";
const GRIS = "FF64748B";
const LINEA = "FFE2E8F0";
const VERDE = "FF047857";
const ROJO = "FFB91C1C";

/** Toda letra con su nombre: sin él, algunos programas (Numbers, la vista previa de Mac) la muestran en Times. */
const letra = (extra: Partial<ExcelJS.Font> = {}): Partial<ExcelJS.Font> => ({ name: "Calibri", size: 11, ...extra });

function formatoNumero(formato: Formato, v: number): string | undefined {
  const entero = Number.isInteger(v);
  // Un 0 sin signo y sin depender de la tercera sección del formato (la vista previa de Mac la ignora y mostraba «+0»).
  if (Math.abs(v) < CERO && formato === "signo") return "0";
  if (Math.abs(v) < CERO && formato === "usd_signo") return '"$"0.00';
  switch (formato) {
    case "unidades":
      return entero ? "#,##0" : "#,##0.0###";
    case "signo":
      return entero ? "+#,##0;-#,##0;0" : "+#,##0.0###;-#,##0.0###;0";
    case "usd":
      return '"$"#,##0.00';
    case "usd_signo":
      return '+"$"#,##0.00;-"$"#,##0.00;"$"0.00';
    default:
      return undefined;
  }
}

/** Escribe un valor en una celda con su formato: lo que lleva signo, en verde o rojo (y un 0, en gris). */
function escribir(celda: ExcelJS.Cell, v: string | number | null, formato: Formato, extra: Partial<ExcelJS.Font> = {}) {
  celda.font = letra(extra);
  if (v === null || v === "") return;
  celda.value = v;
  if (typeof v !== "number") return;
  const nf = formatoNumero(formato, v);
  if (nf) celda.numFmt = nf;
  if (formato === "signo" || formato === "usd_signo") {
    celda.font =
      Math.abs(v) > CERO ? letra({ ...extra, bold: true, color: { argb: v > 0 ? VERDE : ROJO } }) : letra({ ...extra, color: { argb: GRIS } });
  }
}

// En el encabezado y el pie de página de Excel «&» es un código: se escribe «&&».
const textoPagina = (s: string) => s.replace(/&/g, "&&");
const encabezadoPagina = (plan: PlanExcel, hoja: string) => `&L&8${textoPagina(plan.encabezado)}&R&8${textoPagina(hoja)}`;
const piePagina = "&R&8Página &P de &N";
// Sin paperSize: Excel usa carta, la hoja de siempre en la oficina.
const margenes = { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 };

function hojaResumen(wb: ExcelJS.Workbook, plan: PlanExcel) {
  const ws = wb.addWorksheet("Resumen", {
    views: [{ showGridLines: false }],
    pageSetup: { orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: margenes },
  });
  ws.columns = [{ width: 38 }, { width: 18 }, { width: 52 }];
  ws.headerFooter.oddFooter = piePagina;
  for (const l of plan.resumen) {
    const fila = ws.addRow([]);
    const a = fila.getCell(1);
    if (l.tipo === "dato") {
      a.value = l.etiqueta;
      const b = fila.getCell(2);
      a.font = letra();
      escribir(b, l.valor, l.formato, typeof l.valor === "number" ? { size: 12, bold: true } : {});
      b.alignment = { horizontal: typeof l.valor === "number" ? "right" : "left" };
      if (typeof l.valor !== "number") ws.mergeCells(fila.number, 2, fila.number, 3);
      else if (l.detalle) {
        const c = fila.getCell(3);
        c.value = l.detalle;
        c.font = letra({ color: { argb: GRIS } });
      }
      fila.height = 18;
      continue;
    }
    if (l.tipo === "blanco") {
      fila.height = 8;
      continue;
    }
    a.value = l.texto;
    ws.mergeCells(fila.number, 1, fila.number, 3);
    if (l.tipo === "titulo") {
      a.font = letra({ size: 16, bold: true, color: { argb: OSCURO } });
      fila.height = 26;
    } else if (l.tipo === "subtitulo") {
      a.font = letra({ color: { argb: GRIS } });
    } else if (l.tipo === "aviso") {
      a.font = letra({ bold: true, color: { argb: "FF92400E" } });
      a.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF3C7" } };
      fila.height = 20;
      a.alignment = { vertical: "middle" };
    } else if (l.tipo === "seccion") {
      a.font = letra({ bold: true, size: 12, color: { argb: OSCURO } });
      a.border = { bottom: { style: "medium", color: { argb: OSCURO } } };
      fila.height = 20;
    } else if (l.tipo === "nota") {
      a.font = letra({ color: { argb: "FF334155" } });
    } else if (l.tipo === "pie") {
      a.font = letra({ size: 9, italic: true, color: { argb: GRIS } });
    }
  }
}

function hojaTabla(wb: ExcelJS.Workbook, plan: PlanExcel, t: Tabla) {
  const ws = wb.addWorksheet(t.nombre, {
    views: [{ state: "frozen", ySplit: 1 }],
    pageSetup: {
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: "1:1",
      margins: margenes,
    },
  });
  ws.headerFooter.oddHeader = encabezadoPagina(plan, t.nombre);
  ws.headerFooter.oddFooter = piePagina;
  ws.columns = t.columnas.map((c) => ({ width: c.ancho }));

  const cab = ws.addRow(t.columnas.map((c) => c.titulo));
  cab.height = 30;
  cab.eachCell((c, i) => {
    const col = t.columnas[i - 1];
    c.font = letra({ bold: true, color: { argb: "FFFFFFFF" } });
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: OSCURO } };
    c.alignment = { vertical: "middle", wrapText: true, horizontal: col.formato === "texto" ? "left" : "right" };
  });

  if (!t.filas.length) {
    const f = ws.addRow([t.vacia]);
    f.getCell(1).font = letra({ italic: true, color: { argb: GRIS } });
    return;
  }
  for (const valores of t.filas) {
    const fila = ws.addRow([]);
    t.columnas.forEach((col, i) => {
      const celda = fila.getCell(i + 1);
      escribir(celda, valores[i] ?? null, col.formato);
      celda.border = { bottom: { style: "thin", color: { argb: LINEA } } };
      celda.alignment = { vertical: "top", wrapText: !!col.ajustar };
    });
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: t.columnas.length } };
}

/** El archivo .xlsx listo para mandar. */
export async function libroExcel(plan: PlanExcel): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "SUPRICOM";
  wb.created = new Date();
  hojaResumen(wb, plan);
  for (const t of plan.tablas) hojaTabla(wb, plan, t);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

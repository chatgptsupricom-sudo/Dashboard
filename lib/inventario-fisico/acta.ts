import {
  ETIQUETA_PRODUCTO,
  nombreAlmacen,
  sedeInventario,
  zonaSede,
  diferenciaFinal,
  nombreResponsable,
  textoMovido,
  type EstadoJornada,
  type EstadoProducto,
  type MovidoEnOdoo,
  type ResumenResultado,
} from "@/lib/inventario-fisico/tipos";

/**
 * Acta del inventario físico para imprimir y firmar (o guardar en PDF desde
 * el diálogo de impresión del navegador). Puro: recibe todo armado y devuelve
 * el HTML; no se guarda nada (el acta firmada es el papel o el PDF). La arma
 * la pestaña «Resultado» (`components/inventario-fisico/ActaInventario.tsx`).
 *
 * Trae: datos de la jornada, el resumen contra la foto de Odoo del corte, las
 * diferencias con cómo se resolvió cada una, los productos que se movieron en
 * Odoo durante el conteo (solo se lee Odoo), los dañados, los sin código, los
 * participantes por grupo (con espacio para firmar, si se pide), las
 * observaciones y las firmas. Antes de cerrar sale marcada «Borrador».
 * Chequeo: `node scripts/check-inventario-fisico.cjs`.
 */

export type JornadaActa = {
  id: number;
  /** La sede (9 Valencia, 10 Caracas, 7 Panamá). Sin ella, Valencia (jornadas de antes). */
  company_id?: number;
  nombre: string;
  estado: EstadoJornada;
  es_prueba: boolean;
  congelar: boolean;
  congelar_motivo: string | null;
  creada_por: string | null;
  corte_at: string | null;
  corte_por: string | null;
  terminado_at: string | null;
  terminado_por: string | null;
  cerrada_at: string | null;
  cerrada_por: string | null;
  cancelada_at: string | null;
  cancelada_por: string | null;
  motivo_cancelacion: string | null;
};

export type FilaActa = {
  codigo: string | null;
  nombre: string | null;
  descripcion: string | null;
  marca: string | null;
  product_id: number | null;
  estado: EstadoProducto;
  odoo: number | null;
  conteo: number | null;
  reconteo: number | null;
  resultado: number | null;
  costo: number | null;
  danadas: number;
  encontrada: boolean;
  conteo_grupo: number | null;
  conteo_persona: string | null;
  reconteo_grupo: number | null;
  reconteo_persona: string | null;
  decision: { cantidad: number; motivo: string; por: string | null } | null;
};

export type Firmante = { cargo: string; nombre: string };

export type DatosActa = {
  jornada: JornadaActa;
  resumen: ResumenResultado;
  filas: FilaActa[];
  participantes: { grupo: number | null; nombre: string; rol: "almacenista" | "contador" }[];
  /** Los valores al costo (solo si quien la imprime los ve y los pide). */
  conCosto: boolean;
  /** Lista de participantes con columna para firmar (si no, solo los nombres). */
  firmaParticipantes: boolean;
  firmantes: Firmante[];
  observaciones: string;
  /** Lo movido en Odoo durante el conteo por product_id; null = no se pudo revisar. */
  movidos: Record<number, MovidoEnOdoo> | null;
  /** Quién la imprime y cuándo (ISO). */
  generada: { por: string; at: string };
};

// ─── Formato ─────────────────────────────────────────────────────────────

const esc = (s: unknown) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const num = (n: number) => n.toLocaleString("es-VE", { maximumFractionDigits: 4 });
const conSigno = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${num(Math.abs(n))}`;
const usd = (n: number) => `$${n.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const usdSigno = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${usd(Math.abs(n))}`;

const CARACAS = "America/Caracas";

/** Fecha y hora en la zona de la sede (Panamá va una hora detrás de Venezuela). */
export function fechaActa(iso: string | null | undefined, conHora = true, zona = CARACAS): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const fecha = d.toLocaleDateString("es-VE", { timeZone: zona, day: "2-digit", month: "2-digit", year: "numeric" });
  if (!conHora) return fecha;
  const hora = d.toLocaleTimeString("es-VE", { timeZone: zona, hour: "2-digit", minute: "2-digit", hour12: true });
  return `${fecha} ${hora}`;
}

/** «el 8 de diciembre de 2026». */
function fechaLarga(iso: string | null, zona: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("es-VE", { timeZone: zona, day: "numeric", month: "long", year: "numeric" });
}

function duracion(desde: string | null, hasta: string | null): string | null {
  if (!desde || !hasta) return null;
  const min = Math.round((new Date(hasta).getTime() - new Date(desde).getTime()) / 60_000);
  if (!Number.isFinite(min) || min < 0) return null;
  const h = Math.floor(min / 60);
  return h ? `${h} h ${min % 60} min` : `${min} min`;
}

const persona = (por: string | null | undefined) => (por ? nombreResponsable(por) : "—");
const producto = (f: FilaActa) => f.nombre ?? f.descripcion ?? "Producto sin código";

/** En qué quedó el acta: borrador mientras no se cierra. */
export function situacionActa(estado: EstadoJornada): "cerrada" | "cancelada" | "borrador" {
  return estado === "cerrada" ? "cerrada" : estado === "cancelada" ? "cancelada" : "borrador";
}

/** Cómo se resolvió una diferencia, en palabras. */
export function resolucion(f: Pick<FilaActa, "estado" | "conteo" | "reconteo" | "decision">): string {
  if (f.estado === "decidido" && f.decision) {
    return `Decidido${f.decision.por ? ` por ${nombreResponsable(f.decision.por)}` : ""}: ${f.decision.motivo}`;
  }
  if (f.estado === "confirmado") return "El reconteo dio lo mismo que el conteo";
  return ETIQUETA_PRODUCTO[f.estado];
}

/** Las diferencias, de la más grande a la más chica (en plata si va el costo). */
export function diferenciasActa(filas: FilaActa[], conCosto: boolean): FilaActa[] {
  const peso = (f: FilaActa) => {
    const d = Math.abs(diferenciaFinal(f) ?? 0);
    return conCosto && f.costo !== null ? d * f.costo : d;
  };
  return filas
    .filter((f) => {
      const d = diferenciaFinal(f);
      return d !== null && Math.abs(d) > 1e-6;
    })
    .sort((a, b) => peso(b) - peso(a) || producto(a).localeCompare(producto(b)));
}

// ─── HTML ────────────────────────────────────────────────────────────────

const CSS = `
@page { size: letter; margin: 14mm 12mm; }
* { box-sizing: border-box; }
body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5px; color: #111; margin: 0; }
h1 { font-size: 18px; margin: 0; letter-spacing: .5px; }
h2 { font-size: 12.5px; margin: 16px 0 6px; padding-bottom: 3px; border-bottom: 1.5px solid #111; text-transform: uppercase; letter-spacing: .4px; }
p { margin: 4px 0; line-height: 1.45; }
.cabecera { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; border-bottom: 3px solid #111; padding-bottom: 8px; }
.marca { font-weight: 800; font-size: 13px; letter-spacing: 2px; }
.sub { color: #444; }
.sello { display: inline-block; border: 2px solid #b45309; color: #b45309; font-weight: 800; padding: 3px 8px; font-size: 11px; letter-spacing: 1px; margin-top: 6px; }
.sello.rojo { border-color: #b91c1c; color: #b91c1c; }
.sello.gris { border-color: #475569; color: #475569; }
table { width: 100%; border-collapse: collapse; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; }
th, td { border: 1px solid #999; padding: 3px 5px; text-align: left; vertical-align: top; }
th { background: #eee; font-size: 9.5px; text-transform: uppercase; }
td.n, th.n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.datos td { border: none; padding: 2px 8px 2px 0; }
.datos td:first-child { color: #444; width: 32%; }
.resumen { display: grid; grid-template-columns: 1fr 1fr; gap: 0 18px; align-items: start; }
.resumen table td { border: none; border-bottom: 1px dotted #bbb; padding: 3px 0; }
.mas { color: #047857; } .menos { color: #b91c1c; }
.nota { color: #555; font-size: 9.5px; }
.mov { color: #92400e; font-size: 9.5px; }
.firma-tabla td { height: 26px; }
.firmas { display: grid; grid-template-columns: 1fr 1fr; gap: 34px 40px; margin-top: 30px; page-break-inside: avoid; }
.firma { padding-top: 46px; }
.firma .linea { border-top: 1px solid #111; padding-top: 4px; }
.firma .cargo { color: #444; }
.obs { border: 1px solid #999; min-height: 70px; padding: 6px 8px; white-space: pre-wrap; }
.obs.vacia { background: repeating-linear-gradient(#fff, #fff 21px, #bbb 22px); }
.pie { margin-top: 18px; color: #555; font-size: 9px; border-top: 1px solid #ccc; padding-top: 4px; }
.bloque { page-break-inside: avoid; }
`;

function filaDato(etiqueta: string, valor: string): string {
  return `<tr><td>${esc(etiqueta)}</td><td>${valor}</td></tr>`;
}

function filaResumen(etiqueta: string, valor: string, clase = ""): string {
  return `<tr><td>${esc(etiqueta)}</td><td class="n ${clase}">${valor}</td></tr>`;
}

export function htmlActa(d: DatosActa): string {
  const j = d.jornada;
  const r = d.resumen;
  const situacion = situacionActa(j.estado);
  const cid = j.company_id ?? 9;
  const sede = sedeInventario(cid);
  const zona = zonaSede(cid);
  const fa = (iso: string | null | undefined, conHora = true) => fechaActa(iso, conHora, zona);
  const almacen = nombreAlmacen(cid);
  const lugar = `${almacen} (${sede?.lugar ?? ""})`;
  const difs = diferenciasActa(d.filas, d.conCosto);
  const sinCodigo = d.filas.filter((f) => f.estado === "sin_codigo");
  const danados = d.filas.filter((f) => f.danadas > 0).sort((a, b) => b.danadas - a.danadas);
  const sinTerminar = r.pendientes + r.por_decidir;
  const movido = (f: FilaActa) => (d.movidos && f.product_id !== null ? d.movidos[f.product_id] ?? null : null);
  const filasMovidas = d.movidos ? d.filas.filter((f) => movido(f) !== null) : [];
  const productosMovidos = d.movidos ? Object.keys(d.movidos).length : null;
  const movidosConDif = difs.filter((f) => movido(f) !== null).length;
  const difUnidades = Math.round((r.unidades_final - r.unidades_odoo) * 10_000) / 10_000;

  // ── Cabecera
  const sellos: string[] = [];
  if (situacion === "borrador") sellos.push(`<span class="sello">BORRADOR: EL INVENTARIO TODAVÍA NO SE CERRÓ</span>`);
  if (situacion === "cancelada") sellos.push(`<span class="sello rojo">INVENTARIO CANCELADO</span>`);
  if (j.es_prueba) sellos.push(`<span class="sello gris">PRÁCTICA</span>`);

  const cabecera = `
    <div class="cabecera">
      <div>
        <div class="marca">SUPRICOM</div>
        <h1>ACTA DE INVENTARIO FÍSICO</h1>
        <p class="sub">${esc(lugar)}</p>
      </div>
      <div style="text-align:right">
        <p><b>${esc(j.nombre)}</b></p>
        <p class="sub">Jornada N.º ${j.id}</p>
        ${sellos.join("<br>")}
      </div>
    </div>`;

  // ── Declaración
  const declaracion = `
    <p>En ${esc(sede?.nombre ?? "")}, ${esc(fechaLarga(j.corte_at, zona))}, se realizó el conteo físico del ${esc(lugar)}.
    Las cantidades contadas se compararon con la existencia que registraba Odoo en la foto tomada al empezar
    (${esc(fa(j.corte_at))}). Se contó a ciegas, por grupos; toda diferencia la recontó otro grupo sin ver el
    primer conteo, y cuando conteo, reconteo y Odoo dieron números distintos decidió quien dirigió el inventario.
    <b>Este inventario no modifica Odoo</b>: el resultado queda en el panel y en esta acta.</p>`;

  // ── Datos de la jornada
  const congelado = j.es_prueba
    ? "No (práctica)"
    : j.congelar
      ? `Sí: el panel no movió el ${almacen} en Odoo durante el conteo`
      : `No${j.congelar_motivo ? `: ${esc(j.congelar_motivo)}` : ""}`;
  const dur = duracion(j.corte_at, j.terminado_at);
  const grupos = new Set(d.participantes.map((p) => p.grupo).filter((g) => g !== null)).size;
  const datos = `
    <h2>Datos del inventario</h2>
    <table class="datos">
      ${filaDato("Dirigió", esc(persona(j.corte_por ?? j.creada_por)))}
      ${filaDato("Foto de Odoo (corte)", `${esc(fa(j.corte_at))}`)}
      ${filaDato("Fin del conteo", `${esc(fa(j.terminado_at))}${dur ? ` · duró ${esc(dur)}` : ""}${j.terminado_por ? ` · ${esc(persona(j.terminado_por))}` : ""}`)}
      ${situacion === "cerrada" ? filaDato("Cierre", `${esc(fa(j.cerrada_at))} · ${esc(persona(j.cerrada_por))}`) : ""}
      ${
        situacion === "cancelada"
          ? filaDato("Cancelación", `${esc(fa(j.cancelada_at))} · ${esc(persona(j.cancelada_por))}${j.motivo_cancelacion ? ` · ${esc(j.motivo_cancelacion)}` : ""}`)
          : ""
      }
      ${filaDato("Participantes", `${num(d.participantes.length)} persona${d.participantes.length === 1 ? "" : "s"} en ${num(grupos)} grupo${grupos === 1 ? "" : "s"}`)}
      ${filaDato(`${sede?.almacen ?? "Almacén"} congelado`, congelado)}
      ${
        productosMovidos === null
          ? ""
          : filaDato(
              "Movimientos en Odoo durante el conteo",
              productosMovidos === 0
                ? "Ninguno"
                : `${num(productosMovidos)} producto${productosMovidos === 1 ? " se movió" : "s se movieron"} en Odoo; ${
                    movidosConDif ? `${num(movidosConDif)} con diferencia` : "ninguno quedó con diferencia"
                  } (ver «Movidos en Odoo durante el conteo»)`,
            )
      }
    </table>`;

  // ── Resumen
  const izquierda = [
    filaResumen("Productos en el inventario", num(r.productos)),
    filaResumen("Resueltos", num(r.resueltos)),
    filaResumen("Quedaron igual que Odoo", num(r.cuadran)),
    filaResumen("Exactitud", r.exactitud === null ? "—" : `${num(r.exactitud)} %`),
    filaResumen("Con diferencia", num(r.con_diferencia)),
    filaResumen("Sobran", `${num(r.sobrantes.unidades)} unid. en ${num(r.sobrantes.productos)} prod.`, "mas"),
    filaResumen("Faltan", `${num(r.faltantes.unidades)} unid. en ${num(r.faltantes.productos)} prod.`, "menos"),
    ...(sinTerminar ? [filaResumen("Sin terminar", num(sinTerminar), "menos")] : []),
  ].join("");
  const derecha = [
    filaResumen("Unidades según Odoo (corte)", num(r.unidades_odoo)),
    filaResumen("Unidades contadas (final)", num(r.unidades_final)),
    filaResumen("Diferencia en unidades", conSigno(difUnidades), difUnidades > 0 ? "mas" : difUnidades < 0 ? "menos" : ""),
    ...(d.conCosto
      ? [
          filaResumen("Valor según Odoo (costo)", usd(r.valor_odoo)),
          filaResumen("Valor final (costo)", usd(r.valor_final)),
          filaResumen("Sobrante / faltante", `${usd(r.sobrantes.valor)} / ${usd(r.faltantes.valor)}`),
          filaResumen(
            "Diferencia en valor",
            usdSigno(Math.round((r.valor_final - r.valor_odoo) * 100) / 100),
            r.valor_final > r.valor_odoo ? "mas" : r.valor_final < r.valor_odoo ? "menos" : "",
          ),
        ]
      : []),
    filaResumen("Unidades dañadas", num(r.danadas)),
    filaResumen("Encontrados fuera de lista", num(r.encontrados)),
    filaResumen("Sin código (no están en Odoo)", r.sin_codigo ? `${num(r.sin_codigo)} (${num(r.unidades_sin_codigo)} unid.)` : "0"),
  ].join("");
  const resumen = `
    <h2>Resumen</h2>
    <div class="resumen"><table>${izquierda}</table><table>${derecha}</table></div>
    ${d.conCosto && r.sin_costo ? `<p class="nota">${num(r.sin_costo)} producto${r.sin_costo === 1 ? "" : "s"} sin costo en Odoo: no suman en los valores.</p>` : ""}
    ${sinTerminar ? `<p class="nota">Hay ${num(sinTerminar)} producto${sinTerminar === 1 ? "" : "s"} sin terminar: el resultado todavía no es el final.</p>` : ""}`;

  // ── Diferencias
  const filasDif = difs
    .map((f, i) => {
      const dif = diferenciaFinal(f)!;
      const valor = d.conCosto && f.costo !== null ? Math.round(dif * f.costo * 100) / 100 : null;
      const m = movido(f);
      const quien = [
        f.conteo_persona ? `Contó ${esc(f.conteo_persona)}${f.conteo_grupo !== null ? ` (G${f.conteo_grupo})` : ""}` : "",
        f.reconteo_persona ? `recontó ${esc(f.reconteo_persona)}${f.reconteo_grupo !== null ? ` (G${f.reconteo_grupo})` : ""}` : "",
      ]
        .filter(Boolean)
        .join(", ");
      return `<tr>
        <td class="n">${i + 1}</td>
        <td>${f.codigo ? `<b>${esc(f.codigo)}</b> ` : ""}${esc(producto(f))}
          ${f.encontrada ? `<div class="nota">Encontrado fuera de lista</div>` : ""}
          ${m ? `<div class="mov">Se movió en Odoo durante el conteo: ${esc(textoMovido(m))}${m.referencias.length ? ` (${esc(m.referencias.join(", "))})` : ""}</div>` : ""}</td>
        <td class="n">${num(f.odoo ?? 0)}</td>
        <td class="n">${f.conteo !== null ? num(f.conteo) : "—"}</td>
        <td class="n">${f.reconteo !== null ? num(f.reconteo) : "—"}</td>
        <td class="n"><b>${num(f.resultado ?? 0)}</b></td>
        <td class="n ${dif > 0 ? "mas" : "menos"}"><b>${conSigno(dif)}</b></td>
        ${d.conCosto ? `<td class="n ${valor !== null ? (valor > 0 ? "mas" : "menos") : ""}">${valor === null ? "sin costo" : usdSigno(valor)}</td>` : ""}
        <td>${esc(resolucion(f))}${quien ? `<div class="nota">${quien}</div>` : ""}</td>
      </tr>`;
    })
    .join("");
  const diferencias = `
    <h2>Diferencias contra Odoo (${num(difs.length)})</h2>
    ${
      difs.length
        ? `<table>
            <thead><tr>
              <th class="n">#</th><th>Producto</th><th class="n">Odoo</th><th class="n">Conteo</th><th class="n">Reconteo</th>
              <th class="n">Final</th><th class="n">Dif.</th>${d.conCosto ? `<th class="n">Valor</th>` : ""}<th>Cómo se resolvió</th>
            </tr></thead>
            <tbody>${filasDif}</tbody>
          </table>`
        : `<p>Ningún producto quedó distinto de Odoo.</p>`
    }`;

  // ── Dañados y sin código
  const tablaDanados = danados.length
    ? `<div class="bloque"><h2>Unidades dañadas (${num(r.danadas)})</h2>
        <table><thead><tr><th>Producto</th><th class="n">Dañadas</th><th>Contó</th></tr></thead><tbody>
        ${danados
          .map(
            (f) =>
              `<tr><td>${f.codigo ? `<b>${esc(f.codigo)}</b> ` : ""}${esc(producto(f))}</td><td class="n">${num(f.danadas)}</td><td>${esc(f.conteo_persona ?? "—")}${f.conteo_grupo !== null ? ` (G${f.conteo_grupo})` : ""}</td></tr>`,
          )
          .join("")}
        </tbody></table></div>`
    : "";
  const tablaSinCodigo = sinCodigo.length
    ? `<div class="bloque"><h2>Productos sin código: no están en Odoo (${num(sinCodigo.length)})</h2>
        <table><thead><tr><th>Descripción</th><th class="n">Contado</th><th>Lo encontró</th></tr></thead><tbody>
        ${sinCodigo
          .map(
            (f) =>
              `<tr><td>${esc(producto(f))}</td><td class="n">${f.resultado !== null ? num(f.resultado) : f.conteo !== null ? num(f.conteo) : "—"}</td><td>${esc(f.conteo_persona ?? "—")}${f.conteo_grupo !== null ? ` (G${f.conteo_grupo})` : ""}</td></tr>`,
          )
          .join("")}
        </tbody></table></div>`
    : "";

  // ── Movidos en Odoo durante el conteo (solo se leyó Odoo)
  const tablaMovidos = filasMovidas.length
    ? `<div class="bloque"><h2>Movidos en Odoo durante el conteo (${num(filasMovidas.length)})</h2>
        <p class="nota">Del corte al fin del conteo. Para estos productos Odoo ya no decía lo mismo que la foto cuando se contaron.</p>
        <table><thead><tr><th>Producto</th><th class="n">Movimiento</th><th>Referencias de Odoo</th><th>Cómo quedó</th></tr></thead><tbody>
        ${filasMovidas
          .map((f) => {
            const m = movido(f)!;
            const dif = diferenciaFinal(f);
            const quedo = dif === null ? ETIQUETA_PRODUCTO[f.estado] : Math.abs(dif) < 1e-6 ? "Igual que Odoo" : `Diferencia ${conSigno(dif)}`;
            return `<tr><td>${f.codigo ? `<b>${esc(f.codigo)}</b> ` : ""}${esc(producto(f))}</td><td class="n">${esc(textoMovido(m))}</td><td>${esc(m.referencias.join(", "))}</td><td>${esc(quedo)}</td></tr>`;
          })
          .join("")}
        </tbody></table></div>`
    : "";

  // ── Participantes
  const nombreGrupo = (g: number | null) => (g === null ? "Sin grupo" : `Grupo ${g}`);
  const rol = (x: "almacenista" | "contador") => (x === "almacenista" ? "Almacenista" : "Contador");
  let participantes = "";
  if (d.participantes.length) {
    if (d.firmaParticipantes) {
      participantes = `<h2>Participantes</h2>
        <table class="firma-tabla"><thead><tr><th>Grupo</th><th>Nombre</th><th>Papel</th><th style="width:16%">C.I.</th><th style="width:28%">Firma</th></tr></thead><tbody>
        ${d.participantes
          .map((p) => `<tr><td>${esc(nombreGrupo(p.grupo))}</td><td>${esc(p.nombre)}</td><td>${rol(p.rol)}</td><td></td><td></td></tr>`)
          .join("")}
        </tbody></table>`;
    } else {
      const porGrupo = new Map<number | null, typeof d.participantes>();
      for (const p of d.participantes) porGrupo.set(p.grupo, [...(porGrupo.get(p.grupo) ?? []), p]);
      participantes = `<h2>Participantes</h2>${[...porGrupo.entries()]
        .map(
          ([g, ps]) =>
            `<p><b>${esc(nombreGrupo(g))}:</b> ${ps.map((p) => `${esc(p.nombre)}${p.rol === "almacenista" ? " (almacenista)" : ""}`).join(", ")}</p>`,
        )
        .join("")}`;
    }
  }

  // ── Observaciones y firmas
  const obs = d.observaciones.trim();
  const observaciones = `<div class="bloque"><h2>Observaciones</h2><div class="obs${obs ? "" : " vacia"}">${esc(obs)}</div></div>`;
  const firmantes = d.firmantes.filter((f) => f.cargo.trim() || f.nombre.trim());
  const firmas = firmantes.length
    ? `<div class="bloque"><h2>Firmas</h2><div class="firmas">${firmantes
        .map(
          (f) => `<div class="firma"><div class="linea">
            <div><b>${f.nombre.trim() ? esc(f.nombre.trim()) : "Nombre: ____________________________"}</b></div>
            <div class="cargo">${esc(f.cargo.trim())}</div>
            <div class="cargo">C.I.: ____________________</div>
          </div></div>`,
        )
        .join("")}</div></div>`
    : "";

  const pie = `<div class="pie">Generada desde el panel SUPRICOM el ${esc(fa(d.generada.at))} por ${esc(persona(d.generada.por))}.
    Jornada N.º ${j.id}. Todo se compara contra la foto de Odoo del corte; este inventario no modifica Odoo.</div>`;

  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
    <title>Acta de inventario físico · ${esc(j.nombre)}</title><style>${CSS}</style></head><body>
    ${cabecera}${declaracion}${datos}${resumen}${diferencias}${tablaMovidos}${tablaDanados}${tablaSinCodigo}${participantes}${observaciones}${firmas}${pie}
    </body></html>`;
}

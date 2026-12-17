/**
 * El tablero de Inteligencia Comercial nació como artefacto de claude.ai y pide
 * todo por `window.claude.use(...)`: el conector de Odoo, la data compartida y
 * la lectura de la tasa USDT. Aquí está lo que lo hace funcionar en el panel
 * sin tocar el HTML: se sirve aislado (CSP sandbox, sin acceso a la sesión del
 * panel) y se le inyecta un `window.claude` que le pasa cada pedido por
 * postMessage a la página del panel (components/inteligencia-negocio/TableroComercial.tsx),
 * la única que llama a las APIs.
 */

export const COLECCIONES = ["mercado_cargas", "fx_tasas", "cruces_usuario", "pm_diario"] as const;
export type Coleccion = (typeof COLECCIONES)[number];
export const esColeccion = (c: unknown): c is Coleccion => (COLECCIONES as readonly unknown[]).includes(c);

/** Marca de los mensajes entre el tablero y la página. */
export const CANAL = "supricom-comercial";

/** Sin `allow-same-origin`: el HTML corre en un origen propio, sin cookies ni APIs del panel. */
export const CSP_TABLERO =
  "sandbox allow-scripts allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox; frame-ancestors 'self'";

const GUION = `(function () {
  var CANAL = ${JSON.stringify(CANAL)}, n = 0, espera = new Map();
  // Los datos van dentro del HTML: no hay archivos data/*.json al lado.
  var fetchReal = window.fetch.bind(window);
  window.fetch = function (u, o) { return typeof u === 'string' && /^data\\//.test(u) ? Promise.resolve(new Response('', { status: 404 })) : fetchReal(u, o); };
  if (window.parent === window) return;
  window.addEventListener('message', function (ev) {
    if (ev.source !== window.parent || !ev.data || ev.data.canal !== CANAL) return;
    if (typeof ev.data.ir === 'string') return ir(ev.data.ir);
    var p = espera.get(ev.data.id); if (!p) return; espera.delete(ev.data.id);
    if (ev.data.error) { var e = new Error(ev.data.error.message || 'error'); Object.assign(e, ev.data.error); p.mal(e); } else p.bien(ev.data.valor);
  });
  // Las secciones van en el menú del panel: el panel dice cuál se ve (ir) y se
  // le avisa cuando alguien cambia de sección desde adentro del tablero.
  var pedida = null;
  function ir(vista) { if (location.hash.slice(1) === vista) return; pedida = vista; location.replace('#' + vista); }
  window.addEventListener('hashchange', function () {
    var vista = location.hash.slice(1); if (vista === pedida) { pedida = null; return; }
    window.parent.postMessage({ canal: CANAL, vista: vista }, '*'); });
  window.parent.postMessage({ canal: CANAL, lista: true }, '*');
  function pedir(accion, datos) { return new Promise(function (bien, mal) { var id = ++n; espera.set(id, { bien: bien, mal: mal }); window.parent.postMessage({ canal: CANAL, id: id, accion: accion, datos: datos }, '*'); }); }
  function doc(d) { return { id: d.id, exists: true, data: function () { return d.datos; } }; }
  function consulta(col, filtros) { return {
    where: function (campo, op, valor) { if (op !== '==') throw new Error('Solo se filtra por igualdad'); return consulta(col, filtros.concat([[campo, valor]])); },
    get: function () { return pedir('leer', { coleccion: col }).then(function (L) { var docs = L.filter(function (d) { return filtros.every(function (f) { return d.datos && d.datos[f[0]] === f[1]; }); }).map(doc); return { docs: docs, empty: !docs.length, size: docs.length }; }); } }; }
  var db = { collection: function (col) { var q = consulta(col, []); q.doc = function (id) { return {
    get: function () { return pedir('leer', { coleccion: col }).then(function (L) { var d = L.find(function (x) { return x.id === id; }); return d ? doc(d) : { id: id, exists: false, data: function () { return undefined; } }; }); },
    set: function (datos) { return pedir('guardar', { coleccion: col, id: id, datos: datos }); },
    delete: function () { return pedir('borrar', { coleccion: col, id: id }); } }; }; return q; } };
  var mcp = { callTool: function (servidor, herramienta, args) {
    if (servidor === 'Odoo') return pedir('odoo', { query: args && args.query });
    if (servidor === 'Firecrawl') return pedir('usdt', {});
    return Promise.reject(Object.assign(new Error('Conector no disponible en el panel'), { code: 'capability_disabled' })); } };
  var cargas = {
    listar: function () { return pedir('cargas', {}); },
    guardar: function (datos, archivo) { return pedir('cargar', { datos: datos, archivo: archivo || null }); },
    renglones: function (id) { return pedir('carga_renglones', { id: id }); },
    original: function (id) { return pedir('carga_original', { id: id }); } };
  window.claude = { use: function (q) { return Promise.resolve(q === 'mcp' ? mcp : q === 'db' ? db : q === 'cargas' ? cargas : null); } };
})();`;

/** Dentro del panel sobran el logo y las pestañas: están en el menú lateral. Los botones quedan a la altura del título. */
const ESTILO = `nav.tabs,.barra .brandbox{display:none!important}body:not(.present) .barra{position:absolute;top:10px;right:0;left:auto;width:auto;background:none;border:0;box-shadow:none;backdrop-filter:none}body:not(.present) .topbar h1{padding-right:340px}@media(max-width:1180px){body:not(.present) .topbar h1{padding-right:160px}}`;

/** El HTML con el puente puesto antes que cualquier otro script. */
export function conPuente(html: string): string {
  const s = `<script>${GUION}</script><style>${ESTILO}</style>`;
  const m = /<head[^>]*>/i.exec(html);
  if (m) return html.slice(0, m.index + m[0].length) + s + html.slice(m.index + m[0].length);
  // Un artefacto puede venir sin <head>: el puente va después del doctype.
  const d = /^\s*(<!doctype[^>]*>)?\s*(<html[^>]*>)?/i.exec(html)![0].length;
  return html.slice(0, d) + s + html.slice(d);
}

/** Qué le falta a un archivo para ser el tablero (null = está bien). */
export function errorTablero(html: string): string | null {
  if (!/<(!doctype html|html|head|body|script|style)\b/i.test(html.slice(0, 4000))) return "El archivo no es una página HTML.";
  if (!/Engine\b/.test(html) || !/id=["']seed["']/.test(html)) return "Este HTML no es el tablero de Inteligencia Comercial (no trae su motor o sus datos).";
  return null;
}

/** La lectura de la tasa, con la forma que el tablero reconoce. `pagina` = HTML de la página de referencia. */
export function textoTasas(pagina: string): string | null {
  const t = pagina
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/(p|div|tr|td|th|h\d|li)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n[\s]*/g, "\n");
  const N = "\\d{1,3}(?:\\.\\d{3})*,\\d{2}";
  const m = new RegExp(`(${N}) ?Bs\\s+Tasa BCV: ?(${N}) ?Bs`).exec(t);
  if (!m) return null;
  const dias = [...t.matchAll(new RegExp(`(\\w{3}), (\\d{1,2}) (\\w{3})\\.?\\s+(${N}) ?Bs`, "g"))].map(
    (d) => `| ${d[1]}, ${d[2]} ${d[3]} | ${d[4]} Bs |`,
  );
  return [`${m[1]} Bs`, "", `Tasa BCV: ${m[2]} Bs`, "", ...dias].join("\n");
}

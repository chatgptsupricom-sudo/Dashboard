/**
 * «Mi cuenta» de la tienda web (odoo/landing/mi-cuenta.html): reglas puras. Sin Odoo ni base de datos;
 * chequeo: `node scripts/check-tienda-web.cjs`.
 *
 * Quién puede tener cuenta: un correo que esté en la ficha de un cliente en Odoo (no del grupo). Crea su
 * acceso con un código que le llega a ese correo y elige su contraseña. Ve solo lo de su empresa: las
 * fichas con ese correo y las que tienen su mismo RIF/RUC, en las tres sedes.
 */

export const SEDE_DE_COMPANIA: Record<number, { id: string; nombre: string }> = {
  9: { id: "valencia", nombre: "Valencia" },
  10: { id: "caracas", nombre: "Caracas" },
  7: { id: "panama", nombre: "Panamá" },
};
export const COMPANIAS_TIENDA = [9, 10, 7];

const CORREO = /^[^\s@<>,;"']+@[^\s@<>,;"']+\.[a-z]{2,}$/i;
export function normalizarCorreo(v: unknown): string | null {
  const c = String(v ?? "").trim().toLowerCase();
  return c.length <= 160 && CORREO.test(c) ? c : null;
}

/** Correos de la empresa: no pueden ser cuenta de cliente (verían lo de los clientes que los tienen cargados). */
export const esCorreoInterno = (correo: string) => /@(supricom\.com\.ve|supricom\.com|supricom\.com\.pa|ofimaster\.com)$/i.test(correo);

/* ------------------------------------------------------------------ Usuarios de la empresa */
/**
 * Quién entra a Mi cuenta: el **titular** es un correo de las fichas de la empresa en Odoo (lo carga su vendedor)
 * y puede invitar a otros de su empresa; un **invitado** entra con el permiso que le dio el titular
 * (lib/tienda-web/clientes/usuarios.ts): «todo» (menos manejar usuarios) o «pedidos» (pedidos, cotizaciones,
 * reclamos y servicio técnico, sin estado de cuenta ni crédito, y sin cambiar el perfil).
 */
export type PermisoInvitado = "todo" | "pedidos";
export type RolCliente = "titular" | PermisoInvitado;
export const PERMISOS_INVITADO: { id: PermisoInvitado; nombre: string; detalle: string }[] = [
  { id: "pedidos", nombre: "Pedidos y cotizaciones", detalle: "Cotiza, sigue los pedidos, hace reclamos y reporta equipos a servicio técnico. No ve el estado de cuenta ni el crédito." },
  { id: "todo", nombre: "Todo", detalle: "Lo mismo, más el estado de cuenta, el crédito y el perfil de la empresa. No puede invitar a otros." },
];
export const esPermisoInvitado = (v: unknown): v is PermisoInvitado => v === "todo" || v === "pedidos";
export const MAX_INVITADOS = 20;
export type AccionCliente = "estado_cuenta" | "editar_perfil" | "usuarios";
/** Lo que puede hacer cada uno. Lo de siempre (pedidos, cotizar, reclamos, servicio técnico) lo pueden todos. */
export function puede(rol: RolCliente, accion: AccionCliente): boolean {
  if (rol === "titular") return true;
  if (accion === "usuarios") return false;
  return rol === "todo";
}
/** Nombre que escribe el titular para su invitado: 2 a 80 caracteres, sin saltos de línea. */
export function nombreInvitado(v: unknown): string | null {
  const n = String(v ?? "").replace(/\s+/g, " ").trim();
  return n.length >= 2 && n.length <= 80 ? n : null;
}

/** Contraseña: 8 a 72 caracteres, con al menos una letra y un número. null = sirve; si no, qué le falta. */
export function problemaContrasena(v: unknown): string | null {
  const c = String(v ?? "");
  if (c.length < 8) return "La contraseña necesita al menos 8 caracteres";
  if (c.length > 72) return "La contraseña puede tener hasta 72 caracteres";
  if (!/[a-zA-ZáéíóúñÁÉÍÓÚÑ]/.test(c) || !/\d/.test(c)) return "La contraseña necesita letras y números";
  return null;
}

/** Código de 6 dígitos (lo genera el servidor con crypto.randomInt). */
export const codigoValido = (v: unknown) => /^\d{6}$/.test(String(v ?? "").trim());

/** RIF/RUC para comparar fichas: sin guiones, puntos ni espacios, en mayúsculas. */
export const claveDocumento = (v: unknown) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Lo que se busca en Odoo para encontrar un RIF/RUC escrito de cualquier forma. RIF de Venezuela: el cuerpo sin la
 * letra ni el dígito verificador («J-31737690-0» y «J317376900» → «31737690»; con todo junto, el tramo de números
 * incluiría el verificador y no se encontraría el escrito con guiones). RUC de Panamá: el tramo de números más largo.
 */
export function nucleoDocumento(v: unknown): string | null {
  const ve = String(v ?? "").toUpperCase().replace(/[\s.]/g, "").match(/^[VJEGP]-?(\d{5,8})-?\d?$/);
  if (ve) return ve[1].length >= 6 ? ve[1] : null;
  const tramos = String(v ?? "").match(/\d+/g) || [];
  const largo = tramos.reduce((a, b) => (b.length > a.length ? b : a), "");
  return largo.length >= 6 ? largo : null;
}

/* ------------------------------------------------------------------ Pedidos */
export type EtapaPedido = "cotizacion" | "confirmado" | "despachado" | "facturado" | "anulado";

/**
 * Etapa de un pedido de Odoo para el cliente, en el orden de SUPRICOM: cotización (borrador o enviada) → confirmado →
 * facturado (invoice_status = invoiced) → despachado (delivery_status = full: lo último, sale con su factura).
 * Lo anulado aparte. En el detalle, «despachado» lo decide el despacho del panel si lo hay (`etapaConDespacho`).
 */
export function etapaPedido(p: { state?: string; delivery_status?: string | false; invoice_status?: string }): EtapaPedido {
  if (p.state === "cancel") return "anulado";
  if (p.state === "draft" || p.state === "sent") return "cotizacion";
  if (p.delivery_status === "full") return "despachado";
  if (p.invoice_status === "invoiced") return "facturado";
  return "confirmado";
}

/**
 * La etapa del detalle de acuerdo con el seguimiento del despacho, para que arriba y abajo digan lo mismo: Almacén
 * valida la orden en Odoo al mandarla al portón (Odoo la da por despachada antes de que salga). Con despachos del
 * panel, «despachado» = salieron todos (Seguridad aprobó); si no, facturado o confirmado.
 */
export function etapaConDespacho(etapaOdoo: EtapaPedido, facturado: boolean, despachos: { hayPanel: boolean; salio: boolean }[]): EtapaPedido {
  if (!["confirmado", "facturado", "despachado"].includes(etapaOdoo)) return etapaOdoo;
  const delPanel = despachos.filter((d) => d.hayPanel);
  if (!delPanel.length) return etapaOdoo;
  if (delPanel.every((d) => d.salio) && (etapaOdoo === "despachado" || delPanel.length === despachos.length)) return "despachado";
  return facturado ? "facturado" : "confirmado";
}
export const NOMBRE_ETAPA: Record<EtapaPedido, string> = {
  cotizacion: "Cotización",
  confirmado: "Confirmado",
  despachado: "Despachado",
  facturado: "Facturado",
  anulado: "Anulado",
};

/* ------------------------------------------------------------------ Facturas */
export type EstadoFactura = "pagada" | "parcial" | "pendiente" | "vencida" | "nota";

/** Estado de una factura para el cliente, con la fecha de hoy (AAAA-MM-DD, Caracas). */
export function estadoFactura(f: { move_type?: string; payment_state?: string; amount_residual?: number; invoice_date_due?: string | false }, hoy: string): EstadoFactura {
  if (f.move_type === "out_refund") return "nota";
  const saldo = Math.abs(Number(f.amount_residual) || 0);
  if (saldo < 0.005 || f.payment_state === "paid" || f.payment_state === "in_payment" || f.payment_state === "reversed") return "pagada";
  if (f.invoice_date_due && f.invoice_date_due < hoy) return "vencida";
  return f.payment_state === "partial" ? "parcial" : "pendiente";
}
export const NOMBRE_ESTADO_FACTURA: Record<EstadoFactura, string> = {
  pagada: "Pagada",
  parcial: "Abono parcial",
  pendiente: "Por pagar",
  vencida: "Vencida",
  nota: "Nota de crédito",
};

/** Días de atraso (o que faltan, en negativo) de un vencimiento contra hoy. */
export function diasDeAtraso(vence: string | false | null | undefined, hoy: string): number | null {
  if (!vence) return null;
  const a = Date.UTC(+vence.slice(0, 4), +vence.slice(5, 7) - 1, +vence.slice(8, 10));
  const b = Date.UTC(+hoy.slice(0, 4), +hoy.slice(5, 7) - 1, +hoy.slice(8, 10));
  return Math.round((b - a) / 86400000);
}

export const redondear = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** Antigüedad de lo que se debe, como en un estado de cuenta: por vencer y tramos de días vencidos. */
export type TramoDeuda = "porVencer" | "d1_30" | "d31_60" | "d61_90" | "d90";
export const TRAMOS_DEUDA: { id: TramoDeuda; nombre: string }[] = [
  { id: "porVencer", nombre: "Por vencer" },
  { id: "d1_30", nombre: "1 a 30 días" },
  { id: "d31_60", nombre: "31 a 60 días" },
  { id: "d61_90", nombre: "61 a 90 días" },
  { id: "d90", nombre: "Más de 90 días" },
];
/** El tramo de una factura según sus días de atraso (null o ≤ 0 = todavía no vence). */
export function tramoDeuda(atraso: number | null | undefined): TramoDeuda {
  const d = Number(atraso) || 0;
  if (d <= 0) return "porVencer";
  if (d <= 30) return "d1_30";
  if (d <= 60) return "d31_60";
  if (d <= 90) return "d61_90";
  return "d90";
}

/** Cuánto se ha despachado de un pedido, de 0 a 100 (por unidades). */
export function avanceDespacho(lineas: { cantidad: number; despachado: number }[]): number {
  const total = lineas.reduce((a, l) => a + Math.max(0, Number(l.cantidad) || 0), 0);
  if (!total) return 0;
  const hecho = lineas.reduce((a, l) => a + Math.min(Math.max(0, Number(l.despachado) || 0), Math.max(0, Number(l.cantidad) || 0)), 0);
  return Math.round((hecho / total) * 100);
}

/* ------------------------------------------------------------------ Perfil editable */
// Lo que el cliente escribe de su empresa en «Mi cuenta» › Perfil (tabla tienda_perfiles). No cambia Odoo:
// lo ve su vendedor para actualizarlo allá.
/** `lat`/`lng`: dónde está en el mapa (opcional; lo marca el cliente con el buscador, su ubicación o el pin). */
/** `id`: propio de la sucursal (lo pone el servidor al guardarla) para enlazarla con su dirección de entrega en Odoo. */
export interface SucursalPerfil { id?: string; nombre: string; direccion: string; contacto: string; telefono: string; lat?: number; lng?: number }
export const idSucursalValido = (v: unknown) => typeof v === "string" && /^[a-z0-9]{8,32}$/.test(v);

/** Coordenadas válidas redondeadas a 6 decimales (~10 cm), o null. Venezuela y Panamá, con holgura. */
export function coordenadas(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  const a = Number(lat);
  const o = Number(lng);
  if (lat === null || lat === undefined || lat === "" || lng === null || lng === undefined || lng === "") return null;
  if (!Number.isFinite(a) || !Number.isFinite(o) || a < -5 || a > 20 || o < -90 || o > -55) return null;
  return { lat: Math.round(a * 1e6) / 1e6, lng: Math.round(o * 1e6) / 1e6 };
}

/** La red social de un enlace por su dominio (para mover un enlace pegado en otro campo al suyo). null = no es de una red. */
export function redDeEnlace(v: unknown): Exclude<RedSocial, "web"> | null {
  const t = String(v ?? "").trim();
  if (!/[./]/.test(t)) return null;
  let host = "";
  try { host = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).hostname.toLowerCase().replace(/^(www\.|m\.)/, ""); } catch { return null; }
  for (const r of REDES) if (r.hosts.some((h) => host === h || host.endsWith(`.${h}`))) return r.id as Exclude<RedSocial, "web">;
  return null;
}

/**
 * Las redes sociales enlazadas en el HTML de una página (el pie de casi toda web las tiene). Solo perfiles: se
 * descartan los botones de compartir, publicaciones sueltas y la propia página de la red. Una por red, la primera.
 */
export function redesEnHtml(html: string): Partial<Record<RedSocial, string>> {
  const out: Partial<Record<RedSocial, string>> = {};
  const hrefs = String(html || "").match(/href\s*=\s*["']([^"'<>\s]{8,300})["']/gi) || [];
  const NO_PERFIL = /\/(sharer|share|intent|dialog|plugins|p|reel|reels|tv|stories|watch|hashtag|explore|status|posts|photo|video|events|groups|login|signup|home)(\/|\.php|$|\?)/i;
  for (const h of hrefs) {
    const url = h.replace(/^href\s*=\s*["']|["']$/gi, "").replace(/&amp;/g, "&");
    const red = redDeEnlace(url);
    if (!red || out[red]) continue;
    let u: URL;
    try { u = new URL(url); } catch { continue; }
    if (NO_PERFIL.test(u.pathname) || u.pathname.split("/").filter(Boolean).length === 0) continue;
    if (red !== "facebook" || !/profile\.php/.test(u.pathname)) u.search = "";
    u.hash = "";
    const limpio = enlaceRed(red, u.toString());
    if (limpio) out[red] = limpio;
  }
  return out;
}
export interface RazonPerfil { razon: string; rif: string; sucursales: SucursalPerfil[] }
export type RedSocial = "instagram" | "facebook" | "tiktok" | "x" | "linkedin" | "web";
export interface DatosPerfil { nombre: string; razones: RazonPerfil[]; redes: Partial<Record<RedSocial, string>> }

export const MAX_RAZONES = 10;
export const MAX_SUCURSALES = 30;
export const REDES: { id: RedSocial; nombre: string; hosts: string[]; base: string }[] = [
  { id: "instagram", nombre: "Instagram", hosts: ["instagram.com"], base: "https://instagram.com/" },
  { id: "facebook", nombre: "Facebook", hosts: ["facebook.com", "fb.com"], base: "https://facebook.com/" },
  { id: "tiktok", nombre: "TikTok", hosts: ["tiktok.com"], base: "https://tiktok.com/@" },
  { id: "x", nombre: "X (Twitter)", hosts: ["x.com", "twitter.com"], base: "https://x.com/" },
  { id: "linkedin", nombre: "LinkedIn", hosts: ["linkedin.com"], base: "https://linkedin.com/company/" },
  { id: "web", nombre: "Página web", hosts: [], base: "" },
];

const textoLimpio = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** RIF (Venezuela: J-12345678-9) o RUC (Panamá: 155612345-2-2021, 8-123-456): normalizado en mayúsculas. null = no parece uno. */
export function rifValido(v: unknown): string | null {
  const t = String(v ?? "").toUpperCase().replace(/\s+/g, "").replace(/\./g, "");
  if (!t || t.length > 25) return null;
  // 8 números y el dígito verificador: «J317376900» → «J-31737690-0».
  const ve = t.match(/^([VJEGP])-?(\d{5,8})-?(\d)?$/);
  if (ve) return `${ve[1]}-${ve[2]}${ve[3] ? `-${ve[3]}` : ""}`;
  if (/^[0-9A-Z]{1,12}(-[0-9A-Z]{1,10}){1,4}$/.test(t) && (t.match(/\d/g) || []).length >= 5) return t;
  return null;
}

/**
 * Una red social como enlace https. Acepta el usuario (@tienda o tienda) o el enlace completo; el enlace tiene
 * que ser de esa red (la web, cualquier sitio). "" = vacío; null = no sirve.
 */
export function enlaceRed(red: RedSocial, v: unknown): string | null {
  let t = String(v ?? "").trim();
  if (!t) return "";
  if (t.length > 200) return null;
  const def = REDES.find((r) => r.id === red);
  if (!def) return null;
  const pareceUrl = /^[a-z][a-z0-9+.-]*:/i.test(t) || /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(t);
  if (!pareceUrl) {
    if (red === "web") return null;
    const usuario = t.replace(/^@/, "");
    if (!/^[A-Za-z0-9._-]{1,60}$/.test(usuario)) return null;
    return def.base + usuario;
  }
  if (!/^https?:\/\//i.test(t)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return null; // javascript:, mailto:, data:…
    t = `https://${t}`;
  }
  let u: URL;
  try { u = new URL(t); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password) return null;
  const host = u.hostname.toLowerCase().replace(/^(www\.|m\.)/, "");
  if (def.hosts.length && !def.hosts.some((h) => host === h || host.endsWith(`.${h}`))) return null;
  if (!def.hosts.length && !/\.[a-z]{2,}$/i.test(host)) return null;
  u.protocol = "https:";
  if (def.hosts.length) u.hostname = host; // sin www. ni m.
  return u.toString().replace(/\/$/, "");
}

/** Teléfono: al menos 7 dígitos; se guarda como lo escribió (sin letras raras). */
export const telefonoValido = (v: unknown) => {
  const t = textoLimpio(v, 30);
  return /^[+\d\s().\-\/]+$/.test(t) && (t.match(/\d/g) || []).length >= 7 ? t : null;
};

export type ResultadoPerfil = { ok: true; datos: DatosPerfil } | { ok: false; error: string; campo: string };

/**
 * Valida y limpia lo que manda la pantalla. Mínimo una razón social, y cada razón social con al menos una
 * sucursal. El campo con error va como ruta («razones.0.sucursales.1.telefono») para que la pantalla lo marque.
 */
export function validarPerfil(c: any): ResultadoPerfil {
  const mal = (campo: string, error: string): ResultadoPerfil => ({ ok: false, campo, error });
  const nombre = textoLimpio(c?.nombre, 120);
  if (nombre.length < 2) return mal("nombre", "Escribe el nombre del cliente o de la empresa");
  const razonesIn = Array.isArray(c?.razones) ? c.razones : [];
  if (!razonesIn.length) return mal("razones", "Agrega al menos una razón social");
  if (razonesIn.length > MAX_RAZONES) return mal("razones", `Puedes tener hasta ${MAX_RAZONES} razones sociales`);
  const razones: RazonPerfil[] = [];
  const vistos = new Set<string>();
  const idsVistos = new Set<string>();
  for (let i = 0; i < razonesIn.length; i++) {
    const r = razonesIn[i] || {};
    const p = `razones.${i}`;
    const razon = textoLimpio(r.razon, 160);
    if (razon.length < 2) return mal(`${p}.razon`, `Escribe la razón social ${razonesIn.length > 1 ? `n.º ${i + 1}` : ""}`.trim());
    const rif = rifValido(r.rif);
    if (!rif) return mal(`${p}.rif`, `Revisa el RIF de ${razon}: por ejemplo J-12345678-9`);
    const clave = claveDocumento(rif);
    if (vistos.has(clave)) return mal(`${p}.rif`, `El RIF ${rif} está repetido`);
    vistos.add(clave);
    const sucIn = Array.isArray(r.sucursales) ? r.sucursales : [];
    if (!sucIn.length) return mal(`${p}.sucursales`, `${razon} necesita al menos una sucursal`);
    if (sucIn.length > MAX_SUCURSALES) return mal(`${p}.sucursales`, `Puedes tener hasta ${MAX_SUCURSALES} sucursales por razón social`);
    const sucursales: SucursalPerfil[] = [];
    for (let j = 0; j < sucIn.length; j++) {
      const s = sucIn[j] || {};
      const q = `${p}.sucursales.${j}`;
      const cual = `la sucursal ${j + 1} de ${razon}`;
      const nombreS = textoLimpio(s.nombre, 80);
      if (nombreS.length < 2) return mal(`${q}.nombre`, `Ponle un nombre a ${cual} (por ejemplo «Principal»)`);
      const direccion = textoLimpio(s.direccion, 300);
      if (direccion.length < 8) return mal(`${q}.direccion`, `Escribe la dirección de ${cual}`);
      const contacto = textoLimpio(s.contacto, 80);
      if (contacto.length < 2) return mal(`${q}.contacto`, `Escribe el nombre de contacto de ${cual}`);
      const telefono = telefonoValido(s.telefono);
      if (!telefono) return mal(`${q}.telefono`, `Revisa el teléfono de ${cual}: necesita al menos 7 números`);
      // La ubicación nunca traba el guardado: si viene mal, se ignora.
      const punto = coordenadas(s.lat, s.lng);
      const id = idSucursalValido(s.id) && !idsVistos.has(s.id) ? (s.id as string) : undefined;
      if (id) idsVistos.add(id);
      sucursales.push({ ...(id ? { id } : {}), nombre: nombreS, direccion, contacto, telefono, ...(punto || {}) });
    }
    razones.push({ razon, rif, sucursales });
  }
  const redes: Partial<Record<RedSocial, string>> = {};
  for (const red of REDES) {
    const v = enlaceRed(red.id, c?.redes?.[red.id]);
    if (v === null) return mal(`redes.${red.id}`, red.id === "web" ? "Revisa la dirección de tu página web" : `Revisa tu ${red.nombre}: escribe tu usuario o el enlace de tu perfil`);
    if (v) redes[red.id] = v;
  }
  return { ok: true, datos: { nombre, razones, redes } };
}

/** Logo: PNG, JPEG o WebP (por sus primeros bytes, no por lo que diga el nombre), hasta 400 KB. */
export const LOGO_MAX_BYTES = 400 * 1024;
export function tipoDeImagen(b: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

/**
 * Qué cambió entre dos versiones del perfil, en frases cortas para el historial del panel
 * («Agregó la razón social X (J-…)», «Cambió el teléfono de la sucursal Principal de X»…).
 * antes = null: la primera vez que lo guardó.
 */
export function resumenCambios(antes: DatosPerfil | null, despues: DatosPerfil): string[] {
  if (!antes) {
    const suc = despues.razones.reduce((a, r) => a + r.sucursales.length, 0);
    return [`Guardó su perfil por primera vez: ${despues.razones.length} ${despues.razones.length === 1 ? "razón social" : "razones sociales"} y ${suc} ${suc === 1 ? "sucursal" : "sucursales"}`];
  }
  const out: string[] = [];
  if (antes.nombre !== despues.nombre) out.push(`Cambió el nombre del cliente: «${antes.nombre}» → «${despues.nombre}»`);
  const porRif = (d: DatosPerfil) => new Map(d.razones.map((r) => [claveDocumento(r.rif), r]));
  const a = porRif(antes);
  const b = porRif(despues);
  for (const [k, r] of b) if (!a.has(k)) out.push(`Agregó la razón social ${r.razon} (${r.rif}) con ${r.sucursales.length} ${r.sucursales.length === 1 ? "sucursal" : "sucursales"}`);
  for (const [k, r] of a) if (!b.has(k)) out.push(`Quitó la razón social ${r.razon} (${r.rif})`);
  const CAMPOS: [keyof SucursalPerfil, string][] = [["direccion", "la dirección"], ["contacto", "el contacto"], ["telefono", "el teléfono"]];
  for (const [k, rb] of b) {
    const ra = a.get(k);
    if (!ra) continue;
    if (ra.razon !== rb.razon) out.push(`Cambió la razón social «${ra.razon}» → «${rb.razon}» (${rb.rif})`);
    const sa = new Map(ra.sucursales.map((s) => [s.nombre.toLowerCase(), s]));
    const sb = new Map(rb.sucursales.map((s) => [s.nombre.toLowerCase(), s]));
    for (const [n, s] of sb) {
      const previa = sa.get(n);
      if (!previa) { out.push(`Agregó la sucursal ${s.nombre} de ${rb.razon}`); continue; }
      const cambios = CAMPOS.filter(([c]) => previa[c] !== s[c]).map(([, t]) => t);
      if (previa.lat !== s.lat || previa.lng !== s.lng) cambios.push(s.lat === undefined ? "quitó la ubicación en el mapa" : "la ubicación en el mapa");
      if (cambios.length) out.push(`Cambió ${cambios.join(", ").replace(/, ([^,]*)$/, " y $1")} de la sucursal ${s.nombre} de ${rb.razon}`);
    }
    for (const [n, s] of sa) if (!sb.has(n)) out.push(`Quitó la sucursal ${s.nombre} de ${rb.razon}`);
  }
  for (const red of REDES) {
    const va = antes.redes?.[red.id] || "";
    const vb = despues.redes?.[red.id] || "";
    if (va === vb) continue;
    out.push(!va ? `Agregó su ${red.nombre}` : !vb ? `Quitó su ${red.nombre}` : `Cambió su ${red.nombre}`);
  }
  return out;
}

/* ------------------------------------------------------------------ Precios de su lista */
/**
 * Un precio de 0,01 o menos no es un precio: es de relleno en la lista (dic-2026: 16 en Valencia, 5 en Caracas, 21 en
 * Panamá). No se le muestra al cliente; se cotiza como uno sin precio y sale en «Precios faltantes de la tienda».
 */
export const PRECIO_SIMBOLICO = 0.01;

/** Renglón de `product.pricelist.item` como se lee de Odoo (solo los de precio fijo). */
export interface ItemLista {
  applied_on: string;
  product_tmpl_id: [number, string] | false;
  product_id: [number, string] | false;
  fixed_price: number;
  min_quantity: number;
  date_start: string | false;
  date_end: string | false;
}

/**
 * El precio de cada producto (product.template) en la lista del cliente: el del producto o, si la lista lo
 * tiene por variante, el más bajo de sus variantes. Solo precio fijo mayor que 0,01, vigente hoy y desde una
 * unidad; lo demás (sin precio en la lista) se cotiza con el vendedor. `plantillaDe`: variante → producto.
 */
export function preciosDeLista(items: ItemLista[], plantillaDe: Map<number, number>, hoy: string): Record<number, number> {
  const porProducto: Record<number, number> = {};
  const porVariante: Record<number, number> = {};
  for (const it of items) {
    const precio = Number(it.fixed_price);
    if (!(precio > PRECIO_SIMBOLICO) || Number(it.min_quantity) > 1) continue;
    if (it.date_start && String(it.date_start).slice(0, 10) > hoy) continue;
    if (it.date_end && String(it.date_end).slice(0, 10) < hoy) continue;
    if (it.applied_on === "1_product" && it.product_tmpl_id) {
      const id = it.product_tmpl_id[0];
      porProducto[id] = id in porProducto ? Math.min(porProducto[id], precio) : precio;
    } else if (it.applied_on === "0_product_variant" && it.product_id) {
      const id = plantillaDe.get(it.product_id[0]);
      if (id) porVariante[id] = id in porVariante ? Math.min(porVariante[id], precio) : precio;
    }
  }
  // La variante manda sobre el producto (en Odoo, la regla más específica gana).
  const todos = { ...porProducto, ...porVariante };
  return Object.fromEntries(Object.entries(todos).map(([k, v]) => [k, Math.round(v * 100) / 100]));
}

/* ------------------------------------------------------------------ Cotización directa a Odoo */
export const MAX_LINEAS_COTIZACION = 200;
export const MAX_CANTIDAD_COTIZACION = 99999;
export interface LineaCotizacion { codigo: string; cantidad: number }
export interface DatosCotizacion { sede: string; lineas: LineaCotizacion[]; nota: string; clave: string }

/**
 * Lo que manda la tienda al enviar la cotización: la sede, los códigos con su cantidad (los mismos del carrito;
 * un código que no está en Odoo llega igual y queda «por revisar»), una nota opcional y una clave que la tienda
 * genera por envío para que un doble clic o un reintento no creen dos cotizaciones. Códigos repetidos se suman.
 */
export function validarCotizacion(c: any): { ok: true; datos: DatosCotizacion } | { ok: false; error: string } {
  const sede = String(c?.sede || "");
  if (!Object.values(SEDE_DE_COMPANIA).some((s) => s.id === sede)) return { ok: false, error: "Elige la sede de la cotización" };
  const clave = String(c?.clave || "");
  if (!/^[A-Za-z0-9-]{8,64}$/.test(clave)) return { ok: false, error: "Vuelve a intentarlo" };
  const entrada = Array.isArray(c?.lineas) ? c.lineas : [];
  const porCodigo = new Map<string, number>();
  for (const l of entrada) {
    const codigo = String(l?.codigo ?? "").replace(/\s+/g, " ").trim().toUpperCase().slice(0, 60);
    const cantidad = Math.floor(Number(l?.cantidad));
    if (!codigo || !Number.isFinite(cantidad) || cantidad < 1) continue;
    porCodigo.set(codigo, Math.min(MAX_CANTIDAD_COTIZACION, (porCodigo.get(codigo) || 0) + cantidad));
  }
  if (!porCodigo.size) return { ok: false, error: "Agrega al menos un producto a tu cotización" };
  if (porCodigo.size > MAX_LINEAS_COTIZACION) return { ok: false, error: `Tu cotización puede tener hasta ${MAX_LINEAS_COTIZACION} productos` };
  const nota = String(c?.nota ?? "").replace(/\r\n/g, "\n").trim().slice(0, 1000);
  return { ok: true, datos: { sede, lineas: [...porCodigo].map(([codigo, cantidad]) => ({ codigo, cantidad })), nota, clave } };
}

/* ------------------------------------------------------------------ Seguimiento de las cotizaciones de la tienda */
/**
 * En qué va una cotización que el cliente envió desde la tienda, para avisarle por correo cuando cambia:
 * recibida (borrador: el vendedor la revisa) → lista (el vendedor se la envió con los precios finales: la puede
 * aceptar) → confirmada → despachada (todo entregado) → facturada; o anulada.
 */
export const HITOS_PEDIDO = ["recibida", "lista", "confirmada", "despachada", "facturada"] as const;
export type HitoPedido = (typeof HITOS_PEDIDO)[number] | "anulada";

export function hitoPedido(p: { state?: string; delivery_status?: string | false; invoice_status?: string }): HitoPedido {
  if (p.state === "cancel") return "anulada";
  if (p.state === "draft") return "recibida";
  if (p.state === "sent") return "lista";
  if (p.invoice_status === "invoiced") return "facturada";
  if (p.delivery_status === "full") return "despachada";
  return "confirmada";
}

/**
 * El aviso que toca mandar, o null. Solo hacia adelante (si saltó varios pasos entre dos revisiones, solo el
 * último); «anulada» una sola vez; nada después de facturada o anulada.
 */
export function avisoPendiente(ultimo: string | null | undefined, actual: HitoPedido): HitoPedido | null {
  const previo = (ultimo || "recibida") as HitoPedido;
  if (previo === "anulada" || previo === "facturada") return null;
  if (actual === "anulada") return "anulada";
  const rango = (h: HitoPedido) => HITOS_PEDIDO.indexOf(h as (typeof HITOS_PEDIDO)[number]);
  return rango(actual) > rango(previo) ? actual : null;
}

/* ------------------------------------------------------------------ Crédito del cliente */
/**
 * Su crédito en una sede: cupo (límite de Odoo), usado (lo que debe; un saldo a favor no suma cupo), disponible
 * (lo que le queda, nunca negativo), excedido (lo que se pasó) y % de uso. Sin cupo = compra de contado.
 */
export function resumenCredito(cupo: number, usado: number) {
  const c = Math.max(0, Number(cupo) || 0);
  const u = Math.max(0, Number(usado) || 0);
  const r = (n: number) => Math.round(n * 100) / 100;
  return {
    cupo: r(c),
    usado: r(u),
    disponible: r(Math.max(0, c - u)),
    excedido: r(Math.max(0, u - c)),
    usoPct: c > 0 ? Math.round((u / c) * 1000) / 10 : null,
    conCredito: c > 0,
  };
}

/* ------------------------------------------------------------------ Seguimiento del despacho */
/** Lo que el panel sabe de un despacho (fila de `seguridad_mercancia`, egreso), para el cliente. */
export interface DespachoPanel {
  etapa: string | null;
  tipo_entrega: string | null;
  armado_inicio_at: string | null;
  despacho_asignado_at: string | null;
  despachado: number | null;
  verificado_at: string | null;
  decision_seguridad: string | null;
  creado: string | null;
  /**
   * Método de retiro del pedido (`ventas_metodo_retiro.metodo`): con «transporte» (o la «encomienda» de antes, que
   * es lo mismo) el egreso es «puerta», pero lo que sale es el transporte del cliente, no un retiro en la sucursal.
   */
  metodo?: string | null;
  /** Del mismo método: la ruta y la compañía del transporte. Ni el chofer ni la placa van al cliente (dic-2026). */
  ruta?: string | null;
  agencia?: string | null;
}
export interface PasoDespacho { nombre: string; estado: "hecho" | "actual" | "pendiente"; fecha: string }

const MODO_DESPACHO: Record<string, string> = { ruta: "Por nuestra ruta", puerta: "Retiro en la sucursal", transporte: "Por tu transporte" };
const ETAPAS_LISTO = ["por_asignar_despacho", "por_verificar", "por_calificar", "cerrado"];

/**
 * Los pasos que ve el cliente en «Mi cuenta» para un despacho: recibido → preparando → listo para salir → salió
 * (o «Lo retiraste» / «Entregado a tu transporte»). Sale de las etapas del egreso del panel (Almacén arma y asigna,
 * Seguridad aprueba en el portón: lib/seguridad/egresoFlujo.ts). Un despacho que Seguridad canceló no salió.
 */
export function pasosDespacho(d: DespachoPanel): { modo: string; pasos: PasoDespacho[]; transporte: string } {
  const etapa = d.etapa || "por_armar";
  const salio = Number(d.despachado) === 1 && d.decision_seguridad !== "cancelar";
  const listo = salio || ETAPAS_LISTO.includes(etapa);
  const preparando = listo || Boolean(d.armado_inicio_at) || ["armando", "pre_despacho", "por_empaquetar"].includes(etapa);
  // La encomienda (egresos de antes) y el transporte externo son lo mismo: lo lleva el transporte del cliente.
  const porTransporte = d.metodo === "transporte" || d.metodo === "encomienda" || d.tipo_entrega === "encomienda";
  const tipo = porTransporte ? "transporte" : d.tipo_entrega || "";
  const nombreSalida = tipo === "puerta" ? "Lo retiraste" : tipo === "transporte" ? "Entregado a tu transporte" : "Salió a entregarse";
  const nombreListo = tipo === "puerta" || tipo === "transporte" ? "Listo para retirar" : "Listo para salir";
  const marca = (hecho: boolean, actual: boolean): PasoDespacho["estado"] => (hecho ? "hecho" : actual ? "actual" : "pendiente");
  const dia = (t: string | null) => (t ? String(t).replace("T", " ").slice(0, 16) : "");
  const pasos: PasoDespacho[] = [
    { nombre: "Recibimos tu pedido", estado: "hecho", fecha: dia(d.creado) },
    { nombre: "Preparando tu pedido", estado: marca(listo, preparando), fecha: dia(d.armado_inicio_at) },
    { nombre: nombreListo, estado: marca(salio, listo), fecha: dia(d.despacho_asignado_at) },
    { nombre: nombreSalida, estado: salio ? "hecho" : "pendiente", fecha: salio ? dia(d.verificado_at) : "" },
  ];
  // Si ya salió, el paso «listo» queda hecho; el actual es el primero que no está hecho.
  // Cuál ruta o cuál transporte; ni el chofer ni la placa (decidido dic-2026, igual que en el aviso «salió»).
  const transporte = tipo === "ruta" && d.ruta ? `Ruta: ${d.ruta}` : tipo === "transporte" && d.agencia ? `Transporte: ${d.agencia}` : "";
  return { modo: MODO_DESPACHO[tipo] || "", pasos, transporte };
}

/* ------------------------------------------------------------------ Aviso de despacho */
/**
 * Cómo salió un despacho, para el correo «salió» (lib/tienda-web/clientes/avisoDespacho.ts): sale del método de
 * retiro que cargó el vendedor (`ventas_metodo_retiro.metodo`) y, si no hay, del tipo de entrega del egreso.
 * Ni el chofer ni la placa van al cliente (decidido dic-2026).
 */
export type SalidaDespacho = "ruta" | "sucursal" | "transporte";
export function salidaDespacho(metodo: string | null | undefined, tipoEntrega: string | null | undefined): SalidaDespacho {
  // La encomienda ya no existe (dic-2026): es transporte externo, también la de los pedidos y egresos de antes.
  if (metodo === "encomienda" || metodo === "transporte") return "transporte";
  if (metodo === "ruta" || metodo === "sucursal") return metodo;
  if (tipoEntrega === "encomienda") return "transporte";
  if (tipoEntrega === "ruta") return "ruta";
  return "sucursal"; // "puerta" o sin dato: lo retiró en la sucursal
}

/** Quién recibe el aviso de una empresa: los usuarios de Mi cuenta que ya crearon su acceso, sin repetir ni internos. */
export function destinatariosDespacho(usuarios: { correo: string; activo: boolean }[]): string[] {
  const vistos = new Set<string>();
  for (const u of usuarios) {
    const c = String(u.correo || "").trim().toLowerCase();
    if (u.activo && c.includes("@") && !esCorreoInterno(c)) vistos.add(c);
  }
  return [...vistos];
}

/* ------------------------------------------------------------------ Pagos reportados */
/**
 * El cliente avisa desde Mi cuenta que pagó unas facturas (lib/tienda-web/clientes/pagos.ts); Cuentas por Cobrar lo
 * revisa en el panel y lo aplica o lo rechaza (lib/cxc/pagosReportados.ts).
 */
export const METODOS_PAGO = [
  { id: "transferencia", nombre: "Transferencia" },
  { id: "pago_movil", nombre: "Pago Móvil" },
  { id: "zelle", nombre: "Zelle" },
  { id: "binance", nombre: "Binance" },
  { id: "deposito", nombre: "Depósito" },
  { id: "efectivo", nombre: "Efectivo" },
  { id: "otro", nombre: "Otro" },
] as const;
export type MetodoPago = (typeof METODOS_PAGO)[number]["id"];
export const MONEDAS_PAGO = ["USD", "VES", "USDT"] as const;
export type EstadoPago = "por_revisar" | "aplicado" | "rechazado";
export const NOMBRE_ESTADO_PAGO: Record<EstadoPago, string> = { por_revisar: "En revisión", aplicado: "Aplicado", rechazado: "Rechazado" };
export const MIMES_COMPROBANTE = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export const MAX_COMPROBANTE_BYTES = 6 * 1024 * 1024;
export const MAX_FACTURAS_PAGO = 30;
/** Hasta cuántos días atrás se puede reportar un pago. */
export const DIAS_PAGO_ATRAS = 120;

export interface DatosPago {
  companyId: number;
  facturas: number[];
  monto: number;
  moneda: (typeof MONEDAS_PAGO)[number];
  fecha: string;
  referencia: string;
  metodo: MetodoPago;
  banco: string;
  nota: string;
  archivo: { nombre: string; mime: string; datos: Buffer } | null;
}

const COMPANIA_DE_SEDE: Record<string, number> = { valencia: 9, caracas: 10, panama: 7 };
const sumarDiasIso = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/** Referencia como se compara: sin espacios, guiones ni ceros adelante, en mayúsculas. */
export const referenciaNormal = (r: unknown) => String(r ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^0+/, "");

/** Valida lo que manda Mi cuenta al reportar un pago. `hoy` = AAAA-MM-DD de Caracas. */
export function validarPago(c: any, hoy: string): { ok: true; datos: DatosPago } | { ok: false; error: string; campo?: string } {
  const companyId = COMPANIA_DE_SEDE[String(c?.sede ?? "")];
  if (!companyId) return { ok: false, error: "Elige la sede de las facturas", campo: "sede" };
  const facturas = [...new Set((Array.isArray(c?.facturas) ? c.facturas : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0))] as number[];
  if (!facturas.length) return { ok: false, error: "Marca al menos una factura", campo: "facturas" };
  if (facturas.length > MAX_FACTURAS_PAGO) return { ok: false, error: `Puedes marcar hasta ${MAX_FACTURAS_PAGO} facturas por pago`, campo: "facturas" };
  const monto = Math.round(Number(String(c?.monto ?? "").replace(",", ".")) * 100) / 100;
  if (!(monto > 0) || monto > 10_000_000) return { ok: false, error: "Escribe el monto que pagaste", campo: "monto" };
  const moneda = String(c?.moneda || "USD").toUpperCase() as DatosPago["moneda"];
  if (!(MONEDAS_PAGO as readonly string[]).includes(moneda)) return { ok: false, error: "Elige la moneda del pago", campo: "moneda" };
  const fecha = String(c?.fecha ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(fecha))) return { ok: false, error: "Escribe la fecha del pago", campo: "fecha" };
  if (fecha > sumarDiasIso(hoy, 1)) return { ok: false, error: "La fecha del pago no puede ser futura", campo: "fecha" };
  if (fecha < sumarDiasIso(hoy, -DIAS_PAGO_ATRAS)) return { ok: false, error: `Para un pago de hace más de ${DIAS_PAGO_ATRAS} días, escríbele a tu vendedor`, campo: "fecha" };
  const metodo = String(c?.metodo ?? "") as MetodoPago;
  if (!METODOS_PAGO.some((m) => m.id === metodo)) return { ok: false, error: "Elige cómo pagaste", campo: "metodo" };
  const referencia = String(c?.referencia ?? "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (metodo !== "efectivo" && referenciaNormal(referencia).length < 3) return { ok: false, error: "Escribe la referencia del pago", campo: "referencia" };
  const banco = String(c?.banco ?? "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 80);
  const nota = String(c?.nota ?? "").replace(/[<>]/g, "").replace(/\r\n/g, "\n").trim().slice(0, 500);
  let archivo: DatosPago["archivo"] = null;
  const a = c?.archivo;
  if (a && a.datos) {
    const mime = String(a.mime || "");
    if (!(MIMES_COMPROBANTE as readonly string[]).includes(mime)) return { ok: false, error: "El comprobante tiene que ser una foto (JPG, PNG) o un PDF", campo: "archivo" };
    const datos = Buffer.from(String(a.datos), "base64");
    if (!datos.length) return { ok: false, error: "No pudimos leer el comprobante. Vuelve a elegirlo.", campo: "archivo" };
    if (datos.length > MAX_COMPROBANTE_BYTES) return { ok: false, error: "El comprobante pesa más de 6 MB", campo: "archivo" };
    archivo = { nombre: String(a.nombre || "comprobante").replace(/[^\w.\- ]+/g, "_").slice(0, 120), mime, datos };
  }
  if (!archivo && metodo !== "efectivo") return { ok: false, error: "Adjunta el comprobante del pago", campo: "archivo" };
  return { ok: true, datos: { companyId, facturas, monto, moneda, fecha, referencia, metodo, banco, nota, archivo } };
}

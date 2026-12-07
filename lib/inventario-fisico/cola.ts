import { CABECERA_TELEFONO, type ProductoCatalogo } from "@/lib/inventario-fisico/tipos";

/**
 * Lo que el teléfono guarda mientras cuenta (en el navegador), para que no
 * se pierda nada si se va la señal, se cierra la pestaña o se apaga:
 *
 * - Llave (`inv:telefono`): la que dio el servidor al escanear el QR y la
 *   jornada. Es lo único que identifica a la persona: sin ella hay que volver
 *   a escanear (y sale como otra persona).
 * - Cola (`inv:p<llave>:cola`): cantidades y anulaciones por enviar, en el
 *   orden en que se hicieron (anular va después de crear).
 * - Registro (`inv:p<llave>:registro`): todo lo que este teléfono anotó y
 *   anuló en cada producto, enviado o no. Al decir «Listo» se manda entero
 *   para que el servidor compruebe que no le falta nada.
 * - Rechazadas (`inv:p<llave>:rechazadas`): lo que el servidor no aceptó (el
 *   producto ya no estaba a su nombre…), para mostrarlo.
 * - Sin enviar de un teléfono que sacaron (`inv:huerfanas`).
 * - Fotos de lo dañado y catálogo de productos: IndexedDB (pesan más).
 *
 * Sin señal se puede seguir anotando lo que ya se tiene en mano; tomar otro
 * producto y decir «Listo» necesitan señal (el servidor reparte y comprueba).
 */

// ─── Tipos ───────────────────────────────────────────────────────────────

export type SesionTelefono = { token: string; jornada_id: number; entro_at: string };

/** Lo que va al servidor más el nombre del producto para mostrar (`etiqueta`). */
export type OpEntrada = {
  tipo: "entrada";
  uuid: string;
  tarea_id: number;
  cantidad: number;
  danado: boolean;
  nota: string | null;
  cajas: number | null;
  por_caja: number | null;
  sueltas: number | null;
  contado_at: string;
  etiqueta: string;
};

export type OpAnular = {
  tipo: "anular";
  uuid: string;
  entrada_uuid: string;
  motivo: string;
  tarea_id: number;
  at: string;
};

export type Op = OpEntrada | OpAnular;

/** Por producto: lo creado (por uuid) y lo anulado (por uuid de la entrada anulada). */
export type RegistroTarea = { creadas: Record<string, OpEntrada>; anuladas: Record<string, OpAnular> };
type Registro = Record<string, RegistroTarea>;

export type Rechazada = {
  uuid: string;
  tipo: "entrada" | "anular" | "foto";
  tarea_id: number | null;
  texto: string;
  error: string;
  codigo: string | null;
  at: string;
  visto: boolean;
};

export type Huerfana = { texto: string; at: string };

/** Resultado de cada operación (igual que `ResultadoOp` del servidor). */
type ResultadoOp = { uuid: string; ok: boolean; repetida?: boolean; codigo?: string; error?: string; definitivo?: boolean };

export type ResultadoEnvio = {
  enviadas: number;
  pendientes: number;
  rechazadas: number;
  /** sin_red: no hubo conexión; llave: el servidor ya no reconoce al teléfono (lo sacaron o terminó). */
  error: null | "sin_red" | "llave" | "servidor";
  codigo?: string;
  mensaje?: string;
};

// ─── localStorage ────────────────────────────────────────────────────────

const CLAVE_SESION = "inv:telefono";
const CLAVE_HUERFANAS = "inv:huerfanas";
const prefijo = (token: string) => `inv:p${token.slice(0, 16)}`;
const clave = (token: string, que: "cola" | "registro" | "rechazadas" | "estado") => `${prefijo(token)}:${que}`;

function leer<T>(k: string, porDefecto: T): T {
  try {
    const s = localStorage.getItem(k);
    return s ? (JSON.parse(s) as T) : porDefecto;
  } catch {
    return porDefecto;
  }
}

function escribir(k: string, v: unknown): void {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    throw new Error("El teléfono no pudo guardar (sin espacio o en modo privado). No sigas contando y avisa a quien dirige.");
  }
}

function borrar(k: string): void {
  try {
    localStorage.removeItem(k);
  } catch {
    // nada
  }
}

/** Avisa a la pantalla (y a otras pestañas del mismo teléfono) que cambió la cola. */
const EVENTO_COLA = "inventario-cola";
function avisarCambio() {
  try {
    window.dispatchEvent(new Event(EVENTO_COLA));
  } catch {
    // fuera del navegador
  }
}

export function alCambiarCola(fn: () => void): () => void {
  const alStorage = (e: StorageEvent) => {
    if (!e.key || e.key.startsWith("inv:")) fn();
  };
  window.addEventListener(EVENTO_COLA, fn);
  window.addEventListener("storage", alStorage);
  return () => {
    window.removeEventListener(EVENTO_COLA, fn);
    window.removeEventListener("storage", alStorage);
  };
}

/** ¿Se puede guardar en este navegador? (modo privado de algunos teléfonos no deja). */
export function puedeGuardar(): boolean {
  try {
    localStorage.setItem("inv:prueba", "1");
    localStorage.removeItem("inv:prueba");
    return true;
  } catch {
    return false;
  }
}

// ─── Llave del teléfono ──────────────────────────────────────────────────

export function leerSesion(): SesionTelefono | null {
  const s = leer<SesionTelefono | null>(CLAVE_SESION, null);
  return s && typeof s.token === "string" && /^[0-9a-f]{64}$/.test(s.token) && Number(s.jornada_id) > 0 ? s : null;
}

export function guardarSesion(s: SesionTelefono): void {
  escribir(CLAVE_SESION, s);
  avisarCambio();
}

export const cabeceras = (s: SesionTelefono | null): Record<string, string> => (s ? { [CABECERA_TELEFONO]: s.token } : {});

/** Lo último que se supo del servidor (para seguir anotando sin señal). */
export function estadoGuardado<T>(token: string): T | null {
  return leer<T | null>(clave(token, "estado"), null);
}

export function guardarEstado(token: string, estado: unknown): void {
  try {
    localStorage.setItem(clave(token, "estado"), JSON.stringify(estado));
  } catch {
    // es solo una copia
  }
}

function olvidar(token: string): void {
  for (const q of ["cola", "registro", "rechazadas", "estado"] as const) borrar(clave(token, q));
  void borrarFotosDe(token);
}

/**
 * El servidor ya no reconoce la llave (sacaron a la persona o terminó el
 * inventario). Lo que quedó sin enviar ya no entra: se guarda aparte para
 * mostrarlo y que quien dirige lo anote si hace falta.
 */
export function abandonarSesion(): Huerfana[] {
  const s = leerSesion();
  if (!s) return [];
  const nuevas: Huerfana[] = leerCola(s.token)
    .filter((op): op is OpEntrada => op.tipo === "entrada")
    .map((op) => ({ texto: textoOp(op), at: op.contado_at }));
  if (nuevas.length) {
    try {
      escribir(CLAVE_HUERFANAS, [...huerfanas(), ...nuevas].slice(-300));
    } catch {
      // se muestran igual en esta pantalla
    }
  }
  olvidar(s.token);
  borrar(CLAVE_SESION);
  avisarCambio();
  return nuevas;
}

export const huerfanas = () => leer<Huerfana[]>(CLAVE_HUERFANAS, []);
export const olvidarHuerfanas = () => {
  borrar(CLAVE_HUERFANAS);
  avisarCambio();
};

// ─── Cola y registro ─────────────────────────────────────────────────────

export const leerCola = (token: string) => leer<Op[]>(clave(token, "cola"), []);
const leerRegistro = (token: string) => leer<Registro>(clave(token, "registro"), {});

export function registroTarea(token: string, tareaId: number): RegistroTarea {
  return leerRegistro(token)[String(tareaId)] ?? { creadas: {}, anuladas: {} };
}

/** Lo anotado en un producto según este teléfono (sin lo anulado): para mostrar el total sin señal. */
export function anotadoEnTarea(token: string, tareaId: number): OpEntrada[] {
  const r = registroTarea(token, tareaId);
  return Object.values(r.creadas)
    .filter((e) => !r.anuladas[e.uuid])
    .sort((a, b) => a.contado_at.localeCompare(b.contado_at));
}

export const leerRechazadas = (token: string) => leer<Rechazada[]>(clave(token, "rechazadas"), []);

export function marcarRechazadasVistas(token: string): void {
  const r = leerRechazadas(token).map((x) => ({ ...x, visto: true }));
  try {
    escribir(clave(token, "rechazadas"), r.slice(-300));
  } catch {
    // no importa
  }
  avisarCambio();
}

export function textoOp(op: Op): string {
  if (op.tipo === "anular") return "Anulación de una cantidad";
  return `${op.cantidad.toLocaleString("es-VE")} × ${op.etiqueta}${op.danado ? " (dañado)" : ""}`;
}

/** UUID v4 en minúsculas (con respaldo para navegadores viejos). */
export function nuevoUuid(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID().toLowerCase();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Guarda una cantidad nueva: primero en el registro del producto y después
 * en la cola. Si falla el registro no se toca la cola (y se avisa); si falla
 * la cola, la cantidad igual está en el registro y se reenvía al decir Listo.
 */
export function agregarEntrada(token: string, op: OpEntrada): void {
  const reg = leerRegistro(token);
  const k = String(op.tarea_id);
  const r = reg[k] ?? { creadas: {}, anuladas: {} };
  r.creadas[op.uuid] = op;
  reg[k] = r;
  escribir(clave(token, "registro"), reg);
  escribir(clave(token, "cola"), [...leerCola(token), op]);
  avisarCambio();
}

export function agregarAnulacion(token: string, op: OpAnular): void {
  const reg = leerRegistro(token);
  const k = String(op.tarea_id);
  const r = reg[k] ?? { creadas: {}, anuladas: {} };
  if (r.anuladas[op.entrada_uuid]) return; // ya se anuló desde este teléfono
  r.anuladas[op.entrada_uuid] = op;
  reg[k] = r;
  escribir(clave(token, "registro"), reg);
  escribir(clave(token, "cola"), [...leerCola(token), op]);
  avisarCambio();
}

/** Vuelve a poner en la cola lo que el servidor dice que no le llegó (al decir Listo). */
export function reencolar(token: string, tareaId: number, faltanCrear: string[], faltanAnular: string[]): number {
  const r = registroTarea(token, tareaId);
  const cola = leerCola(token);
  const enCola = new Set(cola.map((o) => o.uuid));
  const nuevas: Op[] = [];
  for (const u of faltanCrear) {
    const op = r.creadas[u];
    if (op && !enCola.has(op.uuid)) nuevas.push(op);
  }
  for (const u of faltanAnular) {
    const op = r.anuladas[u];
    if (op && !enCola.has(op.uuid)) nuevas.push(op);
  }
  if (!nuevas.length) return 0;
  // Las cantidades antes que las anulaciones (anular una que no llegó falla).
  nuevas.sort((a, b) => (a.tipo === b.tipo ? 0 : a.tipo === "entrada" ? -1 : 1));
  escribir(clave(token, "cola"), [...cola, ...nuevas]);
  avisarCambio();
  return nuevas.length;
}

/** uuid de lo creado y lo anulado en el producto, como lo pide «Listo». */
export function resumenRegistro(token: string, tareaId: number): { creadas: string[]; anuladas: string[] } {
  const r = registroTarea(token, tareaId);
  return { creadas: Object.keys(r.creadas), anuladas: Object.keys(r.anuladas) };
}

/** ¿Queda algo de este producto sin enviar? */
export const pendientesDeTarea = (token: string, tareaId: number) => leerCola(token).filter((o) => o.tarea_id === tareaId).length;

/**
 * Aplica la respuesta del servidor: lo aceptado sale de la cola; lo que no
 * se va a poder nunca sale de la cola y del registro (el servidor no lo
 * tiene, no se le puede exigir al decir Listo) y queda en rechazadas.
 */
function aplicarResultados(token: string, enviadas: Op[], resultados: ResultadoOp[]): { ok: number; rechazadas: number; reintentar: number } {
  const quitar = new Set<string>();
  const nuevasRechazadas: Rechazada[] = [];
  const reg = leerRegistro(token);
  let ok = 0;
  let reintentar = 0;
  enviadas.forEach((op, i) => {
    const r = resultados[i];
    if (!r || r.uuid !== op.uuid) {
      reintentar += 1;
      return;
    }
    if (r.ok) {
      quitar.add(op.uuid);
      ok += 1;
      return;
    }
    if (!r.definitivo) {
      reintentar += 1;
      return;
    }
    quitar.add(op.uuid);
    const t = reg[String(op.tarea_id)];
    let texto = textoOp(op);
    if (t) {
      if (op.tipo === "entrada") delete t.creadas[op.uuid];
      else {
        const entrada = t.creadas[op.entrada_uuid];
        if (entrada) texto = `Anular ${textoOp(entrada)}`;
        if (t.anuladas[op.entrada_uuid]?.uuid === op.uuid) delete t.anuladas[op.entrada_uuid];
      }
    }
    nuevasRechazadas.push({
      uuid: op.uuid,
      tipo: op.tipo,
      tarea_id: op.tarea_id,
      texto,
      error: r.error || "El servidor no la aceptó",
      codigo: r.codigo ?? null,
      at: new Date().toISOString(),
      visto: false,
    });
  });
  if (nuevasRechazadas.length) {
    escribir(clave(token, "registro"), reg);
    escribir(clave(token, "rechazadas"), [...leerRechazadas(token), ...nuevasRechazadas].slice(-300));
  }
  if (quitar.size) escribir(clave(token, "cola"), leerCola(token).filter((o) => !quitar.has(o.uuid)));
  avisarCambio();
  return { ok, rechazadas: nuevasRechazadas.length, reintentar };
}

// ─── Envío ───────────────────────────────────────────────────────────────

const POR_ENVIO = 100;
let enCurso: Promise<ResultadoEnvio> | null = null;

/** Para mandar al servidor: sin lo que es solo para mostrar. */
function paraServidor(op: Op): Record<string, unknown> {
  if (op.tipo === "anular") return { tipo: "anular", uuid: op.uuid, entrada_uuid: op.entrada_uuid, motivo: op.motivo };
  const { etiqueta: _e, ...resto } = op;
  return { ...resto, product_id: null, descripcion: null };
}

/**
 * Manda la cola en orden, de a 100. Uno a la vez (si ya hay un envío en curso
 * devuelve ese). Se para en lo primero que haya que reintentar.
 */
export function enviarCola(sesion: SesionTelefono): Promise<ResultadoEnvio> {
  if (enCurso) return enCurso;
  const envio = (async (): Promise<ResultadoEnvio> => {
    let enviadas = 0;
    let rechazadas = 0;
    for (let vuelta = 0; vuelta < 50; vuelta++) {
      const cola = leerCola(sesion.token);
      if (!cola.length) return { enviadas, pendientes: 0, rechazadas, error: null };
      const lote = cola.slice(0, POR_ENVIO);
      let r: Response;
      try {
        r = await fetch("/api/inventario-fisico/telefono/sync", {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json", ...cabeceras(sesion) },
          body: JSON.stringify({ ops: lote.map(paraServidor) }),
        });
      } catch {
        return { enviadas, pendientes: cola.length, rechazadas, error: "sin_red" };
      }
      const datos = await r.json().catch(() => ({}));
      if (r.status === 401) {
        return { enviadas, pendientes: cola.length, rechazadas, error: "llave", codigo: datos?.codigo, mensaje: datos?.error };
      }
      if (!r.ok || !Array.isArray(datos?.resultados)) {
        return { enviadas, pendientes: cola.length, rechazadas, error: "servidor", mensaje: datos?.error };
      }
      const a = aplicarResultados(sesion.token, lote, datos.resultados);
      enviadas += a.ok;
      rechazadas += a.rechazadas;
      if (a.reintentar) {
        return { enviadas, pendientes: leerCola(sesion.token).length, rechazadas, error: "servidor", mensaje: "El servidor pidió reintentar" };
      }
    }
    return { enviadas, pendientes: leerCola(sesion.token).length, rechazadas, error: null };
  })();
  // El candado se suelta cuando termina, no en un finally adentro: con la cola
  // vacía la función termina sin esperar nada y ese finally corría antes de
  // guardar la promesa, que quedaba puesta para siempre y nada más se enviaba.
  enCurso = envio;
  const soltar = () => {
    if (enCurso === envio) enCurso = null;
  };
  envio.then(soltar, soltar);
  return envio;
}

// ─── IndexedDB: fotos y catálogo ─────────────────────────────────────────

const NOMBRE_DB = "inventario-fisico";

function abrirDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("Sin IndexedDB"));
    const req = indexedDB.open(NOMBRE_DB, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      // La versión 1 guardaba las fotos por dispositivo (modelo de zonas): se descartan.
      if (db.objectStoreNames.contains("fotos")) db.deleteObjectStore("fotos");
      db.createObjectStore("fotos", { keyPath: "id" });
      if (!db.objectStoreNames.contains("catalogos")) db.createObjectStore("catalogos", { keyPath: "jornada_id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function enDb<T>(store: string, modo: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await abrirDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(store, modo);
      const req = fn(tx.objectStore(store));
      let valor: T | undefined;
      if (req) req.onsuccess = () => (valor = req.result);
      tx.oncomplete = () => resolve(valor);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export type FotoPendiente = { id: string; dueno: string; entrada_uuid: string; tarea_id: number; blob: Blob; at: string };

export async function guardarFotoPendiente(f: FotoPendiente): Promise<void> {
  await enDb("fotos", "readwrite", (s) => s.put(f));
  avisarCambio();
}

export async function fotosPendientes(token: string): Promise<FotoPendiente[]> {
  try {
    const todas = (await enDb<FotoPendiente[]>("fotos", "readonly", (s) => s.getAll() as IDBRequest<FotoPendiente[]>)) ?? [];
    return todas.filter((f) => f.dueno === prefijo(token));
  } catch {
    return [];
  }
}

export const duenoFoto = prefijo;

async function borrarFotoPendiente(id: string): Promise<void> {
  await enDb("fotos", "readwrite", (s) => s.delete(id));
}

async function borrarFotosDe(token: string): Promise<void> {
  try {
    for (const f of await fotosPendientes(token)) await borrarFotoPendiente(f.id);
  } catch {
    // nada
  }
}

/**
 * Sube las fotos de lo dañado cuya cantidad ya llegó al servidor. Una foto de
 * una cantidad que todavía está en la cola espera; una que el servidor
 * rechaza para siempre (formato, cantidad ajena) queda en rechazadas.
 */
export async function subirFotos(sesion: SesionTelefono): Promise<{ subidas: number; pendientes: number }> {
  const fotos = await fotosPendientes(sesion.token);
  if (!fotos.length) return { subidas: 0, pendientes: 0 };
  const enCola = new Set(leerCola(sesion.token).map((o) => o.uuid));
  let subidas = 0;
  for (const f of fotos) {
    if (enCola.has(f.entrada_uuid)) continue;
    const form = new FormData();
    form.append("entrada_uuid", f.entrada_uuid);
    form.append("foto", f.blob, "foto.jpg");
    let r: Response;
    try {
      r = await fetch("/api/inventario-fisico/foto", { method: "POST", body: form, headers: cabeceras(sesion), cache: "no-store" });
    } catch {
      break; // sin señal: se reintenta después
    }
    if (r.ok) {
      await borrarFotoPendiente(f.id);
      subidas += 1;
      continue;
    }
    const datos = await r.json().catch(() => ({}));
    if (r.status >= 500 || r.status === 401 || r.status === 429) continue;
    // 400/403/404: no va a entrar nunca. Se avisa y se suelta.
    await borrarFotoPendiente(f.id);
    try {
      escribir(
        clave(sesion.token, "rechazadas"),
        [
          ...leerRechazadas(sesion.token),
          {
            uuid: f.id,
            tipo: "foto",
            tarea_id: f.tarea_id,
            texto: "Foto de un producto dañado",
            error: datos?.error || "El servidor no aceptó la foto",
            codigo: datos?.codigo ?? null,
            at: new Date().toISOString(),
            visto: false,
          } satisfies Rechazada,
        ].slice(-300),
      );
    } catch {
      // nada
    }
  }
  avisarCambio();
  return { subidas, pendientes: (await fotosPendientes(sesion.token)).length };
}

/** Achica la foto (lado mayor 1600 px, JPEG) para que suba rápido con poca señal. */
export async function achicarFoto(archivo: Blob, maximo = 1600, calidad = 0.8): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(archivo);
    const escala = Math.min(1, maximo / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * escala));
    const h = Math.max(1, Math.round(bmp.height * escala));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("sin canvas");
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", calidad));
    if (!blob) throw new Error("sin blob");
    return blob;
  } catch {
    if (/^image\/(jpeg|png|webp)$/.test(archivo.type) && archivo.size <= 6 * 1024 * 1024) return archivo;
    throw new Error("No se pudo leer la foto: usa la cámara o una foto JPG/PNG");
  }
}

/**
 * Cambia cuando cambian los campos de `ProductoCatalogo`: una copia guardada
 * con otro formato no se usa (le faltarían, por ejemplo, el grupo y la marca).
 */
const FORMATO_CATALOGO = 2;

type CatalogoGuardado = {
  jornada_id: number;
  /** Hora del corte: el número de jornada puede repetirse si se borran las tablas. */
  corte_at: string | null;
  formato: number;
  version: number;
  productos: ProductoCatalogo[];
  at: string;
};

/** La copia del catálogo de esta jornada y este corte, o null si es de otra. */
export async function catalogoGuardado(jornadaId: number, corteAt: string | null): Promise<CatalogoGuardado | null> {
  try {
    const c = await enDb<CatalogoGuardado>("catalogos", "readonly", (s) => s.get(jornadaId) as IDBRequest<CatalogoGuardado>);
    if (!c || c.formato !== FORMATO_CATALOGO || c.corte_at !== corteAt) return null;
    return c;
  } catch {
    return null;
  }
}

export async function guardarCatalogo(jornadaId: number, corteAt: string | null, version: number, productos: ProductoCatalogo[]): Promise<void> {
  try {
    await enDb("catalogos", "readwrite", (s) => {
      s.clear();
      return s.put({ jornada_id: jornadaId, corte_at: corteAt, formato: FORMATO_CATALOGO, version, productos, at: new Date().toISOString() } satisfies CatalogoGuardado);
    });
  } catch {
    // queda en memoria
  }
}

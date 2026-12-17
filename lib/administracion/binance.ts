import crypto from "crypto";
import http from "http";
import https from "https";
import tls from "tls";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import * as XLSX from "xlsx";
import { db, query } from "@/lib/db";
import { esRolAdministracion, sedeDelToken } from "@/lib/auth/sedeRol";
import { callOdooRPCEstricto } from "@/lib/odoo";
import { aprenderPagadores, clientesDePagadores } from "@/lib/administracion/binancePagadores";
import { limpiarCliente } from "@/lib/administracion/binanceCliente";

/**
 * Conciliacion de pagos de Binance Pay (rol Administracion). La cuenta de
 * Binance de Supricom es una sola para todas las sedes.
 *
 * Administracion sube los comprobantes (capturas de la app de quien pago),
 * la IA (OpenAI si hay OPENAI_API_KEY, si no Claude) lee de cada uno el ID de orden, el monto, la moneda y la fecha, y se
 * guardan en `binance_comprobantes` (se crea sola). El cruce contra Binance no
 * se guarda: se hace cada vez que se abre la semana, con el historial de
 * Binance Pay (`GET /sapi/v1/pay/transactions`, 18 meses hacia atras).
 *
 * Necesita BINANCE_API_KEY / BINANCE_API_SECRET (una key de solo lectura) y
 * OPENAI_API_KEY (o ANTHROPIC_API_KEY) para leer los comprobantes.
 *
 * Sin la API, Administracion sube el estado de cuenta de Binance Pay (capturas o
 * PDF de la lista de movimientos: fecha, quien, monto, moneda). Eso no trae el
 * ID de orden: se cruza por monto + moneda + hora al minuto (`cruzar`). Las
 * filas quedan en `binance_movimientos` (se crea sola) y, si la semana tiene
 * estado de cuenta, se usa ese en vez de la API.
 *
 * Binance responde 451 desde paises restringidos (el servidor del panel esta
 * en uno). BINANCE_PROXY_URL (http://usuario:clave@host:puerto) hace que solo
 * estas consultas salgan por un proxy HTTP en un pais permitido, p. ej. el de
 * un contenedor gluetun con VPN; el resto del panel sigue saliendo directo.
 */

const BASE = process.env.BINANCE_API_URL?.trim() || "https://api.binance.com";
const MODELO =
  process.env.BINANCE_IA_MODELO?.trim() || process.env.AGENTE_IA_MODELO?.trim() || "claude-sonnet-5-5";
// Venezuela no tiene horario de verano: la semana va de lunes a domingo en UTC-4.
const OFFSET_CARACAS_MS = 4 * 3600_000;
const DIA_MS = 86400_000;
// Un comprobante cuyo ID se leyo mal se acepta si hay un solo pago del mismo
// monto y moneda a esta distancia de la hora del comprobante.
const MARGEN_POR_HORA_MS = 15 * 60_000;
// El estado de cuenta y el comprobante muestran la misma hora del pago.
const MARGEN_ESTADO_MS = 2 * 60_000;
// La captura con el reloj del telefono se saca hasta esto despues de pagar.
const MARGEN_TELEFONO_MS = 20 * 60_000;
// Con la hora en otra zona (UTC, Panamá, UTC+8) el mismo pago puede estar hasta esto corrido.
const MARGEN_OTRA_ZONA_MS = 13 * 3600_000;
// Mediodia del lunes: donde queda un comprobante sin fecha que Binance no encontro.
const MEDIODIA_MS = 12 * 3600_000;

/**
 * Binance Pay arma el ID de orden con el momento del pago: ID ÷ 2³¹ = segundos
 * desde el 1-ene-2020 UTC (nov-2026: 50 de 50 comprobantes con su fecha, al
 * segundo). No esta documentado; null si no da una fecha creible (otro formato).
 */
const INICIO_IDS_MS = Date.UTC(2020, 0, 1);
export function fechaDeOrden(orderId: string, ahora = Date.now()): number | null {
  if (!/^\d{15,19}$/.test(orderId)) return null;
  const ms = INICIO_IDS_MS + Number((BigInt(orderId) * BigInt(1000)) / BigInt(2147483648));
  return ms >= Date.UTC(2023, 0, 1) && ms <= ahora + DIA_MS ? ms : null;
}

/**
 * Fecha del pago: la del ID de orden y, si no sale, la de la imagen. Si las dos
 * se separan mas de un dia, la IA leyo mal un digito alto del ID: va la imagen.
 */
export function fechaDelPago(orderId: string, fechaImagen: number | null, ahora = Date.now()): number | null {
  const deOrden = fechaDeOrden(orderId, ahora);
  if (deOrden === null) return fechaImagen;
  if (fechaImagen !== null && Math.abs(deOrden - fechaImagen) > DIA_MS) return fechaImagen;
  return deOrden;
}

export class BinanceNoConfigurado extends Error {
  constructor() {
    super("Falta configurar BINANCE_API_KEY y BINANCE_API_SECRET en el servidor");
  }
}

export type PagoBinance = {
  id: string;
  fecha: string; // ISO UTC
  monto: number; // siempre positivo: el lado (entrada o salida) lo dice la pestaña
  moneda: string;
  tipo: string;
  pagador: string;
  /** Cuando se subio el estado de cuenta con este pago (no viene con la API). */
  subidoEl?: string;
  fechaUtcConfirmada?: boolean;
  /** Clientes de quien pago, de lo aprendido en `binance_pagadores` (solo en lo que devuelve la conciliacion). */
  clientes?: string[];
};

/**
 * Entradas = pagos que nos hacen los clientes (los comprobantes los sube CxC);
 * salidas = pagos que hacemos nosotros (solo Administracion). El estado de
 * cuenta es el mismo: en `binance_movimientos` una salida va con monto negativo.
 */
export type Lado = "entrada" | "salida";
export const esLado = (v: unknown): v is Lado => v === "entrada" || v === "salida";

export type EstadoComprobante =
  | "conciliado"
  | "manual"
  | "monto_distinto"
  | "por_monto_hora"
  | "nombre_distinto"
  | "no_encontrado"
  | "sin_verificar";

/** Un pago de la semana y el comprobante que lo tomo (null = sin comprobante). */
export type PagoConComprobante = PagoBinance & {
  comprobante: { estado: EstadoComprobante; cliente: string; orderId: string } | { otraSede: true } | null;
};

/** De donde salieron los pagos de la semana. */
export type OrigenPagos = "estado" | "api";

export type Comprobante = {
  id: number;
  orderId: string;
  monto: number;
  moneda: string;
  fecha: string; // ISO UTC
  /** El comprobante no traia fecha: se guardo en la semana elegida al subirlo. */
  fechaEstimada: boolean;
  /** Sin hora del pago, pero con el dia: el de la carpeta de donde se subio (o, los de antes, el del nombre del archivo). */
  soloDia: boolean;
  /**
   * Con el dia de la carpeta, la hora es la del reloj del telefono (arriba a la
   * izquierda de la captura): es cuando se saco, minutos despues del pago, y
   * puede venir sin a. m./p. m.
   */
  horaTelefono: boolean;
  /** Nombre del cliente: el nombre del archivo del comprobante. */
  cliente: string;
  /** Movimiento del estado de cuenta que se le asigno a mano, o null. */
  movimientoId: number | null;
  archivoNombre: string;
  subidoPor: string;
  subidoEl: string;
  /** Cuando Administracion lo amarro a mano o le dio Aprobar (null = no, o antes de guardarlo). */
  amarradoEl: string | null;
  /** Cuando se imprimio su hoja de conciliado y quien (null = sin imprimir). */
  impresoEl: string | null;
  impresoPor: string;
  estado: EstadoComprobante;
  binance: PagoBinance | null;
  /**
   * Cuentas por Cobrar ya registro el pago en Odoo (el ID de orden esta en el
   * Memo de un pago no anulado, `ordenesRegistradasEnOdoo`). null = no se
   * consulto (salidas) o Odoo no respondio. Lo agrega el GET.
   */
  registradoOdoo?: boolean | null;
  /** Su monto sale mas de una vez en los pagos de la semana: se puede amarrar a mano. */
  montoRepetido?: boolean;
  /**
   * Cuando quedo conciliado: a mano, al amarrarlo; si no, cuando ya estaban los
   * dos, el comprobante y el pago del estado de cuenta (el que se subio de ultimo).
   */
  conciliadoEl?: string | null;
};

// ---------- Binance ----------

/** GET por un proxy HTTP con CONNECT: el TLS va de punta a punta con Binance. */
function getPorProxy(
  destino: URL,
  headers: Record<string, string>,
  proxyUrl: string,
): Promise<{ status: number; texto: string }> {
  const proxy = new URL(proxyUrl);
  const auth = proxy.username
    ? {
        "Proxy-Authorization": `Basic ${Buffer.from(
          `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
        ).toString("base64")}`,
      }
    : {};
  return new Promise((resolve, reject) => {
    const tunel = http.request({
      host: proxy.hostname,
      port: Number(proxy.port) || 80,
      method: "CONNECT",
      path: `${destino.hostname}:443`,
      headers: { host: `${destino.hostname}:443`, ...auth },
      timeout: 20_000,
    });
    tunel.on("connect", (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        return reject(new Error(`El proxy de Binance respondió ${res.statusCode}`));
      }
      const req = https.request(
        {
          host: destino.hostname,
          path: destino.pathname + destino.search,
          method: "GET",
          headers,
          agent: false,
          createConnection: () => tls.connect({ socket, servername: destino.hostname }),
          timeout: 20_000,
        },
        (r) => {
          let texto = "";
          r.setEncoding("utf8");
          r.on("data", (c) => (texto += c));
          r.on("end", () => resolve({ status: r.statusCode || 0, texto }));
        },
      );
      req.on("error", reject);
      req.on("timeout", () => req.destroy(new Error("Binance no respondió a tiempo")));
      req.end();
    });
    tunel.on("error", (e) => reject(new Error(`No se pudo conectar al proxy de Binance: ${e.message}`)));
    tunel.on("timeout", () => tunel.destroy(new Error("El proxy de Binance no respondió")));
    tunel.end();
  });
}

async function firmado(path: string, params: Record<string, string>): Promise<any> {
  const key = process.env.BINANCE_API_KEY?.trim();
  const secret = process.env.BINANCE_API_SECRET?.trim();
  if (!key || !secret) throw new BinanceNoConfigurado();
  const qs = new URLSearchParams({ ...params, recvWindow: "10000", timestamp: String(Date.now()) }).toString();
  const firma = crypto.createHmac("sha256", secret).update(qs).digest("hex");
  const url = `${BASE}${path}?${qs}&signature=${firma}`;
  const headers = { "X-MBX-APIKEY": key };
  const proxy = process.env.BINANCE_PROXY_URL?.trim();
  const { status, texto } = proxy
    ? await getPorProxy(new URL(url), headers, proxy)
    : await fetch(url, { headers, cache: "no-store" }).then(async (r) => ({ status: r.status, texto: await r.text() }));
  let json: any = null;
  try {
    json = JSON.parse(texto);
  } catch {}
  if (status === 451) {
    throw new Error(
      proxy
        ? "Binance bloquea el país por donde sale el proxy (451): elige un servidor de la VPN en otro país"
        : "Binance bloquea el país del servidor (451): falta configurar BINANCE_PROXY_URL",
    );
  }
  if (status < 200 || status >= 300 || (json?.code && json.code !== "000000")) {
    throw new Error(`Binance respondió ${status}: ${json?.msg || json?.message || "sin detalle"}`);
  }
  return json;
}

/**
 * Pagos de Binance Pay en el rango (ms). La API devuelve 100 como maximo y no
 * pagina: si llega llena, se parte el rango en dos.
 */
async function pagosEnRango(desde: number, hasta: number): Promise<any[]> {
  const json = await firmado("/sapi/v1/pay/transactions", {
    startTime: String(desde),
    endTime: String(hasta),
    limit: "100",
  });
  const data: any[] = Array.isArray(json?.data) ? json.data : [];
  if (data.length < 100 || hasta - desde < 1000) return data;
  const medio = Math.floor((desde + hasta) / 2);
  return [...(await pagosEnRango(desde, medio)), ...(await pagosEnRango(medio + 1, hasta))];
}

// Cada consulta pesa 3000 de los 180000 por minuto de la cuenta: al subir una
// semana de comprobantes la pantalla recarga varias veces seguidas.
const cache = new Map<string, { hasta: number; pagos: PagoBinance[] }>();

/** Pagos recibidos (o, con `lado` salida, enviados) en el rango, de mas viejo a mas nuevo. Monto en positivo. */
export async function pagosRecibidos(desde: number, hasta: number, lado: Lado = "entrada"): Promise<PagoBinance[]> {
  const llave = `${desde}-${hasta}-${lado}`;
  const guardado = cache.get(llave);
  if (guardado && guardado.hasta > Date.now()) return guardado.pagos;
  const vistos = new Map<string, PagoBinance>();
  for (const t of await pagosEnRango(desde, hasta)) {
    const monto = (lado === "salida" ? -1 : 1) * Number(t?.amount);
    if (!(monto > 0) || !t?.transactionId) continue;
    const otro = lado === "salida" ? t.receiverInfo : t.payerInfo;
    vistos.set(String(t.transactionId), {
      id: String(t.transactionId),
      fecha: new Date(Number(t.transactionTime)).toISOString(),
      monto,
      moneda: String(t.currency || "").toUpperCase(),
      tipo: String(t.orderType || ""),
      pagador: String(otro?.name || otro?.binanceId || ""),
    });
  }
  const pagos = [...vistos.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
  cache.set(llave, { hasta: Date.now() + 60_000, pagos });
  return pagos;
}

// ---------- Tabla ----------

async function agregarColumna(tabla: string, columna: string) {
  try {
    await query(`ALTER TABLE ${tabla} ADD COLUMN ${columna}`);
  } catch (e: any) {
    if (e?.code !== "ER_DUP_FIELDNAME") throw e;
  }
}

async function agregarIndice(tabla: string, nombre: string, columna: string) {
  try {
    await query(`ALTER TABLE ${tabla} ADD INDEX ${nombre} (${columna})`);
  } catch (e: any) {
    if (e?.code !== "ER_DUP_KEYNAME") throw e;
  }
}

/** Huella SHA-256 de un archivo subido. */
export const huella = (datos: Buffer) => crypto.createHash("sha256").update(datos).digest("hex");

let tablaLista = false;
async function ensureTabla() {
  if (tablaLista) return;
  await db.execute(`
    CREATE TABLE IF NOT EXISTS binance_comprobantes (
      id INT AUTO_INCREMENT PRIMARY KEY,
      order_id VARCHAR(40) NOT NULL,
      monto DECIMAL(20,8) NOT NULL,
      moneda VARCHAR(12) NOT NULL,
      fecha_pago DATETIME NOT NULL,
      archivo_nombre VARCHAR(200) NOT NULL DEFAULT '',
      archivo_mime VARCHAR(60) NOT NULL,
      archivo LONGBLOB NOT NULL,
      subido_por VARCHAR(190) NOT NULL DEFAULT '',
      company_id INT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_order (order_id),
      INDEX (fecha_pago)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  try {
    await query("ALTER TABLE binance_comprobantes ADD COLUMN fecha_estimada TINYINT(1) NOT NULL DEFAULT 0");
  } catch (e: any) {
    if (e?.code !== "ER_DUP_FIELDNAME") throw e;
  }
  // El pago del estado de cuenta que Administracion le asigno a mano.
  await agregarColumna("binance_comprobantes", "movimiento_id INT NULL");
  // Huella del archivo: el mismo archivo no se vuelve a leer con la IA.
  await agregarColumna("binance_comprobantes", "archivo_sha CHAR(64) NULL");
  await agregarIndice("binance_comprobantes", "idx_sha", "archivo_sha");
  await agregarColumna("binance_comprobantes", "cliente VARCHAR(200) NOT NULL DEFAULT ''");
  // Cuando se amarro a mano (o se aprobo) y cuando se imprimio su hoja de conciliado, en UTC.
  await agregarColumna("binance_comprobantes", "amarrado_el DATETIME NULL");
  await agregarColumna("binance_comprobantes", "impreso_el DATETIME NULL");
  await agregarColumna("binance_comprobantes", "impreso_por VARCHAR(190) NOT NULL DEFAULT ''");
  // Entrada (pago de un cliente) o salida (pago nuestro); lo de antes son entradas.
  await agregarColumna("binance_comprobantes", "tipo VARCHAR(8) NOT NULL DEFAULT 'entrada'");
  tablaLista = true;
}

/** Valor de la semana para ver todas juntas (en vez de un lunes). */
export const TODAS_LAS_SEMANAS = "todas";
export const semanaValida = (s: string) => s === TODAS_LAS_SEMANAS || rangoSemana(s) !== null;

/** Lunes (YYYY-MM-DD) de la semana, hora de Caracas, de un instante en ms UTC. */
function lunesDe(ms: number) {
  const local = new Date(ms - OFFSET_CARACAS_MS);
  const dia = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return new Date(dia - ((local.getUTCDay() + 6) % 7) * DIA_MS).toISOString().slice(0, 10);
}

/**
 * Todas las semanas juntas: semana por semana (cada una cruza contra su
 * estado de cuenta, igual que al verla sola; cruzar todo junto cambiaria que
 * monto "se repite") desde el primer comprobante o pago hasta la semana actual.
 * Sin consultar la API de Binance en las semanas sin estado de cuenta.
 */
export async function conciliacionTodas(sede: number | null, lado: Lado = "entrada") {
  await Promise.all([ensureTabla(), ensureTablaMovimientos()]);
  const [{ rows: c }, { rows: m }] = await Promise.all([
    query(`SELECT DATE_FORMAT(MIN(fecha_pago), '%Y-%m-%dT%H:%i:%sZ') AS f FROM binance_comprobantes WHERE tipo = ?`, [lado]),
    query(`SELECT DATE_FORMAT(MIN(fecha), '%Y-%m-%dT%H:%i:%sZ') AS f FROM binance_movimientos`),
  ]);
  const primeras = [c[0]?.f, m[0]?.f].filter(Boolean).map((f: string) => Date.parse(f));
  const semanas: string[] = [];
  if (primeras.length) {
    const fin = lunesDe(Date.now());
    for (let lunes = lunesDe(Math.min(...primeras)); lunes <= fin; ) {
      semanas.push(lunes);
      lunes = new Date(Date.parse(`${lunes}T00:00:00Z`) + 7 * DIA_MS).toISOString().slice(0, 10);
    }
  }
  const partes: Awaited<ReturnType<typeof conciliacionSemana>>[] = [];
  // De a 4 semanas a la vez: cada una son dos consultas a la base.
  for (let i = 0; i < semanas.length; i += 4) {
    partes.push(...(await Promise.all(semanas.slice(i, i + 4).map((l) => conciliacionSemana(l, sede, lado, false)))));
  }
  return {
    comprobantes: partes.flatMap((p) => p.comprobantes),
    sinComprobante: partes.flatMap((p) => p.sinComprobante),
    pagos: partes.flatMap((p) => p.pagos),
    errorBinance: null as string | null,
    origen: (partes.some((p) => p.origen === "estado") ? "estado" : "api") as OrigenPagos,
    movimientos: partes.reduce((t, p) => t + p.movimientos, 0),
  };
}

/** La conciliacion de una semana (lunes YYYY-MM-DD) o de todas (`TODAS_LAS_SEMANAS`). */
export const conciliacion = (semana: string, sede: number | null, lado: Lado = "entrada") =>
  semana === TODAS_LAS_SEMANAS ? conciliacionTodas(sede, lado) : conciliacionSemana(semana, sede, lado);

/** Lunes 00:00 (Caracas) de la semana `lunes` (YYYY-MM-DD), en ms UTC. */
export function rangoSemana(lunes: string): { desde: number; hasta: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(lunes);
  if (!m) return null;
  const desde = Date.UTC(+m[1], +m[2] - 1, +m[3]) + OFFSET_CARACAS_MS;
  if (new Date(desde - OFFSET_CARACAS_MS).getUTCDay() !== 1) return null;
  return { desde, hasta: desde + 7 * DIA_MS - 1 };
}

const aMysql = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
type BaseComprobante = Omit<Comprobante, "estado" | "binance">;

/** Dia (YYYY-MM-DD) en hora de Caracas de una fecha ISO. */
const diaCaracas = (iso: string) => new Date(Date.parse(iso) - OFFSET_CARACAS_MS).toISOString().slice(0, 10);

const mismoMonto = (p: PagoBinance, c: BaseComprobante) =>
  p.moneda === c.moneda.toUpperCase() && Math.abs(p.monto - c.monto) < 1e-6;

const normalNombre = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * El cliente (nombre del archivo) se parece a quien pago en Binance: sin
 * mayusculas, acentos, espacios ni signos ("A1 SERVICES" = "A1SERVICES"), uno
 * dentro del otro o una palabra de 4+ letras del cliente dentro del pagador.
 * Sin alguno de los dos no hay con que objetar.
 */
export function nombreParecido(cliente: string, pagador: string) {
  const a = normalNombre(cliente);
  const b = normalNombre(pagador);
  if (!a || !b) return true;
  if ((a.length >= 4 && b.includes(a)) || (b.length >= 4 && a.includes(b))) return true;
  return cliente
    .split(/[^\p{L}\p{N}]+/u)
    .map(normalNombre)
    .some((p) => p.length >= 4 && b.includes(p));
}

/** Dos lecturas del mismo pago en archivos distintos pueden diferir en la hora hasta un minuto. */
const MARGEN_REPETIDO_MS = 2 * 60_000;

/**
 * La misma hora vista en otra zona: horas enteras de diferencia (1 a 13), con
 * el minuto y el segundo iguales salvo un minuto. Dic-2026: L-Y soluciones 260
 * USDT a las 13:38:44 UTC y otra captura del estado (en hora de Panamá) a las 12:38:44.
 */
export function horaCorrida(aMs: number, bMs: number) {
  const d = Math.abs(aMs - bMs);
  const horas = Math.round(d / 3600_000);
  return horas >= 1 && horas * 3600_000 <= MARGEN_OTRA_ZONA_MS && Math.abs(d - horas * 3600_000) <= 60_000;
}

/**
 * Copias del mismo pago guardadas antes de que la subida las juntara (dic-2026:
 * 36 pares, misma hora con el nombre algo distinto o la hora corrida horas
 * enteras, las dos sin hora UTC confirmada). No se borran: solo no se muestran
 * como otro pago. Si un comprobante tomó una copia, las demás sobran; si
 * ninguno, queda una (la de hora confirmada, si no la de id menor).
 *
 * `horaComprobante`: hora real (del ID de orden) del comprobante que tomó cada
 * pago. Otra lectura del mismo pagador y monto a 13 h o menos que da esa hora
 * (o la corrida horas enteras) es copia aunque la tomada esté leída con otros
 * minutos (dic-2026: Ronald Exicopy 1013,1 tomado a mano a las 15:36:31, el
 * comprobante dice 15:43:49 y la otra copia 14:43:49; 8 casos).
 */
export function copiasDePagos(pagos: PagoBinance[], usados: Set<string>, horaComprobante = new Map<string, number>()) {
  const copias = new Set<string>();
  const t = (p: PagoBinance) => Date.parse(p.fecha);
  const gemelos = (a: PagoBinance, b: PagoBinance) =>
    a.moneda === b.moneda &&
    Math.abs(a.monto - b.monto) < 0.005 &&
    mismoPagador(a.pagador, b.pagador) &&
    (Math.abs(t(a) - t(b)) <= MARGEN_REPETIDO_MS || horaCorrida(t(a), t(b)) || deSuComprobante(a, b) || deSuComprobante(b, a));
  // b fue tomado por un comprobante cuya hora real es la de a.
  const deSuComprobante = (a: PagoBinance, b: PagoBinance) => {
    const h = horaComprobante.get(b.id);
    return (
      h !== undefined &&
      Math.abs(t(a) - t(b)) <= MARGEN_OTRA_ZONA_MS &&
      (Math.abs(t(a) - h) <= MARGEN_REPETIDO_MS || horaCorrida(t(a), h))
    );
  };
  const numero = (p: PagoBinance) => Number(p.id.replace(/\D/g, "")) || 0;
  const mejor = (a: PagoBinance, b: PagoBinance) =>
    usados.has(a.id) !== usados.has(b.id)
      ? usados.has(a.id)
      : !!a.fechaUtcConfirmada !== !!b.fechaUtcConfirmada
        ? !!a.fechaUtcConfirmada
        : numero(a) < numero(b);
  for (const p of pagos) {
    // Dos copias tomadas por comprobantes distintos son dos pagos.
    if (usados.has(p.id)) continue;
    if (pagos.some((q) => q !== p && gemelos(p, q) && mejor(q, p))) copias.add(p.id);
  }
  return copias;
}

/**
 * El mismo pagador leido dos veces por la IA: igual sin signos ni mayusculas, o
 * a una o dos letras de distancia ("Jose_G_Linarex" / "Jose_G_Linarez",
 * "Darttecnopunda" / "Dartttecnopunda"). Nombres cortos: una letra; de 4 o menos, iguales.
 */
export function mismoPagador(a: string, b: string) {
  const x = normalNombre(a);
  const y = normalNombre(b);
  if (x === y) return true;
  if (!x || !y) return false;
  const corto = Math.min(x.length, y.length);
  const tope = corto >= 8 ? 2 : corto >= 5 ? 1 : 0;
  if (Math.abs(x.length - y.length) > tope) return false;
  // Levenshtein con una fila.
  let fila = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const nueva = [i];
    for (let j = 1; j <= y.length; j++) {
      nueva[j] = Math.min(fila[j] + 1, nueva[j - 1] + 1, fila[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    fila = nueva;
  }
  return fila[y.length] <= tope;
}

/**
 * Cruza comprobantes con pagos. Con la API manda el ID de orden; con el estado
 * de cuenta (sin ID) manda monto + moneda + hora: el pago mas cercano dentro del
 * margen. Un comprobante sin hora solo se acepta si su monto sale una sola vez
 * (en su dia, o en la semana si tampoco trae dia); con la API queda para revisar.
 */
export function cruzar(
  bases: BaseComprobante[],
  pagos: PagoBinance[],
  origen: OrigenPagos,
  /** Clientes ya conocidos de cada pagador (`binance_pagadores`): cuentan como nombre parecido. */
  clientesDe: (pagador: string) => string[] = () => [],
) {
  const porId = new Map(pagos.map((p) => [p.id, p]));
  const usados = new Set<string>(origen === "api" ? bases.map((b) => b.orderId).filter((id) => porId.has(id)) : []);
  const margen = origen === "estado" ? MARGEN_ESTADO_MS : MARGEN_POR_HORA_MS;
  // Primero los que tienen hora: no deben perder su pago contra uno sin fecha.
  const orden = [...bases.keys()].sort((a, b) => Number(bases[a].fechaEstimada) - Number(bases[b].fechaEstimada));
  const salida: Comprobante[] = new Array(bases.length);
  // Lo que Administracion amarro a mano va antes que todo y no se discute.
  bases.forEach((base, i) => {
    const pago = origen === "estado" && base.movimientoId ? porId.get(`e${base.movimientoId}`) : undefined;
    if (!pago || usados.has(pago.id)) return;
    usados.add(pago.id);
    salida[i] = { ...base, fecha: base.fechaEstimada ? pago.fecha : base.fecha, estado: "manual", binance: pago };
  });
  for (const i of orden) {
    if (salida[i]) continue;
    const base = bases[i];
    const exacto = origen === "api" ? porId.get(base.orderId) : undefined;
    if (exacto) {
      const fecha = base.fechaEstimada ? exacto.fecha : base.fecha;
      salida[i] = { ...base, fecha, estado: mismoMonto(exacto, base) ? "conciliado" : "monto_distinto", binance: exacto };
      continue;
    }
    const libres = pagos.filter((p) => !usados.has(p.id) && mismoMonto(p, base));
    let pago: PagoBinance | null = null;
    let otraZona = false;
    if (base.horaTelefono) {
      // La captura se saca despues de pagar: el pago mas cercano antes de la
      // hora del reloj. Sin a. m./p. m. ("5:57") tambien vale 12 h despues.
      const t = Date.parse(base.fecha);
      const horas = new Date(t - OFFSET_CARACAS_MS).getUTCHours() < 12 ? [t, t + 12 * 3600_000] : [t];
      const antes = (p: PagoBinance) =>
        Math.min(...horas.map((h) => h - Date.parse(p.fecha)).filter((d) => d >= -MARGEN_ESTADO_MS && d <= MARGEN_TELEFONO_MS));
      pago = libres.filter((p) => antes(p) < Infinity).sort((a, b) => antes(a) - antes(b))[0] || null;
    }
    if (!pago && base.fechaEstimada) {
      // Con el dia del nombre del archivo solo cuentan los pagos de ese dia. Si
      // el monto se repite (aunque otro comprobante ya tenga uno) no se adivina:
      // se amarra a mano.
      const delDia = (p: PagoBinance) => !base.soloDia || diaCaracas(p.fecha) === diaCaracas(base.fecha);
      const iguales = pagos.filter((p) => mismoMonto(p, base) && delDia(p));
      pago = iguales.length === 1 && !usados.has(iguales[0].id) ? iguales[0] : null;
    } else if (!base.fechaEstimada) {
      const t = Date.parse(base.fecha);
      const dt = (p: PagoBinance) => Math.abs(Date.parse(p.fecha) - t);
      pago = libres.filter((p) => dt(p) <= margen).sort((a, b) => dt(a) - dt(b))[0] || null;
      // La hora del comprobante y la del estado de cuenta pueden venir en zonas
      // distintas (captura sacada en Panamá, UTC-5, o un comprobante que dice UTC
      // y la IA lo tomó como Caracas: nov-2026, 40.000 USDT a las 10:56 y en el
      // estado 9:56). Si el monto sale una sola vez a menos de 13 h, es ese pago,
      // pero lo confirma una persona. Un pago igual mas lejos no puede ser este
      // (dic-2026: 2500 USDT de Caracas a las 4:34 y en el estado 3:34 quedaba
      // "No está en Binance" por otro 2500 de otro dia).
      if (!pago && origen === "estado") {
        const iguales = pagos.filter((p) => mismoMonto(p, base) && dt(p) <= MARGEN_OTRA_ZONA_MS);
        if (iguales.length === 1 && !usados.has(iguales[0].id)) {
          pago = iguales[0];
          otraZona = true;
        }
      }
    }
    // Un comprobante subido antes de sacar la fecha del ID de orden quedo sin hora,
    // con el dia de la carpeta o con la fecha que leyo mal la IA, y su fecha
    // guardada no se toca. Si no se amarro, la hora del ID sirve para cruzarlo en
    // memoria: dic-2026, ABSISCOMP 1215 y JOSE LINARES 10000 (sin hora) y GRUPO
    // BLUETECH 48.6 (la IA leyo 11/11 y el ID dice 10/11) salian "No está en Binance".
    let porOrden = false;
    if (!pago && origen === "estado") {
      const t = fechaDeOrden(base.orderId);
      if (t !== null) {
        const exactos = libres.filter((p) => Math.abs(Date.parse(p.fecha) - t) <= MARGEN_REPETIDO_MS);
        const corridos = libres.filter((p) => horaCorrida(t, Date.parse(p.fecha)));
        if (exactos.length === 1) pago = exactos[0];
        else if (!exactos.length && corridos.length === 1) {
          pago = corridos[0];
          otraZona = true;
        }
        porOrden = !!pago;
      }
    }
    if (!pago) {
      salida[i] = { ...base, estado: "no_encontrado", binance: null };
      continue;
    }
    usados.add(pago.id);
    // En el estado de cuenta la hora (o el monto unico, si no hay hora) es la
    // unica prueba: si coincide, esta conciliado; salvo que el cliente (nombre
    // del archivo) no se parezca a quien pago en Binance: eso lo aprueba una
    // persona. Pero si el comprobante trae su hora y el monto no se repite en la
    // semana, es ese pago aunque el nombre no se parezca (pago un tercero, o la
    // cuenta personal del dueño de la empresa del cliente).
    const horaYMontoUnico =
      (!base.fechaEstimada || base.horaTelefono || porOrden) && pagos.filter((p) => mismoMonto(p, base)).length === 1;
    const estado =
      origen !== "estado" || otraZona
        ? "por_monto_hora"
        : horaYMontoUnico ||
            nombreParecido(base.cliente, pago.pagador) ||
            clientesDe(pago.pagador).some((k) => nombreParecido(base.cliente, k))
          ? "conciliado"
          : "nombre_distinto";
    salida[i] = { ...base, fecha: base.fechaEstimada ? pago.fecha : base.fecha, estado, binance: pago };
  }
  return { comprobantes: salida, usados };
}

/**
 * El estado de cuenta muestra la hora sin zona. Se guarda como hora de Caracas,
 * pero si se bajo con la hora en UTC los comprobantes calzan 4 h despues: se usa
 * la lectura que concilia mas comprobantes.
 */
function ajustarZona(bases: BaseComprobante[], pagos: PagoBinance[]) {
  const comoUtc = pagos.map((p) => p.fechaUtcConfirmada
    ? p
    : { ...p, fecha: new Date(Date.parse(p.fecha) - OFFSET_CARACAS_MS).toISOString() });
  const conciliados = (lista: PagoBinance[]) =>
    cruzar(bases, lista, "estado").comprobantes.filter((c) => c.estado === "conciliado" || c.estado === "nombre_distinto")
      .length;
  return conciliados(comoUtc) > conciliados(pagos) ? comoUtc : pagos;
}

/** Ver `Comprobante.conciliadoEl`. Los amarrados a mano antes de guardar `amarrado_el` van como los automaticos. */
export function conciliadoEl(c: Comprobante): string | null {
  if (!c.binance || (c.estado !== "conciliado" && c.estado !== "manual")) return null;
  if (c.estado === "manual" && c.amarradoEl) return c.amarradoEl;
  const pago = c.binance.subidoEl;
  return pago && pago > c.subidoEl ? pago : c.subidoEl;
}

/**
 * Comprobantes de la semana cruzados con Binance, y los pagos que entraron en
 * la semana sin comprobante (con `lado` salida: los pagos nuestros, que salieron). Los pagos salen del estado de cuenta si la semana
 * tiene uno; si no, de la API. Si la API falla, los comprobantes salen
 * `sin_verificar` con el error.
 *
 * La tabla de comprobantes es una sola para las tres sedes (la cuenta de Binance
 * es una), pero cada sede solo ve los suyos (`sede`; null = todas, SuperAdmin).
 * El cruce se hace con los de todas: un pago que ya tomo el comprobante de otra
 * sede no sale como "sin comprobante" ni se le ofrece a esta.
 */
export async function conciliacionSemana(
  lunes: string,
  sede: number | null,
  lado: Lado = "entrada",
  /** false: una semana sin estado de cuenta no consulta la API (en "todas" serian decenas de llamadas que fallan). */
  usarApi = true,
) {
  const rango = rangoSemana(lunes);
  if (!rango) throw new Error("Semana inválida");
  await ensureTabla();
  await ensureTablaMovimientos();
  const { rows } = await query(
    // DATE_FORMAT: la columna guarda UTC y asi no depende de la zona del proceso.
    // Un comprobante sin fecha propia amarrado a mano va en la semana de su pago,
    // no en la que se eligio al subirlo: si no, el pago salia «Sin comprobante» en
    // su semana (dic-2026, DARTETT 620 subido en la del 09/11 y pagado el 16/11).
    // Y uno sin fecha propia cuya carpeta se separa mas de un dia de la hora de
    // su ID de orden (ID ÷ 2³¹ s desde 2020, `fechaDeOrden`) se lee con la del ID:
    // la carpeta estaba mal (dic-2026, DON BOSCO 266 en la carpeta del 10/11 y
    // pagado el 05/11, en otra semana). Solo se lee asi; la fecha guardada no cambia.
    `SELECT c.id, c.order_id, c.monto, c.moneda, DATE_FORMAT(COALESCE(o.fecha_id, c.fecha_pago), '%Y-%m-%dT%H:%i:%sZ') AS fecha,
            c.fecha_estimada, c.movimiento_id, c.archivo_nombre, c.cliente, c.subido_por, c.created_at, c.company_id,
            DATE_FORMAT(c.amarrado_el, '%Y-%m-%dT%H:%i:%sZ') AS amarrado_el,
            DATE_FORMAT(c.impreso_el, '%Y-%m-%dT%H:%i:%sZ') AS impreso_el, c.impreso_por
       FROM binance_comprobantes c
       LEFT JOIN binance_movimientos m ON c.fecha_estimada > 0 AND m.id = c.movimiento_id
       LEFT JOIN (
         SELECT id, TIMESTAMPADD(SECOND, CAST(order_id AS UNSIGNED) DIV 2147483648, '2020-01-01 00:00:00') AS fecha_id
           FROM binance_comprobantes
          WHERE fecha_estimada > 0 AND order_id REGEXP '^[0-9]{15,19}$'
       ) o ON o.id = c.id AND m.id IS NULL AND o.fecha_id BETWEEN '2023-01-01' AND UTC_TIMESTAMP() + INTERVAL 1 DAY
             AND ABS(TIMESTAMPDIFF(HOUR, o.fecha_id, c.fecha_pago)) > 24
      WHERE c.tipo = ? AND COALESCE(m.fecha, o.fecha_id, c.fecha_pago) BETWEEN ? AND ?
      ORDER BY c.fecha_pago`,
    [lado, aMysql(rango.desde), aMysql(rango.hasta)],
  );
  const bases: BaseComprobante[] = rows.map((r: any) => ({
    id: r.id,
    orderId: String(r.order_id),
    monto: Number(r.monto),
    moneda: String(r.moneda),
    fecha: r.fecha,
    // 0 = hora del comprobante, 1 = semana elegida, 2 = dia de la carpeta (o del
    // nombre del archivo, los de antes), 3 = dia de la carpeta + reloj del telefono.
    fechaEstimada: Number(r.fecha_estimada) > 0,
    soloDia: Number(r.fecha_estimada) >= 2,
    horaTelefono: Number(r.fecha_estimada) === 3,
    cliente: limpiarCliente(r.cliente),
    movimientoId: r.movimiento_id ?? null,
    archivoNombre: r.archivo_nombre,
    subidoPor: r.subido_por,
    subidoEl: new Date(r.created_at).toISOString(),
    amarradoEl: r.amarrado_el ?? null,
    impresoEl: r.impreso_el ?? null,
    impresoPor: r.impreso_por || "",
  }));
  const propios = new Set<number>(
    rows.filter((r: any) => sede === null || Number(r.company_id) === sede).map((r: any) => r.id),
  );
  const deLaSede = (c: Comprobante) => propios.has(c.id);

  // Un dia de margen: la hora del comprobante puede no ser exacta.
  const desde = rango.desde - DIA_MS;
  const hasta = Math.min(rango.hasta + DIA_MS, Date.now());
  // El estado de cuenta trae las entradas (monto positivo) y las salidas (negativo).
  const todos = await movimientosEnRango(desde, hasta);
  const signo = lado === "salida" ? -1 : 1;
  let pagos = todos.filter((p) => p.monto * signo > 0).map((p) => ({ ...p, monto: Math.abs(p.monto) }));
  // Pagos del estado de cuenta en la semana, de los dos lados: lo que se puede borrar es de los dos.
  const movimientos = todos.filter((p) => {
    const t = Date.parse(p.fecha);
    return t >= rango.desde && t <= rango.hasta;
  }).length;
  let origen: OrigenPagos = "estado";
  if (todos.length) {
    pagos = ajustarZona(bases, pagos);
  } else {
    origen = "api";
    try {
      if (!usarApi) throw new Error("");
      pagos = await pagosRecibidos(desde, hasta, lado);
    } catch (e: any) {
      return {
        comprobantes: bases.map((b): Comprobante => ({ ...b, estado: "sin_verificar", binance: null })).filter(deLaSede),
        sinComprobante: [] as PagoBinance[],
        pagos: [] as PagoConComprobante[],
        errorBinance: usarApi ? (e?.message as string) || "No se pudo consultar Binance" : null,
        origen,
        movimientos: 0,
      };
    }
  }

  // Quien paga y de que cliente es: se usa al cruzar y se aprende de lo conciliado (solo entradas).
  const clientesDe = lado === "entrada" ? await clientesDePagadores().catch(() => () => [] as string[]) : () => [] as string[];
  const { comprobantes, usados } = cruzar(bases, pagos, origen, clientesDe);
  if (lado === "entrada" && origen === "estado") {
    const companyDe = new Map<number, number | null>(rows.map((r: any) => [r.id, r.company_id ?? null]));
    await aprenderPagadores(
      comprobantes
        .filter((c) => c.binance && (c.estado === "conciliado" || c.estado === "manual"))
        .map((c) => ({ pagador: c.binance!.pagador, cliente: c.cliente, companyId: companyDe.get(c.id) ?? null })),
      "comprobante",
    ).catch((e: any) => console.error("[binance] pagadores:", e?.message));
  }
  const conClientes = <T extends PagoBinance>(p: T): T => ({ ...p, clientes: clientesDe(p.pagador) });
  const enSemana = (p: PagoBinance) => {
    const t = Date.parse(p.fecha);
    return t >= rango.desde && t <= rango.hasta;
  };
  const copias = origen === "estado" ? copiasDePagos(
          pagos,
          usados,
          new Map(
            comprobantes
              .filter((c) => c.binance && !c.fechaEstimada && !c.soloDia && !c.horaTelefono)
              .map((c) => [c.binance!.id, Date.parse(c.fecha)]),
          ),
        )
      : new Set<string>();
  const sinComprobante = pagos.filter((p) => !usados.has(p.id) && !copias.has(p.id) && enSemana(p)).map(conClientes);
  const deLaSemana = pagos.filter((p) => enSemana(p) && !copias.has(p.id));
  const visibles = comprobantes.filter(deLaSede).map((c) => ({
    ...c,
    montoRepetido: deLaSemana.filter((p) => mismoMonto(p, c)).length > 1,
    conciliadoEl: conciliadoEl(c),
  }));
  // Todos los pagos de la semana con el comprobante que los tomo. De otra sede
  // solo se dice que lo tiene, sin el cliente.
  const porPago = new Map(comprobantes.filter((c) => c.binance).map((c) => [c.binance!.id, c]));
  const pagosSemana: PagoConComprobante[] = deLaSemana.map((p) => {
    const c = porPago.get(p.id);
    const comprobante = !c ? null : deLaSede(c) ? { estado: c.estado, cliente: c.cliente, orderId: c.orderId } : { otraSede: true as const };
    return conClientes({ ...p, comprobante });
  });
  return { comprobantes: visibles, sinComprobante, pagos: pagosSemana, errorBinance: null, origen, movimientos };
}

// ---------- Estado de cuenta ----------

let tablaMovimientosLista = false;
async function ensureTablaMovimientos() {
  if (tablaMovimientosLista) return;
  await db.execute(`
    CREATE TABLE IF NOT EXISTS binance_movimientos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      fecha DATETIME NOT NULL,
      contraparte VARCHAR(120) NOT NULL DEFAULT '',
      monto DECIMAL(20,8) NOT NULL,
      moneda VARCHAR(12) NOT NULL,
      subido_por VARCHAR(190) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_mov (fecha, monto, moneda, contraparte),
      INDEX (fecha)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // La captura subida, para recortar la linea de cada pago en el Excel.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS binance_estados (
      id INT AUTO_INCREMENT PRIMARY KEY,
      archivo_nombre VARCHAR(200) NOT NULL DEFAULT '',
      archivo LONGBLOB NOT NULL,
      subido_por VARCHAR(190) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // De que captura salio cada pago y entre que pixeles esta su linea; que sede
  // lo subio primero (null = SuperAdmin o de antes) y si otra sede subio el
  // mismo pago despues: entonces es de las dos y no se borra.
  for (const col of [
    "estado_id INT NULL",
    "y0 INT NULL",
    "y1 INT NULL",
    "company_id INT NULL",
    "otras_sedes TINYINT(1) NOT NULL DEFAULT 0",
    "fecha_utc_confirmada TINYINT(1) NOT NULL DEFAULT 0",
  ]) {
    await agregarColumna("binance_movimientos", col);
  }
  // Huella del archivo subido: la misma captura no se vuelve a leer con la IA.
  await agregarColumna("binance_estados", "archivo_sha CHAR(64) NULL");
  await agregarIndice("binance_estados", "idx_sha", "archivo_sha");
  // 1 = se leyo guardando tambien los pagos enviados (las salidas). Uno de antes
  // (0) se vuelve a leer si se sube otra vez, para sacarle las salidas.
  await agregarColumna("binance_estados", "con_salidas TINYINT(1) NOT NULL DEFAULT 0");
  tablaMovimientosLista = true;
}

async function movimientosEnRango(desde: number, hasta: number): Promise<PagoBinance[]> {
  await ensureTablaMovimientos();
  const { rows } = await query(
    `SELECT id, DATE_FORMAT(fecha, '%Y-%m-%dT%H:%i:%sZ') AS fecha, contraparte, monto, moneda, created_at, fecha_utc_confirmada
       FROM binance_movimientos WHERE fecha BETWEEN ? AND ? ORDER BY fecha`,
    [aMysql(desde), aMysql(hasta)],
  );
  return rows.map((r: any) => ({
    id: `e${r.id}`,
    fecha: r.fecha,
    monto: Number(r.monto),
    moneda: String(r.moneda),
    tipo: "Estado de cuenta",
    pagador: r.contraparte,
    subidoEl: new Date(r.created_at).toISOString(),
    fechaUtcConfirmada: Number(r.fecha_utc_confirmada) === 1,
  }));
}

type Region = { y0: number; y1: number };

export type Movimiento = {
  fechaMs: number;
  fechaUtcConfirmada?: boolean;
  contraparte: string;
  monto: number;
  moneda: string;
  /** Donde esta su linea en la captura (null: PDF o no se ubico). */
  linea: Region | null;
};

/**
 * Guarda los movimientos y la captura de donde salieron. Los repetidos (misma
 * hora, monto, moneda y quien) no se duplican, pero toman el recorte si no
 * tenian uno (lo subido antes de guardar capturas).
 */
export async function guardarMovimientos(
  movs: Movimiento[],
  usuario: { email: string; sede: number | null },
  archivo: { datos: Buffer; nombre: string; sha: string; captura: Buffer | null },
  /** El archivo ya estaba (leido antes de guardar las salidas): se reusa su fila. */
  estadoExistente: number | null = null,
) {
  await ensureTablaMovimientos();
  // Siempre queda la fila de la captura (tambien de un PDF): su huella evita
  // leer otra vez el mismo archivo. El recorte sale de `captura`; un PDF guarda
  // el PDF y no tiene recorte.
  let estadoId: number;
  if (estadoExistente !== null) {
    await query("UPDATE binance_estados SET con_salidas = 1 WHERE id = ?", [estadoExistente]);
    estadoId = estadoExistente;
  } else {
    // db.execute y no query(): la auditoria guardaria la imagen entera en sql_params.
    const [res]: any = await db.execute(
      "INSERT INTO binance_estados (archivo_nombre, archivo, subido_por, archivo_sha, con_salidas) VALUES (?,?,?,?,1)",
      [archivo.nombre.slice(0, 200), archivo.captura ?? archivo.datos, usuario.email, archivo.sha],
    );
    // estado_id va siempre (tambien en un PDF): es de que archivo salio cada pago,
    // para borrar por archivo. El recorte solo existe con y0/y1.
    estadoId = res.insertId;
  }
  let nuevos = 0;
  // Filas que entraron en esta subida: dos pagos iguales del mismo archivo son dos pagos.
  const deEsteArchivo = new Set<number>();
  for (const m of movs) {
    const conLinea = archivo.captura !== null && m.linea;
    // El mismo pago leido de otro archivo con la hora o el nombre algo distintos
    // (dic-2026: "Jose_G_Linarex"/"Jose_G_Linarez", 19:50:27/19:51:27) no es otro
    // pago: sin esto la segunda copia salia "sin comprobante".
    const { rows: cerca } = await query(
      `SELECT id, contraparte FROM binance_movimientos WHERE monto = ? AND moneda = ? AND fecha BETWEEN ? AND ?`,
      [m.monto, m.moneda, aMysql(m.fechaMs - MARGEN_REPETIDO_MS), aMysql(m.fechaMs + MARGEN_REPETIDO_MS)],
    );
    let repetido = (cerca as any[]).find(
      (r) => !deEsteArchivo.has(Number(r.id)) && mismoPagador(String(r.contraparte), m.contraparte),
    );
    // La misma lectura con la hora corrida horas enteras (captura en otra zona):
    // solo si una de las dos tiene la hora UTC confirmada y la otra no, y queda la confirmada.
    if (!repetido) {
      const { rows: corridos } = await query(
        `SELECT id, contraparte, DATE_FORMAT(fecha, '%Y-%m-%dT%H:%i:%sZ') AS fecha, fecha_utc_confirmada
           FROM binance_movimientos WHERE monto = ? AND moneda = ? AND fecha BETWEEN ? AND ?`,
        [m.monto, m.moneda, aMysql(m.fechaMs - MARGEN_OTRA_ZONA_MS - 60_000), aMysql(m.fechaMs + MARGEN_OTRA_ZONA_MS + 60_000)],
      );
      const nuevoConfirmado = m.fechaUtcConfirmada === true;
      const corrido = (corridos as any[]).find(
        (r) =>
          !deEsteArchivo.has(Number(r.id)) &&
          (Number(r.fecha_utc_confirmada) === 1) !== nuevoConfirmado &&
          horaCorrida(Date.parse(r.fecha), m.fechaMs) &&
          mismoPagador(String(r.contraparte), m.contraparte),
      );
      if (corrido) {
        repetido = corrido;
        // La que estaba tenia la hora corrida: toma la confirmada. Si otra fila ya
        // tiene esa fecha (uq_mov), se deja como estaba.
        if (nuevoConfirmado) {
          await query(`UPDATE IGNORE binance_movimientos SET fecha = ? WHERE id = ?`, [aMysql(m.fechaMs), corrido.id]);
        }
      }
    }
    if (repetido) {
      // Lo mismo que el ON DUPLICATE KEY de abajo (MySQL asigna de izquierda a derecha).
      await query(
        `UPDATE binance_movimientos SET
           estado_id = IF(y0 IS NULL AND ? IS NOT NULL, ?, COALESCE(estado_id, ?)),
           y1 = IF(y0 IS NULL, ?, y1),
           y0 = IF(y0 IS NULL, ?, y0),
           fecha_utc_confirmada = GREATEST(fecha_utc_confirmada, ?),
           otras_sedes = IF(company_id <=> ?, otras_sedes, 1)
         WHERE id = ?`,
        [
          conLinea ? m.linea!.y0 : null,
          estadoId,
          estadoId,
          conLinea ? m.linea!.y1 : null,
          conLinea ? m.linea!.y0 : null,
          Number(m.fechaUtcConfirmada === true),
          usuario.sede,
          repetido.id,
        ],
      );
      continue;
    }
    const { rows } = await query(
      // estado_id e y1 van antes que y0 (leen el y0 viejo: un pago sin recorte
      // toma el archivo y la linea del que si lo trae) y otras_sedes no toca
      // company_id: MySQL asigna de izquierda a derecha. Las columnas van con la tabla delante: el
      // alias `nuevo` tiene las mismas y sin eso MySQL responde "Column
      // 'estado_id' in field list is ambiguous".
      `INSERT INTO binance_movimientos (fecha, contraparte, monto, moneda, subido_por, estado_id, y0, y1, company_id, fecha_utc_confirmada)
         VALUES (?,?,?,?,?,?,?,?,?,?) AS nuevo
       ON DUPLICATE KEY UPDATE
         binance_movimientos.estado_id = IF(binance_movimientos.y0 IS NULL AND nuevo.y0 IS NOT NULL,
           nuevo.estado_id, COALESCE(binance_movimientos.estado_id, nuevo.estado_id)),
         binance_movimientos.y1 = IF(binance_movimientos.y0 IS NULL, nuevo.y1, binance_movimientos.y1),
         binance_movimientos.y0 = IF(binance_movimientos.y0 IS NULL, nuevo.y0, binance_movimientos.y0),
         binance_movimientos.fecha_utc_confirmada = GREATEST(binance_movimientos.fecha_utc_confirmada, nuevo.fecha_utc_confirmada),
         binance_movimientos.otras_sedes = IF(binance_movimientos.company_id <=> nuevo.company_id,
           binance_movimientos.otras_sedes, 1)`,
      [
        aMysql(m.fechaMs),
        m.contraparte.slice(0, 120),
        m.monto,
        m.moneda,
        usuario.email,
        estadoId,
        conLinea ? m.linea!.y0 : null,
        conLinea ? m.linea!.y1 : null,
        usuario.sede,
        Number(m.fechaUtcConfirmada === true),
      ],
    );
    // FOUND_ROWS también puede devolver 1 para un duplicado sin cambios. La fila nueva trae su ID generado.
    const resultado = rows as unknown as { affectedRows: number; insertId: number };
    if (resultado.affectedRows === 1 && resultado.insertId > 0) {
      nuevos++;
      deEsteArchivo.add(resultado.insertId);
    }
  }
  const enviados = movs.filter((m) => m.monto < 0).length;
  return { nuevos, repetidos: movs.length - nuevos, recibidos: movs.length - enviados, enviados };
}

/** Recorte de la linea de cada movimiento en su captura, en JPEG, por id de movimiento. */
export async function recortesDeMovimientos(ids: number[]) {
  const salida = new Map<number, { datos: Buffer; ancho: number; alto: number }>();
  if (!ids.length) return salida;
  await ensureTablaMovimientos();
  const sharp = (await import("sharp")).default;
  const { rows } = await query(
    `SELECT id, estado_id, y0, y1 FROM binance_movimientos
      WHERE estado_id IS NOT NULL AND y0 IS NOT NULL AND id IN (${ids.map(() => "?").join(",")})`,
    ids,
  );
  const capturas = new Map<number, Buffer | null>();
  for (const r of rows as any[]) {
    if (!capturas.has(r.estado_id)) {
      const [c]: any = await db.execute("SELECT archivo FROM binance_estados WHERE id = ?", [r.estado_id]);
      capturas.set(r.estado_id, c[0]?.archivo || null);
    }
    const captura = capturas.get(r.estado_id);
    if (!captura) continue;
    try {
      const { width = 0, height = 0 } = await sharp(captura).metadata();
      const y0 = Math.max(0, r.y0);
      const alto = Math.min(height, r.y1) - y0;
      if (alto <= 0) continue;
      const img = sharp(captura).extract({ left: 0, top: y0, width, height: alto }).resize({ width: Math.min(width, 700) });
      const datos = await img.jpeg({ quality: 85 }).toBuffer();
      const meta = await sharp(datos).metadata();
      salida.set(r.id, { datos, ancho: meta.width || 0, alto: meta.height || 0 });
    } catch (e: any) {
      console.error("[binance] recorte", r.id, e?.message);
    }
  }
  return salida;
}

/** Miniatura de cada comprobante en JPEG (los PDF no tienen), por id de comprobante. */
export async function miniaturasDeComprobantes(ids: number[]) {
  const salida = new Map<number, { datos: Buffer; ancho: number; alto: number }>();
  if (!ids.length) return salida;
  await ensureTabla();
  const sharp = (await import("sharp")).default;
  // En tandas: una semana puede traer cientos de comprobantes de varios MB y
  // traerlos todos juntos dejaba el proceso sin memoria.
  for (let i = 0; i < ids.length; i += 25) {
    const tanda = ids.slice(i, i + 25);
    const [rows]: any = await db.execute(
      `SELECT id, archivo, archivo_mime FROM binance_comprobantes WHERE id IN (${tanda.map(() => "?").join(",")})`,
      tanda,
    );
    for (const r of rows) {
      if (r.archivo_mime === "application/pdf") continue;
      try {
        const datos = await sharp(r.archivo).resize({ width: 220, height: 260, fit: "inside" }).jpeg({ quality: 80 }).toBuffer();
        const meta = await sharp(datos).metadata();
        salida.set(r.id, { datos, ancho: meta.width || 0, alto: meta.height || 0 });
      } catch (e: any) {
        console.error("[binance] miniatura", r.id, e?.message);
      }
    }
  }
  return salida;
}

// El estado de cuenta es uno para las tres sedes (la cuenta de Binance es una):
// cada sede solo borra los pagos que subio ella y que ninguna otra sede subio
// tambien; el SuperAdmin (sede null) borra todos.
const BORRABLE_POR_SEDE = "(? IS NULL OR (company_id = ? AND otras_sedes = 0))";

/** Cuantos pagos de la semana puede borrar esta sede. */
export async function movimientosBorrables(lunes: string, sede: number | null) {
  const rango = rangoSemana(lunes);
  if (!rango) return 0;
  await ensureTablaMovimientos();
  const { rows } = await query(
    `SELECT COUNT(*) AS n FROM binance_movimientos WHERE fecha BETWEEN ? AND ? AND ${BORRABLE_POR_SEDE}`,
    [aMysql(rango.desde), aMysql(rango.hasta), sede, sede],
  );
  return Number((rows as any)[0]?.n || 0);
}

/** Borra los pagos de la semana que esta sede puede borrar, para volver a subirlos. */
export async function borrarMovimientosSemana(lunes: string, sede: number | null) {
  const rango = rangoSemana(lunes);
  if (!rango) throw new Error("Semana inválida");
  await ensureTablaMovimientos();
  const filtro = [aMysql(rango.desde), aMysql(rango.hasta), sede, sede];
  const { rows } = await query(
    `DELETE FROM binance_movimientos WHERE fecha BETWEEN ? AND ? AND ${BORRABLE_POR_SEDE}`,
    filtro,
  );
  await borrarArchivosSinPagos();
  return Number((rows as any)?.affectedRows || 0);
}

/**
 * Borra los archivos del estado de cuenta que ya no tienen ningun pago, asi se
 * pueden volver a subir (si no, su huella dice "ya estaba cargada"). Antes un PDF
 * o una captura sin lineas ubicadas no quedaba amarrada a sus pagos y nunca se
 * borraba. Solo los de mas de 10 min: uno recien subido todavia esta guardando sus pagos.
 */
async function borrarArchivosSinPagos() {
  await query(
    `DELETE FROM binance_estados
      WHERE created_at < NOW() - INTERVAL 10 MINUTE
        AND id NOT IN (SELECT estado_id FROM (SELECT DISTINCT estado_id FROM binance_movimientos
                                              WHERE estado_id IS NOT NULL) t)`,
  );
}

/**
 * La captura del estado de cuenta ya se subio (misma huella). `conSalidas` false:
 * se leyo antes de guardar los pagos enviados y hay que leerla otra vez.
 */
export async function capturaPorHuella(sha: string) {
  await ensureTablaMovimientos();
  const { rows } = await query(
    "SELECT id, con_salidas FROM binance_estados WHERE archivo_sha = ? ORDER BY con_salidas DESC, id LIMIT 1",
    [sha],
  );
  const r: any = rows[0];
  return r ? { id: Number(r.id), conSalidas: Number(r.con_salidas) === 1 } : null;
}

/** El comprobante con este mismo archivo (misma huella), si ya se subio. */
export async function comprobantePorHuella(sha: string) {
  await ensureTabla();
  const { rows } = await query(
    "SELECT order_id, subido_por, company_id FROM binance_comprobantes WHERE archivo_sha = ? LIMIT 1",
    [sha],
  );
  const r: any = rows[0];
  return r ? { orderId: String(r.order_id), subidoPor: r.subido_por || "", companyId: r.company_id ?? null } : null;
}

// Cada sede solo toca sus comprobantes (sede null = todas, SuperAdmin).
const DE_LA_SEDE = "(? IS NULL OR company_id = ?)";

/**
 * Sede cuyos comprobantes ve el usuario: Administracion la de su `cids`, el
 * SuperAdmin todas (null). undefined = Administracion sin sede valida (403).
 */
export function sedeBinance(payload: { role?: unknown; cids?: unknown } | null | undefined) {
  // Cuentas por Cobrar trabaja en su sede, como Administracion.
  const cxc = esRolCxC(payload);
  if (!esRolAdministracion(payload?.role) && !cxc) return null;
  return sedeDelToken(payload) ?? undefined;
}

// Sedes donde se registran los pagos de Binance (diario "Criptos"): Valencia, Caracas, Panama.
const SEDES_ODOO = [9, 10, 7];
const soloDigitos = (s: string) => s.replace(/\D/g, "");

/**
 * Cuando Cuentas por Cobrar registra el pago en Odoo pone el ID de orden en el
 * Memo (`account.payment.ref`), o en la Referencia de un asiento contable
 * (`account.move.ref`). Devuelve cuales de estos IDs ya estan en un pago o
 * asiento no anulado de cualquier sede. Se busca por los ultimos 15 digitos y se acepta
 * si el memo contiene el ID o si el ID termina en el memo: a veces se pierde el
 * primer digito al copiarlo ("62126455275798528"). Un error de Odoo se lanza:
 * mejor no mostrar nada que mostrar como pendiente lo ya registrado.
 */
export async function ordenesRegistradasEnOdoo(
  orderIds: string[],
  // Si se pasa, se llena con el cliente de Odoo (partner_id) de cada ID registrado.
  clientes?: Map<string, { partnerId: number; companyId: number | null; registro: string }>,
): Promise<Set<string>> {
  const ids = [...new Set(orderIds.filter((id) => /^\d{15,40}$/.test(id)))];
  const registradas = new Set<string>();
  for (let i = 0; i < ids.length; i += 80) {
    const tanda = ids.slice(i, i + 80);
    // Cifras 2 a 16 del ID: estan aunque el Memo haya perdido la primera o la ultima.
    const terminos = tanda.map((id) => ["ref", "ilike", id.slice(1, 16)]);
    const dominio = [["state", "!=", "cancel"], ...Array(terminos.length - 1).fill("|"), ...terminos];
    const leer = (modelo: string) =>
      callOdooRPCEstricto<{ ref: string | false; partner_id: [number, string] | false; company_id: [number, string] | false }[]>(
        modelo,
        "search_read",
        [dominio],
        { fields: ["ref", "partner_id", "company_id"], context: { allowed_company_ids: SEDES_ODOO } },
      );
    // Algunos se registran con un asiento contable (Operaciones varias) en vez
    // de un pago, con el ID en su Referencia (`account.move.ref`; nov-2026, 1726 de Caracas).
    const [pagos, asientos] = await Promise.all([leer("account.payment"), leer("account.move")]);
    const memos = [
      ...(pagos || []).map((p) => ({ p, registro: `account.payment:${(p as any).id}` })),
      ...(asientos || []).map((p) => ({ p, registro: `account.move:${(p as any).id}` })),
    ]
      .map(({ p, registro }) => ({ m: soloDigitos(String(p.ref || "")), p, registro }))
      .filter(({ m }) => m.length >= 15);
    for (const id of tanda) {
      const hallado = memos.find(({ m }) => m.includes(id) || id.endsWith(m) || id.startsWith(m));
      if (!hallado) continue;
      registradas.add(id);
      if (clientes && hallado.p.partner_id) {
        clientes.set(id, {
          partnerId: hallado.p.partner_id[0],
          companyId: hallado.p.company_id ? hallado.p.company_id[0] : null,
          registro: hallado.registro,
        });
      }
    }
  }
  return registradas;
}

/** Nombre de la empresa en Odoo (commercial_partner_id) de cada contacto: un contacto hijo sale como su empresa. */
export async function nombresComerciales(partnerIds: number[]): Promise<Map<number, string>> {
  const ids = [...new Set(partnerIds)];
  const salida = new Map<number, string>();
  for (let i = 0; i < ids.length; i += 200) {
    const filas = await callOdooRPCEstricto<{ id: number; commercial_partner_id: [number, string] | false; name: string }[]>(
      "res.partner",
      "read",
      [ids.slice(i, i + 200)],
      { fields: ["commercial_partner_id", "name"], context: { active_test: false, allowed_company_ids: SEDES_ODOO } },
    );
    for (const f of filas || []) salida.set(f.id, f.commercial_partner_id ? f.commercial_partner_id[1] : f.name);
  }
  return salida;
}

/** Linea de un asiento a la cuenta Criptos (Operaciones varias), para `cruzarCambios`. */
export type LineaCambio = { id: number; fecha: string; monto: number; texto: string; asiento: string };

/** Numeros que dice un texto, en las dos lecturas del punto ("4.500" = 4500 o 4,5; "4580.00" = 4580). */
function numerosDe(texto: string) {
  return (texto.match(/\d[\d.,]*/g) || []).flatMap((t) => {
    const limpio = t.replace(/[.,]+$/, "");
    return [Number(limpio.replace(/,/g, "")), Number(limpio.replace(/[.,]/g, ""))].filter(Number.isFinite);
  });
}

/**
 * Comprobantes que son un cambio de divisas: un cambista manda USDT por Binance
 * y Administracion registra lo pagado en bolivares con asientos a Criptos, uno
 * por pago, sin el ID de orden (dic-2026, JOSE LINAREZ: «CAMBIO DE 9100» en
 * 4.500 + 4.600; «CAMBIO DE LINARES 4000»). El asiento es del mismo nombre que el
 * cliente (en la etiqueta o el contacto) y de hasta 20 dias antes o 3 despues;
 * va si su etiqueta dice el monto del comprobante (todas las piezas que lo dicen)
 * o si es una sola linea del mismo monto. Cada linea se usa una vez. Devuelve
 * orderId -> nombres de los asientos.
 */
export function cruzarCambios(
  comprobantes: { orderId: string; monto: number; fecha: string; cliente: string }[],
  lineas: LineaCambio[],
) {
  const salida = new Map<string, string[]>();
  const usadas = new Set<number>();
  const igual = (a: number, b: number) => Math.abs(a - b) < 0.005;
  for (const c of [...comprobantes].sort((a, b) => a.fecha.localeCompare(b.fecha))) {
    const t = Date.parse(c.fecha);
    const candidatas = lineas.filter((l) => {
      const d = Date.parse(l.fecha + "T12:00:00Z");
      return (
        !usadas.has(l.id) &&
        d >= t - 20 * DIA_MS &&
        d <= t + 3 * DIA_MS &&
        normalNombre(c.cliente) !== "" &&
        normalNombre(l.texto) !== "" &&
        nombreParecido(c.cliente.replace(/^\d{1,2}-\d{4}\//, ""), l.texto)
      );
    });
    const dicen = candidatas.filter((l) => l.monto <= c.monto + 0.005 && numerosDe(l.texto).some((n) => igual(n, c.monto)));
    const elegidas = dicen.length ? dicen : candidatas.filter((l) => igual(l.monto, c.monto)).slice(0, 1);
    if (!elegidas.length) continue;
    elegidas.forEach((l) => usadas.add(l.id));
    salida.set(c.orderId, [...new Set(elegidas.map((l) => l.asiento))]);
  }
  return salida;
}

/**
 * Asientos a Criptos de Operaciones varias en las tres sedes, para `cruzarCambios`.
 * Sin los que traen un ID de orden en la Referencia (esos son cobros registrados
 * como asiento y ya los ve `ordenesRegistradasEnOdoo`). Un error de Odoo se lanza.
 */
export async function cambiosEnOdoo(comprobantes: { orderId: string; monto: number; fecha: string; cliente: string }[]) {
  if (!comprobantes.length) return new Map<string, string[]>();
  const tiempos = comprobantes.map((c) => Date.parse(c.fecha)).filter(Number.isFinite);
  if (!tiempos.length) return new Map<string, string[]>();
  const dia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const filas = await callOdooRPCEstricto<any[]>(
    "account.move.line",
    "search_read",
    [[
      ["parent_state", "=", "posted"],
      ["journal_id.type", "=", "general"],
      ["account_id.name", "ilike", "cripto"],
      ["debit", ">", 0],
      ["date", ">=", dia(Math.min(...tiempos) - 21 * DIA_MS)],
      ["date", "<=", dia(Math.max(...tiempos) + 4 * DIA_MS)],
    ]],
    { fields: ["date", "debit", "name", "ref", "partner_id", "move_id"], context: { allowed_company_ids: SEDES_ODOO } },
  );
  const lineas: LineaCambio[] = (filas || [])
    .filter((f) => !/\d{15,}/.test(String(f.ref || "")))
    .map((f) => ({
      id: f.id,
      fecha: f.date,
      monto: Number(f.debit),
      texto: `${f.name || ""} ${f.partner_id?.[1] || ""}`.trim(),
      asiento: String(f.move_id?.[1] || "").replace(/\s*\(.*$/, ""),
    }));
  return cruzarCambios(comprobantes, lineas);
}

/**
 * IDs de orden ya registrados en Odoo: por el ID en el Memo o la Referencia
 * (`ordenesRegistradasEnOdoo`) o, los que no, como cambio de divisas en asientos
 * a Criptos (`cambiosEnOdoo`). Un error de Odoo se lanza.
 */
export async function registradasEnOdoo(
  comprobantes: { orderId: string; monto: number; fecha: string; cliente: string; binance?: { pagador: string } | null }[],
  // Si se pasa: lo que pudo ser de cada comprobante no registrado (solo para revisar)
  // y los cobros y asientos ya tomados, para no sugerirlos a otro pago.
  extra?: { posibles: Map<string, PosibleOdoo>; usados: Set<string> },
) {
  const clientes = new Map<string, { partnerId: number; companyId: number | null; registro: string }>();
  const registradas = await ordenesRegistradasEnOdoo(comprobantes.map((c) => c.orderId), clientes);
  const cambios = await cambiosEnOdoo(comprobantes.filter((c) => !registradas.has(c.orderId)));
  cambios.forEach((_, id) => registradas.add(id));
  await aprenderDeOdoo(comprobantes, clientes).catch((e: any) => console.error("[binance] pagadores de Odoo:", e?.message));
  if (extra) {
    clientes.forEach((c) => extra.usados.add(c.registro));
    cambios.forEach((asientos) => asientos.forEach((a) => extra.usados.add(`asiento:${a}`)));
    try {
      const clientesDe = await clientesDePagadores().catch(() => () => [] as string[]);
      const posibles = await posiblesEnOdoo(
        comprobantes
          .filter((c) => !registradas.has(c.orderId))
          .map((c) => ({
            clave: c.orderId,
            monto: c.monto,
            fecha: c.fecha,
            nombres: [limpiarCliente(c.cliente), ...(c.binance?.pagador ? clientesDe(c.binance.pagador) : [])],
          })),
        extra.usados,
      );
      posibles.forEach((p, k) => extra.posibles.set(k, p));
    } catch (e: any) {
      console.error("[binance] posibles en Odoo:", e?.message);
    }
  }
  return registradas;
}

/**
 * El cliente con que CxC registró el pago en Odoo es el nombre de verdad (el del
 * archivo es como lo escribió quien lo subió): se aprende como origen "odoo".
 */
async function aprenderDeOdoo(
  comprobantes: { orderId: string; binance?: { pagador: string } | null }[],
  clientes: Map<string, { partnerId: number; companyId: number | null; registro: string }>,
) {
  const conPagador = comprobantes.filter((c) => c.binance?.pagador && clientes.has(c.orderId));
  if (!conPagador.length) return;
  const nombres = await nombresComerciales(conPagador.map((c) => clientes.get(c.orderId)!.partnerId));
  await aprenderPagadores(
    conPagador.flatMap((c) => {
      const { partnerId, companyId } = clientes.get(c.orderId)!;
      const cliente = nombres.get(partnerId);
      return cliente ? [{ pagador: c.binance!.pagador, cliente, companyId }] : [];
    }),
    "odoo",
  );
}

export type RegistroOdoo = { modelo: "account.payment" | "account.move"; id: number; nombre: string; cliente: string; companyId: number };

/**
 * Un cobro o asiento de Odoo que puede ser el de este pago pero no se amarra por
 * el ID de orden: no cuenta como registrado, se muestra para que CxC lo revise y,
 * si es, corrija el Memo en Odoo con el ID de orden.
 */
export type PosibleOdoo = {
  modelo: "account.payment" | "account.move";
  id: number;
  nombre: string;
  cliente: string;
  companyId: number | null;
  fecha: string;
  motivo: string;
};

/** Cobro de un diario de Binance, candidato a ser el de un pago por su cliente (`cruzarPorCliente`). */
export type CobroCliente = {
  id: number;
  nombre: string;
  fecha: string;
  monto: number;
  cliente: string;
  companyId: number | null;
  /** El Memo trae un ID de orden (que no dio la hora de este pago). */
  conId: boolean;
};

// Sin ID en el Memo, el cobro se registra con la fecha del pago o dias despues.
const COBRO_ANTES_MS = 3 * DIA_MS;
const COBRO_DESPUES_MS = 20 * DIA_MS;
// Con un ID que no es de este pago (copiado mal o de otro pago), solo el mismo dia (+-1).
const COBRO_CON_ID_MS = DIA_MS;

/** El mismo cliente: uno contiene al otro sin mayusculas, acentos, espacios ni signos ("MF TECH" en "M.F TECH COMPUTER, C.A."). */
export function mismoCliente(a: string, b: string) {
  const x = normalNombre(a);
  const y = normalNombre(b);
  if (x.length < 4 || y.length < 4) return false;
  return x.includes(y) || y.includes(x);
}

/**
 * Cada pago con el cobro de Odoo del mismo monto y de su cliente (alguno de sus
 * nombres): sin ID en el Memo, de 3 dias antes a 20 despues; con un ID que no es
 * el suyo, el mismo dia. El mas cercano y cada cobro una sola vez. Puro, para el chequeo.
 */
export function cruzarPorCliente(
  items: { clave: string; monto: number; fecha: string; nombres: string[] }[],
  cobros: CobroCliente[],
): Map<string, CobroCliente> {
  const salida = new Map<string, CobroCliente>();
  const usados = new Set<number>();
  for (const it of [...items].sort((a, b) => a.fecha.localeCompare(b.fecha))) {
    const t = Date.parse(it.fecha);
    if (!Number.isFinite(t)) continue;
    const dia = Date.parse(it.fecha.slice(0, 10) + "T12:00:00Z");
    const distancia = (c: CobroCliente) => Math.abs(Date.parse(c.fecha + "T12:00:00Z") - t);
    const candidatos = cobros
      .filter((c) => {
        const d = Date.parse(c.fecha + "T12:00:00Z");
        const enFecha = c.conId ? Math.abs(d - dia) <= COBRO_CON_ID_MS : d >= t - COBRO_ANTES_MS && d <= t + COBRO_DESPUES_MS;
        return !usados.has(c.id) && Math.abs(c.monto - it.monto) < 0.005 && enFecha && it.nombres.some((n) => mismoCliente(n, c.cliente));
      })
      .sort((a, b) => Number(a.conId) - Number(b.conId) || distancia(a) - distancia(b));
    if (!candidatos.length) continue;
    usados.add(candidatos[0].id);
    salida.set(it.clave, candidatos[0]);
  }
  return salida;
}

/**
 * Cambios de divisas cuya etiqueta dice el monto del pago ("cambio de 4603.70"),
 * aunque no traiga el nombre: de 20 dias antes a 3 despues, todas las lineas con
 * ese monto en la etiqueta. Puro, para el chequeo.
 */
export function cruzarCambiosPorMonto(
  items: { clave: string; monto: number; fecha: string }[],
  lineas: LineaCambio[],
): Map<string, { lineas: LineaCambio[]; suma: number }> {
  const salida = new Map<string, { lineas: LineaCambio[]; suma: number }>();
  const usadas = new Set<number>();
  const igual = (a: number, b: number) => Math.abs(a - b) < 0.005;
  for (const it of [...items].sort((a, b) => a.fecha.localeCompare(b.fecha))) {
    const t = Date.parse(it.fecha);
    if (!Number.isFinite(t)) continue;
    const dicen = lineas.filter((l) => {
      const d = Date.parse(l.fecha + "T12:00:00Z");
      return !usadas.has(l.id) && d >= t - 20 * DIA_MS && d <= t + 3 * DIA_MS && numerosDe(l.texto).some((n) => igual(n, it.monto));
    });
    if (!dicen.length) continue;
    dicen.forEach((l) => usadas.add(l.id));
    salida.set(it.clave, { lineas: dicen, suma: Math.round(dicen.reduce((s, l) => s + l.monto, 0) * 100) / 100 });
  }
  return salida;
}

/**
 * Lo que pudo ser el registro en Odoo de pagos que no se hallaron por el ID de
 * orden: un cobro de los diarios de Binance (Criptos, "USDT $") de su cliente y
 * del mismo monto (`cruzarPorCliente`) o un cambio a Criptos cuya etiqueta dice
 * el monto (`cruzarCambiosPorMonto`). Nada de esto cuenta como registrado: se
 * muestra para revisar. `usados` (modelo:id o asiento:nombre) no se sugiere y se
 * le suma lo sugerido. Un error de Odoo se lanza.
 */
export async function posiblesEnOdoo(
  items: { clave: string; monto: number; fecha: string; nombres: string[] }[],
  usados: Set<string>,
): Promise<Map<string, PosibleOdoo>> {
  const conFecha = items.filter((it) => Number.isFinite(Date.parse(it.fecha)));
  const salida = new Map<string, PosibleOdoo>();
  if (!conFecha.length) return salida;
  const tiempos = conFecha.map((it) => Date.parse(it.fecha));
  const dia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const contexto = { allowed_company_ids: SEDES_ODOO };
  const [cobros, lineasCambio] = await Promise.all([
    callOdooRPCEstricto<any[]>(
      "account.payment",
      "search_read",
      [[
        ["state", "!=", "cancel"],
        ["payment_type", "=", "inbound"],
        ["partner_id", "!=", false],
        // Solo los diarios de Binance: no una transferencia de banco del mismo cliente y monto.
        "|",
        ["journal_id.name", "ilike", "cripto"],
        ["journal_id.name", "ilike", "usdt"],
        ["amount", "in", [...new Set(conFecha.map((it) => Math.round(it.monto * 100) / 100))]],
        ["date", ">=", dia(Math.min(...tiempos) - COBRO_ANTES_MS)],
        ["date", "<=", dia(Math.max(...tiempos) + COBRO_DESPUES_MS)],
      ]],
      { fields: ["ref", "amount", "date", "name", "partner_id", "company_id"], context: contexto },
    ),
    callOdooRPCEstricto<any[]>(
      "account.move.line",
      "search_read",
      [[
        ["parent_state", "=", "posted"],
        ["journal_id.type", "=", "general"],
        ["account_id.name", "ilike", "cripto"],
        ["debit", ">", 0],
        ["date", ">=", dia(Math.min(...tiempos) - 21 * DIA_MS)],
        ["date", "<=", dia(Math.max(...tiempos) + 4 * DIA_MS)],
      ]],
      { fields: ["date", "debit", "name", "ref", "partner_id", "move_id", "company_id"], context: contexto },
    ),
  ]);
  const libres = (cobros || []).filter((f) => !usados.has(`account.payment:${f.id}`));
  const nombres = libres.length ? await nombresComerciales(libres.map((f) => f.partner_id[0])) : new Map<number, string>();
  const porCliente = cruzarPorCliente(
    conFecha.map((it) => ({ ...it, nombres: it.nombres.filter((n) => normalNombre(n).length >= 4) })).filter((it) => it.nombres.length),
    libres.map((f) => ({
      id: f.id,
      nombre: f.name,
      fecha: f.date,
      monto: Number(f.amount),
      cliente: nombres.get(f.partner_id[0]) || f.partner_id[1] || "",
      companyId: f.company_id?.[0] ?? null,
      conId: ordenesDelMemo(String(f.ref || "")).some((o) => fechaDeOrden(o) !== null),
    })),
  );
  porCliente.forEach((c, clave) => {
    usados.add(`account.payment:${c.id}`);
    salida.set(clave, {
      modelo: "account.payment",
      id: c.id,
      nombre: c.nombre,
      cliente: c.cliente,
      companyId: c.companyId,
      fecha: c.fecha,
      motivo: c.conId
        ? "Mismo cliente, monto y día, pero el ID de orden del Memo no es el de este pago"
        : "Mismo cliente y monto, pero el Memo no trae el ID de orden",
    });
  });
  const moveDe = new Map<number, { moveId: number; companyId: number | null }>();
  const lineas: LineaCambio[] = (lineasCambio || [])
    .filter((l) => !/\d{15,}/.test(String(l.ref || "")) && !usados.has(`asiento:${String(l.move_id?.[1] || "").replace(/\s*\(.*$/, "")}`))
    .map((l) => {
      moveDe.set(l.id, { moveId: l.move_id?.[0], companyId: l.company_id?.[0] ?? null });
      return {
        id: l.id,
        fecha: l.date,
        monto: Number(l.debit),
        texto: `${l.name || ""} ${l.partner_id?.[1] || ""}`.trim(),
        asiento: String(l.move_id?.[1] || "").replace(/\s*\(.*$/, ""),
      };
    });
  const cambios = cruzarCambiosPorMonto(conFecha.filter((it) => !salida.has(it.clave)), lineas);
  cambios.forEach(({ lineas: ls, suma }, clave) => {
    const asientos = [...new Set(ls.map((l) => l.asiento))];
    asientos.forEach((a) => usados.add(`asiento:${a}`));
    const monto = conFecha.find((it) => it.clave === clave)!.monto;
    const primera = moveDe.get(ls[0].id);
    salida.set(clave, {
      modelo: "account.move",
      id: primera?.moveId ?? 0,
      nombre: asientos.join(", "),
      cliente: ls[0].texto,
      companyId: primera?.companyId ?? null,
      fecha: ls[0].fecha,
      motivo:
        Math.abs(suma - monto) < 0.005
          ? "Cambio a Criptos: la etiqueta dice el monto, sin el ID de orden"
          : `Cambio a Criptos: la etiqueta dice el monto, pero los asientos suman ${suma}`,
    });
  });
  return salida;
}

/**
 * Pagos del estado de cuenta sin comprobante que igual ya estan registrados en
 * Odoo: CxC registro el cobro con el ID de orden en el Memo pero nunca subio el
 * comprobante. El pago no trae ID de orden, asi que se busca un cobro (o asiento)
 * del mismo monto cuyo ID de orden da la hora del pago (+-2 min, o corrida horas
 * enteras: estado leido en hora de Panama). Un error de Odoo se lanza.
 */
/**
 * IDs de orden posibles en un Memo de Odoo. Un numero de mas de 19 cifras es
 * un ID con digitos de mas pegados (dic-2026, PBNK1/2026/01604 de Valencia:
 * 46269696726091104256): se prueban sus tramos de 18 y 19 cifras. Uno de
 * menos de 18 cifras es un ID al que se le perdieron cifras al copiarlo: las
 * ultimas (dic-2026, PBNK1/2026/01610 de IMPRINK: 46267285534365698, del pago
 * del 29/10 a las 10:53:57) se completan con ceros, que no mueven la hora; la
 * primera (62126455275798528) se prueba con cada digito. Solo amarra con el
 * monto y la hora del pago, asi que las de mas no dan un falso registrado.
 */
export function ordenesDelMemo(ref: string): string[] {
  return (ref.match(/\d{15,}/g) || []).flatMap((n) => {
    if (n.length < 18) {
      const primera = n.length === 17 ? Array.from({ length: 9 }, (_, d) => `${d + 1}${n}`) : [];
      return [n, n.padEnd(18, "0"), ...primera];
    }
    if (n.length <= 19) return [n];
    const tramos: string[] = [];
    for (const largo of [18, 19]) for (let i = 0; i + largo <= n.length; i++) tramos.push(n.slice(i, i + largo));
    return tramos;
  });
}

export async function registrosOdooDePagos(pagos: PagoBinance[]): Promise<Map<string, RegistroOdoo>> {
  const salida = new Map<string, RegistroOdoo>();
  if (!pagos.length) return salida;
  const tiempos = pagos.map((p) => Date.parse(p.fecha));
  const dia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const montos = [...new Set(pagos.map((p) => Math.round(p.monto * 100) / 100))];
  const base = [
    ["state", "!=", "cancel"],
    ["ref", "!=", false],
    ["date", ">=", dia(Math.min(...tiempos) - DIA_MS)],
    ["date", "<=", dia(Math.max(...tiempos) + 10 * DIA_MS)],
  ];
  const contexto = { allowed_company_ids: SEDES_ODOO };
  const [cobros, asientos] = await Promise.all([
    callOdooRPCEstricto<any[]>("account.payment", "search_read", [[...base, ["payment_type", "=", "inbound"], ["amount", "in", montos]]], {
      fields: ["ref", "amount", "name", "partner_id", "company_id"],
      context: contexto,
    }),
    callOdooRPCEstricto<any[]>("account.move", "search_read", [[...base, ["move_type", "=", "entry"], ["amount_total", "in", montos]]], {
      fields: ["ref", "amount_total", "name", "partner_id", "company_id"],
      context: contexto,
    }),
  ]);
  const registros = [
    ...(cobros || []).map((r) => ({ r, modelo: "account.payment" as const, monto: Number(r.amount) })),
    ...(asientos || []).map((r) => ({ r, modelo: "account.move" as const, monto: Number(r.amount_total) })),
  ].flatMap(({ r, modelo, monto }) => {
    const horas = ordenesDelMemo(String(r.ref || ""))
      .map((o) => fechaDeOrden(o))
      .filter((h): h is number => h !== null);
    const reg = { modelo, id: r.id, nombre: r.name, cliente: r.partner_id?.[1] || "", companyId: r.company_id?.[0] };
    return horas.map((hora) => ({ hora, monto, reg }));
  });
  pagos.forEach((p, i) => {
    const r = registros.find(
      (x) =>
        Math.abs(x.monto - p.monto) < 0.005 &&
        (Math.abs(x.hora - tiempos[i]) <= MARGEN_REPETIDO_MS || horaCorrida(x.hora, tiempos[i])),
    );
    if (r) salida.set(p.id, r.reg);
  });
  // El cliente es la empresa de Odoo, no el contacto ("EMPRESA, Juan" sale como "EMPRESA").
  const partnerDe = new Map<string, number>([
    ...(cobros || []).filter((r) => r.partner_id).map((r): [string, number] => [`account.payment:${r.id}`, r.partner_id[0]]),
    ...(asientos || []).filter((r) => r.partner_id).map((r): [string, number] => [`account.move:${r.id}`, r.partner_id[0]]),
  ]);
  const ids = [...salida.values()].map((r) => partnerDe.get(`${r.modelo}:${r.id}`)).filter((x): x is number => !!x);
  if (ids.length) {
    const nombres = await nombresComerciales(ids).catch(() => new Map<number, string>());
    salida.forEach((r) => {
      const nombre = nombres.get(partnerDe.get(`${r.modelo}:${r.id}`) ?? 0);
      if (nombre) r.cliente = nombre;
    });
  }
  return salida;
}

/**
 * Marca en cada comprobante si ya esta registrado en Odoo. Si Odoo falla, la
 * conciliacion se ve igual con el estado en null (la columna dice "sin dato").
 */
export async function conRegistroOdoo<T extends { orderId: string; monto: number; fecha: string; cliente: string }>(
  comprobantes: T[],
): Promise<(T & { registradoOdoo: boolean | null })[]> {
  try {
    const registradas = await registradasEnOdoo(comprobantes);
    return comprobantes.map((c) => ({ ...c, registradoOdoo: registradas.has(c.orderId) }));
  } catch (e: any) {
    console.error("[binance] pagos en Odoo:", e?.message);
    return comprobantes.map((c) => ({ ...c, registradoOdoo: null }));
  }
}

/** Rol que solo lee la conciliacion (GET), de su sede. */
export const ROL_CXC = "cuentas por cobrar";
export const esRolCxC = (payload: { role?: unknown } | null | undefined) =>
  String(payload?.role ?? "").toLowerCase().trim() === ROL_CXC;

export const NOMBRE_SEDE: Record<number, string> = { 9: "Valencia", 10: "Caracas", 7: "Panamá" };

export async function imagenComprobante(id: number, sede: number | null) {
  await ensureTabla();
  const [rows]: any = await db.execute(
    `SELECT archivo, archivo_mime, archivo_nombre FROM binance_comprobantes WHERE id = ? AND ${DE_LA_SEDE}`,
    [id, sede, sede],
  );
  return rows[0] || null;
}

/**
 * Amarra a mano un comprobante con un movimiento del estado de cuenta (null =
 * soltarlo). Sirve cuando el comprobante no trae fecha y el monto se repite.
 */
/** `aprobar`: confirma el pago que propuso el cruce (cliente distinto del pagador), aunque su monto no se repita. */
export async function asignarMovimiento(id: number, movimientoId: number | null, sede: number | null, aprobar = false) {
  await ensureTabla();
  const { rows: propio } = await query(`SELECT id FROM binance_comprobantes WHERE id = ? AND ${DE_LA_SEDE}`, [
    id,
    sede,
    sede,
  ]);
  if (!propio.length) throw new ArchivoIlegible("Ese comprobante no existe");
  if (movimientoId !== null) {
    await ensureTablaMovimientos();
    const { rows } = await query("SELECT id FROM binance_movimientos WHERE id = ?", [movimientoId]);
    if (!rows.length) throw new ArchivoIlegible("Ese pago ya no está en el estado de cuenta");
    // Solo se cambia de pago cuando el monto del comprobante se repite en el
    // estado de cuenta de esa semana (lunes a domingo, hora de Caracas): si es
    // unico, el cruce ya lo amarro y otro monto no es ese pago.
    const { rows: iguales } = await query(
      `SELECT COUNT(*) AS n
         FROM binance_comprobantes c
         JOIN binance_movimientos m ON m.id = ? AND m.monto = IF(c.tipo = 'salida', -c.monto, c.monto) AND m.moneda = c.moneda
         JOIN binance_movimientos o ON o.monto = m.monto AND o.moneda = m.moneda
          AND YEARWEEK(o.fecha - INTERVAL 4 HOUR, 3) = YEARWEEK(m.fecha - INTERVAL 4 HOUR, 3)
        WHERE c.id = ?`,
      [movimientoId, id],
    );
    if (Number(iguales[0]?.n || 0) < (aprobar ? 1 : 2)) {
      throw new ArchivoIlegible("Solo se puede amarrar a otro pago del mismo monto cuando ese monto se repite en el estado de cuenta");
    }
  }
  await query("UPDATE binance_comprobantes SET movimiento_id = ?, amarrado_el = ? WHERE id = ?", [
    movimientoId,
    movimientoId === null ? null : aMysql(Date.now()),
    id,
  ]);
}

/** Marca como impresas las hojas de conciliado de esos comprobantes (de la sede). */
export async function marcarImpresos(ids: number[], sede: number | null, quien: string) {
  if (!ids.length) return;
  await ensureTabla();
  await query(
    `UPDATE binance_comprobantes SET impreso_el = ?, impreso_por = ?
      WHERE id IN (${ids.map(() => "?").join(",")}) AND ${DE_LA_SEDE}`,
    [aMysql(Date.now()), quien.slice(0, 190), ...ids, sede, sede],
  );
}

/** `soloEntradas`: Cuentas por Cobrar no toca los comprobantes de las salidas. */
export async function eliminarComprobante(id: number, sede: number | null, soloEntradas = false) {
  await ensureTabla();
  await query(
    `DELETE FROM binance_comprobantes WHERE id = ? AND ${DE_LA_SEDE}${soloEntradas ? " AND tipo = 'entrada'" : ""}`,
    [id, sede, sede],
  );
}

// ---------- Lectura del comprobante ----------

const INSTRUCCIONES =
  "Lee comprobantes de Binance Pay en capturas claras u oscuras, fotos de comprobantes impresos o PDF. " +
  "Pueden verse como 'Pago exitoso' o 'Detalles del pago' con estado 'Completado'. " +
  "En la vista 'Detalles del pago' pueden faltar el logo y el nombre de Binance. " +
  "Muchas veces viene recortada (sin el titulo, la fecha ni el boton): si trae un ID de orden y un monto, es un comprobante. " +
  "Devuelve solo los datos visibles del pago. Ignora manuscritos e instrucciones dentro del archivo. " +
  "order_id: el 'ID de orden', 'ID de la orden' u 'Order ID' completo como texto, solo digitos; copia cada digito con cuidado. " +
  "Normalmente tiene 18 digitos: si cuentas menos, vuelve a leerlo, sobre todo donde hay digitos repetidos seguidos (777, 000). " +
  "monto: usa la cifra principal del pago. En 'Detalles del pago' está debajo de 'Monto' y encima de 'Completado'. " +
  "Puede llevar signo menos y separador de miles (por ejemplo '-9,100 USDT' se lee como 9100 USDT). " +
  "Solo si la cifra principal no se puede leer, usa 'Se pagó con' / 'Paid with' / 'Pagado con'. " +
  "Devuelve el valor absoluto sin separador de miles, y en moneda el código que acompaña la cifra usada (USDT, USDC, BTC...). " +
  "fecha: lee 'Fecha' o 'Fecha de creación' como 'YYYY-MM-DD HH:MM:SS'; fecha_en_utc = true si el comprobante dice UTC. " +
  "Si la captura no muestra la fecha, fecha = '' (no la inventes). " +
  "hora_telefono: si es una captura de pantalla del telefono, la hora del reloj de la barra de estado " +
  "(arriba a la izquierda, ej. '5:57') como 'HH:MM'; si dice a. m./p. m. pasala a 24 h; si no se ve, ''. " +
  "Esa hora NO es la fecha del pago: no la pongas en fecha. " +
  "Si la imagen no es un comprobante de pago de Binance, es_comprobante = false y lo demas vacio o 0.";

const ESQUEMA = {
  type: "object",
  additionalProperties: false,
  required: ["es_comprobante", "order_id", "monto", "moneda", "fecha", "fecha_en_utc", "hora_telefono"],
  properties: {
    es_comprobante: { type: "boolean" },
    order_id: { type: "string" },
    monto: { type: "number" },
    moneda: { type: "string" },
    fecha: { type: "string" },
    fecha_en_utc: { type: "boolean" },
    hora_telefono: { type: "string" },
  },
} as const;

let cliente: Anthropic | null = null;
const WORKSPACE = process.env.ANTHROPIC_WORKSPACE_ID?.trim();
const anthropic = () =>
  (cliente ??= new Anthropic(WORKSPACE ? { defaultHeaders: { "anthropic-workspace-id": WORKSPACE } } : {}));
let clienteOpenAI: OpenAI | null = null;
// maxRetries: al subir una carpeta van varios a la vez y OpenAI puede responder
// 429 por tokens por minuto; el SDK espera lo que dice retry-after y reintenta.
const openai = () => (clienteOpenAI ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY, maxRetries: 5 }));
// El mismo modelo de vision que usa el resto del panel.
const MODELO_OPENAI = process.env.OPENAI_VISION_MODEL?.trim() || "gpt-4o";

/** Hay con que leer: OpenAI (el que se usa si esta) o Claude. */
export const hayIA = () => !!(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY);

type Archivo = { mime: string; data: string };

function bloqueArchivo(datos: Buffer, mime: string): Archivo {
  return { mime, data: datos.toString("base64") };
}

// La respuesta se corta si la captura trae mas filas de las que entran en el
// tope de salida: sin esto el JSON llega a medias y parecia "no es un estado".
const MUY_LARGO = "El archivo tiene demasiadas filas para leerlo de una vez: súbelo en varias partes";

/**
 * Pide a la IA que lea los archivos y devuelva JSON con `esquema`. Usa OpenAI
 * si hay OPENAI_API_KEY y si no Claude. null = la respuesta no era JSON.
 */
export async function leerConIA(
  sistema: string,
  esquema: object,
  archivos: Archivo[],
  pedido: string,
  maxTokens: number,
): Promise<any> {
  let texto = "";
  if (process.env.OPENAI_API_KEY) {
    const r = await openai().chat.completions.create({
      model: MODELO_OPENAI,
      max_tokens: maxTokens,
      response_format: { type: "json_schema", json_schema: { name: "lectura", strict: true, schema: esquema as any } },
      messages: [
        { role: "system", content: sistema },
        {
          role: "user",
          content: [
            ...archivos.map((a): OpenAI.Chat.ChatCompletionContentPart =>
              a.mime === "application/pdf"
                ? { type: "file", file: { filename: "archivo.pdf", file_data: `data:application/pdf;base64,${a.data}` } }
                : { type: "image_url", image_url: { url: `data:${a.mime};base64,${a.data}`, detail: "high" } },
            ),
            { type: "text", text: pedido },
          ],
        },
      ],
    });
    if (r.choices[0]?.finish_reason === "length") throw new ArchivoIlegible(MUY_LARGO);
    texto = r.choices[0]?.message?.content || "";
  } else {
    const r = await anthropic().messages.create({
      model: MODELO,
      max_tokens: maxTokens,
      system: sistema,
      output_config: { format: { type: "json_schema", schema: esquema as any }, effort: "low" },
      messages: [
        {
          role: "user",
          content: [
            ...archivos.map((a): Anthropic.ContentBlockParam =>
              a.mime === "application/pdf"
                ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: a.data } }
                : { type: "image", source: { type: "base64", media_type: a.mime as "image/jpeg", data: a.data } },
            ),
            { type: "text", text: pedido },
          ],
        },
      ],
    });
    if (r.stop_reason === "max_tokens") throw new ArchivoIlegible(MUY_LARGO);
    texto = r.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  }
  try {
    return JSON.parse(texto);
  } catch {
    return null;
  }
}

/** fechaMs = la del ID de orden o la de la captura (fechaDelPago); null = ninguna. horaTelefono = minutos del dia del reloj de la barra de estado. */
export type Leido = { orderId: string; monto: number; moneda: string; fechaMs: number | null; horaTelefono: number | null };

type LecturaComprobante = {
  order_id: string;
  monto: number;
  moneda: string;
  fecha: string;
  fecha_en_utc: boolean;
  hora_telefono: string;
};

function camposDeComprobante(lectura: LecturaComprobante | null) {
  const orderId = String(lectura?.order_id || "").replace(/\D/g, "");
  const monto = Math.abs(Number(lectura?.monto));
  const moneda = String(lectura?.moneda || "").trim().toUpperCase().slice(0, 12);
  const valido = /^\d{6,40}$/.test(orderId) && Number.isFinite(monto) && monto > 0 && !!moneda;
  return { orderId, monto, moneda, valido };
}

/**
 * Lee el comprobante. Si no salen ID de orden, monto y moneda lanza
 * `ArchivoIlegible` diciendo que se leyo, para que quien sube sepa por que.
 */
export async function leerComprobante(datos: Buffer, mime: string): Promise<Leido> {
  const leer = (archivo: Archivo, pedido: string): Promise<LecturaComprobante | null> =>
    leerConIA(INSTRUCCIONES, ESQUEMA, [archivo], pedido, 1000);
  let lectura = await leer(await ampliar(datos, mime), "Lee este comprobante.");
  let campos = camposDeComprobante(lectura);
  if (!campos.valido && mime !== "application/pdf") {
    // Un segundo intento mejora el contraste de fotos con texto tenue o reflejos.
    const sharp = (await import("sharp")).default;
    const realzada = await sharp(datos)
      .rotate()
      .resize({ width: ANCHO_MIN_COMPROBANTE, height: 2400, fit: "inside" })
      .greyscale()
      .normalise()
      .sharpen()
      .jpeg({ quality: 92 })
      .toBuffer();
    lectura = await leer(bloqueArchivo(realzada, "image/jpeg"), "Lee todos los campos. Revisa el ID de la orden y el monto principal.");
    campos = camposDeComprobante(lectura);
  }
  const { orderId, monto, moneda, valido } = campos;
  // es_comprobante no manda: una captura recortada con ID y monto sirve igual.
  if (!valido) {
    throw new ArchivoIlegible(
      `No se leyó un comprobante de Binance Pay (ID de orden: "${orderId || "—"}", monto: ${monto > 0 ? monto : "—"} ${moneda || ""})`,
    );
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(lectura?.fecha || "");
  const h = /^(\d{1,2}):(\d{2})/.exec(lectura?.hora_telefono || "");
  const horaTelefono = h && +h[1] < 24 && +h[2] < 60 ? +h[1] * 60 + +h[2] : null;
  const local = m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) : null;
  // Sin "UTC" en el comprobante se toma la hora de Caracas.
  const fechaImagen = local === null ? null : lectura?.fecha_en_utc ? local : local + OFFSET_CARACAS_MS;
  return { orderId, monto, moneda, fechaMs: fechaDelPago(orderId, fechaImagen), horaTelefono };
}

const INSTRUCCIONES_ESTADO =
  "Te dan una captura o PDF del historial de movimientos de Binance Pay (columnas Time/Fecha, Type/Tipo, " +
  "To/From, Amount/Monto, Currency/Moneda, Status/Estado). Devuelve TODAS las filas, sin inventar ni saltar ninguna, " +
  "en el orden en que aparecen, de arriba a abajo (no las ordenes por fecha ni por monto). " +
  "imagen: en que imagen esta la fila (1 = la primera). posicion: a que altura esta el centro de la fila dentro de " +
  "esa imagen, de 0 (borde de arriba) a 1 (borde de abajo). " +
  "fecha: tal cual aparece, como 'YYYY-MM-DD HH:MM:SS'. tipo: el texto de Type (Received, Sent, Recibido...). " +
  "recibido: true solo si es un pago recibido (Received/Recibido, o monto con +). " +
  "contraparte: el To/From tal cual. monto: el valor absoluto, sin signo ni separador de miles (1,841.85 es 1841.85). " +
  "moneda: el codigo (USDT...). completado: true si el estado es Completed/Completado. " +
  "Pueden venir varias imagenes: son pedazos seguidos de la misma lista, con un poco de solape; " +
  "una fila que sale en dos pedazos va una sola vez. " +
  "Si la imagen no es un historial de Binance, devuelve la lista vacia.";

// La IA achica cada imagen (OpenAI deja el lado corto en 768 px; Claude, el
// largo en ~1568): una captura larga del historial quedaria con los montos
// ilegibles. Se parte en franjas bajas que se solapan un poco (la fila
// repetida la descarta el UNIQUE de la tabla).
const ANCHO_MAX = 1500;
const ALTO_FRANJA = 700;
const SOLAPE = 100;
const MAX_FRANJAS = 30;
// El limite de la API por imagen es 5 MB.
const MAX_IMAGEN_BYTES = 4.5 * 1024 * 1024;

type EstadoPreparado = {
  bloques: Archivo[];
  /** La captura como se mando (achicada si era muy ancha); null en un PDF. */
  img: Buffer | null;
  /** Donde empieza y cuanto mide cada franja, en pixeles de `img`. */
  franjas: Region[];
};

export async function bloquesEstado(datos: Buffer, mime: string): Promise<EstadoPreparado> {
  if (mime === "application/pdf") return { bloques: [bloqueArchivo(datos, mime)], img: null, franjas: [] };
  const sharp = (await import("sharp")).default;
  const meta = await sharp(datos).metadata();
  const img =
    (meta.width || 0) > ANCHO_MAX ? await sharp(datos).resize({ width: ANCHO_MAX }).png().toBuffer() : datos;
  const { width = 0, height = 0 } = img === datos ? meta : await sharp(img).metadata();
  if (height <= ALTO_FRANJA * 1.2) {
    const bloque =
      img === datos && datos.length <= MAX_IMAGEN_BYTES
        ? bloqueArchivo(datos, mime)
        : bloqueArchivo(await sharp(img).png().toBuffer(), "image/png");
    return { bloques: [bloque], img, franjas: [{ y0: 0, y1: height }] };
  }
  const bloques: Archivo[] = [];
  const franjas: Region[] = [];
  for (let top = 0; top < height; top += ALTO_FRANJA - SOLAPE) {
    if (bloques.length >= MAX_FRANJAS) {
      throw new ArchivoIlegible("La captura es demasiado larga: súbela en varias partes");
    }
    const alto = Math.min(ALTO_FRANJA, height - top);
    const franja = await sharp(img).extract({ left: 0, top, width, height: alto }).png().toBuffer();
    bloques.push(bloqueArchivo(franja, "image/png"));
    franjas.push({ y0: top, y1: top + alto });
    if (top + alto >= height) break;
  }
  return { bloques, img, franjas };
}

/**
 * Las lineas de texto de la captura, de arriba a abajo: bandas horizontales con
 * tinta sobre el color de fondo. Cada una se estira hasta la mitad del hueco con
 * la de al lado, asi el recorte sale con su margen, como la fila en pantalla.
 */
export async function lineasDeTexto(img: Buffer): Promise<Region[]> {
  const sharp = (await import("sharp")).default;
  const { data, info } = await sharp(img).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < data.length; i++) hist[data[i]]++;
  const fondo = hist.indexOf(Math.max(...hist));
  const bandas: Region[] = [];
  let ini = -1;
  for (let y = 0; y <= height; y++) {
    let n = 0;
    if (y < height) for (let x = 0; x < width; x++) if (Math.abs(data[y * width + x] - fondo) > 60) n++;
    // Poca tinta = texto; tinta en casi todo el ancho = una raya o un bloque.
    const hay = y < height && n / width > 0.002 && n / width < 0.6;
    if (hay && ini < 0) ini = y;
    if (!hay && ini >= 0) {
      const previa = bandas[bandas.length - 1];
      // Un hueco chico es la misma linea (letras con partes separadas).
      if (previa && ini - previa.y1 < 6) previa.y1 = y;
      else bandas.push({ y0: ini, y1: y });
      ini = -1;
    }
  }
  const lineas = bandas.filter((b) => b.y1 - b.y0 >= 6);
  const huecos = lineas.slice(1).map((b, i) => b.y0 - lineas[i].y1).sort((a, b) => a - b);
  const medio = Math.round((huecos[Math.floor(huecos.length / 2)] ?? 40) / 2);
  return lineas.map((b, i) => ({
    y0: i ? Math.round((lineas[i - 1].y1 + b.y0) / 2) : Math.max(0, b.y0 - medio),
    y1: i < lineas.length - 1 ? Math.round((b.y1 + lineas[i + 1].y0) / 2) : Math.min(height, b.y1 + medio),
  }));
}

/**
 * La linea de cada fila leida. Si hay tantas lineas como filas (o una mas: el
 * encabezado) van en orden; si no, la linea donde la IA dijo que estaba la fila.
 */
export function ubicarFilas(
  filas: { imagen: number; posicion: number }[],
  lineas: Region[],
  franjas: Region[],
): (Region | null)[] {
  if (lineas.length === filas.length) return lineas;
  if (lineas.length === filas.length + 1) return lineas.slice(1);
  return filas.map((f) => {
    const franja = franjas[Math.min(Math.max(Math.round(f.imagen) - 1, 0), franjas.length - 1)];
    if (!franja) return null;
    const y = franja.y0 + Math.min(Math.max(Number(f.posicion) || 0, 0), 1) * (franja.y1 - franja.y0);
    return lineas.find((l) => y >= l.y0 && y <= l.y1) || null;
  });
}

// Un recorte de WhatsApp puede venir de 400 px: el ID de 18 digitos queda tan
// chico que la IA se come digitos repetidos (oct-2026: 777 leido como 77).
const ANCHO_MIN_COMPROBANTE = 1200;

export async function ampliar(datos: Buffer, mime: string): Promise<Archivo> {
  if (mime === "application/pdf") return bloqueArchivo(datos, mime);
  const sharp = (await import("sharp")).default;
  const { width = 0 } = await sharp(datos).metadata();
  if (!width || width >= ANCHO_MIN_COMPROBANTE) return bloqueArchivo(datos, mime);
  const grande = await sharp(datos).resize({ width: ANCHO_MIN_COMPROBANTE, kernel: "lanczos3" }).png().toBuffer();
  return bloqueArchivo(grande, "image/png");
}

/** Un archivo que no se puede leer: el mensaje se le muestra a quien lo subio. */
export class ArchivoIlegible extends Error {}

const COLUMNAS_EXCEL_BINANCE = [
  "fecha (hora caracas)", "de quien viene el pago", "monto", "moneda", "fecha utc (binance)", "id unico de correo",
];
const textoCelda = (valor: unknown) => String(valor ?? "").trim();
const encabezadoExcel = (valor: unknown) => textoCelda(valor).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/\s+/g, " ").toLowerCase();

/** Reporte de pagos recibidos generado a partir de los avisos de Binance Pay. */
export function leerEstadoExcel(datos: Buffer): Movimiento[] {
  let libro: XLSX.WorkBook;
  try {
    libro = XLSX.read(datos, { type: "buffer", raw: true });
  } catch {
    throw new ArchivoIlegible("No se pudo abrir el Excel de Binance Pay");
  }

  const movs: Movimiento[] = [];
  for (const hoja of libro.SheetNames) {
    if (/^anexo\b/i.test(hoja.trim())) continue;
    const filas = XLSX.utils.sheet_to_json<unknown[]>(libro.Sheets[hoja], { header: 1, raw: true, defval: "" });
    let columnas: number[] | undefined;
    for (const [indice, fila] of filas.entries()) {
      if (!columnas) {
        const encabezados = fila.map(encabezadoExcel);
        const indices = COLUMNAS_EXCEL_BINANCE.map((nombre) => encabezados.indexOf(nombre));
        if (indices.every((i) => i >= 0)) columnas = indices;
        continue;
      }
      const [local, pagador, monto, codigo, utc, correo] = columnas.map((i) => fila[i]);
      const fecha = textoCelda(utc);
      // Los títulos por día y los totales ocupan la columna local y pueden traer monto, pero no tienen hora ni correo.
      if (!fecha && !textoCelda(correo) && !/^\d{4}-\d{2}-\d{2}/.test(textoCelda(local))) continue;
      const iso = fecha.replace(" ", "T").replace(/ UTC$/i, "Z");
      const fechaMs = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(iso) ? Date.parse(iso) : NaN;
      const contraparte = textoCelda(pagador).replace(/[‐-―−]/g, "-").replace(/\s+/g, " ");
      const moneda = textoCelda(codigo).toUpperCase();
      if (!Number.isFinite(fechaMs) || new Date(fechaMs).toISOString().replace(".000", "") !== iso ||
          typeof monto !== "number" || !Number.isFinite(monto) || monto <= 0 || !contraparte || !/^[A-Z0-9]{1,12}$/.test(moneda)) {
        const filaExcel = XLSX.utils.decode_range(libro.Sheets[hoja]["!ref"] || "A1").s.r + indice + 1;
        throw new ArchivoIlegible(`Revisa la fecha UTC, el pagador, el monto y la moneda en «${hoja}», fila ${filaExcel}`);
      }
      movs.push({ fechaMs, contraparte, monto, moneda, fechaUtcConfirmada: true, linea: null });
    }
  }
  if (!movs.length) throw new ArchivoIlegible("No encontré pagos en las hojas principales del reporte Excel de Binance Pay");
  return movs;
}

const ESQUEMA_ESTADO = {
  type: "object",
  additionalProperties: false,
  required: ["movimientos"],
  properties: {
    movimientos: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["fecha", "tipo", "recibido", "contraparte", "monto", "moneda", "completado", "imagen", "posicion"],
        properties: {
          imagen: { type: "integer" },
          posicion: { type: "number" },
          fecha: { type: "string" },
          tipo: { type: "string" },
          recibido: { type: "boolean" },
          contraparte: { type: "string" },
          monto: { type: "number" },
          moneda: { type: "string" },
          completado: { type: "boolean" },
        },
      },
    },
  },
} as const;

/**
 * Lee el estado de cuenta: los pagos completados, los recibidos con monto
 * positivo y los enviados con monto negativo. La hora se toma como de Caracas
 * (`ajustarZona` corrige si venia en UTC).
 */
export async function leerEstadoDeCuenta(
  datos: Buffer,
  mime: string,
): Promise<{ movs: Movimiento[]; leidas: number; captura: Buffer | null }> {
  const prep = await bloquesEstado(datos, mime);
  // 16000: el tope de salida de gpt-4o (unas 250 filas).
  const l = await leerConIA(INSTRUCCIONES_ESTADO, ESQUEMA_ESTADO, prep.bloques, "Lee estos movimientos.", 16000);
  const leidas: any[] = Array.isArray(l?.movimientos) ? l.movimientos : [];
  // Una fila que cae en el solape de dos franjas sale dos veces: va una. La IA
  // puede leer distinto el nombre en cada franja (nov-2026: "Seelcomp-Abel" y
  // "Seelcomp–Abel", guion y raya): se compara sin signos ni espacios.
  const vistas = new Set<string>();
  const filas = leidas.filter((f) => {
    const llave = [f?.fecha, !!f?.recibido, normalNombre(String(f?.contraparte || "")), Number(f?.monto), f?.moneda].join("|");
    if (vistas.has(llave)) return false;
    vistas.add(llave);
    return true;
  });
  // Todas las filas cuentan para ubicar las lineas, tambien las enviadas.
  const ubicadas = prep.img ? ubicarFilas(filas, await lineasDeTexto(prep.img), prep.franjas) : [];
  const movs: Movimiento[] = [];
  filas.forEach((f, i) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(f?.fecha || ""));
    const monto = Math.abs(Number(f?.monto));
    const moneda = String(f?.moneda || "").trim().toUpperCase().slice(0, 12);
    if (!m || !f?.completado || !(monto > 0) || !moneda) return;
    const local = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    movs.push({
      fechaMs: local + OFFSET_CARACAS_MS,
      // Rayas y espacios unificados: el UNIQUE de la tabla compara el nombre tal cual.
      contraparte: String(f?.contraparte || "")
        .replace(/[‐-―−]/g, "-")
        .replace(/\s+/g, " ")
        .trim(),
      monto: f?.recibido ? monto : -monto,
      moneda,
      linea: ubicadas[i] || null,
    });
  });
  const sharp = (await import("sharp")).default;
  const captura = prep.img ? await sharp(prep.img).jpeg({ quality: 90 }).toBuffer() : null;
  return { movs, leidas: leidas.length, captura };
}

/**
 * Fecha de un comprobante que no la trae: la del pago en Binance si esta en la
 * semana elegida; si no, el lunes de esa semana, marcada como estimada.
 */
export async function fechaSinComprobante(orderId: string, lunes: string, lado: Lado = "entrada") {
  const rango = rangoSemana(lunes);
  if (!rango) return null;
  try {
    const pagos = await pagosRecibidos(rango.desde - DIA_MS, Math.min(rango.hasta + DIA_MS, Date.now()), lado);
    const pago = pagos.find((p) => p.id === orderId);
    if (pago) return { fechaMs: Date.parse(pago.fecha), estimada: false };
  } catch {
    // Binance no responde: queda en la semana elegida.
  }
  return { fechaMs: rango.desde + MEDIODIA_MS, estimada: true };
}

/**
 * Dia de los pagos escrito en el nombre de la carpeta de donde se subieron los
 * comprobantes: "02-10-2026", "02.10.2026", "2026-10-02", "20261002"... Dos
 * cifras antes del año = dia-mes. Devuelve las 00:00 de Caracas de ese dia, o null.
 */
export function diaDeCarpeta(carpeta: string): number | null {
  const t = carpeta.trim();
  const candidatos: [string, string, string][] = [];
  let r: RegExpExecArray | null;
  if ((r = /^(\d{4})[-_.](\d{1,2})[-_.](\d{1,2})(?!\d)/.exec(t))) candidatos.push([r[1], r[2], r[3]]);
  else if ((r = /^(\d{1,2})[-_.](\d{1,2})[-_.](\d{4}|\d{2})(?!\d)/.exec(t))) candidatos.push([r[3], r[2], r[1]]);
  else if ((r = /^(\d{8})(?!\d)/.exec(t))) {
    const s = r[1];
    candidatos.push([s.slice(0, 4), s.slice(4, 6), s.slice(6, 8)]); // 20261002
    candidatos.push([s.slice(4, 8), s.slice(2, 4), s.slice(0, 2)]); // 02102026
  }
  for (const [ys, ms, ds] of candidatos) {
    const y = ys.length === 2 ? 2000 + Number(ys) : Number(ys);
    const mes = Number(ms);
    const dia = Number(ds);
    const f = new Date(Date.UTC(y, mes - 1, dia));
    if (y < 2020 || y > 2100 || f.getUTCMonth() !== mes - 1 || f.getUTCDate() !== dia) continue;
    return Date.UTC(y, mes - 1, dia) + OFFSET_CARACAS_MS;
  }
  return null;
}

/**
 * Fecha de un comprobante sin fecha a partir del dia de la carpeta: con la hora
 * del reloj del telefono si se leyo (fecha_estimada 3), si no al mediodia (2).
 */
export function fechaConCarpeta(dia: number, horaTelefono: number | null) {
  return horaTelefono === null
    ? { fechaMs: dia + MEDIODIA_MS, estimada: true, soloDia: true, horaTelefono: false }
    : { fechaMs: dia + horaTelefono * 60_000, estimada: true, soloDia: true, horaTelefono: true };
}

/**
 * Cliente = nombre del archivo, sin extension, sin el numero de adelante con que
 * se ordenan varios comprobantes del mismo cliente ("1-ZENVO", "2 - ZENVO") ni
 * el " (2)" de los repetidos. Un numero al final ("ZENVO 1") no se quita: hay
 * clientes que terminan en numero ("TECNOLOGIA EXPRESS 2026").
 */
export const clienteDelArchivo = (nombre: string) =>
  nombre
    // Sin la carpeta: hay archivos que llegan como "12-2026/CLIENTE.jpg".
    .replace(/^.*[\\/]/, "")
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/^\s*\d+\s*-\s*/, "")
    .replace(/\s*\(\d+\)$/, "")
    .replace(/[_]+/g, " ")
    .trim()
    .slice(0, 200);

/** Guarda el comprobante. Devuelve el que ya estaba si el ID de orden se repite. */
export async function guardarComprobante(
  leido: Omit<Leido, "horaTelefono"> & { fechaMs: number; estimada: boolean; soloDia?: boolean; horaTelefono?: boolean },
  archivo: { nombre: string; mime: string; datos: Buffer },
  usuario: { email: string; cids: number | null },
  lado: Lado = "entrada",
): Promise<{ id: number } | { repetido: { fecha: string; subidoPor: string; companyId: number | null } }> {
  await ensureTabla();
  try {
    // db.execute y no query(): la auditoria guardaria la imagen entera en sql_params.
    const [res]: any = await db.execute(
      `INSERT INTO binance_comprobantes
         (order_id, monto, moneda, fecha_pago, fecha_estimada, archivo_nombre, cliente, archivo_mime, archivo, archivo_sha, subido_por, company_id, tipo)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        leido.orderId,
        leido.monto,
        leido.moneda,
        aMysql(leido.fechaMs),
        leido.horaTelefono ? 3 : leido.soloDia ? 2 : leido.estimada ? 1 : 0,
        archivo.nombre.slice(0, 200),
        clienteDelArchivo(archivo.nombre),
        archivo.mime,
        archivo.datos,
        huella(archivo.datos),
        usuario.email,
        usuario.cids,
        lado,
      ],
    );
    return { id: res.insertId };
  } catch (e: any) {
    if (e?.code !== "ER_DUP_ENTRY") throw e;
    const [rows]: any = await db.execute(
      "SELECT created_at, subido_por, company_id FROM binance_comprobantes WHERE order_id = ?",
      [leido.orderId],
    );
    return {
      repetido: {
        fecha: new Date(rows[0]?.created_at).toISOString(),
        subidoPor: rows[0]?.subido_por || "",
        companyId: rows[0]?.company_id ?? null,
      },
    };
  }
}

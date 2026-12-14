import axios from "axios";
import https from "https";
import { odooApiKey } from "@/lib/secretos";
import { esDemo } from "@/lib/demo/modo";
import { odooFalso } from "@/lib/demo/odooFalso";

// Agente TLS relajado, solo para las llamadas que lo piden explicitamente
// (ver callOdooRPCInsecure). Nunca toca process.env.NODE_TLS_REJECT_
// UNAUTHORIZED: esa variable es global al proceso completo de Node, asi
// que una vez seteada afecta TODAS las llamadas HTTPS salientes del
// servidor (incluidas las de OpenAI/Meta con sus propias claves) durante
// el resto de su vida, no solo la llamada puntual que la necesitaba.
const insecureAgent = new https.Agent({ rejectUnauthorized: false });

/**
 * Se lanza cuando Odoo no respondió en absoluto (caído, sin red, timeout,
 * DNS) — a diferencia de un error de aplicación (dominio inválido, permiso
 * denegado), donde Odoo SÍ contestó y `callOdooRPC` sigue devolviendo null
 * como antes, para no romper el resto de fetchers en un `Promise.all`.
 *
 * Antes, cualquier error (incluida Odoo caído) devolvía null en silencio, y
 * eso se interpretaba igual que "no hay fuente de datos" — un panel entero
 * podía salir en "sin datos" sin ningún aviso de que Odoo no está
 * respondiendo. Las rutas que quieran distinguirlo deben capturar este tipo
 * de error específicamente.
 */
export class OdooUnreachableError extends Error {
  constructor(cause: unknown) {
    super("No se pudo conectar con Odoo");
    this.name = "OdooUnreachableError";
    this.cause = cause;
  }
}

export interface OdooUser {
  id: number;
  name: string;
  login: string;
  email: string;
  active: boolean;
}

const RAW_URL =
  process.env.NEXT_PUBLIC_ODOO_URL || "https://supricom2.odoo.com";
const ODOO_URL = RAW_URL.replace(/\/$/, "");
const ODOO_DB = process.env.ODOO_DB || "";
// uid del usuario de la API. Fijo a 388 en producción; se puede overridear
// con ODOO_UID para apuntar a otra instancia (ej. un Odoo local de pruebas,
// donde el usuario admin de fabrica es el id 2).
const ODOO_UID = Number(process.env.ODOO_UID) || 388;

/**
 * Función base para llamadas RPC a Odoo (JSON-RPC 2.0)
 * Corregido para Odoo SH / Ecosistema Cloud de Supricom
 */
// export async function callOdooRPC<T>(
//   model: string,
//   method: string,
//   args: any[] = [],
//   kwargs: Record<string, any> = {},
// ): Promise<T | null> {
//   try {
//     const payload = {
//       jsonrpc: "2.0",
//       method: "call",
//       params: {
//         service: "object",
//         method: "execute_kw",
//         args: [
//           ODOO_DB,
//           388, // Tu UID verificado
//           ODOO_API_KEY,
//           model,
//           method,
//           args,
//           kwargs,
//         ],
//       },
//       id: Date.now(),
//     };
/**
 * Idioma con el que se lee y escribe en Odoo cuando la llamada no dice otro.
 * Sin `context.lang`, la API usa en_US, y en los campos traducibles (nombre
 * de producto, plazo de pago, unidad de medida…) esa versión es una copia
 * vieja: la gente corrige en Odoo en español y solo cambia la es_VE. Así
 * PBB201 salía "ALTAVOZ PORTATIL…" en el panel mientras Odoo decía "POWER
 * BANK" (oct-2026: 354 productos con el nombre distinto). Leyendo en es_VE,
 * el panel muestra lo mismo que se ve en Odoo. Panamá no se separa: donde
 * existe la es_PA es igual a la es_VE.
 */
const ODOO_LANG = "es_VE";

function conIdioma(kwargs: Record<string, any>): Record<string, any> {
  const context = kwargs?.context ?? {};
  if (context.lang) return kwargs;
  return { ...kwargs, context: { ...context, lang: ODOO_LANG } };
}

// En lib/odoo.ts
async function callOdooRPCInternal<T>(
  model: string,
  method: string,
  args: any[],
  kwargs: Record<string, any>,
  httpsAgent: https.Agent | undefined,
  estricto = false,
  credencial?: { uid: number; key: string },
): Promise<T | null> {
  // Modo demo (lib/demo/modo.ts): nunca se llama a Odoo, los datos son inventados.
  if (esDemo()) return odooFalso(model, method, args, kwargs) as T;
  kwargs = conIdioma(kwargs);
  try {
    const payload = {
      jsonrpc: "2.0",
      method: "call",
      params: {
        service: "object",
        method: "execute_kw",
        args: [
          ODOO_DB,
          credencial?.uid ?? ODOO_UID,
          credencial?.key ?? odooApiKey(),
          model,
          method,
          args, // Esto debe ser una lista: [[filtro, op, valor]]
          kwargs, // Esto debe ser un objeto: { context: {...} }
        ],
      },
      id: Date.now(),
    };

    const response = await axios.post(
      `${ODOO_URL}/jsonrpc`,
      {
        jsonrpc: "2.0",
        method: "call",
        params: payload.params,
        id: Date.now(),
      },
      { headers: { "Content-Type": "application/json" }, httpsAgent },
    );

    if (estricto && response.data.error) {
      const e = response.data.error;
      throw new Error(e.data?.message || e.message || "Odoo rechazó la operación");
    }
    return response.data.result as T;
  } catch (error: any) {
    if (estricto) throw error;
    console.error("❌ Error RPC:", error.message);
    // axios solo pone `error.response` cuando el servidor SÍ contestó (con un
    // error HTTP). Si no hay `response`, la solicitud nunca llegó a destino
    // ni volvió — Odoo caído, timeout, DNS, sin red — eso es un problema de
    // conexión real, no "esta consulta puntual no aplica".
    if (!error.response) {
      throw new OdooUnreachableError(error);
    }
    return null;
  }
}

export async function callOdooRPC<T>(
  model: string,
  method: string,
  args: any[] = [], // Aquí llega [[...]]
  kwargs: Record<string, any> = {}, // Aquí llegan { fields, limit, context }
): Promise<T | null> {
  return callOdooRPCInternal<T>(model, method, args, kwargs, undefined);
}

/**
 * Igual que callOdooRPC, pero un error de Odoo (JSON-RPC `error`, o la red)
 * se lanza con el mensaje de Odoo en vez de devolver null/undefined. Para
 * escrituras, donde el usuario necesita saber por qué no se hizo.
 */
export async function callOdooRPCEstricto<T>(
  model: string,
  method: string,
  args: any[] = [],
  kwargs: Record<string, any> = {},
): Promise<T | null> {
  return callOdooRPCInternal<T>(model, method, args, kwargs, undefined, true);
}

/**
 * Igual que callOdooRPCEstricto, pero con la API key de otro usuario de Odoo:
 * el cambio queda a su nombre («Última modificación por», chatter) y Odoo
 * revisa sus permisos. Ej. Compras › Actualización de precios.
 */
export async function callOdooRPCComo<T>(
  credencial: { uid: number; key: string },
  model: string,
  method: string,
  args: any[] = [],
  kwargs: Record<string, any> = {},
): Promise<T | null> {
  return callOdooRPCInternal<T>(model, method, args, kwargs, undefined, true, credencial);
}

/**
 * Igual que callOdooRPC, pero sin validar el certificado TLS de Odoo — solo
 * para las rutas que documentaron necesitarlo (subdominios multi-nivel de
 * Odoo Sh). El agente inseguro se pasa por-request via el `httpsAgent` de
 * axios, así que solo afecta esta llamada puntual — nunca el proceso
 * completo, a diferencia de setear `process.env.NODE_TLS_REJECT_
 * UNAUTHORIZED` (lo que hacían estas rutas antes).
 */
export async function callOdooRPCInsecure<T>(
  model: string,
  method: string,
  args: any[] = [],
  kwargs: Record<string, any> = {},
): Promise<T | null> {
  return callOdooRPCInternal<T>(model, method, args, kwargs, insecureAgent);
}

/**
 * Autenticación: Compara email y password directamente con Odoo
 */
export async function authenticateWithOdoo(
  email: string,
  password: string,
): Promise<number | null> {
  // En la demo no se entra con Odoo (ver /api/auth/demo).
  if (esDemo()) return null;
  try {
    const payload = {
      jsonrpc: "2.0",
      method: "call",
      params: {
        service: "common",
        method: "authenticate",
        args: [ODOO_DB, email, password, {}],
      },
      id: Date.now(),
    };
    const response = await axios.post(`${ODOO_URL}/jsonrpc`, payload, {
      headers: { "Content-Type": "application/json" },
    });
    return response.data.result || null;
  } catch (error: any) {
    console.error("❌ Error autenticando con Odoo:", error.message);
    // Mismo problema que en callOdooRPC: sin este chequeo, un Odoo caído o
    // apuntado a la instancia equivocada se confunde con "contraseña
    // incorrecta" (login/route.ts devolvía "Credenciales inválidas" en
    // ambos casos por igual).
    if (!error.response) {
      throw new OdooUnreachableError(error);
    }
    return null;
  }
}

/**
 * Obtiene usuarios con perfiles de venta y localización
 */
export async function getOdooUsers(): Promise<any[]> {
  const model = "res.users";
  const method = "search_read";
  const domain = [["active", "=", true]];

  const fields = [
    "id",
    "name",
    "login",
    "email",
    "phone",
    "mobile",
    "state_id",
    "country_id",
    "function",
    "partner_id",
  ];

  const users = await callOdooRPC<any[]>(model, method, [domain], { fields });
  return users || [];
}

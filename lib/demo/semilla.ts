/**
 * Relleno de la MySQL de la demo (`lib/demo/modo.ts`).
 *
 * La base de la demo se arma importando SOLO LA ESTRUCTURA de la base real
 * (phpMyAdmin › Exportar › «Estructura», sin datos). Esto la llena con datos
 * inventados: recorre las tablas, lee sus columnas (`SHOW COLUMNS`) y a cada
 * tabla vacía le mete filas según el nombre y el tipo de cada columna. Unas
 * pocas tablas (roles, usuarios, vendedores, leads, actividades) tienen
 * valores a mano porque el panel busca textos exactos en ellas.
 *
 * Corre al entrar a la demo, como mucho cada 10 minutos por proceso, y solo
 * toca tablas vacías: las que el panel crea solo al abrir una pantalla se
 * llenan la próxima vez. Nunca corre fuera del modo demo ni contra una base
 * cuyo nombre no diga «demo».
 */

import { db } from "@/lib/db";
import { UserRole } from "@/lib/types";
import { azar, correoDe, elegir, entero, nombreEmpresa, nombrePersona, redondear, sesgado } from "./azar";
import { baseDemoValida, esDemo, ROLES_DEMO } from "./modo";

/** Usuarios de la demo: los de `ROLES_DEMO` (id 1..n) y los vendedores (101..). */
export const PRIMER_VENDEDOR = 101;
const VENDEDORES = 12;

/** Id de users_config con que entra cada rol de la demo (el vendedor, el primero de `sellers`). */
export function usuarioDemoDe(role: string): number {
  if (role === "seller") return PRIMER_VENDEDOR;
  return ROLES_DEMO.findIndex((r) => r.role === role) + 1;
}

export function nombreUsuarioDemo(id: number): string {
  return nombrePersona(`usuario-demo|${id}`);
}

const FILAS_POR_TABLA: Record<string, number> = {
  leads: 320,
  rma_cases: 90,
  rma_history: 200,
  activities: 80,
  weekly_visits: 120,
  // Histórico de antes de Odoo: tantas ventas como en Odoo, para que el
  // «crecimiento anual» compare contra un año pasado con ventas de verdad.
  ventas_smartbit: 5000,
  ventas_smartbit_facturas: 1500,
};

const NO_TOCAR = /^(system_audit_log|demo_semilla)$|^tickets_|oauth|token|secret|credencial/i;

type Columna = {
  Field: string;
  Type: string;
  Null: "YES" | "NO";
  Key: string;
  Default: any;
  Extra: string;
};

let ultimaVez = 0;
let enCurso: Promise<void> | null = null;

/** Llena las tablas vacías de la base de la demo (no hace nada fuera de la demo). */
export function sembrarDemo(): Promise<void> {
  if (!esDemo() || !baseDemoValida(process.env.DB_NAME)) return Promise.resolve();
  if (enCurso) return enCurso;
  if (Date.now() - ultimaVez < 10 * 60_000) return Promise.resolve();
  enCurso = sembrar()
    .catch((e) => console.error("[demo] no se pudo llenar la base:", e?.message || e))
    .finally(() => {
      ultimaVez = Date.now();
      enCurso = null;
    });
  return enCurso;
}

async function sembrar() {
  const [[base]]: any = await db.query("SELECT DATABASE() AS b");
  if (!baseDemoValida(base?.b)) throw new Error(`la base ${base?.b} no es de demo`);

  const [filas]: any = await db.query("SHOW TABLES");
  const tablas: string[] = filas.map((f: any) => String(Object.values(f)[0]));
  const orden = ["roles", "users_config", "sellers"];
  tablas.sort((a, b) => {
    const ia = orden.indexOf(a);
    const ib = orden.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });

  const idsPorTabla = new Map<string, number[]>();
  let llenas = 0;
  for (const tabla of tablas) {
    if (NO_TOCAR.test(tabla)) continue;
    try {
      const [[{ n }]]: any = await db.query(`SELECT COUNT(*) AS n FROM \`${tabla}\``);
      const [cols]: any = await db.query(`SHOW COLUMNS FROM \`${tabla}\``);
      if (Number(n) === 0) {
        const filasNuevas = filasDe(tabla, cols as Columna[], idsPorTabla);
        if (filasNuevas.length) {
          await insertar(tabla, filasNuevas);
          llenas++;
        }
      }
      if ((cols as Columna[]).some((c) => c.Field === "id")) {
        const [ids]: any = await db.query(`SELECT id FROM \`${tabla}\` LIMIT 2000`);
        idsPorTabla.set(tabla, ids.map((r: any) => Number(r.id)).filter(Boolean));
      }
    } catch (e: any) {
      console.warn(`[demo] ${tabla}: ${e?.message || e}`);
    }
  }
  if (llenas) console.log(`[demo] base de demo: ${llenas} tablas llenadas con datos inventados.`);
}

async function insertar(tabla: string, filas: Record<string, any>[]) {
  const columnas = Object.keys(filas[0]);
  for (let i = 0; i < filas.length; i += 200) {
    const lote = filas.slice(i, i + 200);
    const marcas = lote.map(() => `(${columnas.map(() => "?").join(",")})`).join(",");
    const valores = lote.flatMap((f) => columnas.map((c) => f[c]));
    await db.query(
      `INSERT IGNORE INTO \`${tabla}\` (${columnas.map((c) => `\`${c}\``).join(",")}) VALUES ${marcas}`,
      valores,
    );
  }
}

// ---------------------------------------------------------------------------
// Filas
// ---------------------------------------------------------------------------

function filasDe(tabla: string, cols: Columna[], ids: Map<string, number[]>): Record<string, any>[] {
  if (tabla === "roles") {
    return Object.values(UserRole).map((nombre, i) => fila(tabla, cols, i, ids, { id: i + 1, name: nombre, display_name: nombre }));
  }
  if (tabla === "users_config") {
    const roles = Object.values(UserRole) as string[];
    const idRol = (r: string) => roles.findIndex((x) => x.toLowerCase() === r.toLowerCase()) + 1;
    const usuarios = [
      ...ROLES_DEMO.map((r, i) => ({ id: i + 1, role: r.role, cids: r.sede ? 9 : null })),
      ...Array.from({ length: VENDEDORES }, (_, i) => ({ id: PRIMER_VENDEDOR + i, role: "seller", cids: [9, 10, 7][i % 3] })),
    ];
    return usuarios.map((u, i) => {
      const nombre = nombreUsuarioDemo(u.id);
      return fila(tabla, cols, i, ids, {
        id: u.id,
        name: nombre,
        email: correoDe(nombre, "demo-panel.com"),
        role_id: idRol(u.role),
        cids: u.cids,
      });
    });
  }
  if (tabla === "sellers") {
    return Array.from({ length: VENDEDORES }, (_, i) => {
      const id = PRIMER_VENDEDOR + i;
      const nombre = nombreUsuarioDemo(id);
      return fila(tabla, cols, i, ids, {
        id: i + 1,
        user_id: id,
        name: nombre,
        nombre,
        email: correoDe(nombre, "demo-panel.com"),
        activo: 1,
        odoo_user_id: i + 1,
        odoo_id: i + 1,
        company_id: [9, 10, 7][i % 3],
        cids: [9, 10, 7][i % 3],
      });
    });
  }
  const n = FILAS_POR_TABLA[tabla] ?? 40;
  return Array.from({ length: n }, (_, i) => fila(tabla, cols, i, ids, fijos(tabla, i)));
}

/** Valores que el panel compara con textos exactos. */
function fijos(tabla: string, i: number): Record<string, any> {
  const k = `${tabla}|${i}`;
  if (tabla === "leads") {
    const status = elegir(["NUEVO", "CONTACTADO", "NEGOCIACION", "CERRADO", "CERRADO", "CONCRETADO"], k + "s");
    const cerrado = status === "CERRADO" || status === "CONCRETADO";
    return {
      status,
      motivo_cierre: cerrado ? elegir(["VENTA", "VENTA", "GANADO", "PERDIDO", "ABANDONO"], k + "m") : null,
      fuente: elegir(["Instagram", "Facebook", "WhatsApp", "Web", "Referido"], k + "f"),
      canal: elegir(["Instagram", "Facebook", "WhatsApp", "Web"], k + "c"),
    };
  }
  if (tabla === "activities") {
    return {
      status: elegir(["pending", "pending", "in-progress", "culminated", "review"], k + "s"),
      priority: elegir(["alta", "media", "baja"], k + "p"),
      checklist: "[]",
      etiquetas: "[]",
    };
  }
  return {};
}

function fila(
  tabla: string,
  cols: Columna[],
  i: number,
  ids: Map<string, number[]>,
  fijos: Record<string, any>,
): Record<string, any> {
  const r: Record<string, any> = {};
  for (const c of cols) {
    if (c.Field in fijos && fijos[c.Field] !== undefined) {
      r[c.Field] = recortar(fijos[c.Field], c.Type);
      continue;
    }
    if (/auto_increment/i.test(c.Extra)) continue;
    if (/GENERATED/i.test(c.Extra)) continue;
    r[c.Field] = recortar(valor(tabla, c, i, ids), c.Type);
  }
  return r;
}

function recortar(v: any, tipo: string): any {
  const largo = /char\((\d+)\)/i.exec(tipo);
  if (largo && typeof v === "string") return v.slice(0, Number(largo[1]));
  return v;
}

const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000);
const fechaSql = (d: Date) => d.toISOString().slice(0, 10);
const fechaHoraSql = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

function idDe(tabla: string, ids: Map<string, number[]>, clave: string): number | null {
  const lista = ids.get(tabla);
  if (lista?.length) return elegir(lista, clave);
  return null;
}

function valor(tabla: string, c: Columna, i: number, ids: Map<string, number[]>): any {
  const campo = c.Field.toLowerCase();
  const tipo = c.Type.toLowerCase();
  const k = `${tabla}|${i}|${campo}`;
  const nulo = c.Null === "YES";

  if (c.Key === "PRI" && /int/.test(tipo)) return i + 1;

  const en = /^enum\((.*)\)$/.exec(c.Type);
  if (en) {
    const opciones = en[1].split(",").map((s) => s.trim().replace(/^'|'$/g, "").replace(/''/g, "'"));
    return elegir(opciones, k);
  }
  if (/^set\(/.test(tipo)) return null;
  if (/blob|binary/.test(tipo)) return nulo ? null : "";
  if (tipo === "json") return /config|datos|detalle|resultado/.test(campo) ? "{}" : "[]";

  // Fechas
  if (/^(date|datetime|timestamp)/.test(tipo)) {
    // El histórico de Smartbit es de antes del corte a Odoo (abril 2026).
    const d = /smartbit/.test(tabla)
      ? new Date(Date.UTC(2024, 0, 1) + Math.floor(azar(k) * 820) * 86_400_000)
      : hace(Math.floor(180 * Math.pow(azar(k), 1.5)));
    if (/(deleted|anulad|borrad|cancel|quitad|vence|hasta)/.test(campo)) return nulo ? null : fechaSql(d);
    return tipo.startsWith("date") && !tipo.startsWith("datetime") ? fechaSql(d) : fechaHoraSql(d);
  }
  if (/^time/.test(tipo)) return `${String(entero(8, 17, k)).padStart(2, "0")}:${String(entero(0, 59, k + "m")).padStart(2, "0")}:00`;
  if (/^year/.test(tipo)) return new Date().getFullYear();

  // Números
  if (/^tinyint\(1\)|^bit|^bool/.test(tipo)) {
    if (/^(activo|active|habilitado|enabled|visible|publicado)/.test(campo)) return 1;
    return azar(k) < 0.4 ? 1 : 0;
  }
  if (/int/.test(tipo)) {
    if (campo === "cids" || campo === "company_id" || campo === "sede" || campo === "sede_id" || campo === "empresa")
      return elegir([9, 9, 10, 7], k);
    if (campo === "seller_id" || campo === "vendedor_id") return idDe("sellers", ids, k) ?? entero(1, VENDEDORES, k);
    if (campo === "user_id" || campo === "usuario_id" || campo === "assigned_to" || campo === "created_by_id" || campo === "assigned_by_id")
      return idDe("users_config", ids, k) ?? PRIMER_VENDEDOR + (i % VENDEDORES);
    if (campo === "role_id") return idDe("roles", ids, k) ?? 1;
    if (campo.startsWith("odoo_") || campo.endsWith("partner_id") || campo.endsWith("product_id")) return entero(1, 300, k);
    if (campo.endsWith("_id")) {
      const ref = campo.slice(0, -3);
      return idDe(ref + "s", ids, k) ?? idDe(ref, ids, k) ?? idDe(ref + "es", ids, k) ?? entero(1, 40, k);
    }
    if (/(cantidad|qty|unidades|stock|total|count|vacantes)/.test(campo)) return entero(1, 120, k);
    if (/(dias|days|anio|year|mes|month|orden|order|posicion|version|nivel)/.test(campo)) return entero(1, 12, k);
    return entero(0, 50, k);
  }
  if (/decimal|float|double|numeric/.test(tipo)) {
    if (/smartbit/.test(tabla)) {
      if (/(unidades|cantidad|qty)/.test(campo)) return entero(1, 40, k);
      if (/(venta|total|monto|importe|neto|subtotal)/.test(campo)) return redondear(sesgado(40, 12000, k, 1.5), 2);
      if (/costo/.test(campo)) return redondear(sesgado(30, 8000, k, 1.5), 2);
    }
    if (/(lat)/.test(campo) && !/plat/.test(campo)) return redondear(10.1 + azar(k) * 0.6, 6);
    if (/(lng|lon)/.test(campo)) return redondear(-68.2 + azar(k) * 1.4, 6);
    if (/(porc|pct|percent|tasa|rate)/.test(campo)) return redondear(azar(k) * 100, 2);
    return redondear(sesgado(10, 8000, k, 2.2), 2);
  }

  // Textos
  const texto = /char|text/.test(tipo);
  if (!texto) return nulo ? null : "";
  if (/(json|checklist|etiquetas|tags|items|lineas|_ids$|historial|pasos|actividades)/.test(campo)) return "[]";
  if (/(email|correo)/.test(campo)) return correoDe(nombrePersona(k), "demo-cliente.com");
  if (/(phone|telefono|celular|movil|whatsapp)/.test(campo)) return `+58 4${entero(12, 26, k)}-${entero(1000000, 9999999, k + "t")}`;
  if (/(rif|vat|cedula|documento|document)/.test(campo)) return `J-${entero(30000000, 49999999, k)}-${i % 10}`;
  if (/(client|cliente|empresa|company_name|razon|partner_name|proveedor|supplier)/.test(campo)) return nombreEmpresa(k);
  if (/(nombre|name|vendedor|seller|responsable|autor|author|created_by|updated_by|usuario|assigned|contacto|persona|encargado)/.test(campo))
    return nombrePersona(k);
  if (/(status|estado|state)$/.test(campo)) return elegir(["pendiente", "en_proceso", "completado"], k);
  if (/(token|hash|sha|uuid|clave|key)/.test(campo)) return Array.from({ length: 32 }, (_, j) => "0123456789abcdef"[Math.floor(azar(k + j) * 16)]).join("");
  if (/(url|link|enlace|imagen|image|foto|logo|archivo|file|path|ruta_archivo)/.test(campo)) return nulo ? null : "";
  if (/(codigo|code|sku|numero|number|referencia|ref|factura|invoice|serial|placa)/.test(campo))
    return `${campo.slice(0, 2).toUpperCase()}-${String(1000 + i).padStart(5, "0")}`;
  if (/(ciudad|city)/.test(campo)) return elegir(["Valencia", "Caracas", "Maracay", "Barquisimeto", "Panamá"], k);
  if (/(marca|brand)/.test(campo)) return elegir(["Nexora", "Voltix", "Printa", "Kubo", "Lumen", "Arcadia"], k);
  if (/(producto|product|modelo|model|hardware|articulo)/.test(campo)) return `${elegir(["LAPTOP", "IMPRESORA", "MONITOR", "UPS", "ROUTER"], k)} DEMO-${100 + i}`;
  if (/(rol|role)/.test(campo)) return "seller";
  if (/(moneda|currency)/.test(campo)) return "USD";
  if (/(motivo|nota|notes|observ|descripcion|description|comentario|detalle|reported_fault|falla|diagnos|mensaje|texto|body)/.test(campo))
    return elegir(
      [
        "Registro de demostración.",
        "Cliente solicita seguimiento la próxima semana.",
        "Revisado por el equipo, sin novedades.",
        "Pendiente de confirmar con el cliente.",
      ],
      k,
    );
  if (/text/.test(tipo)) return nulo ? null : "";
  return nulo && azar(k) < 0.3 ? null : `Demo ${i + 1}`;
}

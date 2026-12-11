import { query } from "@/lib/db";
import { requireRoles } from "@/lib/auth/roles";
import {
  SEDES_PACKING_LIST,
  SUCURSALES,
  alinearPrecintos,
  leerCorrecciones,
  leerDanos,
  leerPrecintos,
  sucursalPackingList,
} from "@/lib/recepcion/flujo";
import { completarLlevaSerial, leerSeriales } from "@/lib/recepcion/seriales";
import { asegurarColumnasOdoo } from "@/lib/recepcion/columnasOdoo";
import { asegurarTablaConteo, leerConteo, pasarConteoAnterior, type FilaConteo } from "@/lib/recepcion/conteo";
import { NextRequest, NextResponse } from "next/server";

/**
 * Piezas de servidor de la recepcion por packing list: quien entra, que
 * sucursal ve, como se carga un registro y como se avisa en vivo.
 */

export type Sesion = {
  payload: any;
  rol: "compras" | "almacen" | "superadmin";
  /** Sucursal a la que se limita la sesion; null = todas. */
  cids: number | null;
  nombre: string;
};

/**
 * Entran Compras (carga los packing list, de cualquier sucursal: compra para
 * las tres) y Almacen (solo su sucursal). superadmin ve todo. Seguridad ya no
 * participa del ingreso de mercancia.
 */
export async function requireRecepcion(
  request: NextRequest,
): Promise<{ sesion?: Sesion; error?: NextResponse }> {
  const auth = await requireRoles(request, ["compras", "almacen"]);
  if (auth.error) return { error: auth.error };

  const rolCrudo = String(auth.payload?.role || "").toLowerCase().trim();
  const rol = (rolCrudo === "superadmin" ? "superadmin" : rolCrudo) as Sesion["rol"];
  const nombre = String(auth.payload?.name || auth.payload?.email || rol).slice(0, 200);

  if (rol === "almacen") {
    const cids = Number(auth.payload?.cids);
    if (!Number.isFinite(cids) || cids <= 0) {
      // Sin sucursal asignada no se le muestra nada: lo contrario seria
      // mostrarle las tres por un dato mal cargado.
      return {
        error: NextResponse.json(
          { error: "Tu usuario no tiene sucursal asignada" },
          { status: 403 },
        ),
      };
    }
    return { sesion: { payload: auth.payload, rol, cids, nombre } };
  }
  return { sesion: { payload: auth.payload, rol, cids: null, nombre } };
}

/**
 * Error si el packing list no va en la sucursal que le toca a quien lo carga
 * (SEDES_PACKING_LIST): Compras de Panama, en Panama; el resto, en Valencia.
 * El SuperAdmin elige entre las dos. Al editar, uno viejo puede quedarse en
 * la sucursal que ya tenia (`actual`).
 */
export function errorSucursalPackingList(sesion: Sesion, cids: number, actual?: number | null): string | null {
  if (actual != null && Number(actual) === cids) return null;
  if (!SEDES_PACKING_LIST.includes(cids)) {
    return "Los packing list se cargan en Valencia o en Panamá: lo de Caracas llega con factura";
  }
  if (sesion.rol === "superadmin") return null;
  const debe = sucursalPackingList(sesion.payload?.cids);
  if (cids !== debe) {
    return `Tus packing list se cargan en ${SUCURSALES.find((s) => s.cids === debe)?.nombre || debe}`;
  }
  return null;
}

export function puedeComo(sesion: Sesion, rol: "compras" | "almacen"): boolean {
  return sesion.rol === "superadmin" || sesion.rol === rol;
}

/** Recepcion con renglones, contenedores y la lista de archivos (sin el binario). */
export async function cargarRecepcion(id: number) {
  // Columnas de la carga en Odoo (origen, OC, estado): se agregan solas. Si
  // no se pueden agregar, la recepcion se muestra igual (sin lo de Odoo).
  try {
    await asegurarColumnasOdoo();
  } catch (e: any) {
    console.error("[recepcion] no se pudieron agregar las columnas de Odoo:", e?.message);
  }
  let hayConteo = true;
  try {
    await asegurarTablaConteo();
  } catch (e: any) {
    hayConteo = false;
    console.error("[recepcion] no se pudo crear la tabla del conteo por contenedor:", e?.message);
  }
  const r = await query("SELECT * FROM recepcion_packing WHERE id = ?", [id]);
  if (r.rows.length === 0) return null;
  const [items, contenedores, archivos, seriales] = await Promise.all([
    query("SELECT * FROM recepcion_packing_items WHERE recepcion_id = ? ORDER BY id", [id]),
    query("SELECT * FROM recepcion_packing_contenedores WHERE recepcion_id = ? ORDER BY id", [id]),
    query(
      `SELECT id, item_id, contenedor_id, tipo, nombre, mime, tamano, subido_por, created_at
         FROM recepcion_packing_archivos WHERE recepcion_id = ? ORDER BY id`,
      [id],
    ),
    leerSeriales(id),
  ]);
  // Que renglon lleva serial lo dice Odoo; se consulta una sola vez.
  await completarLlevaSerial(items.rows as any[]);
  // Lo contado por contenedor (lib/recepcion/conteo.ts). Si la recepcion se
  // estaba contando antes de esto, lo que ya tenia pasa a "sin contenedor".
  let conteo: FilaConteo[] = [];
  if (hayConteo) {
    conteo = await leerConteo(id);
    if ((r.rows[0] as any).etapa === "descargando" && (await pasarConteoAnterior(id, items.rows as any[], conteo))) {
      conteo = await leerConteo(id);
    }
  }
  return {
    recepcion: r.rows[0] as any,
    // Los tipos de dano van como lista; un renglon de antes de que existieran
    // se lee como caja danada.
    items: (items.rows as any[]).map((i) => {
      const danos = leerDanos(i.golpeado_tipos, i.golpeado);
      return {
        ...i,
        danos,
        golpeado_tipos: danos.map((d) => d.tipo),
        lleva_serial: Number(i.lleva_serial) === 1,
        // Los seriales pistoleados de este renglon.
        seriales: seriales.filter((s) => Number(s.item_id) === Number(i.id)),
        // Esperado y contado de cada contenedor (0 = sin contenedor).
        conteo: conteo.filter((f) => f.item_id === Number(i.id)),
      };
    }),
    // Los precintos van como lista (un contenedor puede tener varios); si el
    // contenedor es de antes de eso, se arma la lista con el precinto unico.
    // Los ya guardados tal como se escribieron se alinean tambien al leer.
    contenedores: (contenedores.rows as any[]).map((c) => {
      const esperados = leerPrecintos(c.precintos_esperados, c.precinto_esperado);
      return {
        ...c,
        precintos_correcciones: leerCorrecciones(c.precintos_correcciones),
        precintos_esperados: esperados,
        precintos_recibidos: alinearPrecintos(
          leerPrecintos(c.precintos_recibidos, c.precinto_recibido),
          esperados,
        ),
      };
    }),
    archivos: archivos.rows as any[],
  };
}

/** 404 (y no 403) si es de otra sucursal: adivinar un id no debe confirmar que existe. */
export function fueraDeAlcance(sesion: Sesion, recepcion: any): boolean {
  // Uno descartado solo lo ve el SuperAdmin (para restaurarlo).
  if (recepcion.descartado_at && sesion.rol !== "superadmin") return true;
  return sesion.cids !== null && Number(recepcion.cids) !== sesion.cids;
}

export const EVENTO_RECEPCION = "recepcion_actualizada";

export type AvisoRecepcion = {
  /**
   * `llegada` y `contenedor_cerrado` son de UN contenedor (van con su numero
   * y cuantos llevan); `cerrado` es el packing list entero. `conteo` es una
   * lectura o una cantidad guardada: solo le importa a quien tiene abierto
   * ese packing list (los demas telefonos que cuentan).
   */
  accion: "creado" | "llegada" | "contenedor_cerrado" | "cerrado" | "editado" | "eliminado" | "conteo";
  id: number;
  cids: number;
  referencia?: string | null;
  proveedor?: string | null;
  resultado?: string | null;
  contenedor?: string | null;
  /** Contenedores que ya llegaron / total, para "2 de 3". */
  llegados?: number;
  total?: number;
};

/**
 * Aviso en vivo. Va a Almacen de esa sucursal (`almacen_<cids>`, no la sala
 * de mercancia que comparte con Seguridad), a Compras (que carga para todas)
 * y a `mercancia_todas` (superadmin). La pantalla vuelve a pedir sus datos a
 * la API; el aviso solo dice "algo cambio".
 */
export function emitirRecepcion(aviso: AvisoRecepcion): void {
  const io = (global as any).io;
  if (!io) return;
  try {
    io.to(["mercancia_todas", "compras", `almacen_${aviso.cids}`]).emit(
      EVENTO_RECEPCION,
      aviso,
    );
  } catch (e: any) {
    console.error("[recepcion] no se pudo emitir el aviso:", e?.message);
  }
}

/**
 * Tipo real del archivo por sus primeros bytes, no por lo que diga el
 * navegador: un .exe renombrado a .jpg no pasa.
 */
export function detectarMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) return "image/webp";
  if (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
    const marca = String.fromCharCode(buf[8], buf[9], buf[10], buf[11]).toLowerCase();
    if (["heic", "heix", "heim", "heis", "mif1", "msf1"].includes(marca)) return "image/heic";
  }
  // %PDF
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return "application/pdf";
  // ZIP (xlsx) y el formato viejo de Office (xls)
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  if (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) {
    return "application/vnd.ms-excel";
  }
  return null;
}

export function esImagen(mime: string): boolean {
  return mime.startsWith("image/");
}

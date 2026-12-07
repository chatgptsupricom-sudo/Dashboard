/**
 * Congelamiento del Central durante un inventario físico real.
 *
 * Desde el corte (la foto de Odoo) hasta terminar la revisión, el panel no
 * escribe nada que mueva el inventario del Central en Odoo:
 *  - cargar recepciones (`cargarEnOdoo` de `lib/recepcion/odoo.ts`) de una OC
 *    que recibe en el Central;
 *  - validar despachos (`validarPickingEnOdoo` de `lib/seguridad/validarOdoo.ts`)
 *    ni dejar salir un despacho sin validar ("salió con novedades") si la
 *    orden toca el Central;
 *  - los cambios de inventario que confirma el Agente IA (`stock.*`) de la sede.
 * Si no, la foto deja de ser comparable con lo contado y la diferencia no
 * se puede explicar.
 *
 * Solo jornadas reales con `congelar = 1`; una práctica nunca congela. Quien
 * dirige el inventario lo apaga con motivo (`cambiarCongelar` de datos.ts)
 * si la operación no puede esperar: es la válvula, y queda en el historial.
 *
 * Nada de esto pone un candado en Odoo: lo que se haga allá directo se ve en
 * el monitor ("Movimientos en Odoo desde el corte").
 */
import { ESTADOS_CONGELAN, NOMBRE_SEDE_INVENTARIO, SEDE_INVENTARIO } from "@/lib/inventario-fisico/tipos";
import { hayTablas, jornadaAbierta, type Jornada } from "@/lib/inventario-fisico/datos";
import { ocTocaCentral, pickingTocaCentral, sedesDeRegistros } from "@/lib/inventario-fisico/odoo";

/** Código que acompaña el error, para quien lo quiera distinguir. */
export const CODIGO_CONGELADO = "inventario_congelado";

/** El error con el que se corta una escritura en Odoo por el congelamiento. */
export class CentralCongelado extends Error {
  codigo = CODIGO_CONGELADO;
}

// Las tablas no desaparecen: una vez que existen no se vuelve a preguntar.
let tablasVistas = false;

/**
 * La jornada real que tiene congelado el Central de la sede, o null. Sin las
 * tablas del inventario (nunca se usó la sección) no hay nada congelado.
 */
export async function jornadaQueCongela(companyId: number = SEDE_INVENTARIO): Promise<Jornada | null> {
  if (companyId !== SEDE_INVENTARIO) return null;
  if (!tablasVistas) {
    if (!(await hayTablas())) return null;
    tablasVistas = true;
  }
  const j = await jornadaAbierta(companyId);
  if (!j || j.es_prueba || !j.congelar) return null;
  return ESTADOS_CONGELAN.includes(j.estado) ? j : null;
}

function cuando(j: Jornada): string {
  if (!j.corte_at) return "mientras se toma la foto de Odoo";
  const d = new Date(j.corte_at);
  if (Number.isNaN(d.getTime())) return "desde el corte";
  const hora = d.toLocaleString("es-VE", {
    timeZone: "America/Caracas",
    day: "2-digit",
    month: "2-digit",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  return `desde el corte (${hora})`;
}

/**
 * El texto del freno. Corto a propósito: quien lo muestra lo puede recortar
 * a 300 caracteres (Seguridad).
 */
export function mensajeCongelado(j: Jornada, que: string): string {
  return (
    `Inventario físico en curso: el Central de ${NOMBRE_SEDE_INVENTARIO} está congelado ${cuando(j)}. ${que} ` +
    "Si no puede esperar, quien dirige el inventario puede apagar el congelamiento con un motivo."
  );
}

/**
 * Antes de cargar una recepción en Odoo. `poId` = la OC que se va a recibir:
 * si recibe en otro almacén de la sede, no se frena. Si no se puede saber
 * (Odoo no responde), se frena: la carga iba a escribir en Odoo igual.
 */
export async function errorSiCongelaRecepcion(cids: number, poId: number): Promise<string | null> {
  const j = await jornadaQueCongela(Number(cids));
  if (!j) return null;
  let toca = true;
  try {
    toca = await ocTocaCentral(poId);
  } catch (e: any) {
    console.error(`[inventario-fisico] no se pudo revisar si la OC ${poId} recibe en el Central:`, e?.message || e);
  }
  if (!toca) return null;
  return mensajeCongelado(
    j,
    "Esta recepción se carga en Odoo cuando termine el conteo (reinténtalo desde aquí). Esa mercancía no entra al conteo: déjala aparte.",
  );
}

/**
 * Antes de validar (o dejar salir sin validar) una orden de despacho. Solo
 * frena si la orden sale del Central o entra a él. Si no se puede saber, se
 * frena.
 */
export async function errorSiCongelaPicking(pickingId: number): Promise<string | null> {
  const j = await jornadaQueCongela(SEDE_INVENTARIO);
  if (!j) return null;
  let toca = true;
  try {
    toca = await pickingTocaCentral(pickingId);
  } catch (e: any) {
    console.error(`[inventario-fisico] no se pudo revisar si la orden ${pickingId} toca el Central:`, e?.message || e);
  }
  if (!toca) return null;
  return mensajeCongelado(j, "No sale nada del Central hasta que termine el conteo.");
}

/**
 * Antes de un cambio en Odoo que confirmó alguien en el Agente IA. Solo los
 * modelos de inventario (`stock.*`); pasa si todos los registros son de otra
 * sede. Un registro nuevo pasa si dice que es de otra sede.
 */
export async function errorSiCongelaCambioOdoo(
  modelo: string,
  ids: number[] | null | undefined,
  valores: Record<string, unknown> | null | undefined,
): Promise<string | null> {
  if (!String(modelo || "").startsWith("stock.")) return null;
  const j = await jornadaQueCongela(SEDE_INVENTARIO);
  if (!j) return null;
  const lista = (ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (lista.length) {
    const sedes = await sedesDeRegistros(modelo, lista);
    if (sedes && sedes.every((s) => s !== null && s !== SEDE_INVENTARIO)) return null;
  } else {
    const sede = Number(valores?.company_id);
    if (Number.isInteger(sede) && sede > 0 && sede !== SEDE_INVENTARIO) return null;
  }
  return mensajeCongelado(j, "El agente no cambia el inventario de la sede en Odoo hasta que termine el conteo.");
}

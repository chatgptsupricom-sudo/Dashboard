/**
 * Prioridad de un ticket nuevo según la IA, y el correo a los desarrolladores.
 *
 * Al crearse, el ticket entra con la prioridad de `prioridadPorReglas` (al
 * instante). Después, en segundo plano, la IA del panel (`pedirJSON` de la
 * Clasificación de BI: OpenAI si hay key, si no Claude) lee tipo, sección,
 * departamento, cuánto le afecta y el texto, y propone la prioridad con su
 * motivo; `aplicarPrioridadIA` la pone y recoloca la cola (sin pisar la que
 * Gabriel haya puesto a mano). Si la IA no está o no responde en 25 s, queda la
 * de las reglas.
 *
 * Recién entonces sale el aviso a n8n (`N8N_TICKETS_WEBHOOK_URL`, flujo
 * «Tickets del panel - Nuevo ticket», importable desde
 * scripts/n8n-tickets-nuevo.json), así el correo lleva la prioridad final.
 * Como en los demás avisos, el webhook es público: el panel solo manda
 * `{evento: "ticket_nuevo", ticket_id}` y n8n lee la fila de `tickets_panel`
 * (solo si `aviso_enviado_at` está vacío y tiene menos de un día; lo marca al
 * enviar). Los destinatarios están fijos en el nodo «Armar correo».
 */
import { hayIA, pedirJSON } from "@/lib/inteligencia-negocio/clasificacion/ia";
import { aplicarPrioridadIA, paraPriorizar } from "@/lib/tickets/datos";
import { DEPARTAMENTOS, departamentoDe, PRIORIDADES, TIPOS, type Prioridad, type Ticket } from "@/lib/tickets/tipos";

const ESPERA_IA_MS = 25_000;

const SISTEMA = `Eres el líder técnico del panel administrativo de SUPRICOM, un distribuidor mayorista de tecnología
con sedes en Valencia, Caracas y Panamá. El panel (Next.js + Odoo) lo usan ventas, cobranza, administración,
almacén, compras, marketing, servicio técnico, RRHH y la dirección. Tres desarrolladores atienden los tickets
de los usuarios y necesitan saber qué hacer primero.

Asigna la prioridad de un ticket:
- critica: una falla que deja a un área sin poder trabajar, o que puede dar datos o montos equivocados en
  facturación, cobranza, pagos, inventario, despachos o Odoo; o un problema de seguridad o de acceso de muchos.
- alta: una falla seria con forma de seguir trabajando, una falla que afecta a varias personas, o una mejora
  que destraba trabajo diario de un área entera.
- media: fallas menores o de una sola persona, mejoras útiles, implementaciones con fecha o impacto claro.
- baja: detalles visuales, textos, ideas sin urgencia, implementaciones grandes que hay que planificar.

Reglas: una mejora o implementación casi nunca es crítica. No te dejes llevar solo por lo que dice quien lo
abre ("cuánto le afecta"): úsalo como una señal más. El motivo es una sola frase en español, clara para los
desarrolladores (máximo 180 caracteres), que diga por qué va en ese nivel.`;

const ESQUEMA = {
  type: "object",
  additionalProperties: false,
  required: ["prioridad", "motivo"],
  properties: {
    prioridad: { type: "string", enum: ["critica", "alta", "media", "baja"] },
    motivo: { type: "string" },
  },
};

function pedido(t: Ticket): string {
  return [
    `Tipo: ${TIPOS[t.tipo].etiqueta} (${TIPOS[t.tipo].ayuda.toLowerCase()})`,
    `Departamento: ${DEPARTAMENTOS[departamentoDe(t.solicitante_rol)]} (rol ${t.solicitante_rol || "sin rol"})`,
    `Sección del panel: ${t.seccion || "todo el panel u otra"}`,
    `Cuánto le afecta según quien lo abre: ${PRIORIDADES[t.prioridad_pedida].ayuda}`,
    `Título: ${t.titulo}`,
    `Detalle:\n${t.descripcion.slice(0, 3000)}`,
  ].join("\n");
}

async function conTiempo<T>(p: Promise<T>, ms: number): Promise<T> {
  let reloj: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, no) => (reloj = setTimeout(() => no(new Error("La IA tardó demasiado")), ms)))]);
  } finally {
    clearTimeout(reloj);
  }
}

/** La prioridad que propone la IA; null si no hay IA o falló (queda la de las reglas). */
export async function prioridadIA(t: Ticket): Promise<{ prioridad: Prioridad; motivo: string } | null> {
  if (!hayIA()) return null;
  try {
    const r = await conTiempo(pedirJSON<{ prioridad: Prioridad; motivo: string }>(SISTEMA, pedido(t), ESQUEMA, 300), ESPERA_IA_MS);
    if (!Object.prototype.hasOwnProperty.call(PRIORIDADES, r?.prioridad)) return null;
    const motivo = String(r.motivo || "").replace(/\s+/g, " ").trim().slice(0, 240);
    return { prioridad: r.prioridad, motivo: motivo || "Prioridad sugerida por la IA." };
  } catch (e: any) {
    console.error(`[tickets/prioridad] ticket ${t.id}:`, e?.message);
    return null;
  }
}

function avisarNuevo(id: number): Promise<void> {
  const url = process.env.N8N_TICKETS_WEBHOOK_URL;
  if (!url) return Promise.resolve();
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ evento: "ticket_nuevo", ticket_id: id }),
  })
    .then((r) => {
      if (!r.ok) console.error(`[tickets/aviso] ticket ${id}: n8n respondió ${r.status}`);
    })
    .catch((e) => console.error(`[tickets/aviso] ticket ${id}:`, e?.message));
}

/** Después de crear: la IA prioriza y sale el correo. No lanza; el ticket ya quedó guardado. */
export function priorizarYAvisar(id: number): void {
  void (async () => {
    try {
      const t = await paraPriorizar(id);
      if (!t) return;
      const ia = await prioridadIA(t);
      if (ia) await aplicarPrioridadIA(id, ia.prioridad, ia.motivo);
    } catch (e: any) {
      console.error(`[tickets/prioridad] ticket ${id}:`, e?.message);
    }
    await avisarNuevo(id);
  })();
}

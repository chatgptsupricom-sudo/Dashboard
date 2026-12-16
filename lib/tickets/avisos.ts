/**
 * Correo al usuario que abrió el ticket cuando le piden información o se lo
 * resuelven (avisaAlUsuario de tipos.ts). Sale por el mismo flujo de n8n del
 * ticket nuevo («Tickets del panel», N8N_TICKETS_WEBHOOK_URL,
 * scripts/n8n-tickets-nuevo.json): el panel solo manda
 * `{evento: "ticket_usuario", evento_id}` y n8n lee la fila de tickets_eventos
 * con su ticket (no interna, sin `aviso_enviado_at`, de menos de un día y con el
 * ticket todavía en ese estado), arma el correo y la marca. El texto de la
 * pregunta o de lo que se hizo nunca viaja por el webhook, que es público.
 */
export function avisarUsuario(eventoId: number): void {
  const url = process.env.N8N_TICKETS_WEBHOOK_URL;
  if (!url || !(eventoId > 0)) return;
  void fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ evento: "ticket_usuario", evento_id: eventoId }),
  })
    .then((r) => {
      if (!r.ok) console.error(`[tickets/aviso] evento ${eventoId}: n8n respondió ${r.status}`);
    })
    .catch((e) => console.error(`[tickets/aviso] evento ${eventoId}:`, e?.message));
}

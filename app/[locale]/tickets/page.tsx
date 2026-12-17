import PantallaTickets from "@/components/tickets/PantallaTickets";
import { Suspense } from "react";

/**
 * Tickets de soporte del panel (lib/tickets/): los desarrolladores y Gabriel
 * ven el tablero (desde el header); los demás reportan y siguen los suyos
 * (desde el ítem anclado del menú). `?ticket=12` abre ese ticket.
 */
export default function TicketsPage() {
  return (
    <Suspense fallback={null}>
      <PantallaTickets />
    </Suspense>
  );
}

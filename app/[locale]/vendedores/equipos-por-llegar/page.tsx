import { EquiposPorLlegar } from "@/components/vendedores/rma/EquiposPorLlegar";

/**
 * RMA por llegar de los clientes del vendedor. La ruta no lleva "/rma" porque
 * el guard de middleware.ts manda todo lo que la contiene al rol RMA.
 */
export default function EquiposPorLlegarPage() {
  return <EquiposPorLlegar />;
}

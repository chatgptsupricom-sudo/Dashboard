/**
 * Quién firma el acta de despacho de RMA: el cliente que retira, RMA y
 * Seguridad (rma_cases.entrega_metodo dice cómo sale y se muestra en el acta
 * para que Seguridad lo sepa). Por ruta no firma RMA (dic-2026): firman quien
 * se lo lleva (el chofer) y Seguridad; en una sede sin Seguridad, solo el
 * chofer. Quien entrega por RMA se sigue anotando.
 *
 * Sin dependencias de servidor: lo usan la API y el formulario.
 */
export type MetodoEntrega = "sucursal" | "ruta" | "agencia";
export type RolFirmaDespacho = "cliente" | "seguridad" | "tecnico";

/** ¿Firma RMA el acta? Siempre, salvo cuando el equipo sale por ruta. */
export function firmaRmaRequerida(metodo?: string | null): boolean {
  return metodo !== "ruta";
}

/**
 * `sinSeguridad`: sede sin Seguridad (lib/rma/sedesSeguridad.ts), firman el
 * cliente y RMA. `metodo`: cómo sale el equipo; por ruta no firma RMA.
 */
export function firmasRequeridasDespacho(
  sinSeguridad = false,
  metodo?: string | null,
): { rol: RolFirmaDespacho; etiqueta: string }[] {
  const firmas: { rol: RolFirmaDespacho; etiqueta: string }[] = [{ rol: "cliente", etiqueta: "el cliente que retira" }];
  if (firmaRmaRequerida(metodo)) firmas.push({ rol: "tecnico", etiqueta: "RMA" });
  return sinSeguridad ? firmas : [...firmas, { rol: "seguridad", etiqueta: "Seguridad" }];
}

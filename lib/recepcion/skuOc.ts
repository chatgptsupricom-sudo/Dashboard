/**
 * Cruce de los SKU del packing list con los de la OC de Odoo (sin servidor ni
 * tablas: lo usan el formulario y las APIs que guardan el packing list).
 *
 * Al cerrar la recepcion, lo contado se carga en Odoo producto por producto
 * buscando el codigo del renglon entre los de la OC (lib/recepcion/odoo.ts).
 * Un SKU que no es identico al de la OC termina en un renglon que no se carga
 * o que hay que cruzar a mano despues, asi que el packing list no se guarda
 * mientras haya un SKU distinto: Compras elige el de la OC (se le propone uno)
 * o corrige el renglon.
 *
 * Chequeo: node scripts/check-sku-oc.cjs
 */

export type LineaOc = {
  product_id: number;
  /** `default_code` del producto en Odoo; null = el producto no tiene. */
  codigo: string | null;
  producto: string;
  pedido: number;
  pendiente: number;
};

export type RenglonSku = {
  codigo: string | null | undefined;
  producto: string;
  /** Todo el renglon es de la Factura Especial de Caracas: no se carga en Odoo. */
  especial?: boolean;
};

export type DiferenciaSku = {
  /** Posicion del renglon en la lista que se paso. */
  indice: number;
  codigo: string;
  producto: string;
  /** Codigo de la OC que se propone; null = no se encontro uno seguro. */
  propuesta: string | null;
  motivo: "sin_codigo" | "no_esta";
};

/** Igual que normalizarCodigo de lib/escaneo/codigos.ts: sin espacios y en mayusculas. */
export const normalizarSku = (v: string | null | undefined) => String(v || "").trim().toUpperCase().replace(/\s+/g, "");

/**
 * El codigo sin signos ni prefijo de marca, como lo compara la carga en Odoo
 * ("P-EL10-US-GY-ID-10" y "PEL10USGYID10", "DELL:CP3724" y "CP3724").
 */
export const skuSuelto = (v: string | null | undefined) =>
  normalizarSku(v).replace(/^[A-Z]+:/, "").replace(/[^A-Z0-9]/g, "");

const textoSuelto = (v: string | null | undefined) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** El unico elemento de la lista, o null si hay cero o mas de uno distintos. */
function unico(codigos: string[]): string | null {
  const distintos = [...new Set(codigos)];
  return distintos.length === 1 ? distintos[0] : null;
}

/**
 * Renglones cuyo SKU no esta tal cual en la OC, con el SKU de la OC que se
 * propone para cada uno:
 *  1. el mismo codigo sin guiones, espacios ni prefijo de marca;
 *  2. un codigo de la OC (4+ caracteres) que aparece dentro del codigo o la
 *     descripcion del renglon, o el codigo del renglon dentro del nombre de un
 *     producto de la OC;
 *  3. si queda un solo renglon distinto y un solo producto de la OC que ningun
 *     renglon tomo, ese.
 * Solo se propone si hay uno; lo confirma una persona. Los productos de la OC
 * sin codigo en Odoo no se pueden proponer (la carga va por codigo).
 */
export function diferenciasSku(renglones: RenglonSku[], lineas: LineaOc[]): DiferenciaSku[] {
  const conCodigo = lineas.filter((l) => normalizarSku(l.codigo));
  const exactos = new Set(conCodigo.map((l) => normalizarSku(l.codigo)));
  const usados = new Set<string>();
  const out: DiferenciaSku[] = [];

  renglones.forEach((r, indice) => {
    if (r.especial) return;
    const codigo = normalizarSku(r.codigo);
    if (codigo && exactos.has(codigo)) {
      usados.add(codigo);
      return;
    }
    let propuesta: string | null = null;
    const suelto = skuSuelto(codigo);
    if (suelto) {
      propuesta = unico(conCodigo.filter((l) => skuSuelto(l.codigo) === suelto).map((l) => normalizarSku(l.codigo)));
    }
    if (!propuesta) {
      const texto = textoSuelto(`${r.codigo || ""} ${r.producto || ""}`);
      const dentro = conCodigo.filter((l) => {
        const c = skuSuelto(l.codigo);
        return c.length >= 4 && texto.includes(c);
      });
      const alReves =
        suelto.length >= 4 ? conCodigo.filter((l) => textoSuelto(l.producto).includes(suelto)) : [];
      propuesta = unico([...dentro, ...alReves].map((l) => normalizarSku(l.codigo)));
    }
    out.push({
      indice,
      codigo: String(r.codigo || "").trim(),
      producto: r.producto,
      propuesta,
      motivo: codigo ? "no_esta" : "sin_codigo",
    });
  });

  // Por descarte: un renglon sin propuesta y un solo producto de la OC libre.
  const sinPropuesta = out.filter((d) => !d.propuesta);
  if (sinPropuesta.length === 1) {
    for (const d of out) if (d.propuesta) usados.add(d.propuesta);
    const libres = [...new Set(conCodigo.map((l) => normalizarSku(l.codigo)))].filter((c) => !usados.has(c));
    if (libres.length === 1) sinPropuesta[0].propuesta = libres[0];
  }
  return out;
}

/** Productos de la OC que ningun renglon del packing list trae (solo informativo). */
export function lineasSinRenglon(renglones: RenglonSku[], lineas: LineaOc[]): LineaOc[] {
  const hay = new Set(renglones.filter((r) => !r.especial).map((r) => normalizarSku(r.codigo)).filter(Boolean));
  return lineas.filter((l) => !hay.has(normalizarSku(l.codigo)));
}

/** Mensaje corto para la API cuando hay SKU distintos. */
export function mensajeDiferencias(dif: DiferenciaSku[], oc: string): string {
  const lista = dif
    .slice(0, 5)
    .map((d) => d.codigo || `«${d.producto.slice(0, 40)}» sin código`)
    .join(", ");
  const resto = dif.length > 5 ? ` y ${dif.length - 5} más` : "";
  return (
    `Los SKU del packing list deben ser los de la OC ${oc}: ${dif.length} no coinciden (${lista}${resto}). ` +
    "Con SKU distintos la recepción no se puede cargar en Odoo."
  );
}

/** Un producto en otra OC de la misma sucursal (no la elegida). */
export type LineaOtraOc = LineaOc & {
  oc_id: number;
  oc: string;
  /** Estado de la OC en Odoo: draft/sent/to approve = sin confirmar. */
  estado: string;
};

/** Donde esta, en otras OC, un SKU del packing list que no esta en la OC elegida. */
export type EnOtraOc = {
  oc_id: number;
  oc: string;
  codigo: string;
  producto: string;
  pedido: number;
  pendiente: number;
  confirmada: boolean;
};

/**
 * Para cada codigo, las otras OC que tienen ese producto: mismo codigo, el
 * mismo sin signos ni prefijo de marca, o uno dentro del otro (6+ caracteres,
 * "EPS-C11CL65301" y "C11CL65301"). Primero las que todavia esperan
 * mercancia, despues las mas nuevas; hasta `max` por codigo (la alerta
 * muestra la primera y cuantas mas hay). Solo informa:
 * no cambia el SKU ni la OC.
 */
export function buscarEnOtrasOcs(codigos: string[], lineas: LineaOtraOc[], max = 20): Record<string, EnOtraOc[]> {
  const conCodigo = lineas.filter((l) => normalizarSku(l.codigo));
  const out: Record<string, EnOtraOc[]> = {};
  for (const original of codigos) {
    const codigo = normalizarSku(original);
    const suelto = skuSuelto(codigo);
    if (!suelto) continue;
    const hallados = conCodigo.filter((l) => {
      const c = skuSuelto(l.codigo);
      if (normalizarSku(l.codigo) === codigo || c === suelto) return true;
      return (c.length >= 6 && suelto.includes(c)) || (suelto.length >= 6 && c.includes(suelto));
    });
    // Una fila por OC y producto (una OC puede tener el producto en varias lineas).
    const porOc = new Map<string, EnOtraOc>();
    for (const l of hallados) {
      const llave = `${l.oc_id}-${l.product_id}`;
      const a = porOc.get(llave);
      if (a) {
        a.pedido += l.pedido;
        a.pendiente += l.pendiente;
        continue;
      }
      porOc.set(llave, {
        oc_id: l.oc_id,
        oc: l.oc,
        codigo: String(l.codigo).trim(),
        producto: l.producto,
        pedido: l.pedido,
        pendiente: l.pendiente,
        confirmada: !["draft", "sent", "to approve"].includes(l.estado),
      });
    }
    const lista = [...porOc.values()].sort(
      (a, b) => Number(b.pendiente > 0) - Number(a.pendiente > 0) || b.oc_id - a.oc_id,
    );
    if (lista.length) out[original] = lista.slice(0, max);
  }
  return out;
}

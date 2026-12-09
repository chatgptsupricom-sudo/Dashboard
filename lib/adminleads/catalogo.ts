import { callOdooRPC } from "@/lib/odoo";
import { almacenSede } from "@/lib/compras/datosOdoo";

/**
 * Catálogo de AdminLeads y Marketing y Contenido (`/adminleads/catalogo`) y su
 * Excel. Productos a la venta con precio de la sede; por defecto solo los que
 * tienen existencia en el almacén principal (`almacenSede`, como el resto del
 * panel). `sinStock` suma los que están en 0 (lo que daba la pantalla
 * Productos del Diseñador). Con las dos sedes, la existencia y lo reservado se
 * suman y el precio es el de Valencia (si no tiene, el de Caracas); `sedes` trae
 * lo de cada una (existencia, reservado, precio) para el Excel.
 */

export const SEDES_CATALOGO = [9, 10] as const;

/** `?sede=` → sedes: "9", "10" o "todas". null = no válida. */
export function sedesCatalogo(param: string | null): number[] | null {
  if (!param || param === "9") return [9];
  if (param === "10") return [10];
  if (param === "todas") return [...SEDES_CATALOGO];
  return null;
}

const CAMPOS = [
  "id", "display_name", "name", "product_tmpl_id", "default_code",
  "company_sale_price", "categ_id", "barcode", "image_128",
  "uom_id", "x_studio_marca",
];

/** Tope de productos que se leen: con imágenes, más que esto se vuelve muy pesado. */
const LIMITE = 5000;

async function deSede(companyId: number, opts: { sinStock: boolean; categoria?: string }) {
  const { stock } = await almacenSede(companyId);
  const conExistencia = [...stock].filter(([, s]) => s.fisico > 0).map(([id]) => id);
  if (!opts.sinStock && !conExistencia.length) return { productos: [] as any[], stock };
  const domain: any[] = [
    ["sale_ok", "=", true],
    ["active", "=", true],
    ["type", "=", "product"],
  ];
  if (!opts.sinStock) domain.unshift(["id", "in", conExistencia]);
  if (opts.categoria) domain.push(["categ_id.name", "=", opts.categoria]);
  const productos = await callOdooRPC<any[]>("product.product", "search_read", [domain], {
    fields: CAMPOS,
    limit: LIMITE,
    order: "name asc",
    context: { allowed_company_ids: [companyId], lang: "es_VE" },
  });
  if (!productos) throw new Error("No se pudo conectar con Odoo");
  return { productos, stock };
}

export async function productosCatalogo(
  sedes: number[],
  opts: { sinStock?: boolean; categoria?: string } = {},
): Promise<any[]> {
  const sinStock = !!opts.sinStock;
  const porSede = await Promise.all(sedes.map((c) => deSede(c, { sinStock, categoria: opts.categoria })));

  const porId = new Map<number, any>();
  porSede.forEach(({ productos, stock }, i) => {
    for (const p of productos) {
      const s = stock.get(p.id);
      const precio = Number(p.company_sale_price) || 0;
      const previo = porId.get(p.id);
      if (previo) {
        previo.existencia += s?.fisico ?? 0;
        previo.reservado += s?.reservado ?? 0;
        if (!(previo.company_sale_price > 1) && precio > 1) previo.company_sale_price = precio;
        previo.sedes[sedes[i]] = { existencia: s?.fisico ?? 0, reservado: s?.reservado ?? 0, precio };
        continue;
      }
      p.existencia = s?.fisico ?? 0;
      p.reservado = s?.reservado ?? 0;
      p.sedes = { [sedes[i]]: { existencia: p.existencia, reservado: p.reservado, precio } };
      porId.set(p.id, p);
    }
  });
  const productos = [...porId.values()].filter(
    (p) => (sinStock || p.existencia > 0) && (p.company_sale_price ?? 0) > 1,
  );
  if (!productos.length) return [];

  const ids = productos.map((p) => p.id);
  const tmplIds = [...new Set(productos.map((p) => (Array.isArray(p.product_tmpl_id) ? p.product_tmpl_id[0] : null)).filter(Boolean))];
  const [names, templates] = await Promise.all([
    callOdooRPC<[number, string][]>("product.product", "name_get", [ids]),
    callOdooRPC<any[]>("product.template", "search_read", [[["id", "in", tmplIds]]], {
      fields: ["id", "name"],
      context: { lang: "es_VE", allowed_company_ids: sedes },
    }),
  ]);
  const nameMap = new Map(names ?? []);
  const tmplNameMap = new Map(templates?.map((t: any) => [t.id, t.name]) ?? []);

  return productos
    .map((p) => {
      // name_get devuelve [id, nombre]: display_name tiene que quedar string.
      p.display_name = nameMap.get(p.id) || p.name;
      const tmplId = Array.isArray(p.product_tmpl_id) ? p.product_tmpl_id[0] : null;
      if (tmplId) p.translated_name = tmplNameMap.get(tmplId) || null;
      const m = p.x_studio_marca;
      p.marca = Array.isArray(m) ? m[1] : m || "";
      // Compatibilidad: qty_available = existencia del almacén principal.
      p.qty_available = p.existencia;
      p.default_code = typeof p.default_code === "string" ? p.default_code : "";
      p.barcode = typeof p.barcode === "string" ? p.barcode : "";
      return p;
    })
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "es"));
}

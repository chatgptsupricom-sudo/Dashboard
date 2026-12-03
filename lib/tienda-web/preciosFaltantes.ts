/**
 * Precios faltantes de la tienda web (lo puro y quién entra en preciosFaltantesTipos.ts): de lo que la tienda
 * muestra en una sede (`catalogoTienda`: publicado, se vende, con código y foto), lo que no tiene precio en la lista
 * de la sede, con por qué, su existencia, ventas y costo, y el precio en las otras sedes de referencia.
 *
 * La lista de la sede: la que tienen los clientes (`property_product_pricelist`); en cada sede casi todos tienen la
 * misma, que es la activa con más renglones (dic-2026: Valencia 15866, Caracas 15863, Panamá 15836; Panamá tiene
 * además «Lista USD 2» y «3» para ~270 clientes), y la pantalla deja elegir las otras.
 *
 * Solo lee Odoo. 10 min en memoria por sede y lista.
 */
import { callOdooRPCEstricto } from "@/lib/odoo";
import { almacenSede, cachear, catalogo, costos, disponible, hoyCaracas, sumarDias, ultimaVenta, unidadesVendidas } from "@/lib/compras/datosOdoo";
import { catalogoTienda } from "./catalogo";
import { preciosDeLaLista } from "./clientes/precios";
import { COMPANIAS_TIENDA, SEDE_DE_COMPANIA } from "./clientes/tipos";
import {
  motivoSinPrecio,
  ordenarSinPrecio,
  resumirPrecios,
  type ListaSede,
  type ProductoSinPrecio,
  type RenglonLista,
  type ResumenPrecios,
} from "./preciosFaltantesTipos";

const ctx = (cid: number) => ({ allowed_company_ids: [cid], lang: "es_VE" });

/** Las listas activas de la sede, la principal primero (la de más renglones). */
export function listasDeSede(cid: number): Promise<ListaSede[]> {
  return cachear(`tienda-web|listas|${cid}`, async () => {
    const filas = (await callOdooRPCEstricto<any[]>("product.pricelist", "search_read", [[["company_id", "=", cid]]], {
      fields: ["id", "name", "currency_id", "item_ids"], context: ctx(cid),
    })) || [];
    return filas
      .map((f) => ({ id: Number(f.id), nombre: String(f.name || ""), moneda: String(f.currency_id?.[1] || "USD"), renglones: (f.item_ids || []).length }))
      .sort((a, b) => b.renglones - a.renglones || a.id - b.id);
  });
}

export interface PreciosFaltantes {
  sede: number;
  listas: ListaSede[];
  lista: ListaSede;
  /** Las otras sedes de la tienda, con su lista principal (las columnas de referencia). */
  otrasSedes: { sede: number; nombre: string; lista: string }[];
  resumen: ResumenPrecios;
  productos: ProductoSinPrecio[];
}

export function preciosFaltantes(cid: number, listaPedida: number | null, conCosto: boolean): Promise<PreciosFaltantes> {
  return cachear(`tienda-web|faltantes|${cid}|${listaPedida || "principal"}|${conCosto ? 1 : 0}`, async () => {
    const listas = await listasDeSede(cid);
    if (!listas.length) throw new Error(`La sede ${cid} no tiene listas de precios activas en Odoo`);
    const lista = listas.find((l) => l.id === listaPedida) || listas[0];
    const hoy = hoyCaracas();

    const otras = COMPANIAS_TIENDA.filter((c) => c !== cid);
    const [tienda, variantes, renglones, almacen, vendidas, ultima, costo, principalesOtras] = await Promise.all([
      catalogoTienda(cid),
      catalogo(),
      callOdooRPCEstricto<RenglonLista[]>("product.pricelist.item", "search_read", [[["pricelist_id", "=", lista.id]]], {
        fields: ["applied_on", "compute_price", "product_tmpl_id", "product_id", "fixed_price", "min_quantity", "date_start", "date_end"],
        context: ctx(cid),
      }).then((r) => r || []),
      almacenSede(cid),
      unidadesVendidas(cid, sumarDias(hoy, -90), hoy),
      ultimaVenta(cid),
      conCosto ? costos(cid) : Promise.resolve(new Map<number, number>()),
      Promise.all(otras.map(async (o) => {
        const [principal] = await listasDeSede(o);
        if (!principal) return { sede: o, lista: "", precios: {} as Record<number, number> };
        return { sede: o, lista: principal.nombre, precios: (await preciosDeLaLista(principal.id, o)).precios };
      })),
    ]);

    // Variantes de cada plantilla (existencia, ventas y costo viven en la variante).
    const variantesDe = new Map<number, { id: number; categoria: string }[]>();
    for (const v of variantes.values()) {
      if (!v.tmplId) continue;
      const lista = variantesDe.get(v.tmplId) || [];
      lista.push({ id: v.id, categoria: v.categoria });
      variantesDe.set(v.tmplId, lista);
    }
    const plantillaDeVariante = new Map<number, number>();
    for (const [tmpl, vs] of variantesDe) for (const v of vs) plantillaDeVariante.set(v.id, tmpl);

    // Renglones de la lista por plantilla (los de una variante cuentan para su plantilla).
    const renglonesDe = new Map<number, RenglonLista[]>();
    for (const r of renglones) {
      const tmpl = r.applied_on === "1_product" && r.product_tmpl_id ? r.product_tmpl_id[0]
        : r.applied_on === "0_product_variant" && r.product_id ? plantillaDeVariante.get(r.product_id[0]) : undefined;
      if (!tmpl) continue;
      const l = renglonesDe.get(tmpl) || [];
      l.push(r);
      renglonesDe.set(tmpl, l);
    }

    const sinPrecio = tienda.filter((p) => motivoSinPrecio(renglonesDe.get(p.id) || [], hoy) !== null);
    const fichas = new Map<number, number>();
    const ids = sinPrecio.map((p) => p.id);
    for (let i = 0; i < ids.length; i += 1000) {
      const filas = (await callOdooRPCEstricto<any[]>("product.template", "read", [ids.slice(i, i + 1000), ["list_price"]], { context: ctx(cid) })) || [];
      for (const f of filas) fichas.set(Number(f.id), Math.round((Number(f.list_price) || 0) * 100) / 100);
    }

    const productos: ProductoSinPrecio[] = sinPrecio.map((p) => {
      const vs = variantesDe.get(p.id) || [];
      const ultimas = vs.map((v) => ultima.get(v.id)).filter((d): d is string => Boolean(d)).sort();
      const costoV = vs.map((v) => costo.get(v.id) || 0).find((c) => c > 0);
      return {
        id: p.id,
        codigo: p.c,
        nombre: p.n,
        marca: p.m,
        categoria: vs[0]?.categoria || "",
        motivo: motivoSinPrecio(renglonesDe.get(p.id) || [], hoy)!,
        disponible: vs.reduce((s, v) => s + disponible(almacen.stock.get(v.id)), 0),
        vendidas90: vs.reduce((s, v) => s + (vendidas.get(v.id) || 0), 0),
        ultimaVenta: ultimas.length ? ultimas[ultimas.length - 1] : null,
        costo: conCosto ? (costoV ? Math.round(costoV * 100) / 100 : null) : null,
        precioFicha: fichas.get(p.id) || 0,
        otrasSedes: Object.fromEntries(principalesOtras.map((o) => [String(o.sede), o.precios[p.id] ?? null])),
      };
    }).sort(ordenarSinPrecio);

    return {
      sede: cid,
      listas,
      lista,
      otrasSedes: principalesOtras.map((o) => ({ sede: o.sede, nombre: SEDE_DE_COMPANIA[o.sede].nombre, lista: o.lista })),
      resumen: resumirPrecios(tienda.length, productos),
      productos,
    };
  });
}

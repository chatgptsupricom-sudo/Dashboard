import { requireRoles } from "@/lib/auth/roles";
import { NextRequest, NextResponse } from "next/server";
import { listarAgenciasConSede, listarRutasConSede } from "@/lib/rma/rutasEnvio";
import { esDeLaSede } from "@/lib/ventas/metodoRetiroTipos";
import { arranquesMetodo } from "@/lib/ventas/metodoFacturados";
import { facturadoDesde } from "@/lib/ventas/metodoFacturadosTipos";
import { ErrorMetodo, guardarMetodoRetiro, listarPedidosPendientes } from "@/lib/ventas/metodoRetiro";

/**
 * Sección "Método de retiro" (lib/ventas/metodoRetiro.ts).
 *
 *  - Vendedor: solo sus pedidos (sale.order.user_id = su usuario de Odoo).
 *  - Asistente de Ventas: los de todos los vendedores de su sucursal, y puede
 *    cargar el método por cualquiera de ellos. `?vendedor=<uid>` filtra.
 *  - Gerencia de Ventas: los de su sucursal, solo lectura (para hacerle
 *    seguimiento a lo facturado sin método).
 */
const ROLES = ["seller", "vendedor", "asistente de ventas"];
const GERENCIA = "gerencia de ventas";

function alcance(payload: any): { error?: NextResponse; cids: number | null; vendedorUid: number | null; rol: string } {
  const rol = String(payload?.role || "").toLowerCase().trim();
  const esVendedor = rol === "seller" || rol === "vendedor";
  const cids = Number(payload?.cids);
  const tieneCids = Number.isInteger(cids) && cids > 0;
  if (rol !== "superadmin" && !tieneCids) {
    return {
      error: NextResponse.json({ error: "Tu usuario no tiene sucursal asignada" }, { status: 403 }),
      cids: null,
      vendedorUid: null,
      rol,
    };
  }
  const uid = Number(payload?.uid);
  if (esVendedor && !(Number.isInteger(uid) && uid > 0)) {
    return {
      error: NextResponse.json({ error: "Tu usuario no está enlazado a Odoo" }, { status: 403 }),
      cids: null,
      vendedorUid: null,
      rol,
    };
  }
  return { cids: tieneCids ? cids : null, vendedorUid: esVendedor ? uid : null, rol };
}

export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, [...ROLES, GERENCIA]);
  if (auth.error) return auth.error;
  const a = alcance(auth.payload);
  if (a.error) return a.error;

  try {
    const filtro = parseInt(new URL(request.url).searchParams.get("vendedor") || "", 10) || null;
    const vendedorUid = a.vendedorUid ?? filtro;
    const [pedidos, rutas, agencias] = await Promise.all([
      listarPedidosPendientes({ cids: a.cids, vendedorUid }),
      listarRutasConSede(),
      listarAgenciasConSede(),
    ]);
    // Cada una con su sede (`cids`): la pantalla muestra en cada pedido las de
    // su sede. Con sucursal en la sesion, ni se mandan las de la otra.
    const deMiSede = <T extends { cids: number | null }>(xs: T[]) =>
      a.cids === null ? xs : xs.filter((x) => esDeLaSede(x.cids, a.cids));
    // Donde ya es obligatorio: `exige` = facturado desde el arranque de su sede.
    const arranques = arranquesMetodo();
    return NextResponse.json({
      success: true,
      pedidos: pedidos.map((p) => ({ ...p, exige: facturadoDesde(p.facturas, arranques.get(p.company_id ?? 0)) })),
      obligatorio: a.cids === null ? arranques.size > 0 : arranques.has(a.cids),
      rutas: deMiSede(rutas),
      agencias: deMiSede(agencias),
      puedeElegirVendedor: a.vendedorUid === null,
      soloLectura: a.rol === GERENCIA,
    });
  } catch (error: any) {
    console.error("GET /api/ventas/metodo-retiro error:", error?.message);
    return NextResponse.json({ error: "No se pudieron cargar los pedidos de Odoo" }, { status: 502 });
  }
}

/**
 * PUT: { sale_ids: number[] (o sale_id), metodo: sucursal|ruta|transporte,
 *        ruta_id?, agencia?, nota?, autorizacion_id? }
 * Varios pedidos del mismo cliente se guardan juntos: van en el mismo viaje y
 * la ruta gratis se decide con la suma (lib/ventas/metodoRetiro.ts).
 * Transporte externo pide la foto de la autorización del cliente, subida antes
 * a /api/ventas/metodo-retiro/autorizacion.
 */
export async function PUT(request: NextRequest) {
  const auth = await requireRoles(request, ROLES);
  if (auth.error) return auth.error;
  const a = alcance(auth.payload);
  if (a.error) return a.error;

  try {
    const body = await request.json().catch(() => ({}));
    const saleIds = (Array.isArray(body.sale_ids) ? body.sale_ids : [body.sale_id])
      .map((x: unknown) => parseInt(String(x ?? ""), 10))
      .filter((x: number) => x > 0);
    if (!saleIds.length) return NextResponse.json({ error: "sale_ids requerido" }, { status: 400 });

    const { metodo: fila, metodos } = await guardarMetodoRetiro({
      saleIds,
      metodo: body.metodo,
      rutaId: parseInt(String(body.ruta_id ?? ""), 10) || null,
      agencia: body.agencia ? String(body.agencia) : null,
      nota: body.nota ? String(body.nota) : null,
      autorizacionId: parseInt(String(body.autorizacion_id ?? ""), 10) || null,
      cids: a.cids,
      vendedorUid: a.vendedorUid,
      autor: auth.payload?.name || auth.payload?.email || "Ventas",
      email: String(auth.payload?.email || ""),
      rol: a.rol,
    });
    return NextResponse.json({ success: true, metodo: fila, metodos });
  } catch (error: any) {
    if (error instanceof ErrorMetodo) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("PUT /api/ventas/metodo-retiro error:", error?.message);
    return NextResponse.json({ error: "No se pudo guardar el método de retiro" }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth/roles";
import { veTodasLasSedes } from "@/lib/auth/inteligenciaNegocio";
import { SEDES_VALIDAS, sedeDelToken } from "@/lib/auth/sedeRol";
import { OdooUnreachableError } from "@/lib/odoo";
import { ROLES_SEMAFORO, esVendedor } from "@/lib/semaforo-clientes/acceso";
import type { RespuestaCompras } from "@/lib/semaforo-clientes/compras";
import { comprasDe } from "@/lib/semaforo-clientes/comprasDatos";
import { leerConfig } from "@/lib/semaforo-clientes/datos";

export const dynamic = "force-dynamic";

const entero = (v: string | null) => (v !== null && /^\d{1,9}$/.test(v) ? Number(v) : null);

/**
 * GET /api/semaforo-clientes/compras?sede=9|10|7|todas&vendedor=<uid>|cliente=<id>
 * Qué compra cada cliente por marca y por producto, y hace cuánto no lo compra.
 * El vendedor recibe siempre lo de su cartera; los demás dicen de qué vendedor
 * (0 = sin vendedor) o de qué cliente. Mismas sedes que el Semáforo.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRoles(request, ROLES_SEMAFORO);
  if (auth.error) return auth.error;
  const payload = auth.payload!;
  const rol = String(payload.role || "").toLowerCase().trim();
  const sp = request.nextUrl.searchParams;
  const mal = (error: string, status = 400) => NextResponse.json({ error }, { status });

  const propio = esVendedor(rol);
  const uid = Number(payload.uid) || null;
  if (propio && !uid) return mal("Tu usuario no tiene vendedor en Odoo", 403);

  const fija = veTodasLasSedes(rol) ? null : sedeDelToken(payload);
  if (!veTodasLasSedes(rol) && !fija && !propio) return mal("Tu usuario no tiene sede asignada", 403);
  const pedida = sp.get("sede");
  const sedes = fija
    ? [fija]
    : !pedida || pedida === "todas"
      ? [...SEDES_VALIDAS]
      : SEDES_VALIDAS.filter((s) => s === Number(pedida));
  if (!sedes.length) return mal("Sede inválida");

  const clienteId = entero(sp.get("cliente"));
  const vendedor = propio ? uid : entero(sp.get("vendedor"));
  if (clienteId === null && vendedor === null) return mal("Elige un vendedor o un cliente");

  try {
    const { config } = await leerConfig();
    const partes = await Promise.all(
      sedes.map((cid) =>
        comprasDe(cid, clienteId !== null ? { clienteId } : { vendedorId: vendedor || null }, config, propio ? uid! : undefined),
      ),
    );
    const hay = partes.filter((p): p is RespuestaCompras => !!p);
    if (!hay.length) return mal("No encontramos ese cliente en tu cartera", 404);
    return NextResponse.json({
      hoy: hay[0].hoy,
      desde: hay[0].desde,
      marcas: hay.flatMap((p) => p.marcas),
      productos: hay.flatMap((p) => p.productos),
      sinSmartbit: hay.some((p) => p.sinSmartbit),
    } satisfies RespuestaCompras);
  } catch (e: any) {
    console.error("[semaforo-clientes/compras]", e?.message);
    return NextResponse.json(
      { error: "No se pudo leer Odoo. Intenta de nuevo.", odooCaido: e instanceof OdooUnreachableError },
      { status: 502 },
    );
  }
}

import { NextResponse } from "next/server";

/**
 * Cron de KPIs (server.js, Mié/Vie 20:00 Caracas): después de llamar aquí
 * server.js emite `kpis_updated` por Socket.io para que el Stoplight recargue.
 *
 * Todavía no calcula nada: lo de antes era el ejemplo de la plantilla
 * (llamaba a Odoo con una firma que no existe, fallaba siempre y no guardaba
 * ningún valor). Los KPI del Stoplight se calculan al abrirlo. Si algún día
 * hay KPI que se guarden aquí, van en este GET.
 */
export async function GET(request: Request) {
  // 1. Verificación de Seguridad
  //
  // El chequeo de CRON_SECRET va primero y aparte a propósito. Sin la variable
  // configurada, la comparación de abajo queda contra la cadena literal
  // "Bearer undefined", que es un header que cualquiera puede mandar: el
  // endpoint quedaba abierto a internet y con él el recálculo de KPIs contra
  // Odoo. Pasó de verdad en el entorno de prueba, que respondía 200 a
  // `Authorization: Bearer undefined`. Mejor no arrancar que arrancar abierto.
  if (!process.env.CRON_SECRET) {
    console.error("[cron-kpis] CRON_SECRET no está configurado");
    return new NextResponse("Cron no configurado", { status: 500 });
  }

  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return new NextResponse("No autorizado", { status: 401 });
  }

  console.log(`[${new Date().toISOString()}] Cron de KPIs: no hay KPI que calcular aquí.`);
  return NextResponse.json({ success: true, message: "Proceso completado" });
}

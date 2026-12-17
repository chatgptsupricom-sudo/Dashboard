/**
 * Pedidos facturados sin método de retiro (ticket #11): reglas puras, sin base
 * ni Odoo (chequeo: node scripts/check-metodo-facturados.cjs). Los datos y los
 * avisos están en lib/ventas/metodoFacturados.ts.
 */

/** Solo lo facturado en estos días: lo más viejo queda en la pantalla, sin avisar. */
export const DIAS_AVISO = 15;
/** El correo espera esto desde que el panel lo ve: el vendedor suele cargarlo al momento. */
export const ESPERA_CORREO_MIN = 10;
/** Una factura creada antes de esto no manda correo (lo que ya estaba al prender el aviso). */
export const HORAS_CORREO = 72;

/**
 * Desde qué día es obligatorio el método en cada sede, de `METODO_RETIRO_DESDE`
 * ("9=2027-01-11,10=2027-02-01"). Sin fecha, o antes de ese día, la sede no se
 * avisa. `hoy` = YYYY-MM-DD. Lo mal escrito se ignora y sale en `malos`.
 */
export function leerArranques(texto: string | undefined, hoy: string): { vigentes: Map<number, string>; malos: string[] } {
  const vigentes = new Map<number, string>();
  const malos: string[] = [];
  for (const parte of (texto || "").split(",").map((x) => x.trim()).filter(Boolean)) {
    const m = /^(7|9|10)\s*=\s*(\d{4}-\d{2}-\d{2})$/.exec(parte);
    const d = m && new Date(`${m[2]}T00:00:00Z`);
    if (!m || !d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== m[2]) malos.push(parte);
    else if (m[2] <= hoy) vigentes.set(Number(m[1]), m[2]);
  }
  return { vigentes, malos };
}

/** Tiene una factura (`invoice_date`) del día de arranque de su sede o posterior. */
export function facturadoDesde(facturas: { fecha: string | null }[], arranque: string | undefined): boolean {
  return !!arranque && facturas.some((f) => !!f.fecha && f.fecha >= arranque);
}

export type FacturadoSinMetodo = {
  sale_id: number;
  pedido: string;
  cliente: string;
  company_id: number;
  vendedor_uid: number | null;
  vendedor: string;
  facturas: string[];
  /** Creación en Odoo (UTC, "YYYY-MM-DD HH:mm:ss") de su primera factura de la ventana. */
  facturado_at: string;
};

type Venta = { id: number; name: string; partner_id: [number, string] | false; user_id: [number, string] | false; company_id: [number, string]; invoice_ids: number[] };
type Factura = { id: number; name: string; create_date: string };
type Orden = { id: number; sale_id: [number, string] | false };

/**
 * Los pedidos con factura vigente y alguna orden de despacho que todavía no
 * tiene egreso en el panel. `conMetodo` no se mira aquí: la lista de Odoo se
 * guarda un minuto y el método se comprueba en cada lectura.
 */
export function facturadosPorDespachar(ventas: Venta[], facturas: Factura[], ordenes: Orden[], conEgreso: Set<number>): FacturadoSinMetodo[] {
  const porId = new Map(facturas.map((f) => [f.id, f]));
  const porSalir = new Set(ordenes.filter((o) => o.sale_id && !conEgreso.has(o.id)).map((o) => (o.sale_id as [number, string])[0]));
  return ventas
    .filter((v) => porSalir.has(v.id))
    .flatMap((v) => {
      const suyas = v.invoice_ids
        .map((id) => porId.get(id))
        .filter((f): f is Factura => !!f)
        .sort((a, b) => a.create_date.localeCompare(b.create_date));
      if (!suyas.length) return [];
      return [
        {
          sale_id: v.id,
          pedido: v.name,
          cliente: v.partner_id ? v.partner_id[1] : "",
          company_id: v.company_id[0],
          vendedor_uid: v.user_id ? v.user_id[0] : null,
          vendedor: v.user_id ? v.user_id[1].trim() : "",
          facturas: suyas.map((f) => f.name),
          facturado_at: suyas[0].create_date,
        },
      ];
    })
    .sort((a, b) => a.facturado_at.localeCompare(b.facturado_at));
}

const ms = (utc: string) => new Date(`${utc.slice(0, 19).replace(" ", "T")}Z`).getTime();

/** Si un pedido recién visto entra al correo, o ya estaba así de antes. */
export function entraAlCorreo(p: Pick<FacturadoSinMetodo, "facturado_at">, ahora: Date): boolean {
  return ahora.getTime() - ms(p.facturado_at) <= HORAS_CORREO * 3_600_000;
}

/** Un correo por vendedor con todos sus pedidos; los que no tienen vendedor, juntos (uid 0). */
export function porVendedor(pedidos: FacturadoSinMetodo[]): Map<number, FacturadoSinMetodo[]> {
  const m = new Map<number, FacturadoSinMetodo[]>();
  for (const p of pedidos) {
    const uid = p.vendedor_uid ?? 0;
    m.set(uid, [...(m.get(uid) || []), p]);
  }
  return m;
}

/** A quién va y quién en copia. Sin correo del vendedor (retirado, sin usuario), a la gerencia. */
export function destinatarios(vendedor: string | null, gerentes: string[]): { para: string; copias: string[] } | null {
  const norm = (c: string) => c.trim().toLowerCase();
  const g = [...new Set(gerentes.map(norm).filter((c) => c.includes("@")))];
  const v = vendedor && vendedor.includes("@") ? norm(vendedor) : null;
  const para = v ?? g[0];
  if (!para) return null;
  return { para, copias: g.filter((c) => c !== para) };
}

/** Dónde tiene "Método de retiro" cada rol: el vendedor en lo suyo; asistente y gerencia, la de la sede. */
export function rutaMetodoRetiro(rol: string): string {
  return ["asistente de ventas", "gerencia de ventas"].includes(rol.toLowerCase().trim()) ? "/gerente_venta/metodo-retiro" : "/vendedores/metodo-retiro";
}

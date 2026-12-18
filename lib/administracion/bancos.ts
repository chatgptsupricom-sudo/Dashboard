import * as XLSX from "xlsx";
import { db, query } from "@/lib/db";
import { callOdooRPCComo, callOdooRPCEstricto } from "@/lib/odoo";
import { SEDES_VALIDAS } from "@/lib/auth/sedeRol";
import { CORTE_ODOO } from "@/lib/smartbit";
import {
  ampliar,
  ArchivoIlegible,
  bloquesEstado,
  clienteDelArchivo,
  diaDeCarpeta,
  huella,
  leerConIA,
} from "@/lib/administracion/binance";
import {
  armarEstado,
  cruzarBanco,
  DIAS_CRUCE_EXACTO,
  cuentaSugerida,
  emparejarViejas,
  errorPagos,
  MAX_REDONDEO,
  errorPeriodo,
  leerFilasExcel,
  montoPorNotaBancaribe,
  celular58,
  mismaReferencia,
  esOtroSerialBancaribe,
  serialDeLinea,
  ajustePermitido,
  destinoPorApunte,
  saldosDelMes,
  sinCopiasEntreArchivos,
  parejasDevueltas,
  posiblesDuplicados,
  aTasaUno,
  pendientesCierre,
  type ApunteDeCobro,
  type ComprobanteBanco,
  type ContrapartePendiente,
  type EstadoLeido,
  type FilaEstado,
  type LineaCierreOdoo,
  type MovPanel,
  type Movimiento,
  type PagoOdoo,
  type VerificacionApi,
} from "@/lib/administracion/bancosCruce";
import { claveTransferencia, credencialesMercantil, verificarEnMercantil } from "@/lib/administracion/mercantil";

/**
 * Conciliacion bancaria (rol Administracion), como la de Binance pero por
 * cuenta de banco = diario de Odoo con extractos por archivo. En Valencia y
 * Caracas los extractos no se cargan en Odoo (el ultimo es de abril-2026), pero
 * Cuentas por Cobrar si registra cada cobro (`account.payment`) con la
 * referencia del banco: el cruce es estado de cuenta <-> cobros de Odoo <->
 * comprobantes de los clientes (`cruzarBanco`).
 *
 * El estado de cuenta en Excel/CSV (Banesco, Mercantil...) se lee sin IA
 * (`leerFilasExcel`); una captura o PDF lo lee la IA, como en Binance. Tablas
 * `banco_estados`, `banco_movimientos`, `banco_comprobantes` y
 * `banco_amarres` (se crean solas). Un movimiento se identifica por su huella
 * (cuenta, dia, referencia, monto, saldo, descripcion): la misma fila en dos
 * archivos que se solapan es una sola, y borrar uno no borra la del otro.
 */

const DIA_MS = 86400_000;
const sumarDias = (dia: string, n: number) => new Date(Date.parse(dia) + n * DIA_MS).toISOString().slice(0, 10);

// ---------- Tablas ----------

let tablasListas = false;
async function ensureTablas() {
  if (tablasListas) return;
  await db.execute(`
    CREATE TABLE IF NOT EXISTS banco_estados (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      journal_id INT NOT NULL,
      archivo_nombre VARCHAR(200) NOT NULL DEFAULT '',
      archivo_mime VARCHAR(100) NOT NULL DEFAULT '',
      archivo LONGBLOB NOT NULL,
      archivo_sha CHAR(64) NOT NULL,
      desde DATE NOT NULL,
      hasta DATE NOT NULL,
      filas INT NOT NULL DEFAULT 0,
      saltos INT NOT NULL DEFAULT 0,
      subido_por VARCHAR(190) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX (journal_id, desde),
      INDEX (archivo_sha)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS banco_movimientos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      estado_id INT NOT NULL,
      journal_id INT NOT NULL,
      fecha DATE NOT NULL,
      referencia VARCHAR(60) NOT NULL DEFAULT '',
      descripcion VARCHAR(255) NOT NULL DEFAULT '',
      monto DECIMAL(20,2) NOT NULL,
      saldo DECIMAL(20,2) NULL,
      huella CHAR(64) NOT NULL,
      INDEX (journal_id, fecha),
      INDEX (huella),
      INDEX (estado_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS banco_comprobantes (
      id INT AUTO_INCREMENT PRIMARY KEY,
      company_id INT NOT NULL,
      journal_id INT NOT NULL,
      referencia VARCHAR(60) NOT NULL,
      monto DECIMAL(20,2) NOT NULL,
      moneda VARCHAR(12) NOT NULL DEFAULT '',
      fecha DATE NOT NULL,
      cuenta_origen VARCHAR(30) NOT NULL DEFAULT '',
      banco VARCHAR(80) NOT NULL DEFAULT '',
      motivo VARCHAR(255) NOT NULL DEFAULT '',
      cliente VARCHAR(200) NOT NULL DEFAULT '',
      movimiento_huella CHAR(64) NULL,
      archivo_nombre VARCHAR(200) NOT NULL DEFAULT '',
      archivo_mime VARCHAR(60) NOT NULL,
      archivo LONGBLOB NOT NULL,
      archivo_sha CHAR(64) NOT NULL,
      subido_por VARCHAR(190) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ref (journal_id, referencia, monto),
      INDEX (journal_id, fecha),
      INDEX (archivo_sha)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Columnas que llegaron despues: la verificacion en el banco por la API
  // (Mercantil) y el cobro de Odoo registrado desde el panel.
  const { rows: cols } = await query("SHOW COLUMNS FROM banco_comprobantes");
  const hay = new Set(cols.map((c: any) => c.Field));
  const nuevas: [string, string][] = [
    ["api_estado", "VARCHAR(20) NULL"],
    ["api_detalle", "TEXT NULL"],
    ["api_clave", "VARCHAR(100) NULL"],
    ["api_at", "DATETIME NULL"],
    ["odoo_pago_id", "INT NULL"],
    ["odoo_registrado_por", "VARCHAR(190) NULL"],
    ["odoo_registrado_at", "DATETIME NULL"],
    // Pago Movil: lo dice la IA (NULL = comprobante de antes, no se sabe) y el celular de quien pago como se ve.
    ["pago_movil", "TINYINT NULL"],
    ["telefono_origen", "VARCHAR(30) NULL"],
  ];
  for (const [col, tipo] of nuevas) {
    if (!hay.has(col)) await db.execute(`ALTER TABLE banco_comprobantes ADD COLUMN ${col} ${tipo}`);
  }
  if (!hay.has("api_clave")) await db.execute("ALTER TABLE banco_comprobantes ADD INDEX idx_api_clave (journal_id, api_clave)");
  // Movimiento <-> cobro de Odoo amarrado a mano.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS banco_amarres (
      huella CHAR(64) PRIMARY KEY,
      journal_id INT NOT NULL,
      pago_odoo_id INT NOT NULL,
      hecho_por VARCHAR(190) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_pago (pago_odoo_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Movimiento conciliado en Odoo desde el panel (aprobado por una persona): la linea de extracto que se creo.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS banco_conciliaciones (
      huella CHAR(64) PRIMARY KEY,
      journal_id INT NOT NULL,
      st_line_id INT NOT NULL,
      pago_odoo_id INT NULL,
      detalle VARCHAR(255) NOT NULL DEFAULT '',
      aprobado_por VARCHAR(190) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX (journal_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Pares de movimientos que se anulan entre si (una salida que el banco devolvio): quedan conciliados en el panel
  // sin crear nada en Odoo, porque no hay cuenta contra la cual llevarlos. Una fila por movimiento.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS banco_anulados (
      huella CHAR(64) PRIMARY KEY,
      journal_id INT NOT NULL,
      pareja CHAR(64) NOT NULL,
      motivo VARCHAR(255) NOT NULL DEFAULT '',
      aprobado_por VARCHAR(190) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX (journal_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Lineas viejas de Odoo que se deshicieron y borraron desde el panel para rehacerlas (registro).
  await db.execute(`
    CREATE TABLE IF NOT EXISTS banco_deshechos (
      id INT AUTO_INCREMENT PRIMARY KEY,
      journal_id INT NOT NULL,
      st_line_id INT NOT NULL,
      asiento VARCHAR(60) NOT NULL DEFAULT '',
      fecha DATE NOT NULL,
      monto DECIMAL(20,2) NOT NULL,
      descripcion VARCHAR(255) NOT NULL DEFAULT '',
      contra VARCHAR(255) NOT NULL DEFAULT '',
      diferencial DECIMAL(20,2) NOT NULL DEFAULT 0,
      hecho_por VARCHAR(190) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX (journal_id, fecha)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Que se hizo con los asientos de diferencial al deshacer (llego despues).
  const { rows: colsDes } = await query("SHOW COLUMNS FROM banco_deshechos LIKE 'diferencial_modo'");
  if (!colsDes.length) await db.execute("ALTER TABLE banco_deshechos ADD COLUMN diferencial_modo VARCHAR(10) NOT NULL DEFAULT ''");
  // Por que se desconcilio (lo escribe quien lo hace; llego despues).
  const { rows: colsMot } = await query("SHOW COLUMNS FROM banco_deshechos LIKE 'motivo'");
  if (!colsMot.length) await db.execute("ALTER TABLE banco_deshechos ADD COLUMN motivo VARCHAR(500) NOT NULL DEFAULT ''");
  // Meses cerrados: conciliados y cuadrados con Odoo, ya no se tocan. Reabrir deja la fila (historial).
  await db.execute(`
    CREATE TABLE IF NOT EXISTS banco_cierres (
      id INT AUTO_INCREMENT PRIMARY KEY,
      journal_id INT NOT NULL,
      company_id INT NOT NULL,
      mes CHAR(7) NOT NULL,
      sin_movimientos TINYINT NOT NULL DEFAULT 0,
      saldo_banco DECIMAL(20,2) NOT NULL,
      saldo_libros DECIMAL(20,2) NOT NULL,
      cerrado_por VARCHAR(190) NOT NULL DEFAULT '',
      cerrado_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      reabierto_por VARCHAR(190) NULL,
      reabierto_at DATETIME NULL,
      motivo_reapertura VARCHAR(500) NULL,
      INDEX (journal_id, mes)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Si el saldo del banco se escribio a mano al cerrar y cual calculaba el panel (llegaron despues).
  const { rows: colsCierre } = await query("SHOW COLUMNS FROM banco_cierres LIKE 'saldo_manual'");
  if (!colsCierre.length) {
    await db.execute("ALTER TABLE banco_cierres ADD COLUMN saldo_manual TINYINT NOT NULL DEFAULT 0, ADD COLUMN saldo_sugerido DECIMAL(20,2) NULL");
  }
  // Dias sin estado de cuenta que quien cerro confirmo sin movimientos (el estado de cuenta empieza el primer dia con
  // movimientos: Bancamiga BS may-2026 del 08/05; llegaron despues).
  const { rows: colsDias } = await query("SHOW COLUMNS FROM banco_cierres LIKE 'dias_sin_movimientos'");
  if (!colsDias.length) await db.execute("ALTER TABLE banco_cierres ADD COLUMN dias_sin_movimientos VARCHAR(400) NOT NULL DEFAULT ''");
  // detalle llego despues (la tabla pudo crearse sin ella).
  const { rows: colsConc } = await query("SHOW COLUMNS FROM banco_conciliaciones LIKE 'detalle'");
  if (!colsConc.length) await db.execute("ALTER TABLE banco_conciliaciones ADD COLUMN detalle VARCHAR(255) NOT NULL DEFAULT ''");
  // El saldo inicial que declara el estado de cuenta (PDF de Regions: «Beginning Balance» arriba, sin saldo por fila).
  const { rows: colsIni } = await query("SHOW COLUMNS FROM banco_estados LIKE 'saldo_inicial'");
  if (!colsIni.length) await db.execute("ALTER TABLE banco_estados ADD COLUMN saldo_inicial DECIMAL(20,2) NULL");
  tablasListas = true;
}

// ---------- Cuentas (diarios de Odoo) ----------

export type CuentaBanco = { id: number; nombre: string; sede: number; moneda: string; numero: string };

let cacheCuentas: { hasta: number; cuentas: CuentaBanco[] } | null = null;

/**
 * Cuentas de banco de las sedes: diarios tipo banco con extractos por archivo
 * (deja fuera Criptos, IVA retenido, cheques, tarjetas y transitorias).
 */
export async function cuentasBancarias(sedes: number[]): Promise<CuentaBanco[]> {
  if (!cacheCuentas || cacheCuentas.hasta < Date.now()) {
    const diarios = await callOdooRPCEstricto<any[]>(
      "account.journal",
      "search_read",
      [[["type", "=", "bank"], ["bank_statements_source", "=", "file_import"], ["company_id", "in", SEDES_VALIDAS]]],
      { fields: ["name", "company_id", "currency_id", "bank_acc_number"], context: { allowed_company_ids: SEDES_VALIDAS } },
    );
    cacheCuentas = {
      hasta: Date.now() + 10 * 60_000,
      cuentas: (diarios || [])
        .map((d) => ({
          id: d.id,
          nombre: String(d.name || "").trim(),
          sede: Array.isArray(d.company_id) ? d.company_id[0] : 0,
          moneda: Array.isArray(d.currency_id) ? String(d.currency_id[1]) : "",
          numero: String(d.bank_acc_number || "").trim(),
        }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre)),
    };
  }
  return cacheCuentas.cuentas.filter((c) => sedes.includes(c.sede));
}

/** Cuentas de Recibos/Pagos Pendientes del diario (las de sus metodos de pago). */
async function pendientesDelDiario(cuenta: CuentaBanco): Promise<number[]> {
  const metodos = await callOdooRPCEstricto<any[]>(
    "account.payment.method.line",
    "search_read",
    [[["journal_id", "=", cuenta.id]]],
    { fields: ["payment_account_id"], context: { allowed_company_ids: [cuenta.sede] } },
  );
  return [...new Set((metodos || []).map((m) => (Array.isArray(m.payment_account_id) ? m.payment_account_id[0] : 0)).filter(Boolean))];
}

/**
 * Contrapartidas en Recibos/Pagos Pendientes (de las lineas del dominio dado) que quedaron
 * abiertas: su cobro/pago se paso a borrador en Odoo (para cambiarle la tasa o el cliente) y
 * al confirmarlo otra vez no se reconcilio. Odoo sigue marcando la linea conciliada
 * (`is_reconciled` se guarda y no se recalcula). Dic-2026: 40 lineas del panel asi. El monto
 * original y el saldo pendiente van en la moneda del diario.
 */
async function contrapartesAbiertasExtracto(cuenta: CuentaBanco, dominio: any[]): Promise<ContrapartePendiente[]> {
  const pendientes = await pendientesDelDiario(cuenta);
  if (!pendientes.length) return [];
  const lineas = await callOdooRPCEstricto<any[]>(
    "account.move.line",
    "search_read",
    [[...dominio, ["account_id", "in", pendientes], ["reconciled", "=", false], ...SOLO_PUBLICADAS]],
    { fields: ["statement_line_id", "account_id", "amount_currency", "amount_residual", "amount_residual_currency", "partner_id"], context: { allowed_company_ids: [cuenta.sede] } },
  );
  return (lineas || [])
    .filter((l) => Array.isArray(l.statement_line_id))
    .map((l) => {
      const residual = cuenta.moneda ? l.amount_residual_currency : l.amount_residual;
      return {
        stLineId: Number(l.statement_line_id[0]),
        cuenta: Array.isArray(l.account_id) ? String(l.account_id[1] || "") : "",
        cliente: Array.isArray(l.partner_id) ? String(l.partner_id[1] || "") : "",
        monto: Number(l.amount_currency) || 0,
        pendiente: Math.round(Math.abs(Number(residual) || 0) * 100) / 100,
      };
    })
    .filter((a) => a.pendiente >= 0.005);
}

/**
 * Lineas de extracto (del dominio dado) cuya contraparte en Recibos/Pagos Pendientes quedo
 * abierta aunque Odoo las marque conciliadas (ver `contrapartesAbiertasExtracto`).
 */
async function desconciliadasEnOdoo(cuenta: CuentaBanco, dominio: any[]): Promise<Set<number>> {
  const abiertas = await contrapartesAbiertasExtracto(cuenta, [...dominio, ["statement_line_id.is_reconciled", "=", true]]);
  return new Set(abiertas.map((a) => a.stLineId));
}

async function diariosPorCuentaPendiente(cuenta: CuentaBanco) {
  const ctx = { allowed_company_ids: [cuenta.sede] };
  const bancos = await cuentasBancarias([cuenta.sede]);
  const [metodos, empresa, diariosBanco] = await Promise.all([
    callOdooRPCEstricto<any[]>("account.payment.method.line", "search_read",
      [[["journal_id.company_id", "=", cuenta.sede], ["journal_id.type", "=", "bank"]]],
      { fields: ["journal_id", "payment_account_id"], context: ctx }),
    bancos.some((b) => !b.moneda) || !cuenta.moneda
      ? callOdooRPCEstricto<any[]>("res.company", "read", [[cuenta.sede]], { fields: ["currency_id"], context: ctx })
      : [],
    callOdooRPCEstricto<any[]>("account.journal", "search_read",
      [[["company_id", "=", cuenta.sede], ["type", "=", "bank"]]], { fields: ["default_account_id"], context: ctx }),
  ]);
  const monedaEmpresa = String(empresa?.[0]?.currency_id?.[1] || "");
  const bancosPorId = new Map(bancos.map((b) => [b.id, { id: b.id, moneda: b.moneda || monedaEmpresa }]));
  // Un diario sin extractos que lleva a la misma cuenta del banco que uno del panel es ese banco con otro nombre
  // (Caracas: «Deposito / Transferencia Banesco» = Banesco 3049, los dos con 1.01.02.002 y 1.01.02.002R).
  const cuentaDeDiario = new Map<number, number>();
  for (const d of diariosBanco || []) if (d.default_account_id) cuentaDeDiario.set(d.id, d.default_account_id[0]);
  const bancoPorCuenta = new Map<number, number>();
  for (const b of bancos) {
    const c = cuentaDeDiario.get(b.id);
    if (c) bancoPorCuenta.set(c, b.id);
  }
  const diarios = new Map<number, { id: number; moneda: string; disponibleEnPanel: boolean }[]>();
  for (const metodo of metodos || []) {
    const pendiente = metodo.payment_account_id?.[0];
    const propio = metodo.journal_id?.[0];
    const alias = bancoPorCuenta.get(cuentaDeDiario.get(propio) ?? 0);
    const diarioId = bancosPorId.has(propio) ? propio : alias ?? propio;
    if (!diarioId || !pendiente) continue;
    // Un diario sin extractos puede ser el origen del cobro, pero no el banco de destino.
    const banco = bancosPorId.get(diarioId);
    const grupo = diarios.get(pendiente) ?? [];
    if (grupo.some((b) => b.id === diarioId)) continue;
    grupo.push({ id: diarioId, moneda: banco?.moneda ?? "", disponibleEnPanel: !!banco });
    diarios.set(pendiente, grupo);
  }
  const pendientes = [...diarios].filter(([, bancos]) => bancos.some((b) => b.id === cuenta.id)).map(([id]) => id);
  return { diarios, pendientes, moneda: cuenta.moneda || monedaEmpresa };
}

const camposCobroDiario = ["journal_id", "outstanding_account_id", "currency_id", "payment_type", "is_internal_transfer", "amount"];

async function apuntesPendientesDeCobros(cuenta: CuentaBanco, pagos: number[], pendientes: number[]) {
  const porPago = new Map<number, ApunteDeCobro[]>();
  if (!pagos.length || !pendientes.length) return porPago;
  const apuntes = await callOdooRPCEstricto<ApunteDeCobro[]>("account.move.line", "search_read",
    [[["company_id", "=", cuenta.sede], ["payment_id", "in", pagos], ["account_id", "in", pendientes], ["parent_state", "=", "posted"]]],
    { fields: ["payment_id", "account_id", "currency_id", "amount_currency", "reconciled"], context: { allowed_company_ids: [cuenta.sede] } });
  for (const apunte of apuntes || []) {
    if (!apunte.payment_id) continue;
    const [id] = apunte.payment_id;
    const grupo = porPago.get(id) ?? [];
    grupo.push(apunte);
    porPago.set(id, grupo);
  }
  return porPago;
}

/**
 * Lo que espera su linea del banco en Odoo, en el diario y el periodo:
 * - cobros (monto +) y pagos (monto -), tambien las transferencias internas
 *   (cambios de bolivares a Criptos, entre bancos propios), sin borradores ni
 *   anulados. Si se reclasificó el apunte de un cobro a otro banco, conserva
 *   su ID y memo, y aparece en el diario de la cuenta de pendientes.
 * - asientos contables que dejaron algo sin conciliar en las cuentas de pendientes
 *   del diario sin ser un pago (devolucion de viaticos, tasa de aduana, intereses,
 *   un pago por error...). Van con id NEGATIVO (= -id del apunte, account.move.line)
 *   para no chocar con los ids de account.payment.
 */
async function pagosOdoo(cuenta: CuentaBanco, desde: string, hasta: string): Promise<PagoOdoo[]> {
  const ctx = { allowed_company_ids: [cuenta.sede] };
  const { diarios, pendientes, moneda } = await diariosPorCuentaPendiente(cuenta);
  // En otros diarios solo buscamos cobros con un apunte en una cuenta exclusiva de este banco.
  const exclusivas = pendientes.filter((id) => diarios.get(id)?.length === 1);
  const candidatos = exclusivas.length
    ? await callOdooRPCEstricto<Pick<ApunteDeCobro, "payment_id">[]>("account.move.line", "search_read", [[
      ["company_id", "=", cuenta.sede], ["account_id", "in", exclusivas], ["journal_id", "!=", cuenta.id],
      ["parent_state", "=", "posted"], ["payment_id", "!=", false],
      ["payment_id.payment_type", "=", "inbound"], ["payment_id.is_internal_transfer", "=", false],
      ["date", ">=", desde], ["date", "<=", hasta],
    ]], { fields: ["payment_id"], context: ctx })
    : [];
  const idsOtrosDiarios = [...new Set((candidatos || []).flatMap((a) => a.payment_id ? [a.payment_id[0]] : []))];
  const diarioPago = idsOtrosDiarios.length ? ["|", ["journal_id", "=", cuenta.id], ["id", "in", idsOtrosDiarios]] : [["journal_id", "=", cuenta.id]];
  const [pagos, apuntes] = await Promise.all([
    callOdooRPCEstricto<any[]>(
      "account.payment",
      "search_read",
      [
        [
          ["company_id", "=", cuenta.sede],
          ...diarioPago,
          ["state", "not in", ["draft", "cancel"]],
          ["date", ">=", desde],
          ["date", "<=", hasta],
        ],
      ],
      { fields: ["name", "date", "partner_id", "ref", "is_matched", "amount_company_currency_signed", ...camposCobroDiario], context: ctx },
    ),
    pendientes.length
    ? callOdooRPCEstricto<any[]>(
        "account.move.line",
        "search_read",
        [
          [
            ["account_id", "in", pendientes],
            ["parent_state", "=", "posted"],
            ["reconciled", "=", false],
            ["payment_id", "=", false],
            ["statement_line_id", "=", false],
            ["amount_currency", "!=", 0],
            ["date", ">=", desde],
            ["date", "<=", hasta],
          ],
        ],
        { fields: ["move_id", "date", "amount_currency", "balance", "amount_residual", "amount_residual_currency", "partner_id", "name", "ref", "currency_id", "journal_id"], context: ctx },
      )
    : [],
  ]);
  const apuntesPorPago = await apuntesPendientesDeCobros(cuenta,
    (pagos || []).filter((p) => p.payment_type === "inbound" && !p.is_internal_transfer).map((p) => p.id), [...diarios.keys()]);
  return [
    ...(pagos || []).flatMap((p) => {
      const destino = destinoPorApunte(p, apuntesPorPago.get(p.id) ?? [], diarios);
      if ((destino?.diarioId ?? p.journal_id?.[0]) !== cuenta.id) return [];
      return [{
        id: p.id,
        nombre: String(p.name || ""),
        fecha: String(p.date),
        monto: (Number(p.amount) || 0) * (p.payment_type === "outbound" ? -1 : 1),
        cliente: Array.isArray(p.partner_id) ? String(p.partner_id[1]) : "",
        ref: String(p.ref || ""),
        conciliado: destino?.apunte.reconciled ?? !!p.is_matched,
        admiteCruceExtendido: !!moneda && p.currency_id?.[1] === moneda,
        usd: Number(p.amount_company_currency_signed) || 0,
      }];
    }),
    ...(apuntes || []).map((a) => ({
      id: -a.id,
      nombre: Array.isArray(a.move_id) ? String(a.move_id[1]) : "",
      fecha: String(a.date),
      monto: Number(a.amount_currency) || 0,
      cliente: Array.isArray(a.partner_id) ? String(a.partner_id[1]) : String(a.name || ""),
      ref: String(a.ref || a.name || ""),
      conciliado: false,
      admiteCruceExtendido: !!moneda && a.currency_id?.[1] === moneda && a.journal_id?.[0] === cuenta.id,
      asientoId: Array.isArray(a.move_id) ? Number(a.move_id[0]) : undefined,
      usd: Number(a.balance) || 0,
      residualRedondeo: moneda && a.currency_id?.[1] === moneda && Number(a.amount_residual) === 0
        && Math.abs(Number(a.amount_residual_currency)) === 0.01 && Math.abs(Number(a.amount_currency)) > 0.01
        ? Number(a.amount_residual_currency)
        : undefined,
    })),
  ];
}

/**
 * Lineas del extracto de Odoo que cuentan: las publicadas. Una anulada (Regions abr-2026: las comisiones que Caracas
 * habia sumado por dia, anuladas por duplicadas) seguia emparejando su movimiento como «ya estaba en Odoo».
 */
const SOLO_PUBLICADAS = [["move_id.state", "=", "posted"]];

/** Solo atribuye un residual si Odoo lo vincula directamente a una línea conciliada del extracto visible. */
async function residualesEnExtracto(cuenta: CuentaBanco, pagos: PagoOdoo[], lineas: ReadonlyMap<number, string>) {
  const candidatos = new Map(pagos.filter((p) => p.id < 0 && p.residualRedondeo !== undefined).map((p) => [-p.id, p]));
  const resultado = new Map<number, string>();
  if (!candidatos.size || !lineas.size) return resultado;

  const context = { allowed_company_ids: [cuenta.sede] };
  const ids = [...candidatos.keys()];
  const parciales = await callOdooRPCEstricto<{
    debit_move_id: [number, string];
    credit_move_id: [number, string];
    debit_amount_currency: number;
    credit_amount_currency: number;
  }[]>("account.partial.reconcile", "search_read", [["|", ["debit_move_id", "in", ids], ["credit_move_id", "in", ids]]], {
    fields: ["debit_move_id", "credit_move_id", "debit_amount_currency", "credit_amount_currency"],
    context,
  });
  const contras = new Map<number, Set<number>>();
  for (const parcial of parciales || []) {
    const debito = parcial.debit_move_id[0];
    const credito = parcial.credit_move_id[0];
    const pares = [[debito, credito, parcial.debit_amount_currency], [credito, debito, parcial.credit_amount_currency]];
    for (const [origen, contra, aplicado] of pares) {
      if (!candidatos.has(origen) || !aplicado) continue;
      const grupo = contras.get(origen) ?? new Set<number>();
      grupo.add(contra);
      contras.set(origen, grupo);
    }
  }
  const idsContra = [...new Set([...contras.values()].flatMap((grupo) => [...grupo]))];
  if (!idsContra.length) return resultado;
  const apuntesBanco = await callOdooRPCEstricto<{ id: number; statement_line_id: [number, string] }[]>(
    "account.move.line", "search_read",
    [[["id", "in", idsContra], ["company_id", "=", cuenta.sede], ["statement_line_id", "in", [...lineas.keys()]]]],
    { fields: ["statement_line_id"], context },
  );
  const movimientoPorApunte = new Map((apuntesBanco || []).map((a) => [a.id, lineas.get(a.statement_line_id[0])!]));
  for (const [origen, grupo] of contras) {
    const movimientos = new Set([...grupo].map((id) => movimientoPorApunte.get(id)).filter((mov) => mov !== undefined));
    if (movimientos.size === 1) resultado.set(-origen, [...movimientos][0]);
  }
  return resultado;
}

// ---------- Estado de cuenta ----------

const EXCEL = /\.(xlsx?|csv|html?)$/i;
export const esExcel = (nombre: string) => EXCEL.test(nombre);

const INSTRUCCIONES_ESTADO =
  "Te dan una captura o PDF de un estado de cuenta bancario (movimientos de la cuenta). Devuelve TODAS las filas de " +
  "movimientos, sin inventar ni saltar ninguna, en el orden en que aparecen de arriba a abajo, de TODAS las secciones " +
  "(depositos y creditos, retiros y debitos, cargos/comisiones/'Fees', cheques, transferencias automaticas); filas " +
  "iguales van todas, cada una es un movimiento. La seccion de saldos diarios ('Daily Balance') no son movimientos. Las filas de saldo " +
  "inicial o final, de totales ('Total Debitos', 'Creditos Total', 'Resumen', 'Saldo Final del Periodo') no son " +
  "movimientos. fecha: 'YYYY-MM-DD' (en Venezuela y Panama las fechas son dia/mes/año). " +
  "referencia: el numero de referencia o documento tal cual; si no hay columna de referencia, ''. " +
  "descripcion: el texto completo de la descripcion o concepto. monto: el monto con signo, + si entra a la cuenta " +
  "(credito, abono, deposito) y - si sale (debito, cargo, comision); si solo hay una columna sin signo, ponlo " +
  "positivo. Sin separador de miles: 1.394.295,35 es 1394295.35 y 136,108.70 es 136108.70. saldo: el saldo de esa " +
  "fila y tiene_saldo = true; si no hay columna de saldo, saldo = 0 y tiene_saldo = false. " +
  "Pueden venir varias imagenes: son pedazos seguidos de la misma lista, con un poco de solape; una fila que sale " +
  "en dos pedazos va una sola vez. periodo_desde y periodo_hasta: las fechas 'YYYY-MM-DD' del periodo que cubre el " +
  "estado si lo dice (ej. 'Movimientos del 01/04/2026-30/04/2026', 'Desde ... Hasta ...'); si no lo dice, ''. " +
  "saldo_inicial: el 'Saldo Inicial', 'Saldo Anterior', 'Saldo Mes Anterior', 'Beginning Balance' o 'Previous Balance' del estado y tiene_saldo_inicial = true; si no esta, 0 y false. " +
  "Si no es un estado de cuenta, devuelve la lista vacia.";

const ESQUEMA_ESTADO = {
  type: "object",
  additionalProperties: false,
  required: ["movimientos", "periodo_desde", "periodo_hasta", "saldo_inicial", "tiene_saldo_inicial"],
  properties: {
    periodo_desde: { type: "string" },
    periodo_hasta: { type: "string" },
    saldo_inicial: { type: "number" },
    tiene_saldo_inicial: { type: "boolean" },
    movimientos: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["fecha", "referencia", "descripcion", "monto", "saldo", "tiene_saldo"],
        properties: {
          fecha: { type: "string" },
          referencia: { type: "string" },
          descripcion: { type: "string" },
          monto: { type: "number" },
          saldo: { type: "number" },
          tiene_saldo: { type: "boolean" },
        },
      },
    },
  },
} as const;

const esBancaribe = (cuenta: CuentaBanco) => /\b(?:bancaribe|banco\s+del\s+caribe)\b/i.test(cuenta.nombre);

/** Filas del estado de cuenta: el Excel se lee aca; la captura o el PDF, con la IA. */
async function leerEstado(cuenta: CuentaBanco, datos: Buffer, nombre: string, mime: string): Promise<EstadoLeido> {
  if (esExcel(nombre)) {
    // raw: las fechas y montos llegan como el texto de la celda ("27/10/2026",
    // "+1.394.295,35"); si no, SheetJS lee 2026/10/22 como mes/dia.
    const libro = XLSX.read(datos, { type: "buffer", raw: true });
    for (const hoja of libro.SheetNames) {
      const celdas = XLSX.utils.sheet_to_json<unknown[]>(libro.Sheets[hoja], { header: 1, raw: true, defval: "" });
      const leido = leerFilasExcel(celdas, esBancaribe(cuenta));
      if (leido) return leido;
    }
    throw new ArchivoIlegible("No encontré las columnas Fecha y Monto (o Débito/Crédito) en el archivo");
  }
  const prep = await bloquesEstado(datos, mime);
  const l = await leerConIA(INSTRUCCIONES_ESTADO, ESQUEMA_ESTADO, prep.bloques, "Lee estos movimientos.", 16000);
  const vistas = new Set<string>();
  const filas: FilaEstado[] = [];
  for (const f of Array.isArray(l?.movimientos) ? l.movimientos : []) {
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(f?.fecha)) ? String(f.fecha) : null;
    const monto = Number(f?.monto);
    if (!fecha || !monto) continue;
    // Por si la IA igual devuelve una fila de saldo o de totales.
    if (/saldo (inicial|anterior|final)|(creditos?|debitos?) total|total (de )?(creditos?|debitos?)/i.test(
      `${f.referencia || ""} ${f.descripcion || ""}`.normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
    )) continue;
    const fila: FilaEstado = {
      fecha,
      referencia: String(f.referencia || "").trim().slice(0, 60),
      descripcion: String(f.descripcion || "").replace(/\s+/g, " ").trim().slice(0, 255),
      monto,
      saldo: f.tiene_saldo ? Number(f.saldo) : null,
    };
    // Una fila que cae en el solape de dos franjas sale dos veces: va una. Solo con franjas: en un PDF o una sola
    // captura dos filas iguales son dos cargos (Regions abr-2026: dos «Wire Transfer Email Wire Fee 0.50» el 04/10).
    const llave = JSON.stringify(fila);
    if (prep.bloques.length > 1 && vistas.has(llave)) continue;
    vistas.add(llave);
    filas.push(fila);
  }
  if (!filas.length) throw new ArchivoIlegible("No se leyó ningún movimiento: ¿es un estado de cuenta?");
  // El periodo que dice el estado cuenta como cubierto aunque los primeros o ultimos dias no tengan movimientos
  // (Bancamiga abril: «del 01/04 al 30/04», el primer movimiento es del 07/04). Con saldo inicial y sin periodo,
  // el estado arranca el dia 1 del mes de su primer movimiento.
  const iso = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : null);
  const desde = iso(l?.periodo_desde);
  const hasta = iso(l?.periodo_hasta);
  const dias: string[] = [];
  if (desde && hasta && desde <= hasta) dias.push(desde, hasta);
  else if (l?.tiene_saldo_inicial) dias.push(`${filas.map((f) => f.fecha).sort()[0].slice(0, 7)}-01`);
  const estado = armarEstado(filas, dias);
  if (l?.tiene_saldo_inicial && Number.isFinite(Number(l.saldo_inicial))) estado.saldoInicialDeclarado = Number(l.saldo_inicial);
  return estado;
}

/**
 * Guarda el estado de cuenta de una cuenta: el archivo (su huella evita leerlo
 * dos veces) y sus movimientos con su huella. Una fila identica repetida dentro
 * del mismo archivo (sin saldo) son dos movimientos: lleva su numero de vez.
 */
export async function guardarEstado(
  cuenta: CuentaBanco,
  archivo: { nombre: string; mime: string; datos: Buffer },
  email: string,
) {
  await ensureTablas();
  const sha = huella(archivo.datos);
  const { rows: previo } = await query(
    "SELECT id, saldo_inicial FROM banco_estados WHERE journal_id = ? AND archivo_sha = ? LIMIT 1",
    [cuenta.id, sha],
  );
  if (previo.length) {
    // Un PDF subido antes de guardar el saldo inicial: subirlo otra vez solo le lee ese saldo (los movimientos no se tocan).
    if (previo[0].saldo_inicial === null && !esExcel(archivo.nombre)) {
      const leido = await leerEstado(cuenta, archivo.datos, archivo.nombre, archivo.mime);
      if (leido.saldoInicialDeclarado !== undefined) {
        await query("UPDATE banco_estados SET saldo_inicial = ? WHERE id = ?", [leido.saldoInicialDeclarado, previo[0].id]);
        return { yaEstaba: true as const, saldoInicial: leido.saldoInicialDeclarado };
      }
    }
    return { yaEstaba: true as const };
  }
  const leido = await leerEstado(cuenta, archivo.datos, archivo.nombre, archivo.mime);
  // db.execute y no query(): la auditoria guardaria el archivo entero en sql_params.
  const [res]: any = await db.execute(
    `INSERT INTO banco_estados (company_id, journal_id, archivo_nombre, archivo_mime, archivo, archivo_sha, desde, hasta, filas, saltos, subido_por, saldo_inicial)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      cuenta.sede,
      cuenta.id,
      archivo.nombre.slice(0, 200),
      (archivo.mime || "application/octet-stream").slice(0, 100),
      archivo.datos,
      sha,
      leido.desde,
      leido.hasta,
      leido.filas.length,
      leido.saltos,
      email,
      leido.saldoInicialDeclarado ?? null,
    ],
  );
  const estadoId: number = res.insertId;
  const veces = new Map<string, number>();
  const valores = leido.filas.map((f) => {
    const base = [cuenta.id, f.fecha, f.referencia, f.monto.toFixed(2), f.saldo?.toFixed(2) ?? "", f.descripcion].join("|");
    const n = (veces.get(base) || 0) + 1;
    veces.set(base, n);
    return [estadoId, cuenta.id, f.fecha, f.referencia, f.descripcion, f.monto, f.saldo, huella(Buffer.from(`${base}|${n}`))];
  });
  // Un mes cerrado no recibe movimientos nuevos (los que ya estaban, de un archivo que se solapa, si).
  const cerrados = new Set(await mesesCerrados(cuenta.id));
  const enCerrados = valores.filter((v) => cerrados.has(String(v[2]).slice(0, 7)));
  if (enCerrados.length) {
    const { rows: ya } = await query(
      `SELECT DISTINCT huella FROM banco_movimientos WHERE journal_id = ? AND huella IN (${enCerrados.map(() => "?").join(",")})`,
      [cuenta.id, ...enCerrados.map((v) => v[7])],
    );
    const tenia = new Set(ya.map((r: any) => r.huella));
    const nuevos = enCerrados.filter((v) => !tenia.has(v[7]));
    if (nuevos.length) {
      await db.execute("DELETE FROM banco_estados WHERE id = ?", [estadoId]);
      const meses = [...new Set(nuevos.map((v) => String(v[2]).slice(0, 7)))].join(", ");
      throw new MesCerrado(`El archivo trae ${nuevos.length} movimiento(s) nuevo(s) de ${meses}, que ya está cerrado`);
    }
  }
  for (let i = 0; i < valores.length; i += 200) {
    const tanda = valores.slice(i, i + 200);
    await db.execute(
      `INSERT INTO banco_movimientos (estado_id, journal_id, fecha, referencia, descripcion, monto, saldo, huella)
       VALUES ${tanda.map(() => "(?,?,?,?,?,?,?,?)").join(",")}`,
      tanda.flat(),
    );
  }
  return {
    yaEstaba: false as const,
    filas: leido.filas.length,
    entradas: leido.filas.filter((f) => f.monto > 0).length,
    desde: leido.desde,
    hasta: leido.hasta,
    saltos: leido.saltos,
  };
}

/** Borra un archivo del estado de cuenta y sus movimientos (los que otro archivo tambien trae se quedan). */
export async function borrarEstado(cuenta: CuentaBanco, estadoId: number) {
  await ensureTablas();
  const { rows } = await query(
    `SELECT DISTINCT DATE_FORMAT(fecha, '%Y-%m') AS mes FROM banco_movimientos WHERE estado_id = ? AND journal_id = ?`,
    [estadoId, cuenta.id],
  );
  const cerrados = new Set(await mesesCerrados(cuenta.id));
  const tocados = rows.map((r: any) => r.mes).filter((m: string) => cerrados.has(m));
  if (tocados.length) throw new MesCerrado(`Ese archivo trae movimientos de ${tocados.join(", ")}, que ya está cerrado`);
  await query("DELETE FROM banco_movimientos WHERE estado_id = ? AND journal_id = ?", [estadoId, cuenta.id]);
  await query("DELETE FROM banco_estados WHERE id = ? AND journal_id = ?", [estadoId, cuenta.id]);
}

// ---------- Comprobantes ----------

const INSTRUCCIONES_COMPROBANTE =
  "Te dan la captura o el PDF de un comprobante de una transferencia o pago bancario que un cliente le hizo a la " +
  "empresa (Banesco, Mercantil, pago movil, ACH...). Devuelve SOLO lo que esta en la imagen, sin inventar. " +
  "referencia: el numero de la operacion tal cual ('Referencia', 'Comprobante Nro', 'Nro. de operacion', " +
  "'Numero de confirmacion'); copia cada caracter con cuidado, es lo que se usa para conciliar. " +
  "monto: el monto transferido, sin signo ni separador de miles (USD 136,108.70 es 136108.70; Bs. 1.394.295,35 es " +
  "1394295.35). moneda: USD, VES, EUR... ('Bs.' es VES; '$' es USD). fecha: 'YYYY-MM-DD' de la operacion (dia/mes/año " +
  "si viene con numeros); si no se ve, ''. banco: el banco desde donde se pago. cuenta_origen: los ultimos 4 digitos " +
  "de la cuenta desde la que se pago ('Desde mi cuenta', 'Cuenta origen'); si no se ve, ''. motivo: el motivo, " +
  "concepto o descripcion. pago_movil: true si es un Pago Movil (trae numero celular de origen o destino, o dice " +
  "'Pago Movil'/'Tpago'), false si es una transferencia. telefono_origen: el celular de quien pago tal cual se ve, con " +
  "los asteriscos si viene oculto ('04**-***5239'); si no se ve, ''. Si no es un comprobante de pago, es_comprobante = " +
  "false y lo demas vacio o 0.";

const ESQUEMA_COMPROBANTE = {
  type: "object",
  additionalProperties: false,
  required: [
    "es_comprobante",
    "referencia",
    "monto",
    "moneda",
    "fecha",
    "banco",
    "cuenta_origen",
    "motivo",
    "pago_movil",
    "telefono_origen",
  ],
  properties: {
    es_comprobante: { type: "boolean" },
    referencia: { type: "string" },
    monto: { type: "number" },
    moneda: { type: "string" },
    fecha: { type: "string" },
    banco: { type: "string" },
    cuenta_origen: { type: "string" },
    motivo: { type: "string" },
    pago_movil: { type: "boolean" },
    telefono_origen: { type: "string" },
  },
} as const;

/**
 * Lee el comprobante y lo guarda en la cuenta. Sin fecha en la imagen se toma
 * el dia de la carpeta ("27-10-2026/Cliente.jpg"). La misma referencia y monto
 * en la misma cuenta es el mismo comprobante: se devuelve quien lo subio.
 */
export async function guardarComprobante(
  cuenta: CuentaBanco,
  archivo: { nombre: string; mime: string; datos: Buffer },
  carpeta: string,
  email: string,
) {
  await ensureTablas();
  const sha = huella(archivo.datos);
  const { rows: mismo } = await query(
    "SELECT referencia, subido_por FROM banco_comprobantes WHERE journal_id = ? AND archivo_sha = ? LIMIT 1",
    [cuenta.id, sha],
  );
  if (mismo.length) {
    const r: any = mismo[0];
    return { repetido: `Este archivo ya estaba cargado (referencia ${r.referencia}, ${r.subido_por})` };
  }
  const l = await leerConIA(
    INSTRUCCIONES_COMPROBANTE,
    ESQUEMA_COMPROBANTE,
    [await ampliar(archivo.datos, archivo.mime)],
    "Lee este comprobante.",
    1000,
  );
  const referencia = String(l?.referencia || "").trim().slice(0, 60);
  const monto = Number(l?.monto);
  if (referencia.replace(/[^a-z0-9]/gi, "").length < 4 || !(monto > 0)) {
    throw new ArchivoIlegible(
      `No se leyó un comprobante de pago (referencia: "${referencia || "—"}", monto: ${monto > 0 ? monto : "—"})`,
    );
  }
  let fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(l?.fecha)) ? String(l.fecha) : null;
  if (!fecha) {
    const dia = diaDeCarpeta(carpeta);
    // diaDeCarpeta da las 00:00 de Caracas en UTC: la fecha UTC es ese mismo dia.
    if (dia !== null) fecha = new Date(dia).toISOString().slice(0, 10);
  }
  if (!fecha) throw new ArchivoIlegible("El comprobante no trae la fecha: súbelo dentro de una carpeta con el día (27-10-2026)");
  const cliente = clienteDelArchivo(archivo.nombre);
  try {
    const [res]: any = await db.execute(
      `INSERT INTO banco_comprobantes
         (company_id, journal_id, referencia, monto, moneda, fecha, cuenta_origen, banco, motivo, cliente,
          archivo_nombre, archivo_mime, archivo, archivo_sha, subido_por, pago_movil, telefono_origen)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        cuenta.sede,
        cuenta.id,
        referencia,
        monto,
        String(l?.moneda || "").trim().toUpperCase().slice(0, 12),
        fecha,
        String(l?.cuenta_origen || "").replace(/\D/g, "").slice(-30),
        String(l?.banco || "").trim().slice(0, 80),
        String(l?.motivo || "").trim().slice(0, 255),
        cliente,
        archivo.nombre.slice(0, 200),
        archivo.mime,
        archivo.datos,
        sha,
        email,
        l?.pago_movil ? 1 : 0,
        String(l?.telefono_origen || "").replace(/[^\d*]/g, "").slice(0, 30),
      ],
    );
    const id = res.insertId as number;
    const api = await verificarComprobante(cuenta, id).catch((e: any) => {
      console.error("[bancos] verificar en el banco:", e?.message);
      return null;
    });
    return { id, referencia, monto, fecha, cliente, api };
  } catch (e: any) {
    if (e?.code !== "ER_DUP_ENTRY") throw e;
    const { rows } = await query(
      "SELECT subido_por FROM banco_comprobantes WHERE journal_id = ? AND referencia = ? AND monto = ?",
      [cuenta.id, referencia, monto],
    );
    return { repetido: `La referencia ${referencia} por ${monto} ya estaba cargada (${(rows[0] as any)?.subido_por || ""})` };
  }
}

export async function imagenComprobante(cuenta: CuentaBanco, id: number) {
  await ensureTablas();
  const [rows]: any = await db.execute(
    "SELECT archivo, archivo_mime, archivo_nombre FROM banco_comprobantes WHERE id = ? AND journal_id = ?",
    [id, cuenta.id],
  );
  return rows[0] || null;
}

export async function borrarComprobante(cuenta: CuentaBanco, id: number) {
  await ensureTablas();
  await query("DELETE FROM banco_comprobantes WHERE id = ? AND journal_id = ?", [id, cuenta.id]);
}

// ---------- Verificacion en el banco (API de Mercantil) ----------

/**
 * Consulta el comprobante en el banco y guarda la respuesta. Si la misma
 * transferencia ya la confirmo otro comprobante de la cuenta, queda "duplicado".
 * null si la cuenta no tiene API.
 */
export async function verificarComprobante(
  cuenta: CuentaBanco,
  id: number,
  telefonoManual?: string,
): Promise<VerificacionApi | null> {
  await ensureTablas();
  const cred = await credencialesMercantil(cuenta.id, cuenta.sede);
  if (!cred) return null;
  const { rows } = await query(
    `SELECT referencia, monto, moneda, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, banco, pago_movil, telefono_origen
       FROM banco_comprobantes WHERE id = ? AND journal_id = ?`,
    [id, cuenta.id],
  );
  const c: any = rows[0];
  if (!c) return null;
  const monto = Number(c.monto);
  const telefonos = cred.pm
    ? await celularesCandidatos(cuenta, { referencia: c.referencia, monto, telefono: c.telefono_origen || "" }, telefonoManual)
    : [];
  let v = await verificarEnMercantil(cred, {
    referencia: c.referencia,
    monto,
    moneda: c.moneda,
    fecha: c.fecha,
    banco: c.banco,
    pagoMovil: c.pago_movil === null ? null : !!Number(c.pago_movil),
    telefonos,
  });
  const clave = claveTransferencia(v, c.referencia, monto);
  if (clave) {
    const { rows: otro } = await query(
      "SELECT id, referencia, cliente FROM banco_comprobantes WHERE journal_id = ? AND api_clave = ? AND id <> ? LIMIT 1",
      [cuenta.id, clave, id],
    );
    const o: any = otro[0];
    if (o) v = { ...v, estado: "duplicado", mensaje: `Es la misma transferencia del comprobante ${o.referencia} (${o.cliente || "sin cliente"})` };
  }
  await query(
    "UPDATE banco_comprobantes SET api_estado = ?, api_detalle = ?, api_clave = ?, api_at = NOW() WHERE id = ? AND journal_id = ?",
    [v.estado, JSON.stringify(v), v.estado === "confirmado" ? clave : null, id, cuenta.id],
  );
  return v;
}

/**
 * Celulares posibles de quien hizo un Pago Movil (58 + 10 digitos), en este
 * orden: el que escribieron a mano; el del comprobante si se ve completo; el del
 * cliente del cobro de Odoo con esa referencia y monto; y los clientes de la sede
 * cuyo telefono termina en los digitos que se ven ("04**-***5239" -> 5239).
 */
async function celularesCandidatos(
  cuenta: CuentaBanco,
  c: { referencia: string; monto: number; telefono: string },
  manual?: string,
): Promise<string[]> {
  const delManual = manual ? celular58(manual) : null;
  if (delManual) return [delManual];
  const visto = String(c.telefono || "");
  const completo = visto.includes("*") ? null : celular58(visto);
  const sufijo = /(\d{4,})$/.exec(visto)?.[1] || "";
  const lista: string[] = completo ? [completo] : [];
  const ctx = { allowed_company_ids: [cuenta.sede] };
  const telefonosDe = (p: any) => [p.phone, p.mobile].map((t) => celular58(String(t || ""))).filter(Boolean) as string[];
  try {
    const pagos = await callOdooRPCEstricto<any[]>(
      "account.payment",
      "search_read",
      [[["company_id", "=", cuenta.sede], ["payment_type", "=", "inbound"], ["amount", "=", c.monto]]],
      { fields: ["ref", "partner_id"], limit: 50, order: "date desc", context: ctx },
    );
    const ids = (pagos || [])
      .filter((p) => mismaReferencia(String(p.ref || ""), c.referencia) && Array.isArray(p.partner_id))
      .map((p) => p.partner_id[0]);
    if (ids.length) {
      const partners = await callOdooRPCEstricto<any[]>("res.partner", "read", [ids, ["phone", "mobile"]], { context: ctx });
      for (const p of partners || []) lista.push(...telefonosDe(p));
    }
    if (sufijo) {
      const partners = await callOdooRPCEstricto<any[]>(
        "res.partner",
        "search_read",
        [["|", ["phone", "=like", `%${sufijo}`], ["mobile", "=like", `%${sufijo}`]]],
        { fields: ["phone", "mobile"], limit: 30, context: ctx },
      );
      for (const p of partners || []) lista.push(...telefonosDe(p));
    }
  } catch (e: any) {
    console.warn("[bancos] celulares candidatos:", e?.message);
  }
  return [...new Set(lista)].filter((t) => !sufijo || t.endsWith(sufijo));
}

/** Vuelve a consultar en el banco los comprobantes del periodo que no estan confirmados. */
export async function verificarPendientes(cuenta: CuentaBanco, desdeDia: string, hastaDia: string) {
  const malo = errorPeriodo(desdeDia, hastaDia);
  if (malo) throw new Error(malo);
  await ensureTablas();
  const { rows } = await query(
    `SELECT id FROM banco_comprobantes
      WHERE journal_id = ? AND fecha BETWEEN ? AND ?
        AND (api_estado IS NULL OR api_estado IN ('no_encontrado', 'error', 'sin_telefono'))
      ORDER BY fecha, id`,
    [cuenta.id, desdeDia, hastaDia],
  );
  const resultado: Record<string, number> = {};
  for (const r of rows as any[]) {
    const v = await verificarComprobante(cuenta, r.id);
    if (!v) break;
    resultado[v.estado] = (resultado[v.estado] || 0) + 1;
    // Mercantil caido: no tiene sentido seguir con los demas.
    if (v.estado === "error") break;
  }
  return { revisados: rows.length, resultado };
}

// ---------- Registrar el cobro en Odoo ----------

export type ClienteOdoo = { id: number; nombre: string; rif: string; vendedor: string; vendedorId: number | null };

const aCliente = (p: any): ClienteOdoo => ({
  id: p.id,
  nombre: String(p.name || ""),
  rif: String(p.vat || ""),
  vendedor: Array.isArray(p.user_id) ? String(p.user_id[1]) : "",
  vendedorId: Array.isArray(p.user_id) ? p.user_id[0] : null,
});

/** Clientes de la sede por nombre o RIF (para elegir a quien va el cobro). */
export async function buscarClientes(cuenta: CuentaBanco, texto: string): Promise<ClienteOdoo[]> {
  const t = texto.trim();
  if (t.length < 3) return [];
  const digitos = t.replace(/\D/g, "");
  // Fichas principales (no contactos); un cliente persona natural no es is_company.
  // RIF de 9 digitos: los 8 primeros, asi calza con o sin guiones y con o sin el digito verificador.
  const sinCeros = digitos.replace(/^0+/, "");
  const porDigitos = sinCeros.length === 9 ? sinCeros.slice(0, 8) : digitos.length >= 5 ? sinCeros : t;
  const dominio: any[] = [
    ["parent_id", "=", false],
    "|",
    "|",
    "|",
    ["name", "ilike", t],
    ["vat", "ilike", porDigitos],
    ["phone", "=like", `%${digitos.slice(-7) || t}`],
    ["mobile", "=like", `%${digitos.slice(-7) || t}`],
  ];
  const filas = await callOdooRPCEstricto<any[]>("res.partner", "search_read", [dominio], {
    fields: ["name", "vat", "user_id"],
    limit: 15,
    order: "customer_rank desc, name",
    context: { allowed_company_ids: [cuenta.sede] },
  });
  return (filas || []).map(aCliente);
}

/** Bolivares por dolar (BCV) del dia o del ultimo dia antes con tasa, de la sede de la cuenta. */
async function tasaBcv(sede: number, fecha: string): Promise<number> {
  const filas = await callOdooRPCEstricto<any[]>(
    "res.currency.rate",
    "search_read",
    [[["company_id", "=", sede], ["currency_id.name", "=", "USD"], ["name", "<=", fecha]]],
    { fields: ["inverse_rate"], order: "name desc", limit: 1, context: { allowed_company_ids: [sede] } },
  );
  return Math.round((Number(filas?.[0]?.inverse_rate) || 0) * 100) / 100;
}

/**
 * Cobro de Odoo ya registrado con esa referencia y monto en cualquier diario de
 * la sede (para no registrarlo dos veces): hay cobros de Mercantil cargados en
 * otro diario, como «Deposito / Transferencia Mercantil».
 */
async function cobroExistente(cuenta: CuentaBanco, referencia: string, monto: number, fecha: string) {
  const pagos = await callOdooRPCEstricto<any[]>(
    "account.payment",
    "search_read",
    [
      [
        ["company_id", "=", cuenta.sede],
        ["payment_type", "=", "inbound"],
        ["state", "!=", "cancel"],
        ["amount", "=", monto],
        ["date", ">=", sumarDias(fecha, -30)],
      ],
    ],
    { fields: ["name", "ref", "state", "journal_id"], context: { allowed_company_ids: [cuenta.sede] } },
  );
  return (pagos || []).find((p) => mismaReferencia(String(p.ref || ""), referencia)) || null;
}

type ComprobanteRegistro = {
  id: number;
  referencia: string;
  monto: number;
  fecha: string;
  motivo: string;
  cliente: string;
  api: VerificacionApi;
  odooPagoId: number | null;
};

/** El comprobante si se puede registrar en Odoo, o el motivo por el que no. */
async function comprobanteParaRegistrar(cuenta: CuentaBanco, id: number): Promise<ComprobanteRegistro | { error: string }> {
  await ensureTablas();
  const { rows } = await query(
    `SELECT id, referencia, monto, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, motivo, cliente, api_estado, api_detalle, odoo_pago_id
       FROM banco_comprobantes WHERE id = ? AND journal_id = ?`,
    [id, cuenta.id],
  );
  const r: any = rows[0];
  if (!r) return { error: "Ese comprobante no existe en esta cuenta" };
  if (r.odoo_pago_id !== null) return { error: "Este comprobante ya se registró en Odoo desde el panel" };
  if (r.api_estado !== "confirmado") return { error: "Solo se registra un comprobante que el banco confirmó" };
  const api = JSON.parse(r.api_detalle || "{}") as VerificacionApi;
  const monto = Number(r.monto);
  const fecha = api.fecha || r.fecha;
  const existente = await cobroExistente(cuenta, r.referencia, monto, fecha);
  if (existente) {
    const diario = Array.isArray(existente.journal_id) ? `, diario ${existente.journal_id[1]}` : "";
    return { error: `Ya está en Odoo: ${existente.name} (ref ${existente.ref}${diario})` };
  }
  return { id: r.id, referencia: r.referencia, monto, fecha, motivo: r.motivo, cliente: r.cliente, api, odooPagoId: null };
}

/**
 * Lo que se va a registrar en Odoo, para que lo revisen antes: los mismos campos
 * que llena Cuentas por Cobrar a mano en los cobros de Mercantil (diario, metodo
 * Manual, referencia del banco, tasa propia, descripcion y el vendedor del cliente).
 */
export async function vistaPreviaRegistro(cuenta: CuentaBanco, id: number) {
  const c = await comprobanteParaRegistrar(cuenta, id);
  if ("error" in c) return c;
  // Clientes sugeridos: por la cedula/RIF de quien pago (segun el banco) y por el nombre del archivo.
  const porRif = c.api.pagadorId ? await buscarClientes(cuenta, c.api.pagadorId.replace(/^[A-Z]0*/i, "")) : [];
  const porTelefono = c.api.telefono ? await buscarClientes(cuenta, c.api.telefono) : [];
  const porNombre = c.cliente ? await buscarClientes(cuenta, c.cliente) : [];
  // El nombre que da el banco, sin la forma juridica ("EL BUEN PLATO, C.A." -> "EL BUEN PLATO").
  const pagador = String(c.api.pagador || "").replace(/,?s*(C.?s?A.?|S.?s?A.?|S.?R.?L.?)s*$/i, "").trim();
  const porPagador = pagador ? await buscarClientes(cuenta, pagador) : [];
  const vistos = new Set<number>();
  const sugeridos = [...porTelefono, ...porRif, ...porPagador, ...porNombre].filter((p) => !vistos.has(p.id) && vistos.add(p.id)).slice(0, 10);
  return {
    comprobante: c,
    diario: cuenta.nombre,
    moneda: cuenta.moneda,
    metodo: "Manual",
    tasaBcv: await tasaBcv(cuenta.sede, c.fecha),
    sugeridos,
  };
}

const escaparHtml = (s: string) => s.replace(/[&<>"]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[x]!);

/**
 * Registra el cobro en Odoo y lo confirma, con una nota en el chatter de quien
 * lo aprobo en el panel (en Odoo queda a nombre del usuario de la API). Se marca
 * el comprobante antes de crear (odoo_pago_id = 0): dos clics no crean dos cobros.
 */
export async function registrarCobro(
  cuenta: CuentaBanco,
  id: number,
  datos: { partnerId: number; tasa: number; descripcion: string },
  autor: { nombre: string; email: string },
) {
  const c = await comprobanteParaRegistrar(cuenta, id);
  if ("error" in c) return c;
  const [res]: any = await db.execute(
    "UPDATE banco_comprobantes SET odoo_pago_id = 0, odoo_registrado_por = ? WHERE id = ? AND journal_id = ? AND odoo_pago_id IS NULL",
    [autor.email, id, cuenta.id],
  );
  if (!res.affectedRows) return { error: "Otra persona lo está registrando" };
  const soltar = () =>
    query("UPDATE banco_comprobantes SET odoo_pago_id = NULL, odoo_registrado_por = NULL WHERE id = ? AND odoo_pago_id = 0", [id]);
  const ctx = { allowed_company_ids: [cuenta.sede], company_id: cuenta.sede };
  let pagoId: number;
  try {
    const cliente = (await callOdooRPCEstricto<any[]>("res.partner", "read", [[datos.partnerId], ["name", "user_id"]], { context: ctx }))?.[0];
    if (!cliente) throw new Error("El cliente no existe en Odoo");
    const diario = (await callOdooRPCEstricto<any[]>("account.journal", "read", [[cuenta.id], ["currency_id"]], { context: ctx }))?.[0];
    const metodos = await callOdooRPCEstricto<any[]>(
      "account.payment.method.line",
      "search_read",
      [[["journal_id", "=", cuenta.id], ["payment_type", "=", "inbound"]]],
      { fields: ["name"], context: ctx },
    );
    const metodo = metodos?.find((m) => /manual/i.test(m.name)) || metodos?.[0];
    if (!metodo) throw new Error("El diario no tiene método de pago de entrada");
    const montoUsd = Math.round((c.monto / datos.tasa) * 100) / 100;
    pagoId = (await callOdooRPCEstricto<number>(
      "account.payment",
      "create",
      [
        {
          payment_type: "inbound",
          partner_type: "customer",
          partner_id: datos.partnerId,
          journal_id: cuenta.id,
          payment_method_line_id: metodo.id,
          ...(Array.isArray(diario?.currency_id) ? { currency_id: diario.currency_id[0] } : {}),
          amount: c.monto,
          date: c.fecha,
          ref: c.referencia,
          // Como los registra CxC en el formulario de Odoo: tasa propia del cobro y su importe local en dolares
          // (Odoo lo llena al cambiar la tasa en pantalla, no al crear por la API). Total pagar lo calcula Odoo.
          custom_rate: true,
          tax_today: datos.tasa,
          amount_local: montoUsd,
          amount_ref: c.monto,
          payment_description: `<p>${escaparHtml(datos.descripcion)}</p>`,
          ...(Array.isArray(cliente.user_id) ? { salesperson_id: cliente.user_id[0] } : {}),
        },
      ],
      { context: ctx },
    )) as number;
    if (!pagoId) throw new Error("Odoo no devolvió el cobro creado");
  } catch (e: any) {
    await soltar();
    throw e;
  }
  await query("UPDATE banco_comprobantes SET odoo_pago_id = ?, odoo_registrado_at = NOW() WHERE id = ?", [pagoId, id]);
  let confirmado = true;
  let aviso: string | undefined;
  try {
    await callOdooRPCEstricto("account.payment", "action_post", [[pagoId]], { context: ctx });
  } catch (e: any) {
    confirmado = false;
    aviso = `El cobro quedó en borrador en Odoo: ${String(e?.message || "error").slice(0, 200)}`;
  }
  const a = c.api;
  try {
    await callOdooRPCEstricto("account.payment", "message_post", [[pagoId]], {
      body:
        `Cobro registrado desde el panel (Conciliación bancaria) por ${escaparHtml(autor.nombre || autor.email)} (${escaparHtml(autor.email)}). ` +
        (a.tipo === "pago_movil"
          ? `Verificado en Mercantil: Pago Móvil del ${a.fecha} desde el ${escaparHtml(a.telefono || "—")} (${escaparHtml(a.pagadorId || "—")}), ` +
            `autorización ${escaparHtml(a.autorizacion || "—")}, ref ${escaparHtml(c.referencia)}.`
          : `Verificado en Mercantil: transferencia del ${a.fecha} ${a.hora || ""} de ${escaparHtml(a.pagador || "—")} (${escaparHtml(a.pagadorId || "—")}), ` +
            `ref ${escaparHtml(c.referencia)}, estatus ${a.estatus || "—"}.`),
      message_type: "comment",
      subtype_xmlid: "mail.mt_note",
    });
  } catch (e: any) {
    console.warn("[bancos] sin nota en el chatter:", e?.message);
  }
  const pago = (await callOdooRPCEstricto<any[]>("account.payment", "read", [[pagoId], ["name", "state"]], { context: ctx }).catch(() => null))?.[0];
  return { id: pagoId, nombre: String(pago?.name || ""), estado: String(pago?.state || ""), confirmado, aviso };
}

/** Amarra a mano un comprobante con un movimiento (null = soltarlo). */
export async function amarrarComprobante(cuenta: CuentaBanco, id: number, movimiento: string | null) {
  await ensureTablas();
  await query("UPDATE banco_comprobantes SET movimiento_huella = ? WHERE id = ? AND journal_id = ?", [
    movimiento,
    id,
    cuenta.id,
  ]);
}

/** Amarra a mano un movimiento con un cobro de Odoo (null = soltarlo). Un cobro va con un solo movimiento. */
export async function amarrarPago(cuenta: CuentaBanco, movimiento: string, pagoId: number | null, email: string) {
  await ensureTablas();
  const { rows } = await query(
    "SELECT DATE_FORMAT(MIN(fecha), '%Y-%m-%d') AS fecha FROM banco_movimientos WHERE journal_id = ? AND huella = ?",
    [cuenta.id, movimiento],
  );
  const cerrado = rows[0]?.fecha ? await errorMesCerrado(cuenta.id, rows[0].fecha) : null;
  if (cerrado) throw new MesCerrado(cerrado);
  await query("DELETE FROM banco_amarres WHERE journal_id = ? AND (huella = ? OR pago_odoo_id = ?)", [
    cuenta.id,
    movimiento,
    pagoId ?? 0,
  ]);
  if (pagoId !== null) {
    await query("INSERT INTO banco_amarres (huella, journal_id, pago_odoo_id, hecho_por) VALUES (?,?,?,?)", [
      movimiento,
      cuenta.id,
      pagoId,
      email,
    ]);
  }
}

// ---------- Conciliar en Odoo (con aprobacion) ----------

/**
 * Cuentas que se proponen por sede (codigo en el plan de cuentas). Comisiones:
 * Caracas y Panama "Gastos Bancarios" (la que usa Caracas a mano), Valencia
 * "Comisiones Bancarias" (su 6.07.01.001 es "Debitos Bancarios"). IGTF: Valencia
 * "Gastos De IGTF", Caracas "Comision de IGTF - gastos".
 */
const SUGERIDAS: Record<number, Partial<Record<"comision" | "igtf" | "intereses", string>>> = {
  // Intereses: las que ya usaban en Odoo (Caracas 8.01.1.004 «Ingreso Por Intereses y Rendimientos (BANCOS)»).
  9: { comision: "6.07.01.002", igtf: "6.06.01.014", intereses: "4.03.01.002" },
  10: { comision: "6.07.01.001", igtf: "6.07.01.004", intereses: "8.01.1.004" },
  7: { comision: "6.07.01.001", intereses: "4.03.01.002" },
};

export type CuentaContable = { id: number; codigo: string; nombre: string };

// Por cobrar, por pagar y caja/banco no: necesitan cliente o son la cuenta del propio diario.
const TIPOS_NO_CONTRAPARTIDA = ["asset_receivable", "liability_payable", "asset_cash", "off_balance", "equity_unaffected"];
const cacheContables = new Map<number, { hasta: number; cuentas: CuentaContable[] }>();

/** Cuentas contables de la sede que pueden ser contrapartida de un movimiento del banco. */
export async function cuentasContables(sede: number): Promise<CuentaContable[]> {
  const c = cacheContables.get(sede);
  if (c && c.hasta > Date.now()) return c.cuentas;
  const filas = await callOdooRPCEstricto<any[]>(
    "account.account",
    "search_read",
    [[["company_id", "=", sede], ["deprecated", "=", false], ["account_type", "not in", TIPOS_NO_CONTRAPARTIDA]]],
    { fields: ["code", "name"], order: "code", context: { allowed_company_ids: [sede] } },
  );
  const cuentas = (filas || []).map((f) => ({ id: f.id, codigo: String(f.code || ""), nombre: String(f.name || "") }));
  cacheContables.set(sede, { hasta: Date.now() + 10 * 60_000, cuentas });
  return cuentas;
}

/** La cuenta que se propone para un movimiento sin cobro/pago (comision, IGTF), o null. */
export async function sugeridaPara(cuenta: CuentaBanco, m: { monto: number; descripcion: string; referencia?: string }) {
  const clave = cuentaSugerida(m);
  const codigo = clave && SUGERIDAS[cuenta.sede]?.[clave];
  return codigo ? (await cuentasContables(cuenta.sede)).find((c) => c.codigo === codigo) ?? null : null;
}

/**
 * Odoo con el usuario de las conciliaciones de la sede (ver conciliarEnOdoo):
 * ODOO_CONCILIACION_UID_<sede> + ODOO_CONCILIACION_API_KEY_<sede>, si no las
 * dos sin sede; sin ninguna, el de la API del panel.
 */
function rpc<T>(sede: number, model: string, method: string, args: any[], kwargs: Record<string, any>) {
  const env = (nombre: string) => process.env[`${nombre}_${sede}`] || process.env[nombre] || "";
  const uid = Number(env("ODOO_CONCILIACION_UID")) || 0;
  const key = env("ODOO_CONCILIACION_API_KEY");
  return uid && key ? callOdooRPCComo<T>({ uid, key }, model, method, args, kwargs) : callOdooRPCEstricto<T>(model, method, args, kwargs);
}

/**
 * Contra que se concilia el movimiento: uno o varios cobros/pagos de Odoo, una
 * cuenta contable (comision, IGTF, intereses...), la cuenta de transferencias
 * internas de la sede (movimiento entre cuentas propias) o nada (la linea queda
 * en Odoo para terminarla alla).
 */
export type Destino =
  /** ajustar: corregir en Odoo el monto del unico cobro/pago elegido al del banco (ver ajustarMontoEnOdoo). */
  | { tipo: "pagos"; pagos: number[]; ajustar?: boolean }
  | { tipo: "cuenta"; cuentaId: number }
  /** otraCuenta: el diario de donde salio (entrada) o adonde fue (salida): se registra la transferencia interna. */
  | { tipo: "transferencia"; otraCuenta?: number; tasa?: number }
  | { tipo: "sin_conciliar" };

/**
 * Transferencia interna entre cuentas propias: Odoo la deja en tres asientos con la
 * misma referencia («TRANSF/nnnnn - Send», «- Receive» y «- Exchange Diff») contra la
 * Cuenta Transitoria Diferencial Cambiario, que suma cero en Bs y en USD. Si se corrige
 * el monto de una pata (`ajustarMontoEnOdoo`, a la misma tasa), la transitoria queda con
 * esa diferencia en Bs y su equivalente en USD: las dos pasan al asiento de diferencial de
 * la misma transferencia (Valencia, TRANSF/00001 nov-2026: Bs 1,55; TRANSF/00013: Bs 800,31
 * y $1,66, el diferencial pasó de $456,89 a $458,55). Sin asiento de diferencial o si Odoo
 * no lo deja, devuelve un aviso.
 */
async function cuadrarTransferencia(
  cuenta: CuentaBanco,
  moveId: number,
  autor: { nombre: string; email: string },
): Promise<{ hecho?: string; aviso?: string }> {
  const ctx = { allowed_company_ids: [cuenta.sede], company_id: cuenta.sede };
  const leer = async (modelo: string, dominio: any[], campos: string[]) =>
    (await rpc<any[]>(cuenta.sede, modelo, "search_read", [dominio], { fields: campos, context: ctx })) || [];
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const cifra = (n: number) => n.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const ref = String((await leer("account.move", [["id", "=", moveId]], ["ref"]))[0]?.ref || "").trim();
  const t = /^(TRANSF\/\d+) - (Send|Receive)$/i.exec(ref);
  if (!t) return {};
  const prefijo = t[1];
  // La transitoria es la contrapartida del asiento corregido (la otra linea no es de pendientes del banco).
  const pendientes = new Set(await pendientesDelDiario(cuenta));
  const propias = await leer("account.move.line", [["move_id", "=", moveId]], ["account_id"]);
  const transitoria = propias.map((l) => l.account_id?.[0]).find((a) => a && !pendientes.has(a));
  if (!transitoria) return {};
  const asientos = await leer(
    "account.move",
    [["ref", "=like", `${prefijo} - %`], ["state", "=", "posted"], ["company_id", "=", cuenta.sede]],
    ["name", "ref"],
  );
  const enTransitoria = await leer(
    "account.move.line",
    [["move_id", "in", asientos.map((a) => a.id)], ["account_id", "=", transitoria]],
    ["amount_currency", "balance"],
  );
  const bs = r2(enTransitoria.reduce((s, l) => s + (Number(l.amount_currency) || 0), 0));
  const usd = r2(enTransitoria.reduce((s, l) => s + (Number(l.balance) || 0), 0));
  if (Math.abs(bs) < 0.005) return {};
  const aviso = { aviso: `La transferencia ${prefijo} quedó con Bs ${cifra(bs)} en la cuenta transitoria: ajústalo en Odoo` };
  const exch = asientos.filter((a) => /- Exchange Diff$/i.test(String(a.ref || "")));
  if (exch.length !== 1) return aviso;
  const e = exch[0];
  const lineas = await leer("account.move.line", [["move_id", "=", e.id]], ["account_id", "amount_currency", "balance", "matched_debit_ids", "matched_credit_ids"]);
  const deTransitoria = lineas.find((l) => l.account_id?.[0] === transitoria);
  if (lineas.length !== 2 || !deTransitoria || lineas.some((l) => (l.matched_debit_ids || []).length || (l.matched_credit_ids || []).length)) {
    return aviso;
  }
  // La diferencia (Bs y USD) sale de la transitoria y va a la otra linea del diferencial (8.01.01.002).
  const comandos = (signo: number) =>
    lineas.map((l) => [
      1,
      l.id,
      {
        amount_currency: r2(Number(l.amount_currency) + signo * (l.id === deTransitoria.id ? -bs : bs)),
        balance: r2(Number(l.balance) + signo * (l.id === deTransitoria.id ? -usd : usd)),
      },
    ]);
  const antes = Math.abs(Number(deTransitoria.amount_currency) || 0);
  try {
    await rpc(cuenta.sede, "account.move", "button_draft", [[e.id]], { context: ctx });
    try {
      await rpc(cuenta.sede, "account.move", "write", [[e.id], { line_ids: comandos(1) }], { context: ctx });
      await rpc(cuenta.sede, "account.move", "action_post", [[e.id]], { context: ctx });
    } catch (err) {
      await rpc(cuenta.sede, "account.move", "write", [[e.id], { line_ids: comandos(0) }], { context: ctx }).catch(() => null);
      await rpc(cuenta.sede, "account.move", "action_post", [[e.id]], { context: ctx }).catch(() => null);
      throw err;
    }
  } catch (err: any) {
    return { aviso: `${aviso.aviso} (Odoo no dejó cambiar ${e.name}: ${String(err?.message || err).slice(0, 160)})` };
  }
  const despues = r2(Math.abs(Number(deTransitoria.amount_currency) - bs));
  const usdAntes = Math.abs(Number(deTransitoria.balance) || 0);
  const usdDespues = r2(Math.abs(Number(deTransitoria.balance) - usd));
  const enUsd = Math.abs(usd) >= 0.005 ? ` y de $${cifra(usdAntes)} a $${cifra(usdDespues)}` : "";
  try {
    await rpc(cuenta.sede, "account.move", "message_post", [[e.id]], {
      body:
        `Diferencial ajustado desde el panel (Conciliación bancaria) por ${escaparHtml(autor.nombre || autor.email)} ` +
        `(${escaparHtml(autor.email)}): de Bs ${cifra(antes)} a ${cifra(despues)}${enUsd}, porque el monto de la transferencia ` +
        `${escaparHtml(prefijo)} se corrigió al del banco. Así la cuenta transitoria queda en cero en Bs y en USD.`,
      message_type: "comment",
      subtype_xmlid: "mail.mt_note",
      context: ctx,
    });
  } catch {
    // la nota es informativa
  }
  return { hecho: `${e.name}: diferencial de Bs ${cifra(antes)} a ${cifra(despues)}${enUsd}, transitoria en cero` };
}

/**
 * Corrige en Odoo el monto de un cobro/pago (o del asiento de un apunte, id
 * negativo) para que sea el del movimiento del banco, cuando difieren poco
 * (`ajustePermitido`: hasta 1 %, un error al escribirlo; Valencia, BANES/2026/00002
 * Bs 95.698,45 y el banco 95.700,00, nov-2026). Lo pide una persona al aprobar.
 * - Cobro/pago: borrador, monto nuevo (y su USD a la misma tasa acordada) y
 *   confirmar: la moneda dual rehace los apuntes con la tasa del pago.
 * - Asiento: solo uno de dos lineas; las dos pasan al monto nuevo con la misma tasa.
 * Si ya esta aplicado a facturas (Caracas, IVA25/2026/07/0037: la linea de Clientes
 * aplicada a la factura, Bs 7.785,16 contra 7.785,15 del banco), se suelta antes
 * (pasarlo a borrador lo suelta igual) y se vuelve a aplicar a las mismas facturas
 * despues; el USD no cambia. No se toca si ya esta conciliado con el banco o si lo
 * aplicado tiene diferencial cambiario. Un mes con fecha de bloqueo lo frena Odoo.
 * Si Odoo falla a mitad, se intenta dejarlo como estaba. Deja nota en el chatter.
 * Devuelve el error o el texto de lo que se cambio.
 */
async function ajustarMontoEnOdoo(
  cuenta: CuentaBanco,
  id: number,
  mov: { fecha: string; referencia: string; monto: number },
  autor: { nombre: string; email: string },
): Promise<{ error: string } | { hecho: string; aviso?: string }> {
  const ctx = { allowed_company_ids: [cuenta.sede], company_id: cuenta.sede };
  const leer = async (modelo: string, dominio: any[], campos: string[]) =>
    (await rpc<any[]>(cuenta.sede, modelo, "search_read", [dominio], { fields: campos, context: ctx })) || [];
  const nuevo = Math.round(Math.abs(mov.monto) * 100) / 100;
  const cifra = (n: number) => n.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nota = async (modelo: string, resId: number, nombre: string, antes: number) => {
    try {
      await rpc(cuenta.sede, modelo, "message_post", [[resId]], {
        body:
          `Monto corregido desde el panel (Conciliación bancaria) por ${escaparHtml(autor.nombre || autor.email)} ` +
          `(${escaparHtml(autor.email)}): de ${cifra(antes)} a ${cifra(nuevo)}, el del movimiento del banco del ${mov.fecha}, ` +
          `ref ${escaparHtml(mov.referencia || "—")}. Se corrige porque al empezar a usar el sistema no dejaba cambiar la tasa ` +
          "y por eso no se llegaba a registrar el monto exacto del banco.",
        message_type: "comment",
        subtype_xmlid: "mail.mt_note",
        context: ctx,
      });
    } catch {
      // la nota es informativa: el monto ya quedo corregido
    }
    return { hecho: `${nombre}: monto corregido de ${cifra(antes)} a ${cifra(nuevo)}` };
  };
  type Aplicada = { cuenta: number; otra: number; nombre: string; monto: number };
  /** Lo que el asiento tiene aplicado fuera de la linea que espera al banco (sus facturas), para volver a aplicarlo. */
  const aplicadas = async (moveId: number, esDelBanco: (l: any) => boolean): Promise<{ error: string } | { pares: Aplicada[] }> => {
    const ls = await leer("account.move.line", [["move_id", "=", moveId]], ["account_id", "matched_debit_ids", "matched_credit_ids"]);
    const conciliada = (l: any) => (l.matched_debit_ids || []).length || (l.matched_credit_ids || []).length;
    if (ls.some((l) => esDelBanco(l) && conciliada(l))) return { error: "ya está conciliado con el banco" };
    const ids = [...new Set(ls.flatMap((l) => [...(l.matched_debit_ids || []), ...(l.matched_credit_ids || [])]))];
    if (!ids.length) return { pares: [] };
    const parciales = await leer("account.partial.reconcile", [["id", "in", ids]], ["debit_move_id", "credit_move_id", "exchange_move_id", "debit_amount_currency", "credit_amount_currency"]);
    if (parciales.some((p) => p.exchange_move_id)) return { error: "tiene diferencial cambiario en lo que tiene aplicado: corrige el monto en Odoo" };
    const mias = new Map(ls.map((l) => [l.id, l]));
    return {
      pares: parciales.map((p) => {
        const mia = mias.has(p.debit_move_id[0]) ? p.debit_move_id[0] : p.credit_move_id[0];
        const otra = mia === p.debit_move_id[0] ? p.credit_move_id : p.debit_move_id;
        const monto = Number(mia === p.debit_move_id[0] ? p.debit_amount_currency : p.credit_amount_currency) || 0;
        return { cuenta: mias.get(mia).account_id[0], otra: otra[0], nombre: String(otra[1] || "").split(" ")[0], monto };
      }),
    };
  };
  /** Vuelve a aplicar cada linea a su factura (las lineas pudieron rehacerse: se buscan por cuenta). Devuelve las que fallaron. */
  const reaplicar = async (moveId: number, pares: Aplicada[]) => {
    const fallas: string[] = [];
    for (const p of pares) {
      const l = (await leer("account.move.line", [["move_id", "=", moveId], ["account_id", "=", p.cuenta], ["reconciled", "=", false]], ["id"]))[0];
      if (!l) {
        fallas.push(p.nombre);
        continue;
      }
      try {
        await rpc(cuenta.sede, "account.move.line", "reconcile", [[l.id, p.otra]], { context: ctx });
      } catch {
        // reconcile() puede devolver algo que el JSON-RPC no sabe mandar aunque lo haya hecho: se mira en Odoo.
        const hechas = await leer("account.move.line", [["id", "in", [l.id, p.otra]], ["matching_number", "!=", false]], ["id"]);
        if (hechas.length < 2) fallas.push(p.nombre);
      }
    }
    return fallas;
  };
  const avisoReaplicar = (fallas: string[]) =>
    fallas.length ? `No se pudo volver a aplicar a ${fallas.join(", ")}: aplícalo en Odoo` : undefined;

  if (id > 0) {
    const p = (
      await leer("account.payment", [["id", "=", id]], ["name", "journal_id", "state", "amount", "payment_type", "custom_rate", "tax_today", "move_id", "outstanding_account_id"])
    )[0];
    if (!p) return { error: "Ese cobro/pago no existe en Odoo" };
    if (!Array.isArray(p.journal_id) || p.journal_id[0] !== cuenta.id) return { error: `${p.name} es de otro diario` };
    if (p.state !== "posted") return { error: `${p.name} no está confirmado en Odoo` };
    const antes = Number(p.amount) || 0;
    // Ya esta en el monto del banco (un reintento despues de corregirlo): nada que hacer.
    if (Math.abs(antes - nuevo) < 0.005) return { hecho: "" };
    if (!ajustePermitido(mov.monto, p.payment_type === "inbound" ? antes : -antes)) {
      return { error: `${p.name} es por ${cifra(antes)} y el banco por ${cifra(nuevo)}: solo se corrige una diferencia de hasta 1 %` };
    }
    const pendiente = Array.isArray(p.outstanding_account_id) ? p.outstanding_account_id[0] : 0;
    const ap = await aplicadas(p.move_id[0], (l) => l.account_id?.[0] === pendiente);
    if ("error" in ap) return { error: `${p.name} ${ap.error}` };
    // Aplicado a varias facturas por mas que el banco (PREGIO/2026/00071 de Caracas: 561,50 + 0,10 a dos facturas): al
    // volver a aplicarlo Odoo lo regresa al monto de antes. Hay que quitar lo aplicado de mas en Odoo primero.
    // Con una sola factura si funciona (PBANES/2026/01641 de Valencia, dic-2026): queda aplicado el monto del banco
    // y la factura con la diferencia por cobrar.
    const aplicado = Math.round(ap.pares.reduce((t, x) => t + Math.abs(x.monto), 0) * 100) / 100;
    if (ap.pares.length > 1 && aplicado > nuevo + 0.005) {
      return {
        error:
          `${p.name} está aplicado por ${cifra(aplicado)} a ${ap.pares.map((x) => x.nombre).join(", ")} y el banco es ${cifra(nuevo)}: ` +
          "quita en Odoo lo aplicado de más y vuelve a intentarlo",
      };
    }
    const tasa = p.custom_rate && Number(p.tax_today) > 0 ? Number(p.tax_today) : null;
    const valores = (monto: number) => ({ amount: monto, ...(tasa ? { amount_local: Math.round((monto / tasa) * 100) / 100 } : {}) });
    await rpc(cuenta.sede, "account.payment", "action_draft", [[id]], { context: ctx });
    try {
      await rpc(cuenta.sede, "account.payment", "write", [[id], valores(nuevo)], { context: ctx });
      await rpc(cuenta.sede, "account.payment", "action_post", [[id]], { context: ctx });
    } catch (e) {
      try {
        await rpc(cuenta.sede, "account.payment", "write", [[id], valores(antes)], { context: ctx });
        await rpc(cuenta.sede, "account.payment", "action_post", [[id]], { context: ctx });
        await reaplicar(p.move_id[0], ap.pares);
      } catch {
        throw new Error(`${String((e as Error)?.message || e)} — y ${p.name} quedó en borrador en Odoo: confírmalo allá`);
      }
      throw e;
    }
    const ahora = (await leer("account.payment", [["id", "=", id]], ["amount", "state"]))[0];
    const fallas = ahora?.state === "posted" ? await reaplicar(p.move_id[0], ap.pares) : [];
    if (ahora?.state !== "posted" || Math.abs(Number(ahora.amount) - nuevo) > 0.005) {
      return { error: `Odoo no dejó ${p.name} en ${cifra(nuevo)}: revísalo allá` };
    }
    return { ...(await nota("account.payment", id, p.name, antes)), aviso: avisoReaplicar(fallas) };
  }

  // Apunte de un asiento contable (id negativo).
  const apunte = (await leer("account.move.line", [["id", "=", -id]], ["move_id", "amount_currency", "balance", "account_id"]))[0];
  if (!apunte) return { error: "Ese asiento no existe en Odoo" };
  if (!(await pendientesDelDiario(cuenta)).includes(apunte.account_id?.[0])) {
    return { error: `${apunte.move_id?.[1] || "Ese asiento"} no está en una cuenta de pendientes de este banco` };
  }
  const asiento = (await leer("account.move", [["id", "=", apunte.move_id[0]]], ["name", "state", "move_type", "line_ids"]))[0];
  const nombre = String(asiento?.name || apunte.move_id[1] || "");
  if (!asiento || asiento.move_type !== "entry" || asiento.state !== "posted") return { error: `${nombre} no es un asiento contable publicado` };
  const lineas = await leer("account.move.line", [["move_id", "=", asiento.id]], ["amount_currency", "balance"]);
  if (lineas.length !== 2) return { error: `${nombre} tiene ${lineas.length} líneas: corrige el monto en Odoo` };
  const ap = await aplicadas(asiento.id, (l) => l.id === -id);
  if ("error" in ap) return { error: `${nombre} ${ap.error}` };
  const antesAc = Number(apunte.amount_currency) || 0;
  if (Math.abs(Math.abs(antesAc) - nuevo) < 0.005) return { hecho: "" };
  if (!ajustePermitido(mov.monto, antesAc)) {
    return { error: `${nombre} es por ${cifra(Math.abs(antesAc))} y el banco por ${cifra(nuevo)}: solo se corrige una diferencia de hasta 1 %` };
  }
  // Misma tasa: el USD de cada linea se escala en la misma proporcion (la linea del banco se crea despues a esa tasa).
  const factor = nuevo / Math.abs(antesAc);
  const montos = (f: number) =>
    lineas.map((l) => [1, l.id, { amount_currency: Math.round(Number(l.amount_currency) * f * 100) / 100, balance: Math.round(Number(l.balance) * f * 100) / 100 }]);
  // Que cuadre al centimo: la otra linea es la contraria de la del apunte.
  const cuadrar = (cmds: any[]) => {
    const [a, b] = cmds[0][1] === -id ? [cmds[0], cmds[1]] : [cmds[1], cmds[0]];
    b[2] = { amount_currency: -a[2].amount_currency, balance: -a[2].balance };
    return cmds;
  };
  await rpc(cuenta.sede, "account.move", "button_draft", [[asiento.id]], { context: ctx });
  try {
    await rpc(cuenta.sede, "account.move", "write", [[asiento.id], { line_ids: cuadrar(montos(factor)) }], { context: ctx });
    await rpc(cuenta.sede, "account.move", "action_post", [[asiento.id]], { context: ctx });
  } catch (e) {
    try {
      await rpc(cuenta.sede, "account.move", "write", [[asiento.id], { line_ids: montos(1) }], { context: ctx });
      await rpc(cuenta.sede, "account.move", "action_post", [[asiento.id]], { context: ctx });
      await reaplicar(asiento.id, ap.pares);
    } catch {
      throw new Error(`${String((e as Error)?.message || e)} — y ${nombre} quedó en borrador en Odoo: publícalo allá`);
    }
    throw e;
  }
  const fallas = await reaplicar(asiento.id, ap.pares);
  const ahora = (await leer("account.move.line", [["id", "=", -id]], ["amount_currency", "parent_state"]))[0];
  if (ahora?.parent_state !== "posted" || Math.abs(Math.abs(Number(ahora.amount_currency)) - nuevo) > 0.005) {
    return { error: `Odoo no dejó ${nombre} en ${cifra(nuevo)}: revísalo allá` };
  }
  const hecho = (await nota("account.move", asiento.id, nombre, Math.abs(antesAc))).hecho;
  // Si es una pata de una transferencia interna, su diferencial absorbe la diferencia en Bs (ver cuadrarTransferencia).
  const t = await cuadrarTransferencia(cuenta, asiento.id, autor).catch((e: any) => ({
    hecho: undefined,
    aviso: `No se pudo revisar la cuenta transitoria de la transferencia: ${String(e?.message || e).slice(0, 160)}`,
  }));
  return { hecho: [hecho, t.hecho].filter(Boolean).join("; "), aviso: [avisoReaplicar(fallas), t.aviso].filter(Boolean).join(" ") || undefined };
}

/**
 * Concilia en Odoo un movimiento del estado de cuenta cuando una persona lo
 * aprueba en la pantalla: crea su linea de extracto en el diario con la
 * contrapartida del `destino` y, si son cobros/pagos, la concilia con sus lineas
 * en la cuenta de "Pagos/Recibos Pendientes" (todas a la vez: un movimiento que
 * paga varios cobros, o un cobro que entro en varias partes), como se hace a mano
 * en Odoo. Una transferencia se concilia con la otra pata si ya esta (misma
 * moneda, monto contrario, +-5 dias). "sin_conciliar" deja la linea contra la
 * cuenta de suspenso del diario, para terminarla en la conciliacion de Odoo.
 *
 * `unique_import_id` = "panel-<huella>": Odoo no deja crear dos veces la misma
 * linea y un reintento la reusa. No crea la linea si Odoo ya tiene una importada
 * del mismo dia y monto en el diario (esa se concilia en Odoo). Se deshace en
 * Odoo (romper conciliacion y borrar la linea).
 *
 * En Odoo lo hace el usuario de la sede (`ODOO_CONCILIACION_UID_<sede>` con su
 * API key `ODOO_CONCILIACION_API_KEY_<sede>`: Valencia Victor, Caracas Adriana): queda a su nombre y Odoo revisa sus permisos
 * (necesita Contabilidad y no estar en «Restricciones de Usuario (Supricom)»,
 * que no deja tocar dias pasados). Sin las dos, el usuario de la API del panel.
 */
/**
 * Lineas del extracto de Odoo que el panel creo para un movimiento que sigue en el estado de cuenta. Las demas
 * lineas del panel quedaron huerfanas: su movimiento se borro con su archivo y, al volver a subir el estado de
 * cuenta, el movimiento tiene otra huella (Caracas, Bancamiga BS may-2026: se volvieron a aprobar 7 y quedaron
 * conciliados dos veces). Esas cuentan como «ya estaba en Odoo».
 */
async function lineasLigadas(journalId: number): Promise<Set<number>> {
  await ensureTablas();
  const { rows } = await query(
    `SELECT c.st_line_id FROM banco_conciliaciones c
      WHERE c.journal_id = ? AND EXISTS (SELECT 1 FROM banco_movimientos m WHERE m.journal_id = c.journal_id AND m.huella = c.huella)`,
    [journalId],
  );
  return new Set(rows.map((r: any) => Number(r.st_line_id)));
}

export type Anulado = { pareja: { id: string; fecha: string; monto: number; referencia: string }; motivo: string; por: string; el: string };

/** Movimientos anulados entre si en la cuenta, con su pareja. Si la pareja ya no esta (se quito su archivo), no cuenta. */
async function anuladosDeCuenta(journalId: number): Promise<Map<string, Anulado>> {
  const { rows } = await query(
    `SELECT a.huella, a.pareja, a.motivo, a.aprobado_por, a.created_at,
            DATE_FORMAT(p.fecha, '%Y-%m-%d') AS fecha, p.monto, p.referencia
       FROM banco_anulados a
       JOIN banco_movimientos p ON p.id = (SELECT MIN(id) FROM banco_movimientos WHERE journal_id = a.journal_id AND huella = a.pareja)
      WHERE a.journal_id = ?`,
    [journalId],
  );
  return new Map(
    rows.map((r: any) => [
      String(r.huella),
      {
        pareja: { id: String(r.pareja), fecha: String(r.fecha), monto: Number(r.monto), referencia: String(r.referencia || "") },
        motivo: String(r.motivo || ""),
        por: String(r.aprobado_por || ""),
        el: new Date(r.created_at).toISOString(),
      },
    ]),
  );
}

/**
 * Anula entre si dos movimientos del estado de cuenta que se cancelan (una transferencia que el banco devolvio:
 * sale y vuelve a entrar el mismo monto). Quedan conciliados en el panel y no se crea nada en Odoo: el saldo del
 * banco no cambia y en Odoo no hay cuenta contra la cual llevarlos (lo decidio el contador, dic-2026).
 */
export async function anularEntreSi(cuenta: CuentaBanco, huellas: [string, string], motivo: string, email: string): Promise<{ error: string } | { ok: true }> {
  await ensureTablas();
  if (huellas[0] === huellas[1]) return { error: "Elige dos movimientos distintos" };
  const { rows } = await query(
    `SELECT huella, DATE_FORMAT(MIN(fecha), '%Y-%m-%d') AS fecha, MIN(monto) AS monto
       FROM banco_movimientos WHERE journal_id = ? AND huella IN (?, ?) GROUP BY huella`,
    [cuenta.id, huellas[0], huellas[1]],
  );
  if (rows.length !== 2) return { error: "Alguno de los dos movimientos ya no está en el estado de cuenta" };
  const [a, b] = rows as any[];
  if (Math.round((Number(a.monto) + Number(b.monto)) * 100) !== 0) return { error: "Solo se anulan dos movimientos del mismo monto, uno que sale y otro que entra" };
  for (const r of rows as any[]) {
    const cerrado = await errorMesCerrado(cuenta.id, r.fecha);
    if (cerrado) return { error: cerrado };
  }
  const usados = await query(
    `SELECT huella FROM banco_conciliaciones WHERE journal_id = ? AND huella IN (?, ?)
     UNION SELECT huella FROM banco_amarres WHERE journal_id = ? AND huella IN (?, ?)
     UNION SELECT huella FROM banco_anulados WHERE journal_id = ? AND huella IN (?, ?)`,
    [cuenta.id, ...huellas, cuenta.id, ...huellas, cuenta.id, ...huellas],
  );
  if (usados.rows.length) return { error: "Alguno de los dos ya está conciliado, amarrado a un cobro/pago o anulado" };
  const texto = motivo.trim().slice(0, 255);
  await query(
    "INSERT INTO banco_anulados (huella, journal_id, pareja, motivo, aprobado_por) VALUES (?,?,?,?,?), (?,?,?,?,?)",
    [huellas[0], cuenta.id, huellas[1], texto, email, huellas[1], cuenta.id, huellas[0], texto, email],
  );
  return { ok: true };
}

/** Deshace la anulacion de un movimiento y de su pareja: los dos vuelven a quedar por conciliar. */
export async function deshacerAnulacion(cuenta: CuentaBanco, huella: string): Promise<{ error: string } | { ok: true }> {
  await ensureTablas();
  const { rows } = await query(
    `SELECT a.huella, DATE_FORMAT(MIN(m.fecha), '%Y-%m-%d') AS fecha
       FROM banco_anulados a LEFT JOIN banco_movimientos m ON m.journal_id = a.journal_id AND m.huella = a.huella
      WHERE a.journal_id = ? AND (a.huella = ? OR a.pareja = ?) GROUP BY a.huella`,
    [cuenta.id, huella, huella],
  );
  if (!rows.length) return { error: "Ese movimiento no está anulado" };
  for (const r of rows as any[]) {
    const cerrado = r.fecha ? await errorMesCerrado(cuenta.id, r.fecha) : null;
    if (cerrado) return { error: cerrado };
  }
  await query("DELETE FROM banco_anulados WHERE journal_id = ? AND (huella = ? OR pareja = ?)", [cuenta.id, huella, huella]);
  return { ok: true };
}

/** Diarios de banco y caja de la sede, menos el de la cuenta: la otra pata de una transferencia interna. */
export async function otrasCuentasDeLaSede(cuenta: CuentaBanco): Promise<{ id: number; nombre: string; moneda: string }[]> {
  const diarios =
    (await callOdooRPCEstricto<any[]>(
      "account.journal",
      "search_read",
      [[["type", "in", ["bank", "cash"]], ["company_id", "=", cuenta.sede], ["id", "!=", cuenta.id]]],
      { fields: ["name", "currency_id"], context: { allowed_company_ids: [cuenta.sede] } },
    )) || [];
  return diarios
    .map((d) => ({ id: d.id, nombre: String(d.name || "").trim(), moneda: Array.isArray(d.currency_id) ? String(d.currency_id[1]) : "" }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
}

export async function conciliarEnOdoo(
  cuenta: CuentaBanco,
  huellaMov: string,
  destino: Destino,
  autor: { nombre: string; email: string },
): Promise<{ error: string } | { stLineId: number; asiento: string; aviso?: string }> {
  await ensureTablas();
  const { rows } = await query(
    `SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, referencia, descripcion, monto
       FROM banco_movimientos WHERE journal_id = ? AND huella = ? LIMIT 1`,
    [cuenta.id, huellaMov],
  );
  const mov = rows[0];
  if (!mov) return { error: "Ese movimiento ya no está en el estado de cuenta" };
  const cerrado = await errorMesCerrado(cuenta.id, mov.fecha);
  if (cerrado) return { error: cerrado };
  const anulado = await query("SELECT 1 FROM banco_anulados WHERE journal_id = ? AND huella = ? LIMIT 1", [cuenta.id, huellaMov]);
  if (anulado.rows.length) return { error: "Ese movimiento está anulado con otro en el panel: deshaz la anulación antes de aprobarlo" };
  const monto = Number(mov.monto);
  if (esBancaribe(cuenta) && montoPorNotaBancaribe(mov.descripcion, monto) !== monto) {
    return { error: "El signo del monto no coincide con la nota de Bancaribe. Corrige el extracto cargado antes de aprobar este movimiento." };
  }
  const ctx = { allowed_company_ids: [cuenta.sede], company_id: cuenta.sede };
  const leer = async (modelo: string, dominio: any[], campos: string[]) =>
    (await rpc<any[]>(cuenta.sede, modelo, "search_read", [dominio], { fields: campos, context: ctx })) || [];
  const conciliar = async (ids: number[]) => {
    try {
      await rpc(cuenta.sede, "account.move.line", "reconcile", [ids], { context: ctx });
    } catch (e) {
      // reconcile() puede devolver algo que el JSON-RPC no sabe mandar aunque lo haya hecho: se mira en Odoo.
      const tocadas = await leer("account.move.line", [["id", "in", ids], ["matching_number", "!=", false]], ["id"]);
      if (tocadas.length < ids.length) throw e;
    }
  };

  // Contrapartida y, si son cobros/pagos, sus lineas por conciliar.
  let cuentaId: number | null = null;
  let lineasPago: number[] = [];
  let errorPendiente: string | null = null;
  let partnerId: number | null = null;
  let detalle = "";
  // Tasa (Bs por USD) con que Odoo pasa la linea a dolares (account_dual_currency: custom_tax_today). Sin ella
  // usa la BCV del dia y, contra un cobro registrado a la tasa acordada, la conciliacion deja diferencial
  // cambiario (Valencia abr-2026: ~$30 mil). Con cobros/pagos: la de ellos; si no, la BCV del dia.
  const enBolivares = /VEF|VES|BS/i.test(cuenta.moneda);
  let tasa: number | null = null;
  let ajuste = "";
  let avisoAjuste: string | undefined;
  if (destino.tipo === "transferencia" && destino.otraCuenta) {
    const r = await transferenciaInterna(cuenta, { fecha: mov.fecha, referencia: mov.referencia, descripcion: mov.descripcion, monto }, destino.otraCuenta, destino.tasa ?? null, autor);
    if ("error" in r) return r;
    destino = { tipo: "pagos", pagos: [r.pagoId] };
    ajuste = r.hecho;
  }
  if (destino.tipo === "pagos") {
    const ids = [...new Set(destino.pagos)];
    if (destino.ajustar) {
      if (ids.length !== 1) return { error: "Para corregir el monto en Odoo elige uno solo" };
      const r = await ajustarMontoEnOdoo(cuenta, ids[0], { fecha: mov.fecha, referencia: mov.referencia, monto }, autor);
      if ("error" in r) return r;
      ajuste = r.hecho;
      avisoAjuste = r.aviso;
    }
    // id negativo = apunte de un asiento contable en las cuentas de pendientes (ver pagosOdoo).
    const idsPago = ids.filter((i) => i > 0);
    const idsApunte = ids.filter((i) => i < 0).map((i) => -i);
    const pagos = idsPago.length
      ? await leer(
          "account.payment",
          [["id", "in", idsPago], ["company_id", "=", cuenta.sede]],
          ["name", "state", "partner_id", "move_id", ...camposCobroDiario],
        )
      : [];
    if (pagos.length !== idsPago.length) return { error: "Uno de los pagos no existe en Odoo" };
    const campos = ["amount_residual_currency", "amount_currency", "balance", "move_id", "account_id", "partner_id", "parent_state", "reconciled"];
    const apuntes = idsApunte.length ? await leer("account.move.line", [["id", "in", idsApunte]], campos) : [];
    if (apuntes.length !== idsApunte.length) return { error: "Uno de los asientos no existe en Odoo" };
    if (apuntes.length) {
      const pendientes = new Set(await pendientesDelDiario(cuenta));
      for (const a of apuntes) {
        const nombre = a.move_id?.[1] || `apunte ${a.id}`;
        if (!pendientes.has(a.account_id?.[0])) return { error: `${nombre} no está en una cuenta de pendientes de este banco` };
        if (a.parent_state !== "posted") return { error: `${nombre} no está publicado en Odoo` };
        if (a.reconciled) return { error: `${nombre} ya está conciliado en Odoo` };
        if (Number(a.amount_currency) > 0 !== monto > 0) {
          return { error: `${nombre} es una ${Number(a.amount_currency) > 0 ? "entrada" : "salida"} y el movimiento es una ${monto > 0 ? "entrada" : "salida"}` };
        }
      }
    }
    const cobros = pagos.filter((p) => p.payment_type === "inbound" && !p.is_internal_transfer);
    const diarios = cobros.length ? (await diariosPorCuentaPendiente(cuenta)).diarios : new Map();
    const apuntesPorPago = await apuntesPendientesDeCobros(cuenta, cobros.map((p) => p.id), [...diarios.keys()]);
    const cuentasPago: number[] = [];
    const reasignados = new Map<number, number>();
    for (const p of pagos) {
      const destino = destinoPorApunte(p, apuntesPorPago.get(p.id) ?? [], diarios);
      if ((destino?.diarioId ?? p.journal_id?.[0]) !== cuenta.id) return { error: `${p.name} corresponde a otro banco` };
      if (p.state !== "posted") return { error: `${p.name} no está confirmado en Odoo` };
      if ((p.payment_type === "inbound") !== monto > 0) {
        return { error: `${p.name} es un ${p.payment_type === "inbound" ? "cobro" : "pago"} y el movimiento es una ${monto > 0 ? "entrada" : "salida"}` };
      }
      if (!Array.isArray(p.outstanding_account_id)) return { error: `${p.name} no tiene cuenta de pagos pendientes` };
      if (destino?.apunte.reconciled) return { error: `${p.name} ya está conciliado en Odoo` };
      if (destino) reasignados.set(p.move_id[0], destino.apunte.id);
      cuentasPago.push(destino?.cuentaId ?? p.outstanding_account_id[0]);
    }
    const cuentasPend = new Set([...cuentasPago, ...apuntes.map((a) => a.account_id[0])]);
    if (cuentasPend.size > 1) return { error: "Lo elegido usa cuentas de pendientes distintas: concílialo por separado" };
    cuentaId = [...cuentasPend][0];
    const partners = new Set(
      [...pagos, ...apuntes].map((p) => (Array.isArray(p.partner_id) ? p.partner_id[0] : 0)),
    );
    partnerId = partners.size === 1 ? [...partners][0] || null : null;
    // La localizacion de Venezuela no deja crear la linea del banco con un contacto sin RIF («El Proveedor/Cliente
    // no posee Documento Fiscal»): pasa con las transferencias internas, cuyo contacto es la propia empresa
    // («OFFICE SOLUTIONS CENTER 2004, C.A. - B», sin RIF, nov-2026). El contacto en la linea es solo informativo
    // (la conciliacion va por los apuntes), asi que sin RIF va sin contacto.
    if (partnerId) {
      const p = (await leer("res.partner", [["id", "=", partnerId]], ["vat"]))[0];
      if (!String(p?.vat || "").trim()) partnerId = null;
    }
    const lineasPagos = pagos.length
      ? await leer("account.move.line", [["move_id", "in", pagos.map((p) => p.move_id[0])], ["account_id", "=", cuentaId]], campos)
      : [];
    if (lineasPagos.length !== pagos.length) return { error: "No se encontró la línea de algún pago en la cuenta de pagos pendientes" };
    for (const l of lineasPagos) {
      const apunte = reasignados.get(l.move_id?.[0]);
      if (apunte && (l.id !== apunte || l.reconciled || l.parent_state !== "posted")) {
        return { error: "El apunte del cobro cambió en Odoo. Actualiza la conciliación y vuelve a intentarlo." };
      }
    }
    const lineas = [...lineasPagos, ...apuntes];
    lineasPago = lineas.map((l) => l.id);
    if (enBolivares) {
      // Bolivares cargados como dolares (tasa 1): la linea del banco sale con la tasa de lo elegido y el banco queda
      // inflado en USD (Caracas dic-2026: asiento 2117, 201.250 Bs = $201.250). Se mira cada linea, no el total:
      // junto con un cobro bien cargado la tasa media no baja de 10 (Caracas, IVA25/2026/10/0045 Bs 20.500,03 =
      // $20.500,03 con PBANES de Bs 512.500,80: tasa 25,28, BANES/2026/02352 quedo en $21.081,73 en vez de $604,95).
      const aUno = lineas.find((l) => aTasaUno({ monto: Number(l.amount_currency) || 0, usd: Number(l.balance) || 0 }));
      if (aUno) {
        return { error: `${aUno.move_id?.[1] || "Lo elegido"} está en Odoo a tasa 1 (bolívares cargados como dólares): corrige su tasa en Odoo y vuelve a intentarlo` };
      }
      const bs = lineas.reduce((t, l) => t + Math.abs(Number(l.amount_currency) || 0), 0);
      const usd = lineas.reduce((t, l) => t + Math.abs(Number(l.balance) || 0), 0);
      tasa = usd > 0 ? bs / usd : null;
    }
    const importesPendientes = lineas.map((l) => Math.abs(Number(l.amount_residual_currency) || 0));
    errorPendiente = errorPagos(monto, importesPendientes);
    if (reasignados.size) {
      if (errorPendiente) return { error: errorPendiente };
      const totalPendiente = importesPendientes.reduce((total, importe) => total + importe, 0);
      if (Math.abs(totalPendiente - Math.abs(monto)) >= 0.005) {
        return { error: "Para conciliar un cobro de otro diario, el monto pendiente debe coincidir con el movimiento del banco." };
      }
    }
    detalle = [...pagos.map((p) => p.name), ...apuntes.map((a) => a.move_id?.[1] || "")].join(", ") + (ajuste ? ` (${ajuste})` : "");
  } else if (destino.tipo === "cuenta") {
    const c = (await cuentasContables(cuenta.sede)).find((x) => x.id === destino.cuentaId);
    if (!c) return { error: "Esa cuenta contable no es de la sede o no se puede usar de contrapartida" };
    cuentaId = c.id;
    detalle = `${c.codigo} ${c.nombre}`;
    if (monto < 0 && cuentaSugerida({ monto, descripcion: mov.descripcion, referencia: mov.referencia }) === "comision") {
      // Antes se sumaban las comisiones del mes en un asiento contra Pagos Pendientes: con ese asiento abierto,
      // registrar cada comision a gasto lo duplica. Hay que revertirlo en Odoo primero.
      const metodos = await leer("account.payment.method.line", [["journal_id", "=", cuenta.id]], ["payment_account_id"]);
      const pendientes = [...new Set(metodos.map((x) => x.payment_account_id?.[0]).filter(Boolean))];
      const mes = mov.fecha.slice(0, 7);
      const finMes = new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).toISOString().slice(0, 10);
      const delMes = pendientes.length
        ? await leer(
            "account.move.line",
            [
              ["account_id", "in", pendientes],
              ["parent_state", "=", "posted"],
              ["journal_id.type", "=", "general"],
              ["reconciled", "=", false],
              ["date", ">=", `${mes}-01`],
              ["date", "<=", finMes],
              "|",
              "|",
              ["name", "ilike", "comisi"],
              ["move_id.ref", "ilike", "comisi"],
              ["move_id.ref", "ilike", "debitos%bancarios"],
            ],
            ["move_id", "amount_currency", "ref", "name"],
          )
        : [];
      // Solo frena el asiento que SUMA las comisiones del mes. Un asiento de una sola comision (Caracas registra cada
      // una a mano: 1274, Bs 4.019,67, abr-2026) tiene el monto de un movimiento del banco: ese se concilia contra el
      // asiento (sale de candidato) y no frena a las demas. Tampoco frena el que trae en su referencia el numero de una
      // operacion del estado de cuenta: es la comision de esa operacion, no la suma del mes (Caracas, asiento 1263
      // ref 13324667894, Bs 6.619,08, la comision del cambio a Dora Gutierrez: frenaba todas las de abril, nov-2026).
      const { rows: movsMes } = await query(
        `SELECT monto, descripcion, referencia FROM banco_movimientos WHERE journal_id = ? AND fecha BETWEEN ? AND ?`,
        [cuenta.id, `${mes}-01`, finMes],
      );
      // Cualquier salida del mes, no solo las que dicen «comisión»: el banco no siempre la nombra así (Caracas, asiento
      // 411 «COMISION BANCARIA» Bs 557,90 del 03/08/2026, una sola comisión, frenaba las demás de agosto).
      const montosComision = movsMes.filter((r: any) => Number(r.monto) < 0).map((r: any) => Math.abs(Number(r.monto)));
      const refsMes = movsMes.map((r: any) => String(r.referencia || "")).filter(Boolean);
      const deUnaOperacion = (a: any) =>
        (`${a.ref || ""} ${a.name || ""}`.match(/\d{6,}/g) || []).some((n) => refsMes.some((r: string) => mismaReferencia(r, n)));
      const sumas = delMes.filter(
        (a) => !deUnaOperacion(a) && !montosComision.some((x: number) => Math.abs(x - Math.abs(Number(a.amount_currency) || 0)) < 0.01),
      );
      if (sumas.length) {
        const a = sumas[0];
        return {
          error:
            `${mes} ya tiene en Odoo un asiento que suma las comisiones del mes contra Pagos Pendientes (asiento ${a.move_id?.[1] || ""}` +
            `${a.ref ? `, ref. ${a.ref}` : ""}, ${Math.abs(Number(a.amount_currency) || 0).toLocaleString("es-VE", { minimumFractionDigits: 2 })}): ` +
            "si se aprueban una por una, el gasto queda dos veces. Revérsalo en Odoo primero (o, si es la comisión de una sola operación, " +
            "concíliala en Odoo contra su movimiento).",
        };
      }
    }
  } else if (destino.tipo === "transferencia") {
    const cia = (await leer("res.company", [["id", "=", cuenta.sede]], ["transfer_account_id"]))[0];
    if (!Array.isArray(cia?.transfer_account_id)) return { error: "La sede no tiene cuenta de transferencias internas en Odoo" };
    cuentaId = cia.transfer_account_id[0];
    detalle = `Transferencia entre cuentas propias (${cia.transfer_account_id[1]})`;
  } else {
    detalle = "Pasado a Odoo sin conciliar";
  }

  if (enBolivares && !tasa) {
    // BCV del dia: la tasa del USD de la sede (rate = USD por 1 Bs).
    const fila = (
      await rpc<any[]>(cuenta.sede, "res.currency.rate", "search_read", [[["currency_id.name", "=", "USD"], ["company_id", "=", cuenta.sede], ["name", "<=", mov.fecha]]], {
        fields: ["rate"],
        order: "name desc",
        limit: 1,
        context: ctx,
      })
    )?.[0];
    tasa = Number(fila?.rate) > 0 ? 1 / Number(fila.rate) : null;
  }
  if (enBolivares && !tasa) return { error: `No se encontró la tasa para el ${mov.fecha}` };

  const importId = `panel-${huellaMov}`;
  let linea = (await leer("account.bank.statement.line", [["unique_import_id", "=", importId]], ["move_id", "state"]))[0];
  // Una linea del panel que cancelaron en Odoo no cuenta: se le libera el unique_import_id para crear otra
  // (Caracas, REGIO/2026/00909, +3.000 del 04/11, cancelada y el panel la seguia dando por conciliada, dic-2026).
  if (linea && linea.state !== "posted") {
    await rpc(cuenta.sede, "account.bank.statement.line", "write", [[linea.id], { unique_import_id: `${importId}-anulada-${linea.id}` }], {
      context: ctx,
    });
    linea = undefined;
  }
  // Si la linea ya existe es un reintento: lo que falta es solo conciliar (o nada).
  if (!linea) {
    if (errorPendiente) return { error: errorPendiente };
    // Ya hay en Odoo una linea del mismo dia y monto que no es de otro movimiento del estado de cuenta: creada a mano,
    // importada o por el panel con un estado de cuenta que se borro. Crear otra la duplicaria.
    const ligadas = await lineasLigadas(cuenta.id);
    const candidatas = (
      await leer("account.bank.statement.line", [["journal_id", "=", cuenta.id], ["date", "=", mov.fecha], ["amount", "=", monto], ...SOLO_PUBLICADAS], [
        "move_id",
        "unique_import_id",
        "ref",
        "payment_ref",
      ])
    ).filter((l) => !ligadas.has(l.id));
    const serialActual = String(mov.referencia || "").trim();
    const otrosSeriales = new Set<string>();
    if (esBancaribe(cuenta) && candidatas.length && serialActual) {
      const otras = await query(
        "SELECT DISTINCT referencia FROM banco_movimientos WHERE journal_id = ? AND fecha = ? AND monto = ? AND huella <> ?",
        [cuenta.id, mov.fecha, monto, huellaMov],
      );
      for (const fila of otras.rows) otrosSeriales.add(String(fila.referencia || "").trim());
    }
    const importada = candidatas.find((l) => !esOtroSerialBancaribe(serialActual, serialDeLinea(l.ref, l.payment_ref), otrosSeriales));
    if (importada) {
      const delPanel = String(importada.unique_import_id || "").startsWith("panel-");
      return {
        error: delPanel
          ? `Este movimiento ya se aprobó antes en el panel (${importada.move_id?.[1] || importada.id}, con un estado de cuenta que se quitó): ya está en Odoo, no hace falta aprobarlo otra vez`
          : `Odoo ya tiene esta línea de extracto (${importada.move_id?.[1] || importada.id}): concíliala en Odoo, o deshazla en «Líneas que ya estaban en Odoo» y apruébala aquí`,
      };
    }
    const id = await rpc<number>(
      cuenta.sede,
      "account.bank.statement.line",
      "create",
      [
        {
          journal_id: cuenta.id,
          date: mov.fecha,
          amount: monto,
          payment_ref: [mov.referencia, mov.descripcion].filter(Boolean).join(" · ").slice(0, 250) || "Movimiento del banco",
          unique_import_id: importId,
          ...(cuentaId ? { counterpart_account_id: cuentaId } : {}),
          ...(partnerId ? { partner_id: partnerId } : {}),
          // Como las lineas que Caracas concilia a mano: tasa propia de la linea.
          ...(tasa ? { custom_tax_today: tasa, custom_rate_auto: true } : {}),
        },
      ],
      { context: ctx },
    );
    if (!id) throw new Error("Odoo no devolvió la línea de extracto");
    linea = (await leer("account.bank.statement.line", [["id", "=", id]], ["move_id"]))[0];
    if (tasa) {
      // Control: si Odoo no la paso a dolares con esa tasa, se borra la linea recien creada y no se concilia.
      const lineas = await leer("account.move.line", [["move_id", "=", linea.move_id[0]]], ["balance"]);
      const usd = Math.max(0, ...lineas.map((l) => Math.abs(Number(l.balance) || 0)));
      const esperado = Math.abs(monto) / tasa;
      if (Math.abs(usd - esperado) > Math.max(0.05, esperado * 0.001)) {
        await rpc(cuenta.sede, "account.bank.statement.line", "unlink", [[id]], { context: ctx });
        return {
          error: `Odoo pasó el movimiento a ${usd.toFixed(2)} USD y con la tasa ${tasa.toFixed(4)} son ${esperado.toFixed(2)} USD: no se concilió, para no generar diferencial cambiario`,
        };
      }
    }
  }
  const asientoId = Array.isArray(linea.move_id) ? linea.move_id[0] : 0;
  const contra = cuentaId
    ? (await leer("account.move.line", [["move_id", "=", asientoId], ["account_id", "=", cuentaId]], ["reconciled", "amount_currency", "currency_id"]))[0]
    : null;
  if (cuentaId && !contra) {
    return { error: "Ese movimiento ya se pasó a Odoo con otra contrapartida: termínalo o deshazlo en Odoo" };
  }

  /**
   * Céntimos que quedan abiertos en pendientes al conciliar un cobro dividido (en Bs; en USD 0): asiento en
   * Operaciones varias contra 1.01.05.005 Retención IVA * Cobrar de la sede (lo pidió el contador, dic-2026) y se concilia.
   */
  const asentarRedondeo = async (residuo: number, residuoUsd: number, texto: string) => {
    const [diario] = await leer("account.journal", [["company_id", "=", cuenta.sede], ["type", "=", "general"], ["code", "=", "MISC"]], ["id"]);
    const [retencion] = await leer("account.account", [["company_id", "=", cuenta.sede], ["code", "=", "1.01.05.005"]], ["id"]);
    if (!diario || !retencion) throw new Error("no está el diario de Operaciones varias o la cuenta 1.01.05.005");
    const moneda = Array.isArray(contra.currency_id) ? contra.currency_id[0] : false;
    const nombre = `Redondeo cobro dividido, ref ${mov.referencia || "—"} del ${mov.fecha}`;
    const linea = (cta: number | null, signo: number) => [0, 0, {
      account_id: cta, name: nombre, currency_id: moneda,
      amount_currency: signo * residuo, balance: signo * residuoUsd,
    }];
    const asiento = await rpc(cuenta.sede, "account.move", "create", [{
      move_type: "entry", journal_id: diario.id, date: mov.fecha, ref: nombre,
      line_ids: [linea(cuentaId, -1), linea(retencion.id, 1)],
    }], { context: ctx });
    const id = Array.isArray(asiento) ? asiento[0] : asiento;
    try {
      await rpc(cuenta.sede, "account.move", "action_post", [[id]], { context: ctx });
    } catch (e) {
      await rpc(cuenta.sede, "account.move", "unlink", [[id]], { context: ctx }).catch(() => null);
      throw e;
    }
    const [pend] = await leer("account.move.line", [["move_id", "=", id], ["account_id", "=", cuentaId]], ["id"]);
    await conciliar([contra.id, pend.id]);
    await rpc(cuenta.sede, "account.move", "message_post", [[id]], {
      body:
        `Redondeo de ${texto} del movimiento del banco del ${mov.fecha} (ref ${escaparHtml(mov.referencia || "—")}): ` +
        `se concilió contra varios cobros que difieren en ${texto} del banco. Se cierra contra Retención IVA * Cobrar ` +
        `para no dejar el céntimo abierto en pendientes. Aprobado en el panel (Conciliación bancaria) por ${escaparHtml(autor.nombre || autor.email)}.`,
      message_type: "comment",
      subtype_xmlid: "mail.mt_note",
    }).catch(() => null);
  };

  let aviso: string | undefined;
  if (destino.tipo === "pagos" && !contra.reconciled) {
    if (errorPendiente) return { error: errorPendiente };
    await conciliar([contra.id, ...lineasPago]);
    const resto = (await leer("account.move.line", [["id", "=", contra.id]], ["amount_residual_currency", "amount_residual", "reconciled"]))[0];
    const residuo = Number(resto?.amount_residual_currency) || 0;
    const centimos = Math.abs(residuo);
    if (lineasPago.length > 1 && !resto?.reconciled && centimos >= 0.005 && centimos <= MAX_REDONDEO + 0.001) {
      const texto = centimos.toFixed(2).replace(".", ",");
      try {
        await asentarRedondeo(residuo, Number(resto?.amount_residual) || 0, texto);
        aviso = `Los ${texto} de redondeo se asentaron contra Retención IVA * Cobrar`;
      } catch (e: any) {
        console.warn("[bancos] redondeo sin asentar:", e?.message);
        aviso = `Quedaron ${texto} de redondeo sin conciliar en la cuenta de pendientes (Odoo no dejó asentarlos: ${e?.message || e})`;
      }
    }
  }
  if (destino.tipo === "transferencia" && !contra.reconciled) {
    // La otra pata: linea de extracto de otro diario en la misma cuenta, misma moneda, monto contrario.
    const dias = (n: number) => new Date(Date.parse(mov.fecha) + n * 86400_000).toISOString().slice(0, 10);
    const otras = await leer(
      "account.move.line",
      [
        ["account_id", "=", cuentaId],
        ["reconciled", "=", false],
        ["parent_state", "=", "posted"],
        ["journal_id", "!=", cuenta.id],
        ["move_id.statement_line_id", "!=", false],
        ["currency_id", "=", Array.isArray(contra.currency_id) ? contra.currency_id[0] : false],
        ["amount_currency", "=", -Number(contra.amount_currency)],
        ["date", ">=", dias(-5)],
        ["date", "<=", dias(5)],
      ],
      ["move_id"],
    );
    if (otras.length === 1) await conciliar([contra.id, otras[0].id]);
    else aviso = otras.length ? "Hay varias posibles contrapartes en la otra cuenta: concílialas en Odoo" : "La otra cuenta todavía no tiene su movimiento: cuando se cargue, se concilian entre sí";
  }

  await query(
    `INSERT INTO banco_conciliaciones (huella, journal_id, st_line_id, pago_odoo_id, detalle, aprobado_por) VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE st_line_id = VALUES(st_line_id), pago_odoo_id = VALUES(pago_odoo_id), detalle = VALUES(detalle),
       aprobado_por = VALUES(aprobado_por), created_at = CURRENT_TIMESTAMP`,
    [huellaMov, cuenta.id, linea.id, destino.tipo === "pagos" ? destino.pagos[0] : null, detalle.slice(0, 255), autor.email],
  );
  try {
    await rpc(cuenta.sede, "account.move", "message_post", [[asientoId]], {
      body:
        `${destino.tipo === "sin_conciliar" ? "Pasado a Odoo" : "Conciliado"} desde el panel (Conciliación bancaria) por ` +
        `${escaparHtml(autor.nombre || autor.email)} (${escaparHtml(autor.email)}): movimiento del banco del ${mov.fecha}, ` +
        `ref ${escaparHtml(mov.referencia || "—")}, ${monto}. ${escaparHtml(detalle)}.`,
      message_type: "comment",
      subtype_xmlid: "mail.mt_note",
    });
  } catch (e: any) {
    console.warn("[bancos] sin nota en el chatter:", e?.message);
  }
  return {
    stLineId: linea.id,
    asiento: Array.isArray(linea.move_id) ? String(linea.move_id[1]) : "",
    aviso: [aviso, avisoAjuste].filter(Boolean).join(" ") || undefined,
  };
}

// ---------- Lineas viejas de Odoo (deshacer y rehacer desde el panel) ----------

export type LineaVieja = {
  id: number;
  fecha: string;
  monto: number;
  descripcion: string;
  asiento: string;
  estado: "con_diferencial" | "conciliada" | "sin_conciliar";
  /** Asientos de los cobros/pagos con que se concilio. */
  contra: string[];
  /** Diferencial cambiario que genero la conciliacion (USD, ingresos - egresos). */
  diferencial: number;
  /** Asientos de diferencial cambiario de su conciliacion. */
  asientosDiferencial: number[];
  /** El estado de cuenta del panel tiene ese movimiento: se puede rehacer desde el panel. */
  enPanel: boolean;
  /** El movimiento del panel que le corresponde (`emparejarViejas`: puede tener el monto distinto si Odoo lo tiene mal cargado). */
  movPanel: MovPanel | null;
};

/**
 * Lineas de extracto de Odoo del diario en el periodo que NO creo el panel
 * (importadas o hechas a mano). Las conciliadas con diferencial cambiario son
 * las "malas" (la linea a BCV contra un cobro a tasa acordada); mientras sigan
 * en Odoo el panel no crea la suya (`conciliarEnOdoo`: "Odoo ya tiene esta linea").
 */
export async function lineasViejasOdoo(cuenta: CuentaBanco, inicio: string, fin: string): Promise<LineaVieja[]> {
  const malo = errorPeriodo(inicio, fin);
  if (malo) throw new Error(malo);
  await ensureTablas();
  const ctx = { allowed_company_ids: [cuenta.sede] };
  const leer = async (modelo: string, dominio: any[], campos: string[]) =>
    (await callOdooRPCEstricto<any[]>(modelo, "search_read", [dominio], { fields: campos, context: ctx })) || [];
  const lineas = await leer(
    "account.bank.statement.line",
    [["journal_id", "=", cuenta.id], ["date", ">=", inicio], ["date", "<=", fin], ["unique_import_id", "not ilike", "panel-"], ...SOLO_PUBLICADAS],
    ["date", "amount", "payment_ref", "ref", "is_reconciled", "move_id"],
  );
  if (!lineas.length) return [];
  const movesIds = lineas.map((l) => l.move_id[0]);
  const apuntes = await leer("account.move.line", [["move_id", "in", movesIds]], ["move_id", "matched_debit_ids", "matched_credit_ids"]);
  const partialIds = [...new Set(apuntes.flatMap((a) => [...a.matched_debit_ids, ...a.matched_credit_ids]))];
  const parciales = partialIds.length
    ? await leer("account.partial.reconcile", [["id", "in", partialIds]], ["debit_move_id", "credit_move_id", "exchange_move_id", "full_reconcile_id"])
    : [];
  const fullIds = [...new Set(parciales.map((p) => p.full_reconcile_id?.[0]).filter(Boolean))];
  const fulls = fullIds.length ? await leer("account.full.reconcile", [["id", "in", fullIds]], ["exchange_move_id"]) : [];
  const difIds = [...new Set([...parciales.map((p) => p.exchange_move_id?.[0]), ...fulls.map((f) => f.exchange_move_id?.[0])].filter(Boolean))];
  // Diferencial de cada asiento: lo que fue a ingreso (8.01.01.001, credito) menos lo que fue a egreso.
  const difApuntes = difIds.length
    ? await leer("account.move.line", [["move_id", "in", difIds], ["account_id.code", "=like", "8.%"]], ["move_id", "balance"])
    : [];
  const difPorAsiento = new Map<number, number>();
  for (const a of difApuntes) difPorAsiento.set(a.move_id[0], (difPorAsiento.get(a.move_id[0]) || 0) - Number(a.balance || 0));
  const fullDif = new Map(fulls.map((f) => [f.id, f.exchange_move_id?.[0]]));

  // Con 3 dias de margen: una linea mal cargada se empareja tambien por referencia en dias cercanos.
  const { rows } = await query(
    `SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, monto, referencia FROM banco_movimientos
      WHERE journal_id = ? AND fecha BETWEEN DATE_SUB(?, INTERVAL 3 DAY) AND DATE_ADD(?, INTERVAL 3 DAY)`,
    [cuenta.id, inicio, fin],
  );
  const delPanel = emparejarViejas(
    lineas.map((l) => ({ id: l.id, fecha: String(l.date), monto: Number(l.amount) || 0, ref: String((esBancaribe(cuenta) && l.ref) || l.payment_ref || "") })),
    rows.map((r: any) => ({ fecha: r.fecha, monto: Number(r.monto), referencia: String(r.referencia || "") })),
  );

  return lineas.map((l) => {
    const moveId = l.move_id[0];
    const mios = new Set(apuntes.filter((a) => a.move_id[0] === moveId).map((a) => a.id));
    const susParciales = parciales.filter((p) => mios.has(p.debit_move_id[0]) || mios.has(p.credit_move_id[0]));
    const difs = new Set<number>();
    for (const p of susParciales) {
      if (p.exchange_move_id) difs.add(p.exchange_move_id[0]);
      const f = p.full_reconcile_id && fullDif.get(p.full_reconcile_id[0]);
      if (f) difs.add(f);
    }
    const diferencial = [...difs].reduce((s, id) => s + (difPorAsiento.get(id) || 0), 0);
    const contra = [
      ...new Set(
        susParciales.map((p) => String((mios.has(p.debit_move_id[0]) ? p.credit_move_id : p.debit_move_id)[1] || "").split(" ")[0]),
      ),
    ].filter(Boolean);
    const monto = Number(l.amount) || 0;
    return {
      id: l.id,
      fecha: String(l.date),
      monto,
      descripcion: String(l.payment_ref || ""),
      asiento: String(l.move_id[1] || ""),
      estado: difs.size ? "con_diferencial" : l.is_reconciled ? "conciliada" : "sin_conciliar",
      contra,
      diferencial: Math.round(diferencial * 100) / 100,
      asientosDiferencial: [...difs],
      enPanel: delPanel.has(l.id),
      movPanel: delPanel.get(l.id) ?? null,
    };
  });
}

/**
 * Deshace (si estaba conciliada) y borra en Odoo una linea de extracto vieja,
 * para rehacerla desde el panel sin diferencial. Solo lineas que no creo el
 * panel y cuyo movimiento esta en el estado de cuenta del panel (si no, no se
 * podria rehacer). Deshacer es el "Revertir conciliacion" de Odoo: los cobros o
 * pagos vuelven a quedar pendientes. Con `diferencial = "reverso"` Odoo revierte
 * los asientos de diferencial cambiario (quedan el original y su reverso, en
 * neto cero); con "borrar", despues de deshacer, el original y su reverso se pasan
 * a borrador y se borran del todo (`force_delete`: Odoo no deja borrar un asiento
 * con numero que no es el ultimo de su secuencia); si eso falla quedan revertidos
 * y se avisa. Queda registro en `banco_deshechos`.
 */
export async function deshacerLineaVieja(
  cuenta: CuentaBanco,
  stLineId: number,
  autor: { nombre: string; email: string },
  diferencialModo: "reverso" | "borrar" = "reverso",
  /** dePanel: revertir una conciliacion que hizo el panel (boton «Revertir» de la pestaña Conciliar). motivo: por que (se guarda). */
  opciones: { dePanel?: boolean; motivo?: string } = {},
) {
  await ensureTablas();
  const dePanel = !!opciones.dePanel;
  const ctx = { allowed_company_ids: [cuenta.sede], company_id: cuenta.sede };
  const linea = (
    await rpc<any[]>(cuenta.sede, "account.bank.statement.line", "search_read", [[["id", "=", stLineId], ["journal_id", "=", cuenta.id]]], {
      fields: ["date", "amount", "payment_ref", "is_reconciled", "unique_import_id", "move_id"],
      context: ctx,
    })
  )?.[0];
  if (!linea) return { error: "Esa línea no existe en Odoo o es de otro diario" };
  const cerrado = await errorMesCerrado(cuenta.id, String(linea.date));
  if (cerrado) return { error: cerrado };
  const delPanel = String(linea.unique_import_id || "").startsWith("panel-");
  if (dePanel !== delPanel) {
    return { error: dePanel ? "Esa línea no la creó el panel: deshazla en «Líneas viejas de Odoo»" : "Esa línea la creó el panel: revértela desde Conciliar" };
  }
  const monto = Number(linea.amount) || 0;
  // Una linea del panel ya es del estado de cuenta: no hace falta buscarla entre las viejas.
  const info = dePanel ? undefined : (await lineasViejasOdoo(cuenta, String(linea.date), String(linea.date))).find((v) => v.id === stLineId);
  if (!dePanel && !info?.enPanel) {
    return { error: `Primero sube el estado de cuenta del ${linea.date}: si se borra sin él, no se puede rehacer desde el panel` };
  }
  const difs = info?.asientosDiferencial || [];
  /** Asientos de diferencial que Odoo no revirtio solo (se les quito la marca): se revierten o se borran aqui. */
  const separados: number[] = [];
  /** Conciliaciones a las que se les quito la marca de diferencial (para devolversela si algo falla). */
  const sinMarca: { id: number; exch: number }[] = [];
  let avisoDif: string | undefined;
  let modoHecho = diferencialModo;
  if (linea.is_reconciled || info?.contra.length) {
    // Con diferencial, la linea del banco tiene dos conciliaciones: con el cobro (la que lleva el asiento de
    // diferencial, exchange_move_id) y con el propio asiento de diferencial. «Revertir conciliacion» las rompe
    // juntas y Odoo, al revertir el diferencial, lo encuentra todavia conciliado con la linea del banco: «No puede
    // hacer esta modificacion en un asiento contable conciliado» (BANES/2026/00291 / EXCH/2026/04/0045, nov-2026).
    // Y al romper la que lleva el diferencial, la moneda dual reescribe los apuntes del cobro/pago, y como ese
    // cobro sigue conciliado con su factura Odoo lo rechaza (PBANES/2026/00039 / FPROV/2026/04/0045, nov-2026; ni
    // `skip_account_move_synchronization` lo evita). Por eso, con diferencial: se suelta el cobro de sus facturas, se
    // deshace lo del banco y, si los montos del cobro quedaron iguales, se vuelve a aplicar a las mismas facturas.
    // Si el cobro cambio, no se vuelve a aplicar (quedaria un diferencial o un saldo nuevo) y se avisa; si algo
    // falla antes de deshacer lo del banco, se vuelve a aplicar enseguida, como estaba.
    const sinSincronizar = { ...ctx, skip_account_move_synchronization: true };
    const leer = async (modelo: string, dominio: any[], campos: string[]) =>
      (await rpc<any[]>(cuenta.sede, modelo, "search_read", [dominio], { fields: campos, context: ctx })) || [];
    const parcialesDe = (lineas: any[]) => [...new Set(lineas.flatMap((a) => [...(a.matched_debit_ids || []), ...(a.matched_credit_ids || [])]))] as number[];
    // El camino completo (soltar el cobro de sus facturas, deshacer, volverlo a su tasa y reaplicarlo) tambien para
    // las del panel: sin diferencial igual la moneda dual reescribe el cobro al romper su conciliacion con el banco.
    if (difs.length || dePanel) {
      const apuntes = await leer("account.move.line", [["move_id", "in", [linea.move_id[0], ...difs]]], ["move_id", "matched_debit_ids", "matched_credit_ids"]);
      const propios = new Set(apuntes.map((a) => a.id));
      const parciales = await leer("account.partial.reconcile", [["id", "in", parcialesDe(apuntes)]], ["exchange_move_id", "debit_move_id", "credit_move_id"]);
      const delBanco = new Set(parciales.map((p) => p.id));

      // Los cobros/pagos del otro lado y lo que tienen aplicado fuera de esta conciliacion (sus facturas).
      const contrapartes = parciales.flatMap((p) => [p.debit_move_id[0], p.credit_move_id[0]]).filter((id) => !propios.has(id));
      const movesPago = [
        ...new Set((contrapartes.length ? await leer("account.move.line", [["id", "in", contrapartes]], ["move_id"]) : []).map((l) => l.move_id[0])),
      ];
      const camposPago = ["move_id", "account_id", "balance", "amount_currency", "reconciled", "matched_debit_ids", "matched_credit_ids"];
      const lineasPago = movesPago.length ? await leer("account.move.line", [["move_id", "in", movesPago]], camposPago) : [];
      const dePago = new Set(lineasPago.map((l) => l.id));
      const aplicadas = (
        await leer("account.partial.reconcile", [["id", "in", parcialesDe(lineasPago).filter((id) => !delBanco.has(id))]], ["debit_move_id", "credit_move_id"])
      ).map((p) => {
        const pago = dePago.has(p.debit_move_id[0]) ? p.debit_move_id[0] : p.credit_move_id[0];
        const l = lineasPago.find((x) => x.id === pago)!;
        return { id: p.id, move: l.move_id[0], nombre: String(l.move_id[1] || ""), cuentaPago: l.account_id[0], otra: pago === p.debit_move_id[0] ? p.credit_move_id[0] : p.debit_move_id[0] };
      });
      // Sumas de cada cobro por cuenta (los apuntes se pueden volver a crear: se comparan por cuenta, no por id).
      const sumas = (lineas: any[]) => {
        const m = new Map<string, { balance: number; moneda: number }>();
        for (const l of lineas) {
          const k = `${l.move_id[0]}|${l.account_id[0]}`;
          const s = m.get(k) || { balance: 0, moneda: 0 };
          m.set(k, { balance: s.balance + (Number(l.balance) || 0), moneda: s.moneda + (Number(l.amount_currency) || 0) });
        }
        return m;
      };
      const antes = sumas(lineasPago);

      /** Vuelve a aplicar cada cobro a sus facturas si sus montos no cambiaron. Devuelve el aviso, si hay. */
      // Tambien sin facturas: un cobro que no estaba aplicado a nada cambia igual de monto al deshacer
      // (PBANES/2026/00059: $29,05 a 485,23 paso a $28,94, nov-2026) y hay que devolverlo a su tasa.
      const reaplicar = async (): Promise<string | undefined> => {
        if (!movesPago.length) return undefined;
        const cambiado = (lineas: any[]) => {
          const despues = sumas(lineas);
          return [...antes].some(([k, v]) => {
            const d = despues.get(k);
            return !d || Math.abs(d.balance - v.balance) > 0.005 || Math.abs(d.moneda - v.moneda) > 0.005;
          });
        };
        let ahora = await leer("account.move.line", [["move_id", "in", movesPago]], camposPago);
        if (cambiado(ahora)) {
          // La moneda dual rehizo los apuntes del pago a la BCV del dia aunque el pago tiene su tasa acordada
          // (PBANES/2026/00039: $1.476,19 a 630 paso a $1.909,18 a 487,12, nov-2026; el pago seguia diciendo 630).
          // Pasarlo a borrador y confirmarlo de nuevo rehace los apuntes con la tasa del pago.
          const pagos = await leer("account.payment", [["move_id", "in", movesPago]], ["id"]);
          try {
            for (const p of pagos) {
              await rpc(cuenta.sede, "account.payment", "action_draft", [[p.id]], { context: ctx });
              await rpc(cuenta.sede, "account.payment", "action_post", [[p.id]], { context: ctx });
            }
          } catch {
            // se avisa abajo con el monto como quedo
          }
          ahora = await leer("account.move.line", [["move_id", "in", movesPago]], camposPago);
        }
        const cambio = cambiado(ahora);
        const nombres = [...new Set(lineasPago.map((l) => String(l.move_id[1] || "")))].join(", ");
        if (cambio) {
          return aplicadas.length
            ? `${nombres} cambió de monto al deshacer y no se volvió a aplicar a sus facturas (quedaría un diferencial): revísalo en Odoo y aplícalo a mano`
            : `${nombres} cambió de monto al deshacer y no se pudo devolver a su tasa: revísalo en Odoo (borrador y confirmar)`;
        }
        if (!aplicadas.length) return undefined;
        const fallas: string[] = [];
        // Agrupadas por apunte del cobro (Node 20 en el servidor: sin Object.groupBy).
        const grupos = new Map<string, typeof aplicadas>();
        for (const a of aplicadas) grupos.set(`${a.move}|${a.cuentaPago}`, [...(grupos.get(`${a.move}|${a.cuentaPago}`) || []), a]);
        for (const [clave, grupo] of grupos) {
          const [move, cuentaPago] = clave.split("|").map(Number);
          const lineaPago = ahora.find((l) => l.move_id[0] === move && l.account_id[0] === cuentaPago && !l.reconciled);
          const ids = lineaPago ? [lineaPago.id, ...grupo.map((a) => a.otra)] : [];
          try {
            if (!ids.length) throw new Error("sin apunte");
            await rpc(cuenta.sede, "account.move.line", "reconcile", [ids], { context: ctx });
          } catch {
            // reconcile() puede devolver algo que el JSON-RPC no sabe mandar aunque lo haya hecho: se mira en Odoo.
            const hecho = ids.length && (await leer("account.move.line", [["id", "=", ids[0]], ["matching_number", "!=", false]], ["id"])).length;
            if (!hecho) fallas.push(grupo[0].nombre);
          }
        }
        return fallas.length ? `No se pudo volver a aplicar ${fallas.join(", ")} a sus facturas: aplícalo en Odoo` : undefined;
      };

      // Romper CUALQUIER conciliacion del cobro hace que la moneda dual reescriba sus apuntes, y Odoo lo rechaza
      // mientras le quede otra (soltarlo primero de la factura choca con la del banco y al reves: PBANES/2026/00039
      // con 7460 y 12446, nov-2026). Por eso todas las del cobro se rompen en UNA sola llamada: cuando la moneda dual
      // escribe, ya no le queda ninguna.
      try {
        // 1) De a una, las que no tocan el cobro (la linea del banco con el asiento de diferencial): el diferencial
        //    queda suelto y Odoo lo puede revertir despues.
        // 2) Juntas, TODAS las que tocan el cobro: con el banco, con el diferencial (a veces el diferencial esta
        //    conciliado con el cobro y no con el banco: BANES/2026/00294 / PBANES/2026/00059, 7467 y 7468) y con sus
        //    facturas. Si una de esas se rompe sola, al cobro le queda otra y Odoo rechaza que la moneda dual lo reescriba.
        const tocaPago = (x: any) => dePago.has(x.debit_move_id[0]) || dePago.has(x.credit_move_id[0]);
        for (const p of parciales.filter((x) => !tocaPago(x))) {
          await rpc(cuenta.sede, "account.partial.reconcile", "unlink", [[p.id]], { context: sinSincronizar });
        }
        const juntas = [...parciales.filter(tocaPago).map((x) => x.id), ...aplicadas.map((a) => a.id)];
        // Si el asiento de diferencial esta conciliado con el cobro (va en esta misma llamada), Odoo lo revierte
        // dentro de ella y la moneda dual lo reescribe ya conciliado con su reverso: «No puede hacer esta
        // modificacion en un asiento contable conciliado» (EXCH/2026/04/0046, nov-2026). Se le quita a la
        // conciliacion la marca de diferencial (Odoo ya no lo revierte solo) y se revierte o se borra aparte, abajo.
        const delDiferencial = new Set(apuntes.filter((a) => difs.includes(a.move_id[0])).map((a) => a.id));
        const tocaDiferencial = parciales.some(
          (x) => tocaPago(x) && (delDiferencial.has(x.debit_move_id[0]) || delDiferencial.has(x.credit_move_id[0])),
        );
        const conMarca = parciales.filter((x) => tocaPago(x) && x.exchange_move_id);
        if (tocaDiferencial && conMarca.length) {
          await rpc(cuenta.sede, "account.partial.reconcile", "write", [conMarca.map((x) => x.id), { exchange_move_id: false }], { context: ctx });
          separados.push(...conMarca.map((x) => x.exchange_move_id[0]));
          sinMarca.push(...conMarca.map((x) => ({ id: x.id, exch: x.exchange_move_id[0] })));
        }
        if (juntas.length) await rpc(cuenta.sede, "account.partial.reconcile", "unlink", [juntas], { context: sinSincronizar });
        await rpc(cuenta.sede, "account.bank.statement.line", "action_undo_reconciliation", [[stLineId]], { context: sinSincronizar });
      } catch (e) {
        // Devolver la marca de diferencial a las conciliaciones que siguen (si no, el panel ya no lo ve como diferencial).
        for (const q of sinMarca) {
          await rpc(cuenta.sede, "account.partial.reconcile", "write", [[q.id], { exchange_move_id: q.exch }], { context: ctx }).catch(() => undefined);
        }
        // Si ya se habia soltado de sus facturas, dejarlo aplicado otra vez, como estaba.
        const siguen = aplicadas.length ? await leer("account.partial.reconcile", [["id", "in", aplicadas.map((a) => a.id)]], ["id"]).catch(() => []) : [];
        if (aplicadas.length && !siguen.length) await reaplicar().catch(() => undefined);
        throw e;
      }
      // 3) Volver a aplicar los cobros a sus facturas.
      avisoDif = await reaplicar();
    } else {
      await rpc(cuenta.sede, "account.bank.statement.line", "action_undo_reconciliation", [[stLineId]], { context: sinSincronizar });
    }
  }
  await rpc(cuenta.sede, "account.bank.statement.line", "unlink", [[stLineId]], { context: ctx });
  if (diferencialModo === "reverso" && separados.length) {
    // Reverso a mano, como el de Odoo: mismo diario y fecha, debe y haber cambiados, conciliado con el original.
    for (const id of [...new Set(separados)]) {
      try {
        const m = (await rpc<any[]>(cuenta.sede, "account.move", "read", [[id]], { fields: ["name", "journal_id", "date"], context: ctx }))?.[0];
        const ls =
          (await rpc<any[]>(cuenta.sede, "account.move.line", "search_read", [[["move_id", "=", id]]], {
            fields: ["account_id", "partner_id", "debit", "credit", "amount_currency", "currency_id"],
            context: ctx,
          })) || [];
        const nuevo = await rpc<number>(
          cuenta.sede,
          "account.move",
          "create",
          [
            {
              move_type: "entry",
              journal_id: m.journal_id[0],
              date: m.date,
              ref: `Reverso de ${m.name}`,
              reversed_entry_id: id,
              line_ids: ls.map((l) => [
                0,
                0,
                {
                  account_id: l.account_id[0],
                  partner_id: Array.isArray(l.partner_id) ? l.partner_id[0] : false,
                  debit: Number(l.credit) || 0,
                  credit: Number(l.debit) || 0,
                  amount_currency: -(Number(l.amount_currency) || 0),
                  currency_id: Array.isArray(l.currency_id) ? l.currency_id[0] : false,
                  name: `Reverso de ${m.name}`,
                },
              ]),
            },
          ],
          { context: ctx },
        );
        await rpc(cuenta.sede, "account.move", "action_post", [[nuevo]], { context: ctx });
        const nuevas =
          (await rpc<any[]>(cuenta.sede, "account.move.line", "search_read", [[["move_id", "=", nuevo]]], { fields: ["account_id"], context: ctx })) || [];
        for (const l of ls) {
          const r = nuevas.find((x) => x.account_id[0] === l.account_id[0]);
          if (r) await rpc(cuenta.sede, "account.move.line", "reconcile", [[l.id, r.id]], { context: ctx }).catch(() => undefined); // cuentas no conciliables: no va
        }
      } catch (e: any) {
        avisoDif = [avisoDif, `No se pudo revertir el diferencial ${id}: ${String(e?.message || "error").slice(0, 160)}; revísalo en Odoo`].filter(Boolean).join(". ");
      }
    }
  }
  if (diferencialModo === "borrar" && difs.length) {
    // Odoo no deja pasar a borrador un asiento de diferencial mientras es de una conciliacion: al deshacerla
    // arriba lo revirtio. Ahora el original y su reverso ya no son de ninguna y se borran los dos.
    const reversos = (
      (await rpc<any[]>(cuenta.sede, "account.move", "search_read", [[["reversed_entry_id", "in", difs]]], { fields: ["id"], context: ctx })) || []
    ).map((m) => m.id);
    const borrar = [...difs, ...reversos];
    try {
      await rpc(cuenta.sede, "account.move", "button_draft", [borrar], { context: ctx });
      await rpc(cuenta.sede, "account.move", "unlink", [borrar], { context: { ...ctx, force_delete: true } });
    } catch (e: any) {
      avisoDif = [
        avisoDif,
        `La línea se deshizo y se borró, pero los asientos de diferencial quedaron revertidos (no se pudieron borrar: ${String(e?.message || "error").slice(0, 200)})`,
      ]
        .filter(Boolean)
        .join(". ");
      modoHecho = "reverso";
    }
  }
  await query(
    `INSERT INTO banco_deshechos (journal_id, st_line_id, asiento, fecha, monto, descripcion, contra, diferencial, diferencial_modo, hecho_por, motivo)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [
      cuenta.id,
      stLineId,
      String(linea.move_id?.[1] || ""),
      linea.date,
      monto,
      String(linea.payment_ref || "").slice(0, 255),
      (info?.contra || []).join(", ").slice(0, 255),
      info?.diferencial || 0,
      difs.length ? modoHecho : "",
      autor.email,
      String(opciones.motivo || "").slice(0, 500),
    ],
  );
  // La del panel deja de figurar como conciliada: el movimiento vuelve a Listos / Por revisar.
  if (dePanel) await query("DELETE FROM banco_conciliaciones WHERE journal_id = ? AND st_line_id = ?", [cuenta.id, stLineId]);
  return {
    ok: true as const,
    contra: info?.contra || [],
    diferencial: info?.diferencial || 0,
    diferencialModo: difs.length ? modoHecho : null,
    aviso: avisoDif,
  };
}

// ---------- Conciliacion ----------

// Margen a cada lado del periodo para cruzar: Odoo puede tener el cobro con
// otro dia que el banco (la referencia se busca hasta 15 dias, DIAS_VENTANA).
const MARGEN_DIAS = 15;

/**
 * La conciliacion de una cuenta en un periodo (un mes o un rango de fechas,
 * hasta MAX_DIAS_PERIODO dias). Se cruza con MARGEN_DIAS de margen a cada lado y
 * se devuelve solo lo del periodo.
 */
export async function conciliacionPeriodo(cuenta: CuentaBanco, inicio: string, fin: string) {
  const malo = errorPeriodo(inicio, fin);
  if (malo) throw new Error(malo);
  await ensureTablas();
  const desde = sumarDias(inicio, -MARGEN_DIAS);
  const hasta = sumarDias(fin, MARGEN_DIAS);
  const [movs, estados, comps, amarres, pagosAmpliados, concs] = await Promise.all([
    // La misma fila en dos archivos (misma huella) va una vez: la del primero.
    query(
      `SELECT m.huella, m.estado_id, DATE_FORMAT(m.fecha, '%Y-%m-%d') AS fecha, m.referencia, m.descripcion, m.monto, m.saldo
         FROM banco_movimientos m
         JOIN (SELECT MIN(id) AS id FROM banco_movimientos
                WHERE journal_id = ? AND fecha BETWEEN ? AND ? GROUP BY huella) u ON u.id = m.id
        ORDER BY m.fecha, m.id`,
      [cuenta.id, desde, hasta],
    ),
    query(
      `SELECT id, archivo_nombre, DATE_FORMAT(desde, '%Y-%m-%d') AS desde, DATE_FORMAT(hasta, '%Y-%m-%d') AS hasta,
              filas, saltos, subido_por, created_at
         FROM banco_estados WHERE journal_id = ? ORDER BY desde`,
      [cuenta.id],
    ),
    query(
      `SELECT id, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, referencia, monto, moneda, cuenta_origen, banco, motivo,
              cliente, movimiento_huella, archivo_nombre, subido_por, api_detalle, odoo_pago_id
         FROM banco_comprobantes WHERE journal_id = ? AND fecha BETWEEN ? AND ? ORDER BY fecha, id`,
      [cuenta.id, desde, hasta],
    ),
    query("SELECT huella, pago_odoo_id FROM banco_amarres WHERE journal_id = ?", [cuenta.id]),
    pagosOdoo(cuenta, sumarDias(inicio, -DIAS_CRUCE_EXACTO), sumarDias(fin, DIAS_CRUCE_EXACTO)),
    query("SELECT huella, st_line_id, detalle, aprobado_por, created_at FROM banco_conciliaciones WHERE journal_id = ?", [cuenta.id]),
  ]);
  const anulados = await anuladosDeCuenta(cuenta.id);
  // Solo las lineas que siguen publicadas en Odoo (alguien pudo romper la conciliacion y borrarla o cancelarla alla).
  // El mismo movimiento en dos estados de cuenta que se solapan va una vez: queda el ya conciliado, amarrado o anulado.
  const tomadas = new Set<string>([...[...concs.rows, ...amarres.rows].map((r: any) => String(r.huella)), ...anulados.keys()]);
  const filasMov: any[] = sinCopiasEntreArchivos(movs.rows as any[], (r) => tomadas.has(r.huella));
  const enSemanaHuellas = new Set(filasMov.map((r: any) => r.huella));
  const filasConc = concs.rows.filter((r: any) => enSemanaHuellas.has(r.huella));
  const idsLinea = filasConc.map((r: any) => Number(r.st_line_id));
  // id de la linea -> si ya esta conciliada (una "sin conciliar" pudo terminarse en Odoo) y su asiento.
  const vivas = new Map<number, { conciliada: boolean; asientoId: number; asiento: string }>(
    idsLinea.length
      ? ((await callOdooRPCEstricto<any[]>("account.bank.statement.line", "search_read", [[["id", "in", idsLinea], ...SOLO_PUBLICADAS]], {
          fields: ["is_reconciled", "move_id"],
          context: { allowed_company_ids: [cuenta.sede] },
        })) || []).map((l) => [
          l.id,
          {
            conciliada: !!l.is_reconciled,
            asientoId: Array.isArray(l.move_id) ? Number(l.move_id[0]) : 0,
            asiento: Array.isArray(l.move_id) ? String(l.move_id[1]) : "",
          },
        ])
      : [],
  );
  const conciliadoEnOdoo = new Map<
    string,
    /** dePanel = la creo el panel (se puede revertir desde aqui); false = ya estaba en Odoo (creada a mano o importada). */
    { stLineId: number; asientoId: number; asiento: string; detalle: string; conciliada: boolean; por: string; el: string; dePanel: boolean; desconciliada?: boolean }
  >(
    filasConc
      .filter((r: any) => vivas.has(Number(r.st_line_id)))
      .map((r: any) => [
        r.huella,
        {
          stLineId: Number(r.st_line_id),
          detalle: String(r.detalle || ""),
          ...vivas.get(Number(r.st_line_id))!,
          por: r.aprobado_por,
          el: new Date(r.created_at).toISOString(),
          dePanel: true,
        },
      ]),
  );
  const mercantil = !!(await credencialesMercantil(cuenta.id, cuenta.sede));
  const movimientos: Movimiento[] = filasMov.map((r: any) => ({
    id: r.huella,
    fecha: r.fecha,
    referencia: r.referencia,
    descripcion: r.descripcion,
    monto: Number(r.monto),
    saldo: r.saldo === null ? null : Number(r.saldo),
  }));
  const excelIds = new Set(estados.rows.filter((e: any) => esExcel(e.archivo_nombre)).map((e: any) => e.id));
  const recortados = new Map<number, Movimiento[]>();
  for (const [i, m] of movimientos.entries()) {
    const id = filasMov[i].estado_id;
    if (m.referencia.length !== 60 || !excelIds.has(id)) continue;
    const grupo = recortados.get(id) ?? [];
    grupo.push(m);
    recortados.set(id, grupo);
  }
  // La huella guardada incluye el texto truncado. Recuperar el original solo para el cruce conserva los amarres.
  for (const [id, grupo] of recortados) {
    const { rows } = await query("SELECT archivo, archivo_nombre FROM banco_estados WHERE id = ? AND journal_id = ?", [id, cuenta.id]);
    if (!rows[0]?.archivo) continue;
    let leido: EstadoLeido;
    try {
      leido = await leerEstado(cuenta, rows[0].archivo, rows[0].archivo_nombre, "");
    } catch (error) {
      console.warn("[bancos] No se pudo recuperar la referencia del archivo", id);
      continue;
    }
    const clave = (f: FilaEstado) => JSON.stringify([f.fecha, f.referencia, f.monto, f.saldo, f.descripcion]);
    const originales = new Map<string, Set<string>>();
    for (const f of leido.filas) {
      if (!f.referenciaCompleta) continue;
      const k = clave(f);
      const refs = originales.get(k) ?? new Set<string>();
      refs.add(f.referenciaCompleta);
      originales.set(k, refs);
    }
    for (const m of grupo) {
      const refs = originales.get(clave(m));
      if (refs?.size === 1) m.referenciaCompleta = [...refs][0];
    }
  }
  const comprobantes: ComprobanteBanco[] = comps.rows.map((r: any) => ({
    id: r.id,
    fecha: r.fecha,
    referencia: r.referencia,
    monto: Number(r.monto),
    moneda: r.moneda,
    cuentaOrigen: r.cuenta_origen,
    banco: r.banco,
    motivo: r.motivo,
    cliente: r.cliente,
    movimientoId: r.movimiento_huella,
    archivoNombre: r.archivo_nombre,
    subidoPor: r.subido_por,
    api: r.api_detalle ? (JSON.parse(r.api_detalle) as VerificacionApi) : null,
    // 0 (registrandose en este momento) va como null.
    odooPagoId: r.odoo_pago_id ? Number(r.odoo_pago_id) : null,
  }));
  const manuales = new Map<string, number>(amarres.rows.map((r: any) => [r.huella, Number(r.pago_odoo_id)]));
  const cubierto = (dia: string) => estados.rows.some((e: any) => dia >= e.desde && dia <= e.hasta);
  // Movimientos que ya tienen su linea en el extracto de Odoo sin que la creara el panel (Caracas concilia a mano en
  // Odoo: REGIONSBANK oct-2026, 118 lineas, todas conciliadas): el movimiento ya esta alla. Se emparejan por fecha y
  // monto con la regla de «Lineas viejas» (`emparejarViejas`) y salen como conciliados (o «falta conciliar alla»).
  const sinLinea = movimientos.filter((m) => !conciliadoEnOdoo.has(m.id));
  if (sinLinea.length) {
    // Todas menos las del panel que son de un movimiento que sigue en el estado de cuenta (las huerfanas, de un archivo
    // que se quito, tambien cuentan: ver lineasLigadas).
    const ligadas = await lineasLigadas(cuenta.id);
    const lineas = (
      (await callOdooRPCEstricto<any[]>(
        "account.bank.statement.line",
        "search_read",
        [[["journal_id", "=", cuenta.id], ["date", ">=", sumarDias(desde, -3)], ["date", "<=", sumarDias(hasta, 3)], ...SOLO_PUBLICADAS]],
        { fields: ["date", "amount", "payment_ref", "ref", "is_reconciled", "move_id", "unique_import_id"], context: { allowed_company_ids: [cuenta.sede] } },
      )) || []
    ).filter((l) => !ligadas.has(l.id));
    const porId = new Map(lineas.map((l) => [l.id, l]));
    const pares = emparejarViejas(
      lineas.map((l) => ({ id: l.id, fecha: String(l.date), monto: Number(l.amount) || 0, ref: String((esBancaribe(cuenta) && l.ref) || l.payment_ref || "") })),
      sinLinea.map((m) => ({ id: m.id, fecha: m.fecha, monto: m.monto, referencia: m.referencia })),
    );
    const lineaDeMov = new Map([...pares].map(([lineaId, mov]) => [mov.id, porId.get(lineaId)]));
    for (const m of sinLinea) {
      const l = lineaDeMov.get(m.id);
      if (!l) continue;
      conciliadoEnOdoo.set(m.id, {
        stLineId: l.id,
        asientoId: Array.isArray(l.move_id) ? Number(l.move_id[0]) : 0,
        asiento: Array.isArray(l.move_id) ? String(l.move_id[1]) : "",
        detalle: String(l.unique_import_id || "").startsWith("panel-") ? "Ya estaba en Odoo (aprobado antes en el panel)" : "Ya estaba en Odoo",
        conciliada: !!l.is_reconciled,
        por: "",
        el: "",
        // Una del panel se puede revertir desde aqui (deshacerLineaVieja con dePanel).
        dePanel: String(l.unique_import_id || "").startsWith("panel-"),
      });
    }
  }
  const idsConciliadas = [...conciliadoEnOdoo.values()].filter((l) => l.conciliada).map((l) => l.stLineId);
  if (idsConciliadas.length) {
    const rotas = await desconciliadasEnOdoo(cuenta, [["statement_line_id", "in", idsConciliadas]]);
    for (const linea of conciliadoEnOdoo.values()) {
      if (rotas.has(linea.stLineId)) Object.assign(linea, { conciliada: false, desconciliada: true });
    }
  }
  const yaConciliados = new Set([...conciliadoEnOdoo].filter(([, linea]) => linea.conciliada).map(([id]) => id));
  const lineasConciliadas = new Map([...conciliadoEnOdoo].filter(([id]) => yaConciliados.has(id)).map(([id, linea]) => [linea.stLineId, id]));
  const residuales = await residualesEnExtracto(cuenta, pagosAmpliados, lineasConciliadas).catch((error) => {
    console.warn("[bancos] No se pudieron comprobar los residuales de conciliación", error);
    return new Map<number, string>();
  });
  const redondeos = new Map<string, { id: number; asientoId?: number; nombre: string; monto: number }[]>();
  for (const p of pagosAmpliados) {
    const movimiento = residuales.get(p.id);
    if (!movimiento || p.residualRedondeo === undefined) continue;
    const grupo = redondeos.get(movimiento) ?? [];
    grupo.push({ id: p.id, asientoId: p.asientoId, nombre: p.nombre, monto: p.residualRedondeo });
    redondeos.set(movimiento, grupo);
  }
  const pagosDisponibles = pagosAmpliados.filter((p) => !residuales.has(p.id));
  const pagos = pagosDisponibles.filter((p) => p.fecha >= desde && p.fecha <= hasta);
  const cruce = cruzarBanco(movimientos, pagos, comprobantes, manuales, cubierto, yaConciliados, pagosDisponibles);

  const enSemana = (dia: string) => dia >= inicio && dia <= fin;
  // Un cobro ya conciliado en Odoo con la linea de OTRO movimiento no concilia este: sin eso salia «Conciliado» sin
  // linea en Odoo y el cierre no cuadraba (Regions nov-2026: -4.200 del 02/11 y +2.400 del 05/11 con PREGIO/2026/00510
  // y 00504, conciliados con las lineas del 02/10 y 15/10).
  const dudosos = [...new Set(cruce.movimientos.filter((m) => enSemana(m.fecha) && !conciliadoEnOdoo.has(m.id) && m.pago?.conciliado && m.pago.id > 0).map((m) => m.pago!.id))];
  const deOtro = new Set<number>();
  if (dudosos.length) {
    const deOtros = new Set([...(await lineasLigadas(cuenta.id)), ...[...conciliadoEnOdoo.values()].map((l) => l.stLineId)]);
    const leidos = (await callOdooRPCEstricto<any[]>("account.payment", "search_read", [[["id", "in", dudosos]]], {
      fields: ["reconciled_statement_line_ids"],
      context: { allowed_company_ids: [cuenta.sede] },
    })) || [];
    for (const p of leidos) {
      const ids: number[] = p.reconciled_statement_line_ids || [];
      if (ids.length && ids.every((id) => deOtros.has(id))) deOtro.add(p.id);
    }
  }
  const deLaSemana = await Promise.all(
    cruce.movimientos
      .filter((m) => enSemana(m.fecha))
      .map((m) => (m.pago && deOtro.has(m.pago.id) && !conciliadoEnOdoo.has(m.id) ? { ...m, pago: null, otrosPagos: [] } : m))
      // Anulado con otro movimiento: no toma ningun cobro/pago de Odoo.
      .map((m) => (anulados.has(m.id) ? { ...m, pago: null, otrosPagos: [] } : m))
      .map(async (m) => ({
        ...m,
        referencia: m.referenciaCompleta || m.referencia,
        odoo: conciliadoEnOdoo.get(m.id) ?? null,
        /** Se anulo con otro movimiento del estado de cuenta (salida que el banco devolvio): no va a Odoo. */
        anulado: anulados.get(m.id) ?? null,
        redondeos: redondeos.get(m.id) ?? [],
        /** Cuenta que se propone si no tiene cobro/pago (comision, IGTF). */
        sugerida: m.pago || anulados.has(m.id) ? null : await sugeridaPara(cuenta, m).catch(() => null),
      })),
  );
  const pagosTomados = new Set(
    cruce.movimientos
      .filter((m) => !anulados.has(m.id))
      .flatMap((m) => [m.pago, ...m.otrosPagos])
      .filter((p) => p)
      .map((p) => p!.id),
  );
  for (const id of cruce.pagosConfirmadosApi) pagosTomados.add(id);
  // Para que «no esta en Odoo» y «en Odoo y no en el banco» digan por que (ver bancosCruce).
  const parejas = parejasDevueltas(deLaSemana.filter((m) => !m.pago && !m.odoo && !m.anulado));
  const sinMovimiento = cruce.pagosSinMovimiento.filter((p) => enSemana(p.fecha) && !p.conciliado);
  const duplicados = posiblesDuplicados(
    sinMovimiento,
    deLaSemana.flatMap((m) => {
      const con = m.odoo?.asiento || m.pago?.nombre;
      return con ? [{ monto: m.monto, referencia: m.referencia, con }] : [];
    }),
  );
  const enBs = /VEF|VES|BS/i.test(cuenta.moneda || "");
  return {
    /** Meses cerrados de la cuenta (YYYY-MM): sus movimientos ya no se tocan. */
    cerrados: await mesesCerrados(cuenta.id),
    /** La cuenta consulta los comprobantes en el banco (API de Mercantil). */
    mercantil,
    /** Entradas y salidas del periodo; `odoo` = ya pasado a Odoo desde el panel (con o sin conciliar). */
    movimientos: deLaSemana.map((m) => {
      const p = parejas.get(m.id);
      return { ...m, pareja: p ? { id: p.id, fecha: p.fecha, monto: p.monto, referencia: p.referencia } : null };
    }),
    comprobantes: cruce.comprobantes.filter((c) => enSemana(c.fecha)),
    // Un cobro/pago ya conciliado en Odoo esta en el banco (lo concilio una linea del extracto): no es «en Odoo y no en el banco».
    pagosSinMovimiento: sinMovimiento.map((p) => ({ ...p, duplicadoDe: duplicados.get(p.id) ?? null, tasaUno: enBs && aTasaUno(p) })),
    /** Cobros y pagos de Odoo de la ventana que no tomo ningun movimiento: para amarrar a mano. */
    pagosLibres: pagos.filter((p) => !pagosTomados.has(p.id)),
    /** Dias del periodo que no cubre ningun estado de cuenta. */
    diasSinEstado: Array.from({ length: Math.round((Date.parse(fin) - Date.parse(inicio)) / DIA_MS) + 1 }, (_, i) =>
      sumarDias(inicio, i),
    ).filter((d) => !cubierto(d)),
    archivos: estados.rows
      .filter((e: any) => e.desde <= fin && e.hasta >= inicio)
      .map((e: any) => ({
        id: e.id,
        nombre: e.archivo_nombre,
        desde: e.desde,
        hasta: e.hasta,
        filas: Number(e.filas),
        saltos: Number(e.saltos),
        subidoPor: e.subido_por,
        subidoEl: new Date(e.created_at).toISOString(),
      })),
  };
}

export type ConciliacionBanco = Awaited<ReturnType<typeof conciliacionPeriodo>>;

// ---------- Cierre del mes ----------

/** Algo que toca un mes cerrado: la ruta responde 409 con el mensaje. */
export class MesCerrado extends Error {}

const finDeMes = (mes: string) => new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).toISOString().slice(0, 10);
const nombreMes = (mes: string) =>
  new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7) - 1, 1)).toLocaleDateString("es-VE", { month: "long", year: "numeric", timeZone: "UTC" });
const hoyCaracas = () => new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);

/** Meses cerrados (sin reabrir) de la cuenta, YYYY-MM. */
export async function mesesCerrados(journalId: number): Promise<string[]> {
  await ensureTablas();
  const { rows } = await query("SELECT DISTINCT mes FROM banco_cierres WHERE journal_id = ? AND reabierto_at IS NULL ORDER BY mes", [journalId]);
  return rows.map((r: any) => String(r.mes));
}

/** null si el dia (YYYY-MM-DD) es de un mes abierto; si no, el mensaje para la pantalla. */
async function errorMesCerrado(journalId: number, dia: string): Promise<string | null> {
  const mes = dia.slice(0, 7);
  return (await mesesCerrados(journalId)).includes(mes)
    ? `${nombreMes(mes)} ya está cerrado en esta cuenta: para modificarlo, reabre el mes indicando el motivo`
    : null;
}

/**
 * Saldo en libros del banco en Odoo al cierre del dia: la cuenta del diario
 * (`default_account_id`), donde caen las lineas de extracto. En la moneda del
 * diario (bolivares = amount_currency); un diario sin moneda es de la moneda de la sede.
 */
async function saldoLibros(cuenta: CuentaBanco, hasta: string): Promise<number> {
  const ctx = { allowed_company_ids: [cuenta.sede] };
  const diario = (await callOdooRPCEstricto<any[]>("account.journal", "read", [[cuenta.id]], { fields: ["default_account_id"], context: ctx }))?.[0];
  const cuentaId = Array.isArray(diario?.default_account_id) ? diario.default_account_id[0] : 0;
  if (!cuentaId) throw new Error("El diario no tiene cuenta del banco en Odoo");
  const grupos = await callOdooRPCEstricto<any[]>(
    "account.move.line",
    "read_group",
    [[["account_id", "=", cuentaId], ["parent_state", "=", "posted"], ["date", "<=", hasta]], ["balance:sum", "amount_currency:sum"], ["account_id"]],
    { context: ctx, lazy: false },
  );
  const g = grupos?.[0];
  return g ? Math.round(Number(cuenta.moneda ? g.amount_currency : g.balance) * 100) / 100 : 0;
}

const filaMov = (r: any) => ({ fecha: String(r.fecha), monto: Number(r.monto), saldo: r.saldo === null ? null : Number(r.saldo) });

/**
 * Como quedo el mes de la cuenta: saldo final del banco (el del estado de cuenta;
 * sin movimientos, el que traia del mes anterior) contra el saldo en libros de
 * Odoo al ultimo dia, lineas del banco sin conciliar en Odoo, dias sin estado de
 * cuenta, el cierre y lo que se desconcilio en el mes (con su motivo).
 */
export async function cuadreMes(cuenta: CuentaBanco, mes: string) {
  await ensureTablas();
  const inicio = `${mes}-01`;
  const fin = finDeMes(mes);
  const [movs, estados, historial, deshechos, previo, ultimoAntes] = await Promise.all([
    query(
      `SELECT m.huella, m.estado_id, DATE_FORMAT(m.fecha, '%Y-%m-%d') AS fecha, m.referencia, m.descripcion, m.monto, m.saldo
         FROM banco_movimientos m
         JOIN (SELECT MIN(id) AS id FROM banco_movimientos WHERE journal_id = ? AND fecha BETWEEN ? AND ? GROUP BY huella) u ON u.id = m.id
        ORDER BY m.fecha, m.id`,
      [cuenta.id, inicio, fin],
    ),
    query(
      `SELECT id, archivo_nombre, saldo_inicial, DATE_FORMAT(desde, '%Y-%m-%d') AS desde, DATE_FORMAT(hasta, '%Y-%m-%d') AS hasta
         FROM banco_estados WHERE journal_id = ? AND desde <= ? AND hasta >= ?`,
      [cuenta.id, fin, inicio],
    ),
    query(
      `SELECT sin_movimientos, saldo_banco, saldo_libros, saldo_manual, saldo_sugerido, dias_sin_movimientos, cerrado_por, cerrado_at, reabierto_por, reabierto_at, motivo_reapertura
         FROM banco_cierres WHERE journal_id = ? AND mes = ? ORDER BY id DESC`,
      [cuenta.id, mes],
    ),
    query(
      `SELECT asiento, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, monto, descripcion, motivo, hecho_por, created_at
         FROM banco_deshechos WHERE journal_id = ? AND fecha BETWEEN ? AND ? ORDER BY created_at DESC`,
      [cuenta.id, inicio, fin],
    ),
    query(
      "SELECT mes, saldo_banco FROM banco_cierres WHERE journal_id = ? AND mes < ? AND reabierto_at IS NULL ORDER BY mes DESC LIMIT 1",
      [cuenta.id, mes],
    ),
    query("SELECT DATE_FORMAT(MAX(fecha), '%Y-%m-%d') AS dia FROM banco_movimientos WHERE journal_id = ? AND fecha < ?", [cuenta.id, inicio]),
  ]);
  const filas = sinCopiasEntreArchivos(movs.rows as any[]);
  const lista = filas.map(filaMov);
  // Con huella y referencia, para emparejarlas con las lineas del extracto de Odoo (el «Ver pendientes» del cierre).
  const movsPanel: (MovPanel & { huella: string; descripcion: string })[] = filas.map((r: any) => ({
    huella: String(r.huella),
    fecha: String(r.fecha),
    referencia: String(r.referencia || ""),
    descripcion: String(r.descripcion || ""),
    monto: Number(r.monto),
  }));
  const saldos = saldosDelMes(lista);
  const cubierto = (dia: string) => estados.rows.some((e: any) => dia >= e.desde && dia <= e.hasta);
  const dias = Array.from({ length: Number(fin.slice(8)) }, (_, i) => sumarDias(inicio, i));

  // Con que saldo arranco el mes: el del cierre del mes anterior o, si no, el del ultimo dia con movimientos antes.
  const mesAnterior = sumarDias(inicio, -1).slice(0, 7);
  let anterior: { saldo: number; fuente: string } | null = null;
  if (previo.rows[0]?.mes === mesAnterior) {
    anterior = { saldo: Number(previo.rows[0].saldo_banco), fuente: `cierre de ${nombreMes(mesAnterior)}` };
  } else if (ultimoAntes.rows[0]?.dia) {
    const dia = String(ultimoAntes.rows[0].dia);
    const { rows } = await query(
      `SELECT m.estado_id, DATE_FORMAT(m.fecha, '%Y-%m-%d') AS fecha, m.referencia, m.descripcion, m.monto, m.saldo
         FROM banco_movimientos m
         JOIN (SELECT MIN(id) AS id FROM banco_movimientos WHERE journal_id = ? AND fecha = ? GROUP BY huella) u ON u.id = m.id
        ORDER BY m.id`,
      [cuenta.id, dia],
    );
    const s = saldosDelMes(sinCopiasEntreArchivos(rows as any[]).map(filaMov));
    if (s) anterior = { saldo: s.final, fuente: `estado de cuenta del ${dia.split("-").reverse().join("/")}` };
  }

  // Sin columna de saldo en el estado de cuenta, el final se calcula con el saldo con que arranco el mes (cierre o
  // estado anterior) + los movimientos del mes (Banesco Panama: Fecha, Referencia y Monto). Se puede corregir a mano.
  const suma = Math.round(lista.reduce((t: number, m: { monto: number }) => t + Math.round(m.monto * 100), 0)) / 100;
  // El archivo original también conserva la apertura de extractos importados antes de reconocer esa fila.
  let apertura: number | undefined;
  const delInicio = estados.rows.filter((e: any) => e.desde <= inicio);
  if (!saldos && lista.length && delInicio.length === 1) {
    const e = delInicio[0];
    if (e.saldo_inicial !== null) {
      // El estado puede arrancar antes del dia 1 (Bancaribe: «31/03/2026 al 30/04/2026»): su saldo inicial + lo de
      // esos dias de su mismo archivo es el saldo con que arranco el mes.
      const { rows } = await query(
        "SELECT COALESCE(SUM(monto), 0) AS antes FROM banco_movimientos WHERE estado_id = ? AND journal_id = ? AND fecha < ?",
        [e.id, cuenta.id, inicio],
      );
      apertura = Math.round((Number(e.saldo_inicial) + Number(rows[0]?.antes || 0)) * 100) / 100;
    } else if (e.desde === inicio && esExcel(e.archivo_nombre)) {
      const { rows } = await query("SELECT archivo FROM banco_estados WHERE id = ? AND journal_id = ?", [e.id, cuenta.id]);
      if (rows[0]?.archivo) {
        const leido = await leerEstado(cuenta, rows[0].archivo, e.archivo_nombre, "");
        if (leido.desde === inicio) apertura = leido.saldoInicialDeclarado;
      }
    }
  }
  const inicial = apertura ?? anterior?.saldo;
  const estado: { inicial: number; final: number; cuadra: boolean; deAnterior?: boolean } | null = saldos ?? (lista.length && inicial !== undefined ? {
    inicial,
    final: Math.round((inicial + suma) * 100) / 100,
    cuadra: true,
    deAnterior: apertura === undefined,
  } : null);

  const ctx = { allowed_company_ids: [cuenta.sede] };
  const [libros, sinConciliar, lineasOdoo, concs] = await Promise.all([
    saldoLibros(cuenta, fin),
    callOdooRPCEstricto<number>(
      "account.bank.statement.line",
      "search_count",
      [[["journal_id", "=", cuenta.id], ["date", ">=", inicio], ["date", "<=", fin], ["is_reconciled", "=", false], ...SOLO_PUBLICADAS]],
      { context: ctx },
    ),
    callOdooRPCEstricto<any[]>(
      "account.bank.statement.line",
      "search_read",
      [[["journal_id", "=", cuenta.id], ["date", ">=", inicio], ["date", "<=", fin], ...SOLO_PUBLICADAS]],
      { fields: ["date", "amount", "payment_ref", "is_reconciled", "move_id", "partner_id"], context: ctx },
    ),
    query("SELECT huella, st_line_id, detalle FROM banco_conciliaciones WHERE journal_id = ?", [cuenta.id]),
  ]);
  // Cada linea del mes con su movimiento del estado de cuenta (si calza): primero por el registro del panel,
  // despues por la regla de «Lineas viejas» (lo que se concilio a mano en Odoo). Con eso se cuentan los
  // conciliados y se arma el detalle de pendientes que frena el cierre.
  const detallePanel = new Map<number, string>();
  const movPorHuella = new Map(movsPanel.map((m) => [m.huella, m]));
  const movPorLinea = new Map<number, MovPanel & { huella: string; descripcion: string }>();
  for (const r of concs.rows as any[]) {
    const mov = movPorHuella.get(String(r.huella));
    if (!mov) continue;
    movPorLinea.set(Number(r.st_line_id), mov);
    detallePanel.set(Number(r.st_line_id), String(r.detalle || ""));
  }
  const sinMovimiento = (lineasOdoo || []).filter((l) => !movPorLinea.has(Number(l.id)));
  if (sinMovimiento.length) {
    // Las huerfanas del panel (su movimiento se quito con su archivo) no se ofrecen: son «ya estaba en Odoo».
    const ligadas = await lineasLigadas(cuenta.id);
    const libres = movsPanel.filter((m) => ![...movPorLinea.values()].some((v) => v.huella === m.huella));
    const pares = emparejarViejas(
      sinMovimiento.filter((l) => !ligadas.has(Number(l.id))).map((l) => ({ id: Number(l.id), fecha: String(l.date), monto: Number(l.amount) || 0, ref: String(l.payment_ref || "") })),
      libres,
    );
    for (const [stLineId, mov] of pares) movPorLinea.set(stLineId, mov);
  }
  // Contrapartidas en Recibos/Pagos Pendientes que quedaron abiertas, propias del mes o de lineas que Odoo
  // da por conciliadas (`desconciliadasEnOdoo`): las que cierran el mes ni conciliadas se ven.
  const abiertas = (lineasOdoo || []).length
    ? await contrapartesAbiertasExtracto(cuenta, [["statement_line_id", "in", (lineasOdoo || []).map((l) => Number(l.id))]])
    : [];
  const abiertasPorLinea = new Map<number, ContrapartePendiente[]>();
  for (const a of abiertas) abiertasPorLinea.set(a.stLineId, [...(abiertasPorLinea.get(a.stLineId) || []), a]);
  const rotas = new Set((lineasOdoo || []).filter((l) => l.is_reconciled && abiertasPorLinea.has(Number(l.id))).map((l) => Number(l.id)));
  const { pendientes, conciliados } = pendientesCierre(
    (lineasOdoo || []).map((l) => {
      const mov = movPorLinea.get(Number(l.id));
      return {
        id: Number(l.id),
        fecha: String(l.date),
        monto: Number(l.amount) || 0,
        ref: mov ? [mov.referencia, mov.descripcion].filter(Boolean).join(" · ") : String(l.payment_ref || ""),
        conciliada: !!l.is_reconciled,
        asientoId: Array.isArray(l.move_id) ? Number(l.move_id[0]) : 0,
        asiento: Array.isArray(l.move_id) ? String(l.move_id[1] || "") : "",
        cliente: Array.isArray(l.partner_id) ? String(l.partner_id[1] || "") : "",
        movimientoId: mov?.huella ?? null,
        detalle: detallePanel.get(Number(l.id)) ?? "",
      } satisfies LineaCierreOdoo;
    }),
    abiertas,
  );
  const cierres = historial.rows.map((r: any) => ({
    sinMovimientos: !!r.sin_movimientos,
    saldoBanco: Number(r.saldo_banco),
    saldoLibros: Number(r.saldo_libros),
    /** El saldo del banco se escribio a mano (no era el que calculaba el panel, `saldoSugerido`). */
    saldoManual: !!r.saldo_manual,
    saldoSugerido: r.saldo_sugerido === null ? null : Number(r.saldo_sugerido),
    /** Dias sin estado de cuenta que se confirmaron sin movimientos al cerrar. */
    diasSinMovimientos: String(r.dias_sin_movimientos || "").split(",").filter(Boolean),
    cerradoPor: String(r.cerrado_por),
    cerradoEl: new Date(r.cerrado_at).toISOString(),
    reabiertoPor: r.reabierto_por ? String(r.reabierto_por) : null,
    reabiertoEl: r.reabierto_at ? new Date(r.reabierto_at).toISOString() : null,
    motivoReapertura: r.motivo_reapertura ? String(r.motivo_reapertura) : null,
  }));
  return {
    mes,
    /** El mes ya termino (no se cierra un mes en curso). */
    terminado: fin < hoyCaracas(),
    movimientos: lista.length,
    /** Saldo inicial y final segun el estado de cuenta (null = sus filas no traen saldo); cuadra = no falta ninguna fila. */
    estado,
    /** Con que saldo arranco el mes (cierre o estado de cuenta anterior); sin movimientos es tambien el final. */
    anterior,
    saldoLibros: libros,
    diasSinEstado: dias.filter((d) => !cubierto(d)),
    lineasSinConciliar: (Number(sinConciliar) || 0) + rotas.size,
    /** Movimientos del estado de cuenta del mes con su linea sana en Odoo (para el «N de M conciliados»). */
    conciliados,
    /** Lo que frena el cierre: lineas del mes en Odoo sin conciliar o desconciliadas alla, con su motivo. */
    pendientes,
    cierre: cierres.find((c: { reabiertoEl: string | null }) => !c.reabiertoEl) ?? null,
    historial: cierres,
    deshechos: deshechos.rows.map((r: any) => ({
      asiento: String(r.asiento),
      fecha: String(r.fecha),
      monto: Number(r.monto),
      descripcion: String(r.descripcion),
      motivo: String(r.motivo || ""),
      por: String(r.hecho_por),
      el: new Date(r.created_at).toISOString(),
    })),
  };
}

export type CuadreMes = Awaited<ReturnType<typeof cuadreMes>>;

/**
 * Que forma el saldo en libros del banco en un mes: el saldo al empezar y cada apunte de la cuenta del banco en
 * Odoo, con su asiento, contra que cuenta quedo y si esta repetido (mismo dia y monto mas veces en Odoo que en el
 * estado de cuenta: Bancamiga BS may-2026, 7 aprobados dos veces). Para entrar y anular lo que sobra.
 */
export async function librosDelMes(cuenta: CuentaBanco, mes: string) {
  await ensureTablas();
  const inicio = `${mes}-01`;
  const fin = finDeMes(mes);
  const ctx = { allowed_company_ids: [cuenta.sede] };
  const leer = async (modelo: string, dominio: any[], campos: string[], extra: Record<string, any> = {}) =>
    (await callOdooRPCEstricto<any[]>(modelo, "search_read", [dominio], { fields: campos, context: ctx, ...extra })) || [];
  const diario = (await leer("account.journal", [["id", "=", cuenta.id]], ["default_account_id"]))[0];
  const cuentaId = Array.isArray(diario?.default_account_id) ? diario.default_account_id[0] : 0;
  if (!cuentaId) throw new Error("El diario no tiene cuenta del banco en Odoo");
  const monto = (l: any) => Math.round(Number(cuenta.moneda ? l.amount_currency : l.balance) * 100) / 100;
  const [inicial, apuntes, { rows: movsGuardados }] = await Promise.all([
    saldoLibros(cuenta, sumarDias(inicio, -1)),
    leer(
      "account.move.line",
      [["account_id", "=", cuentaId], ["parent_state", "=", "posted"], ["date", ">=", inicio], ["date", "<=", fin]],
      ["date", "move_id", "name", "amount_currency", "balance", "statement_line_id"],
      { order: "date, id" },
    ),
    query(
      `SELECT m.estado_id, DATE_FORMAT(m.fecha, '%Y-%m-%d') AS fecha, m.referencia, m.descripcion, m.monto, m.saldo
         FROM banco_movimientos m
         JOIN (SELECT MIN(id) AS id FROM banco_movimientos WHERE journal_id = ? AND fecha BETWEEN ? AND ? GROUP BY huella) u ON u.id = m.id
        ORDER BY m.fecha, m.id`,
      [cuenta.id, inicio, fin],
    ),
  ]);
  const movs = sinCopiasEntreArchivos(movsGuardados as any[]);
  // Contra que quedo cada asiento (las otras cuentas) y si su linea de extracto esta conciliada.
  const moveIds = [...new Set(apuntes.map((a) => a.move_id[0]))];
  const otras = moveIds.length
    ? await leer("account.move.line", [["move_id", "in", moveIds], ["account_id", "!=", cuentaId]], ["move_id", "account_id"])
    : [];
  const contra = new Map<number, string[]>();
  for (const o of otras) contra.set(o.move_id[0], [...new Set([...(contra.get(o.move_id[0]) || []), String(o.account_id[1] || "")])]);
  const stIds = apuntes.map((a) => (Array.isArray(a.statement_line_id) ? a.statement_line_id[0] : 0)).filter(Boolean);
  const st = new Map<number, any>(
    (stIds.length ? await leer("account.bank.statement.line", [["id", "in", stIds]], ["is_reconciled", "unique_import_id"]) : []).map((l) => [l.id, l]),
  );
  const clave = (fecha: string, m: number) => `${fecha}|${Math.round(m * 100)}`;
  const enBanco = new Map<string, number>();
  for (const m of movs) enBanco.set(clave(m.fecha, Number(m.monto)), (enBanco.get(clave(m.fecha, Number(m.monto))) || 0) + 1);
  const enOdoo = new Map<string, number>();
  for (const a of apuntes) enOdoo.set(clave(String(a.date), monto(a)), (enOdoo.get(clave(String(a.date), monto(a))) || 0) + 1);
  const lineas = apuntes.map((a) => {
    const linea = Array.isArray(a.statement_line_id) ? st.get(a.statement_line_id[0]) : null;
    const k = clave(String(a.date), monto(a));
    return {
      fecha: String(a.date),
      asientoId: Number(a.move_id[0]),
      asiento: String(a.move_id[1] || ""),
      descripcion: String(a.name || ""),
      monto: monto(a),
      contra: contra.get(a.move_id[0]) || [],
      deExtracto: !!linea,
      conciliada: linea ? !!linea.is_reconciled : null,
      delPanel: linea ? String(linea.unique_import_id || "").startsWith("panel-") : false,
      /** Mas veces en Odoo que en el estado de cuenta (mismo dia y monto): uno sobra. */
      repetido: (enOdoo.get(k) || 0) > (enBanco.get(k) || 0) && (enOdoo.get(k) || 0) > 1,
      /** No esta en el estado de cuenta del panel (mismo dia y monto). */
      noEnBanco: movs.length > 0 && !enBanco.has(k),
    };
  });
  const total = Math.round(lineas.reduce((t, l) => t + Math.round(l.monto * 100), 0)) / 100;
  return { mes, inicial, total, final: Math.round((inicial + total) * 100) / 100, lineas };
}

/**
 * Registra en Odoo la transferencia interna de un movimiento del banco (Caracas: de Banesco a Bancamiga para pagar
 * alcaldia, SENIAT o nomina; Valencia: de Banesco a Criptos con el cambista) como la registran en Odoo: un pago con
 * diario destino (`is_internal_transfer`); al confirmarlo Odoo crea sola la otra pata. Entrada = vino de `otraCuenta`;
 * salida = fue a `otraCuenta`. Si ya hay una transferencia del mismo monto entre esas dos cuentas en +-3 dias, sin
 * conciliar en este diario (la otra cuenta se concilio primero), usa esa. Devuelve el pago de este diario.
 */
async function transferenciaInterna(
  cuenta: CuentaBanco,
  mov: { fecha: string; referencia: string; descripcion: string; monto: number },
  otraCuenta: number,
  tasa: number | null,
  autor: { nombre: string; email: string },
): Promise<{ error: string } | { pagoId: number; hecho: string }> {
  const ctx = { allowed_company_ids: [cuenta.sede], company_id: cuenta.sede };
  const leer = async (modelo: string, dominio: any[], campos: string[]) =>
    (await rpc<any[]>(cuenta.sede, modelo, "search_read", [dominio], { fields: campos, context: ctx })) || [];
  const otra = (await otrasCuentasDeLaSede(cuenta)).find((d) => d.id === otraCuenta);
  if (!otra) return { error: "Esa cuenta no es de la sede o no es un banco o caja" };
  const entrada = mov.monto > 0;
  const importe = Math.round(Math.abs(mov.monto) * 100) / 100;
  const cifra = (n: number) => n.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dias = (n: number) => sumarDias(mov.fecha, n);
  // La pata de este diario de una transferencia que ya existe.
  const existentes = await leer(
    "account.payment",
    [
      ["journal_id", "=", cuenta.id],
      ["is_internal_transfer", "=", true],
      ["state", "=", "posted"],
      ["payment_type", "=", entrada ? "inbound" : "outbound"],
      ["amount", "=", importe],
      ["date", ">=", dias(-3)],
      ["date", "<=", dias(3)],
      ["is_matched", "=", false],
    ],
    ["name", "destination_journal_id", "paired_internal_transfer_payment_id"],
  );
  const ya = existentes.find((p) => {
    const destino = Array.isArray(p.destination_journal_id) ? p.destination_journal_id[0] : 0;
    return destino === otraCuenta || destino === cuenta.id;
  });
  if (ya) return { pagoId: ya.id, hecho: `transferencia ya registrada en Odoo (${ya.name})` };

  const otraMoneda = (otra.moneda || "USD") !== (cuenta.moneda || "USD");
  if (otraMoneda && !(tasa && tasa > 0)) return { error: `${otra.nombre} es de otra moneda: escribe la tasa del cambio` };
  const valores: Record<string, unknown> = {
    payment_type: entrada ? "inbound" : "outbound",
    is_internal_transfer: true,
    journal_id: cuenta.id,
    destination_journal_id: otraCuenta,
    amount: importe,
    date: mov.fecha,
    ref: (mov.referencia || mov.descripcion || "Transferencia interna").slice(0, 120),
  };
  if (tasa && tasa > 0) Object.assign(valores, { custom_rate: true, tax_today: tasa, amount_local: Math.round((importe / tasa) * 100) / 100 });
  const pagoId = Number(await rpc<number>(cuenta.sede, "account.payment", "create", [valores], { context: ctx }));
  if (!pagoId) return { error: "Odoo no creó la transferencia" };
  await rpc(cuenta.sede, "account.payment", "action_post", [[pagoId]], { context: ctx });
  const pago = (await leer("account.payment", [["id", "=", pagoId]], ["name", "state", "paired_internal_transfer_payment_id"]))[0];
  if (pago?.state !== "posted") return { error: "Odoo no confirmó la transferencia: revísala allá" };
  try {
    await rpc(cuenta.sede, "account.payment", "message_post", [[pagoId]], {
      body:
        `Transferencia interna registrada desde el panel (Conciliación bancaria) por ${escaparHtml(autor.nombre || autor.email)} ` +
        `(${escaparHtml(autor.email)}): ${entrada ? "entrada desde" : "salida a"} ${escaparHtml(otra.nombre)}, ${cifra(importe)}, ` +
        `movimiento del banco del ${mov.fecha}, ref ${escaparHtml(mov.referencia || "—")}.`,
      message_type: "comment",
      subtype_xmlid: "mail.mt_note",
      context: ctx,
    });
  } catch {
    // la nota es informativa
  }
  const par = Array.isArray(pago.paired_internal_transfer_payment_id) ? ` y ${pago.paired_internal_transfer_payment_id[1]} en ${otra.nombre}` : "";
  return { pagoId, hecho: `transferencia interna registrada: ${pago.name}${par}` };
}

/** Saldo del banco con que se cierra y, si no se puede cerrar, por que. */
function revisarCierre(
  c: CuadreMes,
  sinMovimientos: boolean,
  saldoEscrito: number | null,
  /** Quien cierra confirma que los dias sin estado de cuenta no tuvieron movimientos. */
  diasConfirmados = false,
): { saldo: number; manual: boolean; sugerido: number | null } | { error: string } {
  if (!c.terminado) return { error: "El mes todavía no termina" };
  if (c.cierre) return { error: "Ese mes ya está cerrado" };
  if (sinMovimientos && c.movimientos) return { error: `El estado de cuenta tiene ${c.movimientos} movimientos en el mes` };
  if (!sinMovimientos && !c.movimientos) return { error: "No hay movimientos del mes: sube el estado de cuenta o ciérralo sin movimientos" };
  if (!sinMovimientos && c.diasSinEstado.length && !diasConfirmados) {
    return { error: `Falta el estado de cuenta de ${c.diasSinEstado.length} día(s) del mes: súbelo o confirma que esos días no hubo movimientos` };
  }
  if (!sinMovimientos && c.estado && !c.estado.cuadra) return { error: "Los saldos del estado de cuenta no cuadran: le falta algún movimiento" };
  // Con movimientos, el saldo escrito solo cuando el estado de cuenta no lo trae. Sin movimientos manda el escrito: el
  // saldo que encontro el panel (cierre anterior o ultimo estado de cuenta) puede no ser el del banco (Caracas, nov-2026).
  // Lo mismo si el saldo final salio del mes anterior + los movimientos (el estado de cuenta no trae saldo).
  const calculado = sinMovimientos ? (c.anterior?.saldo ?? null) : (c.estado?.final ?? null);
  const mandaEscrito = sinMovimientos || !!c.estado?.deAnterior;
  const saldo = mandaEscrito ? (saldoEscrito ?? calculado) : (calculado ?? saldoEscrito);
  const manual = saldoEscrito !== null && (mandaEscrito || calculado === null) && (calculado === null || Math.abs(saldoEscrito - calculado) >= 0.005);
  if (saldo === null || !Number.isFinite(saldo)) return { error: "Escribe el saldo final del banco del mes" };
  if (c.lineasSinConciliar) return { error: `Odoo tiene ${c.lineasSinConciliar} línea(s) del banco del mes sin conciliar` };
  if (Math.abs(saldo - c.saldoLibros) >= 0.01) {
    return {
      error: `El saldo del banco (${saldo.toFixed(2)}) no es el de Odoo (${c.saldoLibros.toFixed(2)}): diferencia ${(saldo - c.saldoLibros).toFixed(2)}`,
    };
  }
  return { saldo, manual, sugerido: calculado };
}

/** Cierra el mes si quedo bien (ver revisarCierre): desde ahi no se concilia, revierte ni sube nada de ese mes. */
export async function cerrarMes(
  cuenta: CuentaBanco,
  mes: string,
  opciones: { sinMovimientos: boolean; saldo: number | null; diasSinMovimientos?: boolean },
  email: string,
): Promise<{ error: string } | { ok: true }> {
  const c = await cuadreMes(cuenta, mes);
  const r = revisarCierre(c, opciones.sinMovimientos, opciones.saldo, !!opciones.diasSinMovimientos);
  if ("error" in r) return r;
  // Queda anotado que dias se dieron por sin movimientos (y quien, en cerrado_por).
  const dias = opciones.sinMovimientos ? "" : c.diasSinEstado.join(",").slice(0, 400);
  await query(
    "INSERT INTO banco_cierres (journal_id, company_id, mes, sin_movimientos, saldo_banco, saldo_libros, saldo_manual, saldo_sugerido, dias_sin_movimientos, cerrado_por) VALUES (?,?,?,?,?,?,?,?,?,?)",
    [cuenta.id, cuenta.sede, mes, opciones.sinMovimientos ? 1 : 0, r.saldo, c.saldoLibros, r.manual ? 1 : 0, r.sugerido, dias, email],
  );
  return { ok: true };
}

/** Reabre un mes cerrado con motivo: la fila queda de historial. */
export async function reabrirMes(cuenta: CuentaBanco, mes: string, motivo: string, email: string) {
  await ensureTablas();
  const [res]: any = await db.execute(
    "UPDATE banco_cierres SET reabierto_por = ?, reabierto_at = NOW(), motivo_reapertura = ? WHERE journal_id = ? AND mes = ? AND reabierto_at IS NULL",
    [email, motivo.slice(0, 500), cuenta.id, mes],
  );
  return res.affectedRows > 0;
}

// ---------- Resumen de conciliaciones ----------

/** Como va un mes de una cuenta en el resumen. */
export type EstadoResumen = "cerrado" | "listo" | "pendiente" | "sin_estado" | "en_curso";
export type CeldaResumen = {
  estado: EstadoResumen;
  cerradoSinEstado?: boolean;
  movimientos: number;
  conciliados: number;
  diasSinEstado: number;
  lineasSinConciliar: number;
  saldoBanco: number | null;
  saldoLibros: number | null;
  diferencia: number | null;
  cerradoPor: string | null;
  cerradoEl: string | null;
  /** Lo que falta para cerrar el mes, en palabras. */
  faltan: string[];
};
export type ResumenConciliaciones = {
  meses: string[];
  cuentas: { id: number; nombre: string; moneda: string; sinEstados: boolean; meses: Record<string, CeldaResumen> }[];
  calculadoEl: string;
};

const cacheResumen = new Map<string, { hasta: number; datos: ResumenConciliaciones }>();

/** Corre `fn` sobre cada elemento con `n` a la vez (Odoo no aguanta todas las cuentas y meses juntos). */
async function deA<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const res: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        res[k] = await fn(items[k]);
      }
    }),
  );
  return res;
}

/**
 * Resumen de las conciliaciones de las cuentas de una sede, mes por mes desde el corte a Odoo: cerrado, listo para
 * cerrar o que falta (estado de cuenta, movimientos sin conciliar, lineas sin conciliar en Odoo, diferencia con los
 * libros). Para llevar el control sin entrar cuenta por cuenta. Los numeros de un mes abierto salen del mismo calculo
 * de la pestaña Conciliar y del cierre (`conciliacionPeriodo` + `cuadreMes`); un mes cerrado, de su cierre. Una cuenta
 * sin ningun estado de cuenta cargado no se calcula mes por mes. 10 min en memoria (`refrescar` lo salta).
 */
export async function resumenConciliaciones(cuentas: CuentaBanco[], refrescar = false): Promise<ResumenConciliaciones> {
  const clave = cuentas.map((c) => c.id).join(",");
  const guardado = cacheResumen.get(clave);
  if (!refrescar && guardado && guardado.hasta > Date.now()) return guardado.datos;
  await ensureTablas();
  const hoy = hoyCaracas();
  const meses: string[] = [];
  for (let m = CORTE_ODOO.slice(0, 7); m <= hoy.slice(0, 7); m = sumarDias(`${m}-01`, 32).slice(0, 7)) meses.push(m);
  const ids = cuentas.map((c) => c.id);
  const lista = ids.map(() => "?").join(",");
  const [cierres, conteos, estados] = ids.length
    ? await Promise.all([
        query(
          `SELECT c.journal_id, c.mes, c.saldo_banco, c.saldo_libros, c.cerrado_por, c.cerrado_at,
                  NOT EXISTS (
                    SELECT 1 FROM banco_estados e
                    WHERE e.journal_id = c.journal_id AND e.desde <= LAST_DAY(CONCAT(c.mes, '-01'))
                      AND e.hasta >= CONCAT(c.mes, '-01')
                  ) AS sin_estado
             FROM banco_cierres c
            WHERE journal_id IN (${lista}) AND reabierto_at IS NULL`,
          ids,
        ),
        query(
          `SELECT journal_id, DATE_FORMAT(fecha, '%Y-%m') AS mes, COUNT(DISTINCT huella) AS n FROM banco_movimientos
            WHERE journal_id IN (${lista}) AND fecha >= ? GROUP BY journal_id, mes`,
          [...ids, `${meses[0]}-01`],
        ),
        query(`SELECT DISTINCT journal_id FROM banco_estados WHERE journal_id IN (${lista})`, ids),
      ])
    : [{ rows: [] as any[] }, { rows: [] as any[] }, { rows: [] as any[] }];
  const cierre = new Map<string, any>(cierres.rows.map((r: any) => [`${r.journal_id}|${r.mes}`, r]));
  const movsMes = new Map<string, number>(conteos.rows.map((r: any) => [`${r.journal_id}|${r.mes}`, Number(r.n)]));
  const conEstados = new Set<number>(estados.rows.map((r: any) => Number(r.journal_id)));

  const vacia = (estado: EstadoResumen, faltan: string[]): CeldaResumen => ({
    estado,
    movimientos: 0,
    conciliados: 0,
    diasSinEstado: 0,
    lineasSinConciliar: 0,
    saldoBanco: null,
    saldoLibros: null,
    diferencia: null,
    cerradoPor: null,
    cerradoEl: null,
    faltan,
  });
  // Las celdas que hay que calcular con Odoo: meses abiertos con movimientos en cuentas que tienen estado de cuenta.
  const tareas = cuentas.flatMap((c) =>
    conEstados.has(c.id) ? meses.filter((m) => !cierre.has(`${c.id}|${m}`) && movsMes.get(`${c.id}|${m}`)).map((m) => ({ c, m })) : [],
  );
  const calculadas = new Map<string, CeldaResumen>();
  await deA(tareas, 3, async ({ c, m }) => {
    const k = `${c.id}|${m}`;
    try {
      const [conc, cuadre] = await Promise.all([conciliacionPeriodo(c, `${m}-01`, finDeMes(m)), cuadreMes(c, m)]);
      // Lo mismo que cuenta la pestaña Conciliar como conciliado (`yaConciliado`).
      const conciliados = conc.movimientos.filter((x) => !!x.odoo || !!x.anulado || !!x.pago?.conciliado).length;
      const saldoBanco = cuadre.estado?.final ?? null;
      const diferencia = saldoBanco === null ? null : Math.round((saldoBanco - cuadre.saldoLibros) * 100) / 100;
      const faltan: string[] = [];
      const pendientes = conc.movimientos.length - conciliados;
      if (pendientes) faltan.push(`${pendientes} movimiento${pendientes === 1 ? "" : "s"} sin conciliar`);
      if (cuadre.diasSinEstado.length) faltan.push(`estado de cuenta de ${cuadre.diasSinEstado.length} día(s) o confirmar que no hubo movimientos`);
      if (cuadre.lineasSinConciliar) faltan.push(`${cuadre.lineasSinConciliar} línea(s) sin conciliar en Odoo`);
      if (cuadre.estado && !cuadre.estado.cuadra) faltan.push("los saldos del estado de cuenta no cuadran");
      if (diferencia !== null && diferencia !== 0) {
        faltan.push(`diferencia con Odoo de ${diferencia.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
      }
      if (saldoBanco === null) faltan.push("el saldo final del banco");
      // Listo = solo falta pulsar «Cerrar el mes» (los dias sin estado de cuenta se confirman ahi mismo).
      const soloDias = faltan.length === 1 && cuadre.diasSinEstado.length > 0;
      calculadas.set(k, {
        estado: !cuadre.terminado ? "en_curso" : !faltan.length || soloDias ? "listo" : "pendiente",
        movimientos: conc.movimientos.length,
        conciliados,
        diasSinEstado: cuadre.diasSinEstado.length,
        lineasSinConciliar: cuadre.lineasSinConciliar,
        saldoBanco,
        saldoLibros: cuadre.saldoLibros,
        diferencia,
        cerradoPor: null,
        cerradoEl: null,
        faltan,
      });
    } catch (e: any) {
      console.error("[bancos] resumen", c.nombre, m, e?.message);
      calculadas.set(k, vacia("pendiente", ["no se pudo leer de Odoo: ábrelo en Conciliar"]));
    }
  });

  const datos: ResumenConciliaciones = {
    meses,
    calculadoEl: new Date().toISOString(),
    cuentas: cuentas.map((c) => ({
      id: c.id,
      nombre: c.nombre,
      moneda: c.moneda || "USD",
      sinEstados: !conEstados.has(c.id),
      meses: Object.fromEntries(
        meses.map((m): [string, CeldaResumen] => {
          const k = `${c.id}|${m}`;
          const ci = cierre.get(k);
          if (ci) {
            const banco = Number(ci.saldo_banco);
            const libros = Number(ci.saldo_libros);
            return [
              m,
              {
                ...vacia("cerrado", []),
                cerradoSinEstado: Number(ci.sin_estado) === 1,
                movimientos: movsMes.get(k) || 0,
                conciliados: movsMes.get(k) || 0,
                saldoBanco: banco,
                saldoLibros: libros,
                diferencia: Math.round((banco - libros) * 100) / 100,
                cerradoPor: String(ci.cerrado_por),
                cerradoEl: new Date(ci.cerrado_at).toISOString(),
              },
            ];
          }
          const hecha = calculadas.get(k);
          if (hecha) return [m, hecha];
          // Sin movimientos cargados: falta el estado de cuenta, o el mes no tuvo movimientos (se cierra desde Conciliar).
          const enCurso = finDeMes(m) >= hoy;
          return [m, vacia(enCurso ? "en_curso" : "sin_estado", enCurso ? [] : ["el estado de cuenta, o cerrarlo sin movimientos"])];
        }),
      ),
    })),
  };
  cacheResumen.set(clave, { hasta: Date.now() + 10 * 60_000, datos });
  return datos;
}

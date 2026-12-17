import { db, query } from "@/lib/db";
import { SEDES_VALIDAS } from "@/lib/auth/sedeRol";
import { urlPanel } from "@/lib/usuarios/avisoRol";
import { asesoresDeSede } from "@/lib/visitas/acceso";
import { asegurarTablasPlanificacion } from "@/lib/visitas/planificacion";
import { ahoraEnSede, estadoSemana, lunesDeFecha, sumarDias, type EstadoSemana } from "@/lib/visitas/planObligatorio";

/**
 * Lecturas y avisos del plan de visitas obligatorio (reglas en
 * lib/visitas/planObligatorio.ts). Feriados = `biometrico_dias` de Asistencia
 * (tipo `feriado`, sede 0 = todas); si la tabla no existe, ninguno.
 */

export async function feriadosDe(companyId: number, desde: string, hasta: string): Promise<Set<string>> {
  try {
    const r = await query(
      "SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha FROM biometrico_dias WHERE tipo = 'feriado' AND sede IN (0, ?) AND fecha BETWEEN ? AND ?",
      [companyId, desde, hasta],
    );
    return new Set((r.rows as any[]).map((x) => String(x.fecha)));
  } catch {
    return new Set();
  }
}

/** userId de los asesores con al menos una visita en el plan de cada lunes. */
async function conPlan(companyId: number, lunes: string[]): Promise<Set<string>> {
  if (lunes.length === 0) return new Set();
  await asegurarTablasPlanificacion();
  const r = await query(
    `SELECT p.user_id, DATE_FORMAT(p.semana_inicio, '%Y-%m-%d') AS lunes
       FROM visit_plans p
      WHERE p.company_id = ? AND p.semana_inicio IN (${lunes.map(() => "?").join(",")})
        AND EXISTS (SELECT 1 FROM visit_plan_items i WHERE i.plan_id = p.id)`,
    [companyId, ...lunes],
  );
  return new Set((r.rows as any[]).map((x) => `${Number(x.user_id)}|${x.lunes}`));
}

export interface SemanaSinPlan { userId: number; vendedor: string; lunes: string; plazo: string; meta: number }

/**
 * Semanas obligatorias con el plazo vencido (plazo dentro de [desde, hasta])
 * en que un asesor no cargó el plan. Las usa la Cobertura territorial como 0 %.
 */
export async function semanasSinPlan(companyId: number, desde: string, hasta: string, ahora = new Date(), userId?: number): Promise<SemanaSinPlan[]> {
  const ahoraSede = ahoraEnSede(companyId, ahora);
  const feriados = await feriadosDe(companyId, lunesDeFecha(desde), hasta);
  const semanas: EstadoSemana[] = [];
  for (let l = lunesDeFecha(desde); l <= hasta; l = sumarDias(l, 7)) {
    const e = estadoSemana(l, feriados, ahoraSede);
    if (e.vencido && e.plazo! >= desde && e.plazo! <= hasta) semanas.push(e);
  }
  if (semanas.length === 0) return [];
  let asesores = await asesoresDeSede(companyId);
  if (userId) asesores = asesores.filter((a) => a.userId === userId);
  const tienen = await conPlan(companyId, semanas.map((s) => s.lunes));
  return semanas.flatMap((s) =>
    asesores
      .filter((a) => !tienen.has(`${a.userId}|${s.lunes}`))
      .map((a) => ({ userId: a.userId, vendedor: a.nombre, lunes: s.lunes, plazo: s.plazo!, meta: s.meta })),
  );
}

/** Estado de una semana y quién falta por cargar su plan. */
export async function faltantesSemana(companyId: number, lunes: string, ahora = new Date()) {
  const feriados = await feriadosDe(companyId, lunes, sumarDias(lunes, 4));
  const estado = estadoSemana(lunes, feriados, ahoraEnSede(companyId, ahora));
  const asesores = await asesoresDeSede(companyId);
  const tienen = await conPlan(companyId, [lunes]);
  const faltantes = estado.obligatoria ? asesores.filter((a) => !tienen.has(`${a.userId}|${lunes}`)) : [];
  return { estado, total: asesores.length, faltantes: faltantes.map((a) => ({ userId: a.userId, vendedor: a.nombre })) };
}

/* ── Correo al asesor (con su gerencia en copia) ─────────────────────────── */

let tablaLista: Promise<unknown> | null = null;
function asegurarTablaAvisos() {
  if (tablaLista) return tablaLista;
  tablaLista = db
    .query(
      `CREATE TABLE IF NOT EXISTS visit_plan_avisos (
        id INT AUTO_INCREMENT PRIMARY KEY,
        company_id INT NOT NULL,
        user_id INT NOT NULL,
        semana_inicio DATE NOT NULL,
        vendedor VARCHAR(255) NOT NULL,
        email VARCHAR(255) NOT NULL,
        gerentes TEXT NULL,
        meta INT NOT NULL,
        plazo DATE NOT NULL,
        url_panel VARCHAR(255) NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        enviado_at DATETIME NULL,
        UNIQUE KEY uq_aviso (company_id, user_id, semana_inicio)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    )
    .catch((e) => {
      tablaLista = null;
      throw e;
    });
  return tablaLista;
}

/**
 * Lo corre el cron de server.js cada hora de lunes a viernes: en cada sede,
 * si ya venció el plazo de la semana, anota un aviso por asesor sin plan
 * (uno por semana, `uq_aviso`) y se lo pasa a n8n (`N8N_PLAN_VISITAS_WEBHOOK_URL`,
 * flujo "Planificación - Plan de visitas faltante", importable desde
 * `scripts/n8n-plan-visitas-faltante.json`). Como el webhook es público, solo
 * viaja `{evento, aviso_id}`: n8n lee la fila y la manda solo si el asesor
 * sigue sin plan. Sin la variable no se anota ni se avisa.
 */
export async function avisarFaltantes(ahora = new Date()) {
  const url = process.env.N8N_PLAN_VISITAS_WEBHOOK_URL;
  if (!url) return { avisos: 0, motivo: "sin N8N_PLAN_VISITAS_WEBHOOK_URL" };
  await asegurarTablaAvisos();
  const resultado: Record<number, number | string> = {};
  let avisos = 0;
  for (const cid of SEDES_VALIDAS) {
    try {
      const lunes = lunesDeFecha(ahoraEnSede(cid, ahora).slice(0, 10));
      const { estado, faltantes } = await faltantesSemana(cid, lunes, ahora);
      resultado[cid] = 0;
      if (!estado.vencido || faltantes.length === 0) continue;
      const g = await query(
        `SELECT uc.email FROM users_config uc JOIN roles r ON r.id = uc.role_id
          WHERE LOWER(TRIM(r.name)) = 'gerencia de ventas' AND uc.cids = ? AND COALESCE(uc.is_active, 1) = 1`,
        [cid],
      );
      const gerentes = (g.rows as any[]).map((x) => String(x.email || "").trim()).filter(Boolean).join(",");
      for (const f of faltantes) {
        const u = await query("SELECT email FROM users_config WHERE id = ? LIMIT 1", [f.userId]);
        const email = String((u.rows as any[])[0]?.email || "").trim();
        if (!email) continue;
        const [ins]: any = await db.execute(
          `INSERT IGNORE INTO visit_plan_avisos (company_id, user_id, semana_inicio, vendedor, email, gerentes, meta, plazo, url_panel)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [cid, f.userId, lunes, f.vendedor, email, gerentes || null, estado.meta, estado.plazo, urlPanel()],
        );
        const avisoId = Number(ins?.insertId);
        if (!ins?.affectedRows || !avisoId) continue;
        const r = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ evento: "plan_visitas_faltante", aviso_id: avisoId }),
        });
        if (!r.ok) console.error(`[planObligatorio] aviso ${avisoId}: n8n respondió ${r.status}`);
        avisos++;
        resultado[cid] = Number(resultado[cid]) + 1;
      }
    } catch (e: any) {
      console.error(`[planObligatorio] sede ${cid}:`, e?.message);
      resultado[cid] = `error: ${e?.message}`;
    }
  }
  return { avisos, resultado };
}

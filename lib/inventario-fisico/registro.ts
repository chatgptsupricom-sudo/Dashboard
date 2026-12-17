import crypto from "crypto";
import { db } from "@/lib/db";
import {
  MAX_PERSONAS,
  MINUTOS_REINGRESO,
  SEGUNDOS_SIN_SENAL,
  aFechaOdoo,
  armarGrupos,
  errorMotivo,
  errorPersona,
  esRolPersona,
  revisarRegistro,
  sinSenal,
  texto,
  tokenRegistroValido,
  tokenTelefonoValido,
  utcAIso,
  type PersonaRegistro,
  type RevisionRegistro,
  type RolPersona,
} from "@/lib/inventario-fisico/tipos";
import {
  ErrorInventario,
  afectadas,
  ahoraSql,
  avisar,
  conTransaccion,
  exigirJornada,
  fechaCol,
  filas,
  leerJornada,
  registrarEvento,
  type Jornada,
} from "@/lib/inventario-fisico/datos";

/**
 * Registro de la gente por QR y armado de los grupos.
 *
 * Quien dirige abre el registro: la jornada recibe una llave (`registro_token`)
 * que va en el QR. Cada teléfono que lo escanea entra como una persona sin
 * nombre y recibe su propia llave (se guarda solo su hash); con ella pone su
 * nombre y, después, cuenta. Los que cuentan no tienen usuario del panel.
 *
 * Quien dirige marca a los almacenistas y dice cuántos grupos quiere; al
 * «Terminar el registro» el panel arma los grupos (uno por almacenista, los
 * contadores repartidos al azar y parejo) y el QR deja de servir. Quien
 * llegue tarde entra si se vuelve a abrir el registro y queda sin grupo
 * hasta que lo asignen.
 */

const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

/** Estados en que el QR deja entrar (si el registro está abierto). */
const ESTADOS_REGISTRO = ["preparacion", "conteo"] as const;

// ─── Lo que ve quien dirige ──────────────────────────────────────────────

export type PersonaVista = {
  id: number;
  nombre: string | null;
  rol: RolPersona;
  grupo_id: number | null;
  grupo_numero: number | null;
  activa: boolean;
  entro_at: string | null;
  nombre_at: string | null;
  visto_at: string | null;
  sin_senal: boolean;
  sacada_at: string | null;
  sacada_por: string | null;
  motivo_sacada: string | null;
  /** Productos que tiene tomados ahora. */
  tomadas: number;
};

export type GrupoVista = {
  id: number;
  numero: number;
  almacenista: { id: number; nombre: string } | null;
  contadores: Array<{ id: number; nombre: string }>;
};

export async function listarPersonas(jornadaId: number): Promise<PersonaVista[]> {
  const ahora = new Date();
  const r = await filas(
    db,
    `SELECT p.id, p.nombre, p.rol, p.grupo_id, g.numero, ${fechaCol("p.entro_at", "entro_at")},
            ${fechaCol("p.nombre_at", "nombre_at")}, ${fechaCol("p.visto_at", "visto_at")},
            ${fechaCol("p.sin_senal_desde", "sin_senal_desde")},
            ${fechaCol("p.sacada_at", "sacada_at")}, p.sacada_por, p.motivo_sacada,
            (SELECT COUNT(*) FROM inv_tareas t WHERE t.persona_id = p.id AND t.estado = 'tomada' AND t.anulada_at IS NULL) AS tomadas
       FROM inv_personas p LEFT JOIN inv_grupos g ON g.id = p.grupo_id
      WHERE p.jornada_id = ?
      ORDER BY p.id`,
    [jornadaId],
  );
  return r.map((f) => {
    const visto = utcAIso(f.visto_at);
    return {
      id: Number(f.id),
      nombre: f.nombre ?? null,
      rol: esRolPersona(f.rol) ? f.rol : "contador",
      grupo_id: f.grupo_id === null ? null : Number(f.grupo_id),
      grupo_numero: f.numero === null || f.numero === undefined ? null : Number(f.numero),
      activa: !f.sacada_at,
      entro_at: utcAIso(f.entro_at),
      nombre_at: utcAIso(f.nombre_at),
      visto_at: visto,
      // Apagado por el vigía (quedó en el Historial) o ya pasó el tiempo.
      sin_senal: !!f.sin_senal_desde || sinSenal(visto, ahora),
      sacada_at: utcAIso(f.sacada_at),
      sacada_por: f.sacada_por ?? null,
      motivo_sacada: f.motivo_sacada ?? null,
      tomadas: Number(f.tomadas || 0),
    };
  });
}

export async function listarGrupos(jornadaId: number, personas?: PersonaVista[]): Promise<GrupoVista[]> {
  const gente = personas ?? (await listarPersonas(jornadaId));
  const r = await filas(db, "SELECT id, numero, almacenista_id FROM inv_grupos WHERE jornada_id = ? ORDER BY numero", [jornadaId]);
  return r.map((g) => {
    const id = Number(g.id);
    const alm = gente.find((p) => p.id === Number(g.almacenista_id) && p.activa);
    return {
      id,
      numero: Number(g.numero),
      almacenista: alm ? { id: alm.id, nombre: alm.nombre || "Sin nombre" } : null,
      contadores: gente
        .filter((p) => p.activa && p.grupo_id === id && p.rol === "contador")
        .map((p) => ({ id: p.id, nombre: p.nombre || "Sin nombre" })),
    };
  });
}

const aRegistro = (p: PersonaVista): PersonaRegistro => ({
  id: p.id,
  nombre: p.nombre,
  rol: p.rol,
  grupo_id: p.grupo_id,
  activa: p.activa,
});

export type EstadoRegistro = {
  abierto: boolean;
  /** Ruta del enlace del QR, sin el dominio (la pantalla le pone el suyo). */
  ruta: string | null;
  esperadas: number | null;
  num_grupos: number | null;
  armados: boolean;
  armados_at: string | null;
  armados_por: string | null;
  personas: PersonaVista[];
  grupos: GrupoVista[];
  /** Personas activas con nombre y sin grupo (llegaron tarde). */
  sin_grupo: number;
  revision: RevisionRegistro;
};

export const rutaRegistro = (token: string) => `/es/conteo-inventario?r=${encodeURIComponent(token)}`;
export const rutaReingreso = (token: string) => `/es/conteo-inventario?v=${encodeURIComponent(token)}`;

export async function estadoRegistro(j: Jornada): Promise<EstadoRegistro> {
  const personas = await listarPersonas(j.id);
  const grupos = await listarGrupos(j.id, personas);
  const armados = !!j.grupos_armados_at;
  return {
    abierto: j.registro_abierto,
    ruta: j.registro_token ? rutaRegistro(j.registro_token) : null,
    esperadas: j.personas_esperadas,
    num_grupos: j.num_grupos,
    armados,
    armados_at: j.grupos_armados_at,
    armados_por: j.grupos_armados_por,
    personas,
    grupos,
    sin_grupo: armados ? personas.filter((p) => p.activa && p.nombre && p.grupo_id === null).length : 0,
    revision: revisarRegistro(personas.map(aRegistro), j.num_grupos, j.personas_esperadas),
  };
}

// ─── Acciones de quien dirige ────────────────────────────────────────────

const nuevaLlaveRegistro = () => crypto.randomBytes(24).toString("base64url");

/** Abre el registro (el QR empieza a servir). Crea la llave si no tiene. */
export async function abrirRegistro(jornadaId: number, por: string): Promise<void> {
  await conTransaccion(async (conn) => {
    const j = await exigirJornada(jornadaId, ESTADOS_REGISTRO, conn, true);
    if (j.registro_abierto) return;
    await conn.execute(
      "UPDATE inv_jornadas SET registro_abierto = 1, registro_token = COALESCE(registro_token, ?), version = version + 1 WHERE id = ?",
      [nuevaLlaveRegistro(), jornadaId],
    );
    await registrarEvento(conn, jornadaId, "registro_abierto", { tarde: !!j.grupos_armados_at }, por);
  });
  avisar({ jornada_id: jornadaId, tipo: "registro" });
}

export async function cerrarRegistro(jornadaId: number, por: string): Promise<void> {
  await conTransaccion(async (conn) => {
    const j = await exigirJornada(jornadaId, ["preparacion", "corte", "conteo", "revision"], conn, true);
    if (!j.registro_abierto) return;
    await conn.execute("UPDATE inv_jornadas SET registro_abierto = 0, version = version + 1 WHERE id = ?", [jornadaId]);
    await registrarEvento(conn, jornadaId, "registro_cerrado", null, por);
  });
  avisar({ jornada_id: jornadaId, tipo: "registro" });
}

/**
 * Cambia la llave del QR (si una foto del QR salió del galpón). Los que ya
 * entraron siguen con la suya; el QR viejo deja de servir.
 */
export async function nuevaLlave(jornadaId: number, por: string): Promise<void> {
  await conTransaccion(async (conn) => {
    await exigirJornada(jornadaId, ESTADOS_REGISTRO, conn, true);
    await conn.execute("UPDATE inv_jornadas SET registro_token = ?, version = version + 1 WHERE id = ?", [
      nuevaLlaveRegistro(),
      jornadaId,
    ]);
    await registrarEvento(conn, jornadaId, "registro_nueva_llave", null, por);
  });
  avisar({ jornada_id: jornadaId, tipo: "registro" });
}

/** Cuántas personas se esperan (para la barra) y cuántos grupos. */
export async function configurarRegistro(
  jornadaId: number,
  d: { esperadas?: unknown; num_grupos?: unknown },
  por: string,
): Promise<void> {
  const sets: string[] = [];
  const params: any[] = [];
  const detalle: Record<string, unknown> = {};
  if (d.esperadas !== undefined) {
    const v = d.esperadas === null || d.esperadas === "" ? null : Number(d.esperadas);
    if (v !== null && !(Number.isInteger(v) && v >= 1 && v <= MAX_PERSONAS)) {
      throw new ErrorInventario(`Las personas esperadas van de 1 a ${MAX_PERSONAS}`);
    }
    sets.push("personas_esperadas = ?");
    params.push(v);
    detalle.esperadas = v;
  }
  if (d.num_grupos !== undefined) {
    const v = d.num_grupos === null || d.num_grupos === "" ? null : Number(d.num_grupos);
    if (v !== null && !(Number.isInteger(v) && v >= 1 && v <= 50)) throw new ErrorInventario("Los grupos van de 1 a 50");
    sets.push("num_grupos = ?");
    params.push(v);
    detalle.num_grupos = v;
  }
  if (!sets.length) return;
  await conTransaccion(async (conn) => {
    const j = await exigirJornada(jornadaId, ["preparacion"], conn, true);
    if (d.num_grupos !== undefined && j.grupos_armados_at) {
      throw new ErrorInventario("Los grupos ya están armados: deshazlos para cambiar cuántos son", 409, "grupos_armados");
    }
    await conn.execute(`UPDATE inv_jornadas SET ${sets.join(", ")}, version = version + 1 WHERE id = ?`, [...params, jornadaId]);
    await registrarEvento(conn, jornadaId, "registro_configurado", detalle, por);
  });
  avisar({ jornada_id: jornadaId, tipo: "registro" });
}

async function personaDeJornada(conn: any, jornadaId: number, personaId: number, bloquear = true) {
  const p = (
    await filas(
      conn,
      `SELECT id, nombre, rol, grupo_id, sacada_at FROM inv_personas WHERE id = ? AND jornada_id = ?${bloquear ? " FOR UPDATE" : ""}`,
      [personaId, jornadaId],
    )
  )[0];
  if (!p) throw new ErrorInventario("Esa persona no está en este inventario", 404);
  return p;
}

/** Suelta lo que una persona tenía tomado (la sacaron o la cambiaron de grupo). */
async function soltarTomadas(conn: any, jornadaId: number, personaId: number, motivo: string, por: string): Promise<number> {
  const tomadas = await filas(
    conn,
    "SELECT id FROM inv_tareas WHERE jornada_id = ? AND persona_id = ? AND estado = 'tomada' AND anulada_at IS NULL FOR UPDATE",
    [jornadaId, personaId],
  );
  if (!tomadas.length) return 0;
  await conn.execute(
    `UPDATE inv_tareas SET estado = 'pendiente', persona_id = NULL, tomada_at = NULL
      WHERE jornada_id = ? AND persona_id = ? AND estado = 'tomada' AND anulada_at IS NULL`,
    [jornadaId, personaId],
  );
  await registrarEvento(conn, jornadaId, "tareas_soltadas", { persona_id: personaId, tareas: tomadas.map((t) => Number(t.id)), motivo }, por, personaId);
  return tomadas.length;
}

/** Almacenista o contador. Solo mientras la persona no tiene grupo. */
export async function cambiarRol(jornadaId: number, personaId: number, rol: unknown, por: string): Promise<void> {
  if (!esRolPersona(rol)) throw new ErrorInventario("Elige almacenista o contador");
  await conTransaccion(async (conn) => {
    await exigirJornada(jornadaId, ["preparacion", "conteo"], conn, true);
    const p = await personaDeJornada(conn, jornadaId, personaId);
    if (p.sacada_at) throw new ErrorInventario("Esa persona ya no está en el inventario", 409);
    if (p.grupo_id !== null) {
      throw new ErrorInventario("Ya está en un grupo: para cambiarle el papel, deshaz los grupos o sácala del grupo", 409, "con_grupo");
    }
    if (p.rol === rol) return;
    await conn.execute("UPDATE inv_personas SET rol = ? WHERE id = ?", [rol, personaId]);
    await registrarEvento(conn, jornadaId, "persona_rol", { persona_id: personaId, nombre: p.nombre, rol }, por, personaId);
  });
  avisar({ jornada_id: jornadaId, tipo: "personas" });
}

/** Corregir el nombre que escribió (se equivocó o escribió un apodo). */
export async function renombrarPersona(jornadaId: number, personaId: number, nombre: unknown, por: string): Promise<void> {
  const e = errorPersona(nombre);
  if (e) throw new ErrorInventario(e);
  await conTransaccion(async (conn) => {
    await exigirJornada(jornadaId, ["preparacion", "conteo", "revision"], conn, true);
    const p = await personaDeJornada(conn, jornadaId, personaId);
    const nuevo = texto(nombre, 80);
    await conn.execute("UPDATE inv_personas SET nombre = ?, nombre_at = COALESCE(nombre_at, ?) WHERE id = ?", [nuevo, ahoraSql(), personaId]);
    await registrarEvento(conn, jornadaId, "persona_renombrada", { persona_id: personaId, antes: p.nombre, despues: nuevo }, por, personaId);
  });
  avisar({ jornada_id: jornadaId, tipo: "personas" });
}

/**
 * Sacar a alguien (no vino, escaneó dos veces, no es del inventario). Su
 * teléfono deja de servir y lo que tenía tomado vuelve a la lista. Lo que ya
 * anotó se queda (se puede anular desde el monitor).
 */
export async function sacarPersona(jornadaId: number, personaId: number, motivo: unknown, por: string): Promise<void> {
  const e = errorMotivo(motivo);
  if (e) throw new ErrorInventario(e);
  await conTransaccion(async (conn) => {
    await exigirJornada(jornadaId, ["preparacion", "corte", "conteo", "revision"], conn, true);
    const p = await personaDeJornada(conn, jornadaId, personaId);
    if (p.sacada_at) return;
    await conn.execute("UPDATE inv_personas SET sacada_at = ?, sacada_por = ?, motivo_sacada = ? WHERE id = ?", [
      ahoraSql(),
      por,
      texto(motivo, 500),
      personaId,
    ]);
    await conn.execute("UPDATE inv_grupos SET almacenista_id = NULL WHERE jornada_id = ? AND almacenista_id = ?", [jornadaId, personaId]);
    const soltadas = await soltarTomadas(conn, jornadaId, personaId, "La sacaron del inventario", por);
    await registrarEvento(conn, jornadaId, "persona_sacada", { persona_id: personaId, nombre: p.nombre, motivo: texto(motivo, 500), soltadas }, por, personaId);
  });
  avisar({ jornada_id: jornadaId, tipo: "personas" });
}

/** Deshacer «sacar» (fue un error): vuelve con su mismo teléfono, sin grupo. */
export async function devolverPersona(jornadaId: number, personaId: number, por: string): Promise<void> {
  await conTransaccion(async (conn) => {
    await exigirJornada(jornadaId, ["preparacion", "conteo"], conn, true);
    const p = await personaDeJornada(conn, jornadaId, personaId);
    if (!p.sacada_at) return;
    await conn.execute(
      "UPDATE inv_personas SET sacada_at = NULL, sacada_por = NULL, motivo_sacada = NULL, grupo_id = NULL WHERE id = ?",
      [personaId],
    );
    await registrarEvento(conn, jornadaId, "persona_devuelta", { persona_id: personaId, nombre: p.nombre }, por, personaId);
  });
  avisar({ jornada_id: jornadaId, tipo: "personas" });
}

/**
 * Termina el registro y arma los grupos. Cierra el QR. Si hay avisos (faltan
 * personas, nombres repetidos), quien arma tiene que confirmarlos.
 * - `modo = "azar"` (el de siempre): uno por almacenista, contadores al azar y parejo.
 * - `modo = "a_mano"`: crea los grupos vacíos y todos quedan sin grupo; quien
 *   dirige pone a cada uno donde quiere (`moverPersona`), dic-2026.
 */
export async function armarGruposJornada(
  jornadaId: number,
  d: { num_grupos?: unknown; confirmar_avisos?: unknown; modo?: unknown },
  por: string,
): Promise<void> {
  await conTransaccion(async (conn) => {
    const j = await exigirJornada(jornadaId, ["preparacion"], conn, true);
    if (j.grupos_armados_at) throw new ErrorInventario("Los grupos ya están armados", 409, "grupos_armados");
    const numGrupos = d.num_grupos !== undefined ? Number(d.num_grupos) : j.num_grupos;
    const filasP = await filas(
      conn,
      "SELECT id, nombre, rol, grupo_id, sacada_at FROM inv_personas WHERE jornada_id = ? FOR UPDATE",
      [jornadaId],
    );
    const personas: PersonaRegistro[] = filasP.map((f) => ({
      id: Number(f.id),
      nombre: f.nombre ?? null,
      rol: esRolPersona(f.rol) ? f.rol : "contador",
      grupo_id: null,
      activa: !f.sacada_at,
    }));
    const rev = revisarRegistro(personas, numGrupos, j.personas_esperadas);
    if (rev.errores.length) throw new ErrorInventario(rev.errores[0], 409, "registro_incompleto", { errores: rev.errores });
    if (rev.avisos.length && d.confirmar_avisos !== true) {
      throw new ErrorInventario("Revisa los avisos antes de armar los grupos", 409, "confirmar_avisos", { avisos: rev.avisos });
    }
    const g = Number(numGrupos);
    const aMano = d.modo === "a_mano";
    // Contadores barajados al azar (crypto), así no quedan juntos los que entraron juntos.
    const contadores = personas.filter((p) => p.activa && p.nombre && p.rol === "contador").map((p) => p.id);
    for (let i = contadores.length - 1; i > 0; i--) {
      const k = crypto.randomInt(0, i + 1);
      [contadores[i], contadores[k]] = [contadores[k], contadores[i]];
    }
    const asignacion = aMano ? new Map<number, number>() : armarGrupos(personas, g, contadores);

    await conn.execute("DELETE FROM inv_grupos WHERE jornada_id = ?", [jornadaId]);
    const idGrupo: number[] = [];
    for (let n = 1; n <= g; n++) {
      const [r] = await conn.execute("INSERT INTO inv_grupos (jornada_id, numero, creado_at) VALUES (?, ?, ?)", [jornadaId, n, ahoraSql()]);
      idGrupo.push(Number((r as any).insertId));
    }
    await conn.execute("UPDATE inv_personas SET grupo_id = NULL WHERE jornada_id = ?", [jornadaId]);
    for (const [personaId, indice] of asignacion) {
      await conn.execute("UPDATE inv_personas SET grupo_id = ? WHERE id = ?", [idGrupo[indice], personaId]);
      const p = personas.find((x) => x.id === personaId);
      if (p?.rol === "almacenista") {
        await conn.execute("UPDATE inv_grupos SET almacenista_id = ? WHERE id = ?", [personaId, idGrupo[indice]]);
      }
    }
    await conn.execute(
      `UPDATE inv_jornadas SET num_grupos = ?, grupos_armados_at = ?, grupos_armados_por = ?, registro_abierto = 0,
              version = version + 1 WHERE id = ?`,
      [g, ahoraSql(), por, jornadaId],
    );
    await registrarEvento(
      conn,
      jornadaId,
      "grupos_armados",
      { grupos: g, almacenistas: rev.almacenistas, contadores: rev.contadores, avisos_confirmados: rev.avisos, modo: aMano ? "a_mano" : "azar" },
      por,
    );
  });
  avisar({ jornada_id: jornadaId, tipo: "grupos" });
}

/** Deshace los grupos (antes del corte): todos vuelven a quedar sin grupo. */
export async function desarmarGrupos(jornadaId: number, por: string): Promise<void> {
  await conTransaccion(async (conn) => {
    const j = await exigirJornada(jornadaId, ["preparacion"], conn, true);
    if (!j.grupos_armados_at) return;
    await conn.execute("UPDATE inv_personas SET grupo_id = NULL WHERE jornada_id = ?", [jornadaId]);
    await conn.execute("DELETE FROM inv_grupos WHERE jornada_id = ?", [jornadaId]);
    await conn.execute(
      "UPDATE inv_jornadas SET grupos_armados_at = NULL, grupos_armados_por = NULL, version = version + 1 WHERE id = ?",
      [jornadaId],
    );
    await registrarEvento(conn, jornadaId, "grupos_deshechos", null, por);
  });
  avisar({ jornada_id: jornadaId, tipo: "grupos" });
}

/**
 * Pasar a alguien a otro grupo (o meter a quien llegó tarde). Un contador
 * suelta lo que tenía tomado en su grupo de antes. Un almacenista solo va a
 * un grupo que no tenga. `grupoId = null` lo deja sin grupo.
 */
export async function moverPersona(jornadaId: number, personaId: number, grupoId: number | null, por: string): Promise<void> {
  await conTransaccion(async (conn) => {
    const j = await exigirJornada(jornadaId, ["preparacion", "conteo"], conn, true);
    if (!j.grupos_armados_at) throw new ErrorInventario("Primero arma los grupos", 409);
    const p = await personaDeJornada(conn, jornadaId, personaId);
    if (p.sacada_at) throw new ErrorInventario("Esa persona ya no está en el inventario", 409);
    if (!p.nombre) throw new ErrorInventario("Esa persona todavía no puso su nombre", 409);
    const antes = p.grupo_id === null ? null : Number(p.grupo_id);
    if (antes === grupoId) return;
    let numero: number | null = null;
    if (grupoId !== null) {
      const g = (await filas(conn, "SELECT id, numero, almacenista_id FROM inv_grupos WHERE id = ? AND jornada_id = ? FOR UPDATE", [grupoId, jornadaId]))[0];
      if (!g) throw new ErrorInventario("Ese grupo no existe", 404);
      numero = Number(g.numero);
      if (p.rol === "almacenista") {
        if (g.almacenista_id !== null) {
          const alm = (await filas(conn, "SELECT sacada_at FROM inv_personas WHERE id = ?", [g.almacenista_id]))[0];
          if (alm && !alm.sacada_at) throw new ErrorInventario(`El Grupo ${numero} ya tiene almacenista`, 409);
        }
        await conn.execute("UPDATE inv_grupos SET almacenista_id = ? WHERE id = ?", [personaId, grupoId]);
      }
    }
    if (p.rol === "almacenista") {
      await conn.execute("UPDATE inv_grupos SET almacenista_id = NULL WHERE jornada_id = ? AND almacenista_id = ? AND id <> ?", [
        jornadaId,
        personaId,
        grupoId ?? 0,
      ]);
    }
    await conn.execute("UPDATE inv_personas SET grupo_id = ? WHERE id = ?", [grupoId, personaId]);
    const soltadas = antes !== null ? await soltarTomadas(conn, jornadaId, personaId, "La cambiaron de grupo", por) : 0;
    await registrarEvento(conn, jornadaId, "persona_movida", { persona_id: personaId, nombre: p.nombre, desde: antes, hacia: grupoId, grupo: numero, soltadas }, por, personaId);
  });
  avisar({ jornada_id: jornadaId, tipo: "grupos" });
}

// ─── El teléfono ─────────────────────────────────────────────────────────

/**
 * Entra con el QR. Si el teléfono ya tenía su llave de esta jornada (volvió a
 * escanear o recargó), sigue con la misma persona.
 */
export async function entrarConQr(
  llaveRegistro: unknown,
  tokenPrevio: string | null,
  agente: string | null,
): Promise<{ token: string; nuevo: boolean; jornada_id: number }> {
  if (!tokenRegistroValido(llaveRegistro)) throw new ErrorInventario("Ese código QR no es de un inventario", 404, "qr_invalido");
  const j = (await filas(db, "SELECT id FROM inv_jornadas WHERE registro_token = ?", [llaveRegistro]))[0];
  if (!j) throw new ErrorInventario("Ese código QR ya no sirve. Pide el código nuevo a quien dirige el inventario.", 404, "qr_invalido");
  const jornadaId = Number(j.id);

  if (tokenPrevio && tokenTelefonoValido(tokenPrevio)) {
    const p = (await filas(db, "SELECT id, jornada_id, sacada_at FROM inv_personas WHERE token_hash = ?", [hashToken(tokenPrevio)]))[0];
    if (p && Number(p.jornada_id) === jornadaId && !p.sacada_at) return { token: tokenPrevio, nuevo: false, jornada_id: jornadaId };
  }

  const token = crypto.randomBytes(32).toString("hex");
  await conTransaccion(async (conn) => {
    const jor = await leerJornada(jornadaId, conn, true);
    if (!jor || !(ESTADOS_REGISTRO as readonly string[]).includes(jor.estado) || !jor.registro_abierto) {
      throw new ErrorInventario(
        "El registro de este inventario está cerrado. Si ya estabas contando y se te cerró el navegador, pide a quien dirige tu código para volver a entrar.",
        409,
        "registro_cerrado",
      );
    }
    const n = Number((await filas(conn, "SELECT COUNT(*) AS n FROM inv_personas WHERE jornada_id = ? AND sacada_at IS NULL", [jornadaId]))[0]?.n || 0);
    if (n >= MAX_PERSONAS) throw new ErrorInventario("Este inventario ya tiene demasiadas personas", 409, "lleno");
    const [r] = await conn.execute(
      "INSERT INTO inv_personas (jornada_id, token_hash, agente, entro_at, visto_at) VALUES (?, ?, ?, ?, ?)",
      [jornadaId, hashToken(token), texto(agente, 300), ahoraSql(), ahoraSql()],
    );
    await registrarEvento(conn, jornadaId, "persona_entro", { tarde: !!jor.grupos_armados_at }, null, Number((r as any).insertId));
  });
  avisar({ jornada_id: jornadaId, tipo: "personas" });
  return { token, nuevo: true, jornada_id: jornadaId };
}

export type ContextoTelefono = {
  jornada: Jornada;
  persona: { id: number; nombre: string | null; rol: RolPersona; grupo_id: number | null };
};

export type SinContexto = { motivo: "sin_llave" | "sacada" | "terminada"; mensaje: string };

// ─── Señal de los teléfonos (el bombillo) ────────────────────────────────

/**
 * Anota que el teléfono dio señal (como mucho una vez cada 4 s: pregunta
 * cada 5). Si estaba apagado (o estuvo callado más de 15 s), deja en el
 * Historial que volvió y cuánto estuvo sin señal: solo una de las
 * peticiones que llegan juntas lo logra (el UPDATE con condición).
 */
async function anotarSenal(j: Jornada, p: any): Promise<void> {
  const ahora = ahoraSql();
  const visto = utcAIso(p.visto_at);
  const volvio = !!p.sin_senal_desde || (!!visto && sinSenal(visto, new Date()));
  if (j.estado === "conteo" && p.nombre && volvio) {
    const n = await afectadas(
      db,
      `UPDATE inv_personas SET visto_at = ?, sin_senal_desde = NULL
        WHERE id = ? AND (sin_senal_desde IS NOT NULL OR visto_at IS NULL OR visto_at < DATE_SUB(?, INTERVAL ${SEGUNDOS_SIN_SENAL} SECOND))`,
      [ahora, p.id, ahora],
    );
    if (n && visto) {
      const segundos = Math.round((Date.now() - new Date(visto).getTime()) / 1000);
      await registrarEvento(db, j.id, "persona_volvio_senal", { nombre: p.nombre, desde: visto, segundos }, null, Number(p.id));
      avisar({ jornada_id: j.id, tipo: "personas" });
    }
    return;
  }
  await db.execute(
    `UPDATE inv_personas SET visto_at = ?, sin_senal_desde = NULL
      WHERE id = ? AND (sin_senal_desde IS NOT NULL OR visto_at IS NULL OR visto_at < DATE_SUB(?, INTERVAL 4 SECOND))`,
    [ahora, p.id, ahora],
  );
}

/**
 * Apaga el bombillo de quien lleva más de 15 s sin dar señal durante el
 * conteo y lo deja en el Historial. Lo de antes del conteo (esperando en el
 * registro, con la pantalla apagada) no se anota.
 */
export async function revisarSenal(): Promise<number> {
  const ahora = ahoraSql();
  const callados = await filas(
    db,
    `SELECT p.id, p.jornada_id, p.nombre, ${fechaCol("p.visto_at", "visto_at")}
       FROM inv_personas p JOIN inv_jornadas j ON j.id = p.jornada_id
      WHERE j.estado = 'conteo' AND j.abierta_company IS NOT NULL
        AND p.nombre IS NOT NULL AND p.sacada_at IS NULL AND p.sin_senal_desde IS NULL
        AND p.visto_at < DATE_SUB(?, INTERVAL ${SEGUNDOS_SIN_SENAL} SECOND)
      LIMIT 500`,
    [ahora],
  );
  const jornadas = new Set<number>();
  for (const p of callados) {
    const n = await afectadas(
      db,
      `UPDATE inv_personas SET sin_senal_desde = visto_at
        WHERE id = ? AND sin_senal_desde IS NULL AND visto_at < DATE_SUB(?, INTERVAL ${SEGUNDOS_SIN_SENAL} SECOND)`,
      [p.id, ahora],
    );
    if (!n) continue;
    await registrarEvento(db, Number(p.jornada_id), "persona_sin_senal", { nombre: p.nombre, desde: utcAIso(p.visto_at) }, null, Number(p.id));
    jornadas.add(Number(p.jornada_id));
  }
  for (const id of jornadas) avisar({ jornada_id: id, tipo: "personas" });
  return callados.length;
}

/**
 * El vigía corre en el proceso del servidor cada 3 s (el bombillo se apaga
 * entre los 15 y los 18 s). Arranca con la primera petición de un teléfono o
 * de quien dirige; uno solo por proceso.
 */
export function iniciarVigiaSenal(): void {
  const g = globalThis as any;
  if (g.__inventarioVigiaSenal) return;
  let corriendo = false;
  g.__inventarioVigiaSenal = setInterval(() => {
    if (corriendo) return;
    corriendo = true;
    revisarSenal()
      .catch((e) => console.error("[inventario] vigía de señal:", e?.message || e))
      .finally(() => {
        corriendo = false;
      });
  }, 3000);
  g.__inventarioVigiaSenal.unref?.();
}

// ─── Volver a entrar (se cerró el navegador) ─────────────────────────────

/**
 * Quien dirige genera un QR para que una persona vuelva a entrar con otro
 * navegador o teléfono, sin pasar por el registro (que ya puede estar
 * cerrado). Sirve una vez y por MINUTOS_REINGRESO. Lo anotado y enviado y
 * los productos que tiene en la mano siguen siendo suyos: son de la
 * persona, no del teléfono.
 */
export async function crearReingreso(jornadaId: number, personaId: number, por: string): Promise<string> {
  const token = crypto.randomBytes(32).toString("hex");
  await conTransaccion(async (conn) => {
    await exigirJornada(jornadaId, ["preparacion", "corte", "conteo"], conn, true);
    const p = await personaDeJornada(conn, jornadaId, personaId);
    if (p.sacada_at) throw new ErrorInventario("Esa persona está fuera del inventario: devuélvela primero");
    if (!p.nombre) throw new ErrorInventario("Esa persona todavía no puso su nombre: que escanee el QR del registro");
    const vence = new Date(Date.now() + MINUTOS_REINGRESO * 60_000);
    await conn.execute("UPDATE inv_personas SET reingreso_hash = ?, reingreso_vence = ? WHERE id = ?", [
      hashToken(token),
      aFechaOdoo(vence),
      personaId,
    ]);
    await registrarEvento(conn, jornadaId, "persona_reingreso_qr", { persona_id: personaId, nombre: p.nombre }, por, personaId);
  });
  return token;
}

/** El teléfono escanea el QR de «Volver a entrar»: recibe una llave nueva y la vieja deja de servir. */
export async function volverAEntrar(tokenReingreso: unknown, agente: string | null): Promise<{ token: string; jornada_id: number }> {
  const v = String(tokenReingreso || "");
  const qrViejo = "Ese código para volver a entrar ya no sirve. Pide uno nuevo a quien dirige el inventario.";
  if (!tokenTelefonoValido(v)) throw new ErrorInventario(qrViejo, 404, "reingreso_invalido");
  const hash = hashToken(v);
  const p = (
    await filas(
      db,
      "SELECT id, jornada_id, nombre, sacada_at FROM inv_personas WHERE reingreso_hash = ? AND reingreso_vence > ?",
      [hash, ahoraSql()],
    )
  )[0];
  if (!p || p.sacada_at) throw new ErrorInventario(qrViejo, 404, "reingreso_invalido");
  const jornadaId = Number(p.jornada_id);
  const j = await leerJornada(jornadaId);
  if (!j || !["preparacion", "corte", "conteo"].includes(j.estado)) {
    throw new ErrorInventario("Este inventario ya terminó. ¡Gracias!", 409, "terminada");
  }
  const token = crypto.randomBytes(32).toString("hex");
  const n = await afectadas(
    db,
    `UPDATE inv_personas SET token_hash = ?, reingreso_hash = NULL, reingreso_vence = NULL,
            visto_at = ?, sin_senal_desde = NULL, agente = ?
      WHERE id = ? AND reingreso_hash = ?`,
    [hashToken(token), ahoraSql(), texto(agente, 300), p.id, hash],
  );
  if (!n) throw new ErrorInventario(qrViejo, 404, "reingreso_invalido");
  await registrarEvento(db, jornadaId, "persona_reingreso", { nombre: p.nombre }, null, Number(p.id));
  avisar({ jornada_id: jornadaId, tipo: "personas" });
  return { token, jornada_id: jornadaId };
}

/**
 * La persona de esa llave, si sigue valiendo. Anota que dio señal
 * (`anotarSenal`).
 */
export async function contextoTelefono(token: string | null | undefined): Promise<ContextoTelefono | SinContexto> {
  if (!token || !tokenTelefonoValido(token)) {
    return { motivo: "sin_llave", mensaje: "Este teléfono no está registrado. Escanea el QR del inventario." };
  }
  const p = (
    await filas(
      db,
      `SELECT id, jornada_id, nombre, rol, grupo_id, sacada_at, ${fechaCol("visto_at", "visto_at")},
              ${fechaCol("sin_senal_desde", "sin_senal_desde")}
         FROM inv_personas WHERE token_hash = ?`,
      [hashToken(token)],
    )
  )[0];
  if (!p) return { motivo: "sin_llave", mensaje: "Este teléfono no está registrado. Escanea el QR del inventario." };
  if (p.sacada_at) return { motivo: "sacada", mensaje: "Te sacaron de este inventario. Si es un error, habla con quien lo dirige." };
  const j = await leerJornada(Number(p.jornada_id));
  if (!j || !["preparacion", "corte", "conteo", "revision"].includes(j.estado)) {
    return { motivo: "terminada", mensaje: "Este inventario ya terminó. ¡Gracias!" };
  }
  iniciarVigiaSenal();
  void anotarSenal(j, p).catch(() => undefined);
  return {
    jornada: j,
    persona: {
      id: Number(p.id),
      nombre: p.nombre ?? null,
      rol: esRolPersona(p.rol) ? p.rol : "contador",
      grupo_id: p.grupo_id === null ? null : Number(p.grupo_id),
    },
  };
}

export const esContexto = (c: ContextoTelefono | SinContexto): c is ContextoTelefono => "persona" in c;

/** La persona escribe su nombre. Lo puede cambiar mientras no tenga grupo. */
export async function ponerNombre(ctx: ContextoTelefono, nombre: unknown): Promise<void> {
  const e = errorPersona(nombre);
  if (e) throw new ErrorInventario(e);
  const nuevo = texto(nombre, 80);
  const n = await afectadas(
    db,
    "UPDATE inv_personas SET nombre = ?, nombre_at = COALESCE(nombre_at, ?) WHERE id = ? AND grupo_id IS NULL AND sacada_at IS NULL",
    [nuevo, ahoraSql(), ctx.persona.id],
  );
  if (!n) {
    throw new ErrorInventario("Ya estás en un grupo: para corregir tu nombre habla con quien dirige el inventario", 409, "con_grupo");
  }
  await registrarEvento(db, ctx.jornada.id, "persona_nombre", { antes: ctx.persona.nombre, despues: nuevo }, null, ctx.persona.id);
  avisar({ jornada_id: ctx.jornada.id, tipo: "personas" });
}

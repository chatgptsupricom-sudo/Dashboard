-- ============================================================
-- INVENTARIO FISICO POR GRUPOS (dic-2026)
--
-- Referencia: el panel crea estas tablas solo la primera vez que se abre
-- la seccion (lib/inventario-fisico/datos.ts, asegurarTablas). Este archivo
-- es por si hay que crearlas a mano en el phpMyAdmin de EasyPanel: cada
-- tabla lleva el nombre de la base delante y no se usa information_schema.
-- Si la base no se llama `supricom_panel`, reemplaza ese nombre.
-- scripts/check-inventario-fisico.cjs revisa que sea igual a datos.ts.
--
--   inv_jornadas       una por inventario; abierta_company UNIQUE = una abierta por sede a la vez; registro_token = la llave del QR
--   inv_personas       cada telefono que escaneo el QR (nombre, rol, grupo; token con hash)
--   inv_grupos         grupos armados: un almacenista cada uno
--   inv_tareas         cada producto que cuenta un grupo (conteo o reconteo), tomado por un contador
--   inv_entradas       cada cantidad anotada (no se borra: se anula con motivo)
--   inv_entrada_fotos  fotos de lo danado
--   inv_foto_quants    la foto de Odoo al corte (stock.quant)
--   inv_catalogo       lo que puede elegir el telefono: todo lo almacenable de Valencia + archivados con existencia
--   inv_unidades       como se cuenta un producto ("1 = un bulto de 10 resmas")
--   inv_decisiones     lo que decide quien dirige cuando los tres numeros difieren
--   inv_mensajes       chat de cada grupo con quien dirige (sala = numero del grupo, 0 = sin grupo; persona_id NULL = lo escribio quien dirige)
--   inv_chat_leido     hasta que mensaje leyo cada uno (lector 'panel' o 'p<persona>')
--   inv_eventos        historial: quien hizo que y cuando
--
-- Se puede correr varias veces (CREATE TABLE IF NOT EXISTS). Al final:
--   SHOW TABLES FROM supricom_panel LIKE 'inv\_%';

-- Si inv_personas ya existía (antes del 14-dic-2026), el panel le agrega solo
-- estas columnas (asegurarColumnas en datos.ts). A mano, después de revisar con
-- SHOW COLUMNS FROM supricom_panel.inv_personas que falten:
-- ALTER TABLE supricom_panel.inv_personas ADD COLUMN sin_senal_desde DATETIME NULL AFTER visto_at;
-- ALTER TABLE supricom_panel.inv_personas ADD COLUMN reingreso_hash CHAR(64) NULL AFTER sin_senal_desde;
-- ALTER TABLE supricom_panel.inv_personas ADD COLUMN reingreso_vence DATETIME NULL AFTER reingreso_hash;
-- SHOW COLUMNS FROM supricom_panel.inv_personas;  -> tienen que salir 13
-- ============================================================

CREATE TABLE IF NOT EXISTS supricom_panel.inv_jornadas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id INT NOT NULL,
  nombre VARCHAR(120) NOT NULL,
  estado VARCHAR(20) NOT NULL DEFAULT 'preparacion',
  es_prueba TINYINT(1) NOT NULL DEFAULT 0,
  congelar TINYINT(1) NOT NULL DEFAULT 1,
  congelar_motivo VARCHAR(500) NULL,
  congelar_por VARCHAR(200) NULL,
  congelar_at DATETIME NULL,
  ubicacion_id INT NOT NULL,
  ubicaciones_json TEXT NULL,
  notas TEXT NULL,
  abierta_company INT NULL,
  version INT NOT NULL DEFAULT 0,
  registro_token VARCHAR(64) NULL,
  registro_abierto TINYINT(1) NOT NULL DEFAULT 0,
  personas_esperadas INT NULL,
  num_grupos INT NULL,
  grupos_armados_at DATETIME NULL,
  grupos_armados_por VARCHAR(200) NULL,
  reparto_json MEDIUMTEXT NULL,
  creada_por VARCHAR(200) NULL,
  creada_at DATETIME NOT NULL,
  corte_iniciado_at DATETIME NULL,
  corte_iniciado_por VARCHAR(200) NULL,
  corte_at DATETIME NULL,
  corte_por VARCHAR(200) NULL,
  corte_intentos INT NOT NULL DEFAULT 0,
  corte_error TEXT NULL,
  corte_avisos_json TEXT NULL,
  foto_quants INT NULL,
  foto_productos INT NULL,
  foto_unidades DECIMAL(18,4) NULL,
  catalogo_version INT NOT NULL DEFAULT 0,
  terminado_at DATETIME NULL,
  terminado_por VARCHAR(200) NULL,
  cerrada_at DATETIME NULL,
  cerrada_por VARCHAR(200) NULL,
  cancelada_at DATETIME NULL,
  cancelada_por VARCHAR(200) NULL,
  motivo_cancelacion VARCHAR(500) NULL,
  UNIQUE KEY uq_inv_jornada_abierta (abierta_company),
  UNIQUE KEY uq_inv_jornada_registro (registro_token),
  KEY idx_inv_jornada_company (company_id, estado)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.inv_personas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  jornada_id INT NOT NULL,
  token_hash CHAR(64) NOT NULL,
  nombre VARCHAR(80) NULL,
  rol VARCHAR(12) NOT NULL DEFAULT 'contador',
  grupo_id INT NULL,
  agente VARCHAR(300) NULL,
  entro_at DATETIME NOT NULL,
  nombre_at DATETIME NULL,
  visto_at DATETIME NULL,
  sin_senal_desde DATETIME NULL,
  reingreso_hash CHAR(64) NULL,
  reingreso_vence DATETIME NULL,
  sacada_at DATETIME NULL,
  sacada_por VARCHAR(200) NULL,
  motivo_sacada VARCHAR(500) NULL,
  UNIQUE KEY uq_inv_persona_token (token_hash),
  KEY idx_inv_persona_jornada (jornada_id, grupo_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.inv_grupos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  jornada_id INT NOT NULL,
  numero INT NOT NULL,
  almacenista_id INT NULL,
  creado_at DATETIME NOT NULL,
  UNIQUE KEY uq_inv_grupo_numero (jornada_id, numero)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.inv_tareas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  jornada_id INT NOT NULL,
  grupo_id INT NOT NULL,
  tipo VARCHAR(10) NOT NULL DEFAULT 'conteo',
  product_id INT NULL,
  descripcion VARCHAR(300) NULL,
  bloque VARCHAR(200) NOT NULL,
  orden INT NOT NULL DEFAULT 0,
  odoo_cantidad DECIMAL(18,4) NOT NULL DEFAULT 0,
  peso DECIMAL(10,3) NOT NULL DEFAULT 1,
  estado VARCHAR(10) NOT NULL DEFAULT 'pendiente',
  persona_id INT NULL,
  tomada_at DATETIME NULL,
  lista_at DATETIME NULL,
  lista_persona_id INT NULL,
  encontrada TINYINT(1) NOT NULL DEFAULT 0,
  origen_tarea_id INT NULL,
  reaperturas INT NOT NULL DEFAULT 0,
  creada_at DATETIME NOT NULL,
  anulada_at DATETIME NULL,
  anulada_por VARCHAR(200) NULL,
  motivo_anulada VARCHAR(500) NULL,
  KEY idx_inv_tarea_grupo (jornada_id, grupo_id, estado),
  KEY idx_inv_tarea_producto (jornada_id, product_id),
  KEY idx_inv_tarea_persona (persona_id),
  KEY idx_inv_tarea_origen (origen_tarea_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.inv_entradas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  uuid CHAR(36) NOT NULL,
  jornada_id INT NOT NULL,
  tarea_id INT NOT NULL,
  grupo_id INT NOT NULL,
  persona_id INT NULL,
  cargada_por VARCHAR(200) NULL,
  product_id INT NULL,
  descripcion VARCHAR(300) NULL,
  cantidad INT NOT NULL,
  danado TINYINT(1) NOT NULL DEFAULT 0,
  nota VARCHAR(300) NULL,
  cajas INT NULL,
  por_caja INT NULL,
  sueltas INT NULL,
  contado_at DATETIME NULL,
  recibido_at DATETIME NOT NULL,
  anulada_at DATETIME NULL,
  anulada_por VARCHAR(200) NULL,
  anulada_persona_id INT NULL,
  motivo_anulacion VARCHAR(500) NULL,
  UNIQUE KEY uq_inv_entrada_uuid (uuid),
  KEY idx_inv_ent_tarea (tarea_id),
  KEY idx_inv_ent_jornada_prod (jornada_id, product_id),
  KEY idx_inv_ent_persona (persona_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.inv_entrada_fotos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  jornada_id INT NOT NULL,
  entrada_uuid CHAR(36) NOT NULL,
  mime VARCHAR(40) NOT NULL,
  datos LONGBLOB NOT NULL,
  tamano INT NOT NULL,
  sha256 CHAR(64) NOT NULL,
  subida_por VARCHAR(200) NULL,
  subida_at DATETIME NOT NULL,
  UNIQUE KEY uq_inv_foto (entrada_uuid, sha256),
  KEY idx_inv_foto_jornada (jornada_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.inv_foto_quants (
  jornada_id INT NOT NULL,
  quant_id INT NOT NULL,
  product_id INT NOT NULL,
  location_id INT NOT NULL,
  lot_id INT NULL,
  lote VARCHAR(150) NULL,
  cantidad DECIMAL(18,4) NOT NULL,
  reservado DECIMAL(18,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (jornada_id, quant_id),
  KEY idx_inv_fq_prod (jornada_id, product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.inv_catalogo (
  jornada_id INT NOT NULL,
  product_id INT NOT NULL,
  codigo VARCHAR(100) NULL,
  nombre VARCHAR(400) NOT NULL,
  barras VARCHAR(100) NULL,
  seguimiento VARCHAR(10) NOT NULL DEFAULT 'none',
  activo TINYINT(1) NOT NULL DEFAULT 1,
  unidad VARCHAR(60) NULL,
  categoria VARCHAR(250) NULL,
  marca VARCHAR(120) NULL,
  marca_id INT NULL,
  costo DECIMAL(18,4) NULL,
  PRIMARY KEY (jornada_id, product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.inv_unidades (
  jornada_id INT NOT NULL,
  product_id INT NOT NULL,
  codigo VARCHAR(100) NULL,
  nombre VARCHAR(400) NULL,
  nota VARCHAR(120) NOT NULL,
  por VARCHAR(200) NULL,
  at DATETIME NOT NULL,
  PRIMARY KEY (jornada_id, product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.inv_decisiones (
  jornada_id INT NOT NULL,
  product_id INT NOT NULL,
  cantidad INT NOT NULL,
  motivo VARCHAR(500) NOT NULL,
  por VARCHAR(200) NULL,
  at DATETIME NOT NULL,
  PRIMARY KEY (jornada_id, product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.inv_mensajes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  jornada_id INT NOT NULL,
  sala INT NOT NULL,
  persona_id INT NULL,
  texto VARCHAR(1000) NOT NULL,
  uuid CHAR(36) NOT NULL,
  por VARCHAR(200) NULL,
  at DATETIME NOT NULL,
  UNIQUE KEY uq_inv_mensaje_uuid (uuid),
  KEY idx_inv_mensaje_sala (jornada_id, sala, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.inv_chat_leido (
  jornada_id INT NOT NULL,
  lector VARCHAR(20) NOT NULL,
  sala INT NOT NULL,
  hasta_id INT NOT NULL,
  at DATETIME NOT NULL,
  PRIMARY KEY (jornada_id, lector, sala)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.inv_eventos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  jornada_id INT NOT NULL,
  tipo VARCHAR(40) NOT NULL,
  detalle TEXT NULL,
  por VARCHAR(200) NULL,
  persona_id INT NULL,
  at DATETIME NOT NULL,
  KEY idx_inv_ev_jornada (jornada_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SHOW TABLES FROM supricom_panel LIKE 'inv\_%';

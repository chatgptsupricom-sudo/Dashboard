-- Tabulador y presupuesto previo de RMA (lib/rma/presupuesto, ticket #5 del panel, dic-2026).
-- Referencia: las tablas se crean solas (asegurarTablas() de lib/rma/presupuesto/datos.ts).
-- Si hay que crearlas a mano en el phpMyAdmin de EasyPanel, con la base delante.

CREATE TABLE IF NOT EXISTS supricom_panel.rma_tabulador (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id INT NOT NULL,
  tipo VARCHAR(20) NOT NULL,               -- diagnostico | mano_obra | repuesto | otro
  concepto VARCHAR(160) NOT NULL,
  detalle VARCHAR(400) NULL,
  precio DECIMAL(12,2) NOT NULL DEFAULT 0, -- USD
  activo TINYINT(1) NOT NULL DEFAULT 1,    -- no se borra: se desactiva
  creado_por VARCHAR(160) NULL,
  actualizado_por VARCHAR(160) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY k_sede (company_id, activo)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.rma_presupuestos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  case_id INT NOT NULL,
  numero INT NOT NULL DEFAULT 1,           -- 1, 2… por caso
  estado VARCHAR(12) NOT NULL DEFAULT 'borrador', -- borrador | enviado | aceptado | rechazado | anulado
  total DECIMAL(12,2) NOT NULL DEFAULT 0,
  cobra_diagnostico TINYINT(1) NOT NULL DEFAULT 0, -- si lo rechaza, paga las líneas de diagnóstico
  nota_cliente TEXT NULL,
  creado_por VARCHAR(160) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  enviado_at DATETIME NULL,                -- desde aquí el plazo del taller se detiene
  enviado_por VARCHAR(160) NULL,
  recordatorio_at DATETIME NULL,           -- al 2.º día hábil sin respuesta
  respondido_at DATETIME NULL,
  respuesta_nombre VARCHAR(120) NULL,
  respuesta_via VARCHAR(10) NULL,          -- enlace (el cliente) | rma (lo anotó RMA)
  respuesta_registrada_por VARCHAR(160) NULL,
  motivo_rechazo VARCHAR(500) NULL,
  anulado_motivo VARCHAR(300) NULL,
  anulado_por VARCHAR(160) NULL,
  UNIQUE KEY uk_caso_numero (case_id, numero),
  KEY k_estado (estado, enviado_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.rma_presupuesto_lineas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  presupuesto_id INT NOT NULL,
  orden INT NOT NULL DEFAULT 0,
  tipo VARCHAR(20) NOT NULL,
  concepto VARCHAR(160) NOT NULL,
  cantidad DECIMAL(10,2) NOT NULL DEFAULT 1,
  precio DECIMAL(12,2) NOT NULL DEFAULT 0,
  subtotal DECIMAL(12,2) NOT NULL DEFAULT 0,
  item_id INT NULL,                        -- rma_case_items.id, si es de un producto del envío
  tabulador_id INT NULL,                   -- de qué renglón del tabulador salió
  KEY k_presupuesto (presupuesto_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

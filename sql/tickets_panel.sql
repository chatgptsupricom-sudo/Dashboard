-- Tickets de soporte del panel (/tickets, lib/tickets/).
-- Las tablas se crean solas la primera vez que se usan (lib/tickets/datos.ts).
-- Este archivo es la referencia; sirve para crearlas a mano en el phpMyAdmin
-- de EasyPanel.

CREATE TABLE IF NOT EXISTS supricom_panel.tickets_panel (
  id INT AUTO_INCREMENT PRIMARY KEY,
  titulo VARCHAR(160) NOT NULL,
  descripcion TEXT NOT NULL,
  tipo VARCHAR(20) NOT NULL,
  seccion VARCHAR(160) NOT NULL DEFAULT '',
  prioridad VARCHAR(10) NOT NULL,
  prioridad_pedida VARCHAR(10) NOT NULL,
  estado VARCHAR(20) NOT NULL DEFAULT 'nuevo',
  posicion INT NOT NULL DEFAULT 0,
  solicitante_email VARCHAR(190) NOT NULL,
  solicitante_nombre VARCHAR(190) NOT NULL DEFAULT '',
  solicitante_rol VARCHAR(80) NOT NULL DEFAULT '',
  solicitante_cids INT NULL,
  asignado_email VARCHAR(190) NULL,
  asignado_nombre VARCHAR(190) NULL,
  nov_solicitante TINYINT NOT NULL DEFAULT 0,
  nov_soporte TINYINT NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  actualizado_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  cerrado_at TIMESTAMP NULL DEFAULT NULL,
  KEY idx_estado (estado, posicion),
  KEY idx_solicitante (solicitante_email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.tickets_eventos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ticket_id INT NOT NULL,
  accion VARCHAR(30) NOT NULL,
  detalle TEXT NULL,
  interno TINYINT NOT NULL DEFAULT 0,
  usuario_email VARCHAR(190) NOT NULL DEFAULT '',
  usuario_nombre VARCHAR(190) NOT NULL DEFAULT '',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ticket (ticket_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.tickets_adjuntos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ticket_id INT NOT NULL,
  nombre VARCHAR(200) NOT NULL,
  mime VARCHAR(120) NOT NULL,
  tamano INT NOT NULL,
  data LONGBLOB NOT NULL,
  subido_por VARCHAR(190) NOT NULL DEFAULT '',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ticket (ticket_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supricom_panel.tickets_equipo (
  email VARCHAR(190) NOT NULL PRIMARY KEY,
  agregado_por VARCHAR(190) NOT NULL DEFAULT '',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SHOW TABLES FROM supricom_panel LIKE 'tickets%';

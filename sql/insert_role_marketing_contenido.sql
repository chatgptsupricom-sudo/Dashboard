-- Rol Marketing y Contenido (lib/auth/marketingContenido.ts): AdminLeads sin
-- Leads. Usa las pantallas de /adminleads que no son de Leads: Actividades,
-- Plan de Contenido, Frecuencia CPM, Banco de Flyers, Material POP, Rotación
-- de productos, Catálogo y Packing List. Escribe donde escribe AdminLeads.
--
-- Los demás AdminLeads se quedan como están: solo se le cambia el rol a la
-- persona de contenido.
--
-- Material POP, Catálogo y "Actualizar HTML" del Plan de Contenido son de
-- Valencia: la persona tiene que quedar con ciudad Valencia (cids = 9).
--
-- Para el phpMyAdmin de EasyPanel: tablas con la base delante
-- (supricom_panel.roles) y sin information_schema.

-- 1. Crear el rol (sin duplicarlo si se corre dos veces)
INSERT INTO supricom_panel.roles (name, display_name)
SELECT 'marketing y contenido', 'Marketing y Contenido'
 WHERE NOT EXISTS (SELECT 1 FROM supricom_panel.roles WHERE name = 'marketing y contenido');

-- 2. Comprobar que quedó uno solo
SELECT id, name, display_name FROM supricom_panel.roles WHERE name = 'marketing y contenido';

-- 3. A la persona se le cambia el rol desde SuperAdmin > Usuarios, con
--    ciudad Valencia. Tiene que volver a iniciar sesión: el rol va en el token.

-- Elimina el rol viejo de la plantilla "brandManagement" («Gerencia de Marca»,
-- id 3) y pasa a quien lo tenga a «Gerente de Marca» (gerente de marca, id 24).
--
-- Por qué: se confundían. El de la plantilla abría /dashboard con datos de
-- ejemplo; el real es "gerente de marca" (lib/gerente-marca/). Gerencia de
-- Marca › Configuración solo lista a los de "gerente de marca", así que a quien
-- le daban el viejo no se le podían asignar marcas (nov-2026: Angel Seijas).
--
-- Para el phpMyAdmin de EasyPanel: tablas con la base delante y sin
-- information_schema. Correr bloque por bloque.

-- ─── 1. Verificación previa ─────────────────────────────────────────────────
-- Debe salir una fila de cada uno: brandManagement (id 3) y gerente de marca
-- (id 24). Si "gerente de marca" no sale, correr antes
-- sql/insert_role_gerente_marca.sql (solo su paso 1).
SELECT id, name, display_name FROM supricom_panel.roles
 WHERE name IN ('brandManagement', 'gerente de marca');

-- Quiénes tienen hoy el rol viejo (nov-2026: aseijas@supricom.com.ve).
SELECT uc.id, uc.email, uc.name, uc.cids
  FROM supricom_panel.users_config uc
  JOIN supricom_panel.roles r ON r.id = uc.role_id
 WHERE r.name = 'brandManagement';

-- Actividades guardadas con el rol viejo (se pasan al nuevo).
SELECT COUNT(*) AS actividades
  FROM supricom_panel.activities a
  JOIN supricom_panel.roles r ON r.id = a.role_id
 WHERE r.name = 'brandManagement';

-- ─── 2. Pasar a los usuarios al rol nuevo ───────────────────────────────────
-- Tienen que cerrar sesión y volver a entrar (el token guarda el role_id y
-- lib/auth/vigencia.ts corta la sesión vieja).
UPDATE supricom_panel.users_config
   SET role_id = (SELECT id FROM (SELECT id FROM supricom_panel.roles WHERE name = 'gerente de marca') AS n)
 WHERE role_id = (SELECT id FROM (SELECT id FROM supricom_panel.roles WHERE name = 'brandManagement') AS v);

-- ─── 3. Pasar sus actividades al rol nuevo ──────────────────────────────────
UPDATE supricom_panel.activities
   SET role_id = (SELECT id FROM (SELECT id FROM supricom_panel.roles WHERE name = 'gerente de marca') AS n)
 WHERE role_id = (SELECT id FROM (SELECT id FROM supricom_panel.roles WHERE name = 'brandManagement') AS v);

-- ─── 4. Configuración del Agente IA guardada para el rol viejo (si hay) ─────
DELETE FROM supricom_panel.agenteia_roles WHERE LOWER(TRIM(rol)) = 'brandmanagement';

-- ─── 5. Borrar el rol ───────────────────────────────────────────────────────
-- Solo si ya nadie lo tiene (si el paso 2 no corrió, no borra nada).
DELETE FROM supricom_panel.roles
 WHERE name = 'brandManagement'
   AND NOT EXISTS (
     SELECT 1 FROM (SELECT role_id FROM supricom_panel.users_config) AS u
      WHERE u.role_id = 3
   );

-- ─── 6. Verificación posterior ──────────────────────────────────────────────
-- Debe salir solo "gerente de marca".
SELECT id, name, display_name FROM supricom_panel.roles
 WHERE name IN ('brandManagement', 'gerente de marca');

-- Angel (y quien tuviera el viejo) con el rol nuevo.
SELECT uc.id, uc.email, r.name AS rol
  FROM supricom_panel.users_config uc
  JOIN supricom_panel.roles r ON r.id = uc.role_id
 WHERE r.name = 'gerente de marca';

-- Ningún usuario ni actividad con un rol que ya no existe: los dos en 0.
SELECT COUNT(*) AS usuarios_sin_rol FROM supricom_panel.users_config WHERE role_id = 3;
SELECT COUNT(*) AS actividades_sin_rol FROM supricom_panel.activities WHERE role_id = 3;

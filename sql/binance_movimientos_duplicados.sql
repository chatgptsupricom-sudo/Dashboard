-- Conciliacion Binance: pagos del estado de cuenta guardados dos veces (dic-2026).
-- El mismo pago leido de dos archivos con la hora (hasta 2 min) o el nombre del
-- pagador algo distintos quedaba dos veces; la segunda copia salia en
-- "Recibido sin comprobante". Desde dic-2026 la subida ya no los duplica
-- (`mismoPagador` en lib/administracion/binance.ts); esto limpia los de antes.
-- Correr en el phpMyAdmin paso por paso, mirando el resultado de cada SELECT.

-- 1. Pares: se queda la copia que tiene comprobante amarrado a mano; si ninguna, la mas vieja.
--    Los pares con comprobante en las dos copias NO entran (revisarlos a mano).
CREATE TABLE supricom_panel.binance_mov_duplicados AS
SELECT IF(p.rb > 0 AND p.ra = 0, p.b, p.a) AS queda,
       IF(p.rb > 0 AND p.ra = 0, p.a, p.b) AS sale
  FROM (
    SELECT a.id AS a, b.id AS b,
           (SELECT COUNT(*) FROM supricom_panel.binance_comprobantes c WHERE c.movimiento_id = a.id) AS ra,
           (SELECT COUNT(*) FROM supricom_panel.binance_comprobantes c WHERE c.movimiento_id = b.id) AS rb
      FROM supricom_panel.binance_movimientos a
      JOIN supricom_panel.binance_movimientos b
        ON b.id > a.id AND b.monto = a.monto AND b.moneda = a.moneda
       AND ABS(TIMESTAMPDIFF(SECOND, a.fecha, b.fecha)) <= 120
  ) p
 WHERE NOT (p.ra > 0 AND p.rb > 0);

-- 2. Revisar: deben salir los mismos pares de la consulta anterior, con el mismo pagador.
SELECT d.queda, d.sale, q.fecha, s.fecha, q.monto, q.moneda, q.contraparte, s.contraparte
  FROM supricom_panel.binance_mov_duplicados d
  JOIN supricom_panel.binance_movimientos q ON q.id = d.queda
  JOIN supricom_panel.binance_movimientos s ON s.id = d.sale;

-- 3. Tiene que salir vacio (una fila en dos pares). Si sale algo, parar y avisar.
SELECT sale FROM supricom_panel.binance_mov_duplicados
 WHERE sale IN (SELECT queda FROM supricom_panel.binance_mov_duplicados)
    OR sale IN (SELECT sale FROM supricom_panel.binance_mov_duplicados GROUP BY sale HAVING COUNT(*) > 1);

-- 4. Respaldo de lo que se va a borrar.
CREATE TABLE supricom_panel.binance_movimientos_respaldo_20261208 AS
SELECT * FROM supricom_panel.binance_movimientos
 WHERE id IN (SELECT sale FROM supricom_panel.binance_mov_duplicados);

-- 5. La copia que queda toma el recorte de la otra si no tenia, y queda de las dos sedes si las subieron sedes distintas.
UPDATE supricom_panel.binance_movimientos m
  JOIN supricom_panel.binance_mov_duplicados d ON d.queda = m.id
  JOIN supricom_panel.binance_movimientos s ON s.id = d.sale
   SET m.estado_id = s.estado_id, m.y0 = s.y0, m.y1 = s.y1
 WHERE m.y0 IS NULL AND s.y0 IS NOT NULL;

UPDATE supricom_panel.binance_movimientos m
  JOIN supricom_panel.binance_mov_duplicados d ON d.queda = m.id
  JOIN supricom_panel.binance_movimientos s ON s.id = d.sale
   SET m.estado_id = COALESCE(m.estado_id, s.estado_id),
       m.fecha_utc_confirmada = GREATEST(m.fecha_utc_confirmada, s.fecha_utc_confirmada),
       m.otras_sedes = IF(m.company_id <=> s.company_id, GREATEST(m.otras_sedes, s.otras_sedes), 1);

-- 6. Borrar las copias.
DELETE FROM supricom_panel.binance_movimientos
 WHERE id IN (SELECT id FROM supricom_panel.binance_movimientos_respaldo_20261208);

-- 7. Comprobar: la consulta de duplicados ya no trae nada.
SELECT a.id, b.id FROM supricom_panel.binance_movimientos a
  JOIN supricom_panel.binance_movimientos b
    ON b.id > a.id AND b.monto = a.monto AND b.moneda = a.moneda
   AND ABS(TIMESTAMPDIFF(SECOND, a.fecha, b.fecha)) <= 120;

-- 8. Al final.
DROP TABLE supricom_panel.binance_mov_duplicados;

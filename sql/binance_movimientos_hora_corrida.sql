-- Conciliacion Binance: el mismo pago guardado dos veces con la hora corrida
-- horas enteras (dic-2026: L-Y soluciones 260 USDT, 13:38:44 UTC confirmada y
-- 12:38:44 de una captura del estado sacada en hora de Panama). La copia corrida
-- salia en "Recibido sin comprobante". Desde dic-2026 la subida ya no la guarda
-- (`horaCorrida` en lib/administracion/binance.ts); esto limpia las de antes.
-- Correr en el phpMyAdmin paso por paso, mirando el resultado de cada SELECT.

-- 1. Pares: queda la de hora UTC confirmada, sale la otra. Mismo monto, moneda y
--    pagador, 1 a 13 horas enteras de diferencia (un minuto de margen). No entra
--    una copia corrida que tenga un comprobante amarrado a mano (revisarla a mano).
CREATE TABLE supricom_panel.binance_mov_corridos AS
SELECT q.id AS queda, s.id AS sale
  FROM supricom_panel.binance_movimientos q
  JOIN supricom_panel.binance_movimientos s
    ON s.monto = q.monto AND s.moneda = q.moneda
   AND LOWER(s.contraparte) = LOWER(q.contraparte)
   AND q.fecha_utc_confirmada = 1 AND s.fecha_utc_confirmada = 0
   AND ABS(TIMESTAMPDIFF(SECOND, q.fecha, s.fecha)) BETWEEN 3540 AND 46860
   AND ABS(ABS(TIMESTAMPDIFF(SECOND, q.fecha, s.fecha))
           - 3600 * ROUND(ABS(TIMESTAMPDIFF(SECOND, q.fecha, s.fecha)) / 3600)) <= 60
 WHERE NOT EXISTS (SELECT 1 FROM supricom_panel.binance_comprobantes c WHERE c.movimiento_id = s.id);

-- 2. Revisar: cada par tiene que ser el mismo pago (mismo pagador y monto, la hora corrida).
SELECT d.queda, d.sale, q.fecha, s.fecha, q.monto, q.moneda, q.contraparte, s.contraparte
  FROM supricom_panel.binance_mov_corridos d
  JOIN supricom_panel.binance_movimientos q ON q.id = d.queda
  JOIN supricom_panel.binance_movimientos s ON s.id = d.sale
 ORDER BY q.fecha;

-- 3. Tiene que salir vacio (una fila en dos pares). Si sale algo, parar y avisar.
SELECT sale FROM supricom_panel.binance_mov_corridos
 WHERE sale IN (SELECT queda FROM supricom_panel.binance_mov_corridos)
    OR sale IN (SELECT sale FROM supricom_panel.binance_mov_corridos GROUP BY sale HAVING COUNT(*) > 1);

-- 4. Respaldo de lo que se va a borrar.
CREATE TABLE supricom_panel.binance_movimientos_respaldo_corridos_20261210 AS
SELECT * FROM supricom_panel.binance_movimientos
 WHERE id IN (SELECT sale FROM supricom_panel.binance_mov_corridos);

-- 5. La que queda toma el recorte de la otra si no tenia, y queda de las dos sedes si las subieron sedes distintas.
UPDATE supricom_panel.binance_movimientos m
  JOIN supricom_panel.binance_mov_corridos d ON d.queda = m.id
  JOIN supricom_panel.binance_movimientos s ON s.id = d.sale
   SET m.estado_id = s.estado_id, m.y0 = s.y0, m.y1 = s.y1
 WHERE m.y0 IS NULL AND s.y0 IS NOT NULL;

UPDATE supricom_panel.binance_movimientos m
  JOIN supricom_panel.binance_mov_corridos d ON d.queda = m.id
  JOIN supricom_panel.binance_movimientos s ON s.id = d.sale
   SET m.otras_sedes = IF(m.company_id <=> s.company_id, GREATEST(m.otras_sedes, s.otras_sedes), 1);

-- 6. Borrar las copias corridas.
DELETE FROM supricom_panel.binance_movimientos
 WHERE id IN (SELECT id FROM supricom_panel.binance_movimientos_respaldo_corridos_20261210);

-- 7. Al final.
DROP TABLE supricom_panel.binance_mov_corridos;

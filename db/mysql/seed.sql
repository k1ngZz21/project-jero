-- ReliefNet — MySQL seed data (sample relief warehouses in the Visayas)

INSERT INTO warehouses (code, name, region) VALUES
  ('WH-CEB', 'Cebu City Central Depot',     'Central Visayas'),
  ('WH-TAC', 'Tacloban Forward Depot',      'Eastern Visayas'),
  ('WH-ILO', 'Iloilo Provincial Warehouse', 'Western Visayas');

INSERT INTO relief_items (sku, name, category, unit) VALUES
  ('RICE-5KG',  'Rice, 5 kg sack',         'food',    'sack'),
  ('CAN-SARD',  'Canned sardines',         'food',    'can'),
  ('WATER-6L',  'Drinking water, 6 L',     'water',   'gallon'),
  ('HYG-KIT',   'Family hygiene kit',      'hygiene', 'kit'),
  ('MED-FAK',   'First aid kit',           'medical', 'kit'),
  ('TARP-4X6',  'Tarpaulin, 4 x 6 m',      'shelter', 'piece');

INSERT INTO inventory (warehouse_id, item_id, quantity)
SELECT w.id, i.id, q.qty
FROM (
  SELECT 'WH-CEB' AS wh, 'RICE-5KG' AS sku, 1200 AS qty UNION ALL
  SELECT 'WH-CEB', 'CAN-SARD', 5000 UNION ALL
  SELECT 'WH-CEB', 'WATER-6L', 2400 UNION ALL
  SELECT 'WH-CEB', 'HYG-KIT',   600 UNION ALL
  SELECT 'WH-CEB', 'MED-FAK',   250 UNION ALL
  SELECT 'WH-CEB', 'TARP-4X6',  400 UNION ALL
  SELECT 'WH-TAC', 'RICE-5KG',  150 UNION ALL
  SELECT 'WH-TAC', 'CAN-SARD',  800 UNION ALL
  SELECT 'WH-TAC', 'WATER-6L',  300 UNION ALL
  SELECT 'WH-TAC', 'HYG-KIT',    40 UNION ALL
  SELECT 'WH-TAC', 'MED-FAK',    25 UNION ALL
  SELECT 'WH-TAC', 'TARP-4X6',   60 UNION ALL
  SELECT 'WH-ILO', 'RICE-5KG',  500 UNION ALL
  SELECT 'WH-ILO', 'CAN-SARD', 1500 UNION ALL
  SELECT 'WH-ILO', 'WATER-6L',  900 UNION ALL
  SELECT 'WH-ILO', 'HYG-KIT',   200 UNION ALL
  SELECT 'WH-ILO', 'MED-FAK',    80 UNION ALL
  SELECT 'WH-ILO', 'TARP-4X6',  150
) AS q
JOIN warehouses   w ON w.code = q.wh
JOIN relief_items i ON i.sku  = q.sku;

INSERT INTO audit_log (event, outcome, detail)
VALUES ('seed', 'ok', JSON_OBJECT('message', 'Initial ReliefNet seed data loaded'));

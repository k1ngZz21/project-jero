-- ReliefNet — SQLite seed data (one evacuation center kiosk)

INSERT INTO pack_stock (pack_type, label, quantity) VALUES
  ('food',    'Family food pack (3 days)', 120),
  ('water',   'Drinking water pack',        80),
  ('hygiene', 'Hygiene pack',               45),
  ('medical', 'Basic medical pack',         20);

INSERT INTO families (family_code, head_name, members, barangay) VALUES
  ('FAM-0001', 'Maria Santos',     5, 'Brgy. San Jose'),
  ('FAM-0002', 'Jose Dela Cruz',   3, 'Brgy. San Jose'),
  ('FAM-0003', 'Ana Reyes',        7, 'Brgy. Mabini'),
  ('FAM-0004', 'Pedro Bautista',   2, 'Brgy. Mabini'),
  ('FAM-0005', 'Liza Villanueva',  4, 'Brgy. Rizal');

INSERT INTO distributions (family_id, pack_type, quantity, day)
SELECT id, 'food', 1, strftime('%Y-%m-%d', 'now') FROM families WHERE family_code = 'FAM-0001';

UPDATE pack_stock SET quantity = quantity - 1 WHERE pack_type = 'food';

INSERT INTO audit_log (event, outcome, detail)
VALUES ('seed', 'ok', '{"message":"Initial ReliefNet kiosk seed data loaded"}');

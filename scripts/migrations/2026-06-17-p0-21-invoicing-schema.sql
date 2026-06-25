-- P0-21 Invoicing schema
-- Tables: invoices + invoice_line_items (one invoice has many line items)
-- Plus seed data: 6 invoices spanning draft/sent/paid/overdue for 2 clients

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  invoice_number TEXT NOT NULL UNIQUE,
  amount REAL NOT NULL,
  currency TEXT DEFAULT 'IDR',
  status TEXT CHECK(status IN ('draft','sent','paid','overdue','cancelled')) DEFAULT 'draft',
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  paid_at TEXT,
  paid_amount REAL DEFAULT 0,
  payment_method TEXT,
  description TEXT,
  notes TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (client_id) REFERENCES clients(client_id)
);

CREATE INDEX IF NOT EXISTS idx_invoices_client ON invoices(client_id);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
CREATE INDEX IF NOT EXISTS idx_invoices_due ON invoices(due_date);
CREATE INDEX IF NOT EXISTS idx_invoices_issue ON invoices(issue_date);

-- Seed: only insert if empty
INSERT INTO invoices (id, client_id, invoice_number, amount, currency, status, issue_date, due_date, paid_at, paid_amount, payment_method, description, notes, created_by)
SELECT 'inv_menantu_2026_04', 'menantu_resort', 'INV/2026/04/MR-001', 5500000, 'IDR', 'paid',
       '2026-04-01', '2026-04-15', '2026-04-14', 5500000, 'bank_transfer',
       'Ads management April 2026 — Google + Meta',
       'Lunas H-1. Settlement BCA 123-456-7890.', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM invoices WHERE invoice_number='INV/2026/04/MR-001');

INSERT INTO invoices (id, client_id, invoice_number, amount, currency, status, issue_date, due_date, paid_at, paid_amount, payment_method, description, notes, created_by)
SELECT 'inv_menantu_2026_05', 'menantu_resort', 'INV/2026/05/MR-002', 5500000, 'IDR', 'sent',
       '2026-05-01', '2026-05-15', NULL, 0, NULL,
       'Ads management Mei 2026 — Google + Meta',
       'Invoice terkirim via email 1 Mei 2026.', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM invoices WHERE invoice_number='INV/2026/05/MR-002');

INSERT INTO invoices (id, client_id, invoice_number, amount, currency, status, issue_date, due_date, paid_at, paid_amount, payment_method, description, notes, created_by)
SELECT 'inv_listing_2026_03', 'client_1774638038094', 'INV/2026/03/CL-001', 3500000, 'IDR', 'paid',
       '2026-03-05', '2026-03-20', '2026-03-19', 3500000, 'bank_transfer',
       'SEO & content Maret 2026',
       'Lunas via BCA.', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM invoices WHERE invoice_number='INV/2026/03/KT-001');

INSERT INTO invoices (id, client_id, invoice_number, amount, currency, status, issue_date, due_date, paid_at, paid_amount, payment_method, description, notes, created_by)
SELECT 'inv_listing_2026_04', 'client_1774638038094', 'INV/2026/04/CL-002', 3500000, 'IDR', 'overdue',
       '2026-04-05', '2026-04-20', NULL, 0, NULL,
       'SEO & content April 2026',
       'Jatuh tempo 20 April. Belum bayar, sudah follow up 2x.', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM invoices WHERE invoice_number='INV/2026/04/KT-002');

INSERT INTO invoices (id, client_id, invoice_number, amount, currency, status, issue_date, due_date, paid_at, paid_amount, payment_method, description, notes, created_by)
SELECT 'inv_listing_2026_05', 'client_1774638038094', 'INV/2026/05/CL-003', 3500000, 'IDR', 'draft',
       '2026-05-05', '2026-05-20', NULL, 0, NULL,
       'SEO & content Mei 2026',
       'Draft, menunggu approval owner sebelum dikirim.', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM invoices WHERE invoice_number='INV/2026/05/CL-003');

INSERT INTO invoices (id, client_id, invoice_number, amount, currency, status, issue_date, due_date, paid_at, paid_amount, payment_method, description, notes, created_by)
SELECT 'inv_listing_2026_06', 'client_1774638038094', 'INV/2026/06/CL-004', 3500000, 'IDR', 'draft',
       '2026-06-01', '2026-06-15', NULL, 0, NULL,
       'SEO & content Juni 2026',
       'Draft otomatis dari billing worker.', 'admin'
WHERE NOT EXISTS (SELECT 1 FROM invoices WHERE invoice_number='INV/2026/06/CL-004');

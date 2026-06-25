// P0-21 — Invoicing admin routes
// Mount: registerInvoicingRoutes(app, db, dbAll, dbGet, dbRun, requireAdminAuth)
// Endpoints (all under /api/admin/invoicing):
//   GET    /              — list with filters (client_id, status, overdue_only)
//   GET    /:id           — single invoice with client info
//   POST   /              — create draft invoice (auto invoice_number)
//   PATCH  /:id           — partial update
//   POST   /:id/mark-paid — convenience to record payment
//   POST   /:id/cancel    — soft-cancel an unpaid invoice

const express = require('express');
const crypto = require('crypto');

function generateInvoiceNumber(clientId) {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const short = (clientId || 'XX').replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase().padEnd(4, 'X');
  const seq = String(now.getUTCDate()).padStart(2, '0') + String(Math.floor(Math.random() * 1000)).padStart(3, '0');
  return `INV/${y}/${m}/${short}-${seq}`;
}

function computeSummary(rows) {
  const byStatus = {};
  const byClient = {};
  let totalIssued = 0;
  let totalPaid = 0;
  let totalOutstanding = 0;
  let totalOverdue = 0;
  let overdueCount = 0;
  const today = new Date().toISOString().slice(0, 10);
  for (const r of rows) {
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    byClient[r.client_id] = (byClient[r.client_id] || 0) + 1;
    totalIssued += Number(r.amount) || 0;
    totalPaid += Number(r.paid_amount) || 0;
    if (r.status === 'overdue' || (r.status === 'sent' && r.due_date && r.due_date < today)) {
      totalOverdue += Number(r.amount) || 0;
      overdueCount += 1;
    } else if (r.status === 'sent' || r.status === 'draft') {
      totalOutstanding += Number(r.amount) || 0;
    }
  }
  return {
    total_invoices: rows.length,
    by_status: byStatus,
    by_client_count: byClient,
    total_issued_idr: totalIssued,
    total_paid_idr: totalPaid,
    total_outstanding_idr: totalOutstanding,
    total_overdue_idr: totalOverdue,
    overdue_count: overdueCount,
  };
}

module.exports = function registerInvoicingRoutes(app, db, dbAll, dbGet, dbRun, requireAdminAuth) {
  const router = express.Router();
  router.use(requireAdminAuth);

  // Helper — fetch one invoice with client info joined
  async function fetchRow(id) {
    return dbGet(
      `SELECT i.*, c.nama AS client_name, c.domain AS client_domain
       FROM invoices i
       LEFT JOIN clients c ON c.client_id = i.client_id
       WHERE i.id = ?`,
      [id]
    );
  }

  function rowToApi(r) {
    if (!r) return null;
    return {
      id: r.id,
      client_id: r.client_id,
      client_name: r.client_name || r.client_id,
      client_domain: r.client_domain || null,
      invoice_number: r.invoice_number,
      amount: Number(r.amount),
      currency: r.currency || 'IDR',
      status: r.status,
      issue_date: r.issue_date,
      due_date: r.due_date,
      paid_at: r.paid_at,
      paid_amount: Number(r.paid_amount || 0),
      payment_method: r.payment_method,
      description: r.description,
      notes: r.notes,
      created_by: r.created_by,
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  }

  // LIST
  router.get('/', async (req, res) => {
    try {
      const { client_id, status, overdue_only, limit = '100', offset = '0' } = req.query;
      const where = [];
      const params = [];
      if (client_id) {
        where.push('i.client_id = ?');
        params.push(String(client_id));
      }
      if (status) {
        where.push('i.status = ?');
        params.push(String(status));
      }
      if (overdue_only === '1' || overdue_only === 'true') {
        where.push("(i.status = 'overdue' OR (i.status = 'sent' AND i.due_date < date('now')))");
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const lim = Math.max(1, Math.min(parseInt(String(limit), 10) || 100, 500));
      const off = Math.max(0, parseInt(String(offset), 10) || 0);

      const rows = await dbAll(
        `SELECT i.*, c.nama AS client_name, c.domain AS client_domain
         FROM invoices i
         LEFT JOIN clients c ON c.client_id = i.client_id
         ${whereSql}
         ORDER BY i.issue_date DESC, i.created_at DESC
         LIMIT ? OFFSET ?`,
        [...params, lim, off]
      );
      const totalRow = await dbGet(`SELECT COUNT(*) AS n FROM invoices i ${whereSql}`, params);
      const total = totalRow ? totalRow.n : 0;
      const summaryRows = await dbAll(`SELECT * FROM invoices i ${whereSql}`, params);
      const summary = computeSummary(summaryRows || []);

      res.json({
        invoices: (rows || []).map(rowToApi),
        summary,
        total,
        limit: lim,
        offset: off,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      console.error('[invoicing-routes] GET / failed:', err);
      res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: String(err.message || err) } });
    }
  });

  // GET single
  router.get('/:id', async (req, res) => {
    try {
      const row = await fetchRow(String(req.params.id));
      if (!row) {
        return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Invoice tidak ditemukan' } });
      }
      res.json({ invoice: rowToApi(row), timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[invoicing-routes] GET /:id failed:', err);
      res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: String(err.message || err) } });
    }
  });

  // CREATE
  router.post('/', async (req, res) => {
    try {
      const b = req.body || {};
      const clientId = String(b.client_id || '').trim();
      const amount = Number(b.amount);
      if (!clientId) {
        return res.status(400).json({ ok: false, error: { code: 'VALIDATION', message: 'client_id wajib diisi' } });
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        return res.status(400).json({ ok: false, error: { code: 'VALIDATION', message: 'amount harus > 0' } });
      }
      const client = await dbGet('SELECT client_id FROM clients WHERE client_id = ?', [clientId]);
      if (!client) {
        return res.status(400).json({ ok: false, error: { code: 'VALIDATION', message: `Client ${clientId} tidak ditemukan` } });
      }
      const id = `inv_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const invoiceNumber = String(b.invoice_number || '').trim() || generateInvoiceNumber(clientId);
      const status = ['draft', 'sent', 'paid', 'overdue', 'cancelled'].includes(String(b.status)) ? String(b.status) : 'draft';
      const issueDate = String(b.issue_date || new Date().toISOString().slice(0, 10));
      const dueDate = String(b.due_date || '');
      if (!dueDate) {
        return res.status(400).json({ ok: false, error: { code: 'VALIDATION', message: 'due_date wajib diisi' } });
      }

      await dbRun(
        `INSERT INTO invoices (id, client_id, invoice_number, amount, currency, status, issue_date, due_date, paid_amount, payment_method, description, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          clientId,
          invoiceNumber,
          amount,
          String(b.currency || 'IDR'),
          status,
          issueDate,
          dueDate,
          Number(b.paid_amount || 0),
          b.payment_method ? String(b.payment_method) : null,
          b.description ? String(b.description) : null,
          b.notes ? String(b.notes) : null,
          req.admin?.username || 'admin',
        ]
      );

      const created = await fetchRow(id);
      res.status(201).json({ invoice: rowToApi(created), timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[invoicing-routes] POST / failed:', err);
      if (String(err.message || '').includes('UNIQUE')) {
        return res.status(409).json({ ok: false, error: { code: 'DUPLICATE', message: 'invoice_number sudah dipakai' } });
      }
      res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: String(err.message || err) } });
    }
  });

  // UPDATE
  router.patch('/:id', async (req, res) => {
    try {
      const id = String(req.params.id);
      const existing = await fetchRow(id);
      if (!existing) {
        return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Invoice tidak ditemukan' } });
      }
      const b = req.body || {};
      const allowed = ['amount', 'currency', 'status', 'issue_date', 'due_date', 'paid_at', 'paid_amount', 'payment_method', 'description', 'notes'];
      const sets = [];
      const vals = [];
      for (const k of allowed) {
        if (b[k] !== undefined) {
          sets.push(`${k} = ?`);
          vals.push(b[k]);
        }
      }
      if (!sets.length) {
        return res.status(400).json({ ok: false, error: { code: 'VALIDATION', message: 'Tidak ada field yang diupdate' } });
      }
      sets.push("updated_at = CURRENT_TIMESTAMP");
      vals.push(id);
      await dbRun(`UPDATE invoices SET ${sets.join(', ')} WHERE id = ?`, vals);
      const updated = await fetchRow(id);
      res.json({ invoice: rowToApi(updated), timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[invoicing-routes] PATCH /:id failed:', err);
      res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: String(err.message || err) } });
    }
  });

  // MARK PAID
  router.post('/:id/mark-paid', async (req, res) => {
    try {
      const id = String(req.params.id);
      const existing = await fetchRow(id);
      if (!existing) {
        return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Invoice tidak ditemukan' } });
      }
      const b = req.body || {};
      const paidAmount = Number(b.paid_amount || existing.amount);
      const paymentMethod = String(b.payment_method || 'bank_transfer');
      const paidAt = String(b.paid_at || new Date().toISOString().slice(0, 10));
      await dbRun(
        `UPDATE invoices SET status='paid', paid_amount=?, paid_at=?, payment_method=?, updated_at=CURRENT_TIMESTAMP WHERE id = ?`,
        [paidAmount, paidAt, paymentMethod, id]
      );
      const updated = await fetchRow(id);
      res.json({ invoice: rowToApi(updated), timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[invoicing-routes] POST /:id/mark-paid failed:', err);
      res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: String(err.message || err) } });
    }
  });

  // CANCEL
  router.post('/:id/cancel', async (req, res) => {
    try {
      const id = String(req.params.id);
      const existing = await fetchRow(id);
      if (!existing) {
        return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Invoice tidak ditemukan' } });
      }
      if (existing.status === 'paid') {
        return res.status(400).json({ ok: false, error: { code: 'INVALID', message: 'Invoice yang sudah lunas tidak bisa di-cancel' } });
      }
      await dbRun(`UPDATE invoices SET status='cancelled', updated_at=CURRENT_TIMESTAMP WHERE id = ?`, [id]);
      const updated = await fetchRow(id);
      res.json({ invoice: rowToApi(updated), timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[invoicing-routes] POST /:id/cancel failed:', err);
      res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: String(err.message || err) } });
    }
  });

  app.use('/api/admin/invoicing', router);
  console.log('[invoicing-routes] Mounted /api/admin/invoicing');
};

// P0-23 — Tags admin routes
// Mount: registerTagsRoutes(app, db, dbAll, dbGet, dbRun, requireAdminAuth)
// Endpoints (all under /api/admin/tags):
//   GET    /                              — list tags with usage_count + filter by category/target_type
//   GET    /:id                           — single tag with assignments (paginated, filter by target_type)
//   POST   /                              — create tag (auto id from slugified name, validate color hex)
//   PATCH  /:id                           — partial update (name/color/description/category)
//   DELETE /:id                           — hard delete (cascades to tag_assignments)
//   POST   /:id/assign                    — assign tag to a target (idempotent on UNIQUE)
//   DELETE /:id/assign/:assignmentId      — remove assignment by id
//   GET    /targets/:targetType/:targetId — list tags assigned to a specific target

const express = require('express');
const crypto = require('crypto');

const VALID_CATEGORIES = ['priority', 'status', 'segment', 'custom'];
const VALID_TARGET_TYPES = ['client', 'invoice', 'keyword', 'campaign'];
const HEX_COLOR_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

function slugifyTagId(name) {
  const base = String(name || 'tag')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return base ? `tag_${base}` : 'tag_new';
}

function isValidHexColor(c) {
  return typeof c === 'string' && HEX_COLOR_RE.test(c);
}

function rowToTagBase(r, usageCount) {
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    color: r.color || '#64748b',
    category: r.category || 'custom',
    description: r.description || null,
    usage_count: Number(usageCount || 0),
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function rowToAssignment(r) {
  if (!r) return null;
  return {
    id: r.id,
    tag_id: r.tag_id,
    target_type: r.target_type,
    target_id: r.target_id,
    target_label: r.target_label || null,
    assigned_by: r.assigned_by || null,
    assigned_at: r.assigned_at,
  };
}

async function fetchTagDetail(dbAll, id, opts) {
  const limit = Math.min(Math.max(parseInt(opts.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(opts.offset, 10) || 0, 0);
  const targetTypeFilter = opts.target_type;

  const rows = await dbAll(
    `SELECT id, name, color, category, description, created_at, updated_at
     FROM tags WHERE id = ? LIMIT 1`,
    [id]
  );
  if (!rows.length) return null;
  const tag = rows[0];

  const usageRow = await dbAll(
    `SELECT COUNT(*) AS cnt FROM tag_assignments WHERE tag_id = ?`,
    [id]
  );
  const usageCount = usageRow[0] ? Number(usageRow[0].cnt || 0) : 0;

  // Build assignments query with optional target_type filter
  let sql = `SELECT ta.id, ta.tag_id, ta.target_type, ta.target_id, ta.assigned_by, ta.assigned_at,
                    CASE WHEN ta.target_type='client' THEN c.nama ELSE NULL END AS target_label
             FROM tag_assignments ta
             LEFT JOIN clients c ON c.client_id = ta.target_id AND ta.target_type='client'
             WHERE ta.tag_id = ?`;
  const params = [id];
  if (targetTypeFilter && VALID_TARGET_TYPES.includes(targetTypeFilter)) {
    sql += ` AND ta.target_type = ?`;
    params.push(targetTypeFilter);
  }
  sql += ` ORDER BY ta.assigned_at DESC LIMIT ? OFFSET ?`;
  params.push(limit, offset);

  const assignments = await dbAll(sql, params);

  // Count assignments per target_type for breakdown
  const breakdownRows = await dbAll(
    `SELECT target_type, COUNT(*) AS cnt FROM tag_assignments WHERE tag_id = ? GROUP BY target_type`,
    [id]
  );
  const breakdown = {};
  for (const row of breakdownRows) {
    breakdown[row.target_type] = Number(row.cnt || 0);
  }

  return {
    ...rowToTagBase(tag, usageCount),
    breakdown,
    assignments: {
      items: assignments.map(rowToAssignment),
      limit,
      offset,
      has_more: assignments.length === limit,
    },
  };
}

module.exports = function registerTagsRoutes(app, db, dbAll, dbGet, dbRun, requireAdminAuth) {
  const router = express.Router();

  // GET /api/admin/tags — list tags with usage_count + filters
  router.get('/', requireAdminAuth, async (req, res) => {
    try {
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
      const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
      const category = req.query.category;
      const targetType = req.query.target_type;

      const filters = [];
      const params = [];
      if (category && VALID_CATEGORIES.includes(category)) {
        filters.push('t.category = ?');
        params.push(category);
      }

      let sql = `SELECT t.id, t.name, t.color, t.category, t.description, t.created_at, t.updated_at,
                        COALESCE(uc.cnt, 0) AS usage_count
                 FROM tags t
                 LEFT JOIN (
                   SELECT tag_id, COUNT(*) AS cnt FROM tag_assignments GROUP BY tag_id
                 ) uc ON uc.tag_id = t.id`;
      if (targetType && VALID_TARGET_TYPES.includes(targetType)) {
        sql += ` INNER JOIN tag_assignments ta ON ta.tag_id = t.id AND ta.target_type = ?`;
        params.unshift(targetType);
      }
      if (filters.length) {
        sql += ` WHERE ` + filters.join(' AND ');
      }
      sql += ` GROUP BY t.id ORDER BY usage_count DESC, t.name ASC LIMIT ? OFFSET ?`;
      params.push(limit, offset);

      const rows = await dbAll(sql, params);

      // Build breakdown per tag (lightweight)
      const breakdownMap = {};
      if (rows.length) {
        const ids = rows.map((r) => r.id);
        const placeholders = ids.map(() => '?').join(',');
        const brRows = await dbAll(
          `SELECT tag_id, target_type, COUNT(*) AS cnt FROM tag_assignments
           WHERE tag_id IN (${placeholders}) GROUP BY tag_id, target_type`,
          ids
        );
        for (const br of brRows) {
          if (!breakdownMap[br.tag_id]) breakdownMap[br.tag_id] = {};
          breakdownMap[br.tag_id][br.target_type] = Number(br.cnt || 0);
        }
      }

      const items = rows.map((r) => ({
        ...rowToTagBase(r, r.usage_count),
        breakdown: breakdownMap[r.id] || {},
      }));

      // Total count for pagination
      let countSql = `SELECT COUNT(DISTINCT t.id) AS cnt FROM tags t`;
      const countParams = [];
      if (targetType && VALID_TARGET_TYPES.includes(targetType)) {
        countSql += ` INNER JOIN tag_assignments ta ON ta.tag_id = t.id AND ta.target_type = ?`;
        countParams.push(targetType);
      }
      if (filters.length) {
        countSql += ` WHERE ` + filters.join(' AND ');
        countParams.push(...params.slice(0, params.length - 2).filter((p, i) => !params.slice(0, i).includes(p)));
      }
      const totalRow = await dbAll(countSql, countParams);
      const total = totalRow[0] ? Number(totalRow[0].cnt || 0) : 0;

      res.json({
        ok: true,
        tags: {
          items,
          total,
          limit,
          offset,
          has_more: offset + items.length < total,
          filters: {
            categories: VALID_CATEGORIES,
            target_types: VALID_TARGET_TYPES,
            applied: {
              category: category || null,
              target_type: targetType || null,
            },
          },
        },
      });
    } catch (err) {
      console.error('[tags] GET / failed:', err.message);
      res.status(500).json({ ok: false, error: 'INTERNAL', message: err.message });
    }
  });

  // GET /api/admin/tags/:id — single tag with assignments
  router.get('/:id', requireAdminAuth, async (req, res) => {
    try {
      const detail = await fetchTagDetail(dbAll, req.params.id, req.query);
      if (!detail) {
        return res.status(404).json({ ok: false, error: 'NOT_FOUND', message: 'Tag tidak ditemukan' });
      }
      res.json({ ok: true, tag: detail });
    } catch (err) {
      console.error('[tags] GET /:id failed:', err.message);
      res.status(500).json({ ok: false, error: 'INTERNAL', message: err.message });
    }
  });

  // POST /api/admin/tags — create tag
  router.post('/', requireAdminAuth, async (req, res) => {
    try {
      const { name, color, category, description } = req.body || {};
      if (!name || !String(name).trim()) {
        return res.status(400).json({ ok: false, error: 'VALIDATION', message: 'name wajib diisi' });
      }
      const trimmedName = String(name).trim();
      if (trimmedName.length > 64) {
        return res.status(400).json({ ok: false, error: 'VALIDATION', message: 'name maksimal 64 karakter' });
      }
      if (color && !isValidHexColor(color)) {
        return res.status(400).json({ ok: false, error: 'VALIDATION', message: 'color harus format hex (#RRGGBB atau #RGB)' });
      }
      const cat = category || 'custom';
      if (!VALID_CATEGORIES.includes(cat)) {
        return res.status(400).json({ ok: false, error: 'VALIDATION', message: `category harus salah satu: ${VALID_CATEGORIES.join(', ')}` });
      }

      // Check uniqueness on name
      const exists = await dbAll(`SELECT id FROM tags WHERE name = ? LIMIT 1`, [trimmedName]);
      if (exists.length) {
        return res.status(409).json({ ok: false, error: 'DUPLICATE', message: `Tag dengan nama "${trimmedName}" sudah ada` });
      }

      // Generate id from slugified name
      let baseId = slugifyTagId(trimmedName);
      let finalId = baseId;
      let suffix = 1;
      // Ensure id is unique
      while ((await dbAll(`SELECT id FROM tags WHERE id = ? LIMIT 1`, [finalId])).length) {
        finalId = `${baseId}_${suffix++}`;
        if (suffix > 100) {
          finalId = `tag_${crypto.randomBytes(4).toString('hex')}`;
          break;
        }
      }

      const now = new Date().toISOString();
      await dbRun(
        `INSERT INTO tags (id, name, color, category, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [finalId, trimmedName, color || '#64748b', cat, description || null, now, now]
      );

      const detail = await fetchTagDetail(dbAll, finalId, { limit: 10, offset: 0 });
      res.status(201).json({ ok: true, tag: detail });
    } catch (err) {
      console.error('[tags] POST / failed:', err.message);
      res.status(500).json({ ok: false, error: 'INTERNAL', message: err.message });
    }
  });

  // PATCH /api/admin/tags/:id — partial update
  router.patch('/:id', requireAdminAuth, async (req, res) => {
    try {
      const existing = await dbAll(`SELECT * FROM tags WHERE id = ? LIMIT 1`, [req.params.id]);
      if (!existing.length) {
        return res.status(404).json({ ok: false, error: 'NOT_FOUND', message: 'Tag tidak ditemukan' });
      }

      const updates = [];
      const params = [];
      const { name, color, category, description } = req.body || {};

      if (name !== undefined) {
        if (!String(name).trim()) {
          return res.status(400).json({ ok: false, error: 'VALIDATION', message: 'name tidak boleh kosong' });
        }
        const trimmed = String(name).trim();
        if (trimmed.length > 64) {
          return res.status(400).json({ ok: false, error: 'VALIDATION', message: 'name maksimal 64 karakter' });
        }
        // Check uniqueness on new name (if changed)
        if (trimmed !== existing[0].name) {
          const dup = await dbAll(`SELECT id FROM tags WHERE name = ? AND id != ? LIMIT 1`, [trimmed, req.params.id]);
          if (dup.length) {
            return res.status(409).json({ ok: false, error: 'DUPLICATE', message: `Tag dengan nama "${trimmed}" sudah ada` });
          }
        }
        updates.push('name = ?');
        params.push(trimmed);
      }

      if (color !== undefined) {
        if (!isValidHexColor(color)) {
          return res.status(400).json({ ok: false, error: 'VALIDATION', message: 'color harus format hex (#RRGGBB atau #RGB)' });
        }
        updates.push('color = ?');
        params.push(color);
      }

      if (category !== undefined) {
        if (!VALID_CATEGORIES.includes(category)) {
          return res.status(400).json({ ok: false, error: 'VALIDATION', message: `category harus salah satu: ${VALID_CATEGORIES.join(', ')}` });
        }
        updates.push('category = ?');
        params.push(category);
      }

      if (description !== undefined) {
        updates.push('description = ?');
        params.push(description || null);
      }

      if (!updates.length) {
        // Nothing to update, return current
        const detail = await fetchTagDetail(dbAll, req.params.id, { limit: 10, offset: 0 });
        return res.json({ ok: true, tag: detail });
      }

      updates.push('updated_at = ?');
      params.push(new Date().toISOString());
      params.push(req.params.id);

      await dbRun(`UPDATE tags SET ${updates.join(', ')} WHERE id = ?`, params);

      const detail = await fetchTagDetail(dbAll, req.params.id, { limit: 10, offset: 0 });
      res.json({ ok: true, tag: detail });
    } catch (err) {
      console.error('[tags] PATCH /:id failed:', err.message);
      res.status(500).json({ ok: false, error: 'INTERNAL', message: err.message });
    }
  });

  // DELETE /api/admin/tags/:id — hard delete (cascades to tag_assignments)
  router.delete('/:id', requireAdminAuth, async (req, res) => {
    try {
      const existing = await dbAll(`SELECT id, name FROM tags WHERE id = ? LIMIT 1`, [req.params.id]);
      if (!existing.length) {
        return res.status(404).json({ ok: false, error: 'NOT_FOUND', message: 'Tag tidak ditemukan' });
      }

      // Count assignments before delete for audit
      const assnRows = await dbAll(
        `SELECT COUNT(*) AS cnt FROM tag_assignments WHERE tag_id = ?`,
        [req.params.id]
      );
      const assnCount = assnRows[0] ? Number(assnRows[0].cnt || 0) : 0;

      await dbRun(`DELETE FROM tags WHERE id = ?`, [req.params.id]);

      res.json({
        ok: true,
        deleted: {
          id: req.params.id,
          name: existing[0].name,
          assignments_removed: assnCount,
        },
      });
    } catch (err) {
      console.error('[tags] DELETE /:id failed:', err.message);
      res.status(500).json({ ok: false, error: 'INTERNAL', message: err.message });
    }
  });

  // POST /api/admin/tags/:id/assign — assign tag to target
  router.post('/:id/assign', requireAdminAuth, async (req, res) => {
    try {
      const { target_type, target_id, assigned_by } = req.body || {};
      if (!target_type || !VALID_TARGET_TYPES.includes(target_type)) {
        return res.status(400).json({ ok: false, error: 'VALIDATION', message: `target_type harus salah satu: ${VALID_TARGET_TYPES.join(', ')}` });
      }
      if (!target_id || !String(target_id).trim()) {
        return res.status(400).json({ ok: false, error: 'VALIDATION', message: 'target_id wajib diisi' });
      }

      // Verify tag exists
      const tagRow = await dbAll(`SELECT id, name FROM tags WHERE id = ? LIMIT 1`, [req.params.id]);
      if (!tagRow.length) {
        return res.status(404).json({ ok: false, error: 'NOT_FOUND', message: 'Tag tidak ditemukan' });
      }

      // Verify target exists (for client, check clients table)
      if (target_type === 'client') {
        const clientRow = await dbAll(`SELECT client_id, nama FROM clients WHERE client_id = ? LIMIT 1`, [String(target_id).trim()]);
        if (!clientRow.length) {
          return res.status(400).json({ ok: false, error: 'VALIDATION', message: `Client ${target_id} tidak ditemukan` });
        }
      }

      // Idempotent: UNIQUE(tag_id, target_type, target_id)
      const existing = await dbAll(
        `SELECT id FROM tag_assignments WHERE tag_id = ? AND target_type = ? AND target_id = ? LIMIT 1`,
        [req.params.id, target_type, String(target_id).trim()]
      );
      if (existing.length) {
        // Return existing assignment
        const detail = await dbAll(
          `SELECT ta.id, ta.tag_id, ta.target_type, ta.target_id, ta.assigned_by, ta.assigned_at,
                  CASE WHEN ta.target_type='client' THEN c.nama ELSE NULL END AS target_label
           FROM tag_assignments ta
           LEFT JOIN clients c ON c.client_id = ta.target_id AND ta.target_type='client'
           WHERE ta.id = ? LIMIT 1`,
          [existing[0].id]
        );
        return res.status(200).json({
          ok: true,
          assignment: rowToAssignment(detail[0]),
          idempotent: true,
        });
      }

      const assnId = `tag_a_${crypto.randomBytes(6).toString('hex')}`;
      const now = new Date().toISOString();
      await dbRun(
        `INSERT INTO tag_assignments (id, tag_id, target_type, target_id, assigned_by, assigned_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [assnId, req.params.id, target_type, String(target_id).trim(), assigned_by || 'admin', now]
      );

      // Fetch full assignment row with label
      const detail = await dbAll(
        `SELECT ta.id, ta.tag_id, ta.target_type, ta.target_id, ta.assigned_by, ta.assigned_at,
                CASE WHEN ta.target_type='client' THEN c.nama ELSE NULL END AS target_label
         FROM tag_assignments ta
         LEFT JOIN clients c ON c.client_id = ta.target_id AND ta.target_type='client'
         WHERE ta.id = ? LIMIT 1`,
        [assnId]
      );

      res.status(201).json({
        ok: true,
        assignment: rowToAssignment(detail[0]),
        idempotent: false,
      });
    } catch (err) {
      console.error('[tags] POST /:id/assign failed:', err.message);
      res.status(500).json({ ok: false, error: 'INTERNAL', message: err.message });
    }
  });

  // DELETE /api/admin/tags/:id/assign/:assignmentId — remove assignment by id
  router.delete('/:id/assign/:assignmentId', requireAdminAuth, async (req, res) => {
    try {
      const existing = await dbAll(
        `SELECT id, target_type, target_id FROM tag_assignments WHERE id = ? AND tag_id = ? LIMIT 1`,
        [req.params.assignmentId, req.params.id]
      );
      if (!existing.length) {
        return res.status(404).json({ ok: false, error: 'NOT_FOUND', message: 'Assignment tidak ditemukan' });
      }
      await dbRun(`DELETE FROM tag_assignments WHERE id = ?`, [req.params.assignmentId]);
      res.json({
        ok: true,
        removed: {
          id: req.params.assignmentId,
          tag_id: req.params.id,
          target_type: existing[0].target_type,
          target_id: existing[0].target_id,
        },
      });
    } catch (err) {
      console.error('[tags] DELETE /:id/assign/:assignmentId failed:', err.message);
      res.status(500).json({ ok: false, error: 'INTERNAL', message: err.message });
    }
  });

  // GET /api/admin/tags/targets/:targetType/:targetId — list tags for a target
  router.get('/targets/:targetType/:targetId', requireAdminAuth, async (req, res) => {
    try {
      const { targetType, targetId } = req.params;
      if (!VALID_TARGET_TYPES.includes(targetType)) {
        return res.status(400).json({ ok: false, error: 'VALIDATION', message: `target_type harus salah satu: ${VALID_TARGET_TYPES.join(', ')}` });
      }
      const rows = await dbAll(
        `SELECT t.id, t.name, t.color, t.category, t.description, t.created_at, t.updated_at,
                ta.id AS assignment_id, ta.assigned_by, ta.assigned_at,
                (SELECT COUNT(*) FROM tag_assignments WHERE tag_id = t.id) AS usage_count
         FROM tag_assignments ta
         INNER JOIN tags t ON t.id = ta.tag_id
         WHERE ta.target_type = ? AND ta.target_id = ?
         ORDER BY ta.assigned_at DESC`,
        [targetType, targetId]
      );
      const items = rows.map((r) => ({
        ...rowToTagBase(r, r.usage_count),
        assignment_id: r.assignment_id,
        assigned_by: r.assigned_by || null,
        assigned_at: r.assigned_at,
      }));
      res.json({
        ok: true,
        target: { type: targetType, id: targetId },
        tags: {
          items,
          total: items.length,
        },
      });
    } catch (err) {
      console.error('[tags] GET /targets/:targetType/:targetId failed:', err.message);
      res.status(500).json({ ok: false, error: 'INTERNAL', message: err.message });
    }
  });

  app.use('/api/admin/tags', router);
  return router;
};
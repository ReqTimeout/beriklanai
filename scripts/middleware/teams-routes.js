// P0-22 — Teams admin routes
// Mount: registerTeamsRoutes(app, db, dbAll, dbGet, dbRun, requireAdminAuth)
// Endpoints (all under /api/admin/teams):
//   GET    /                            — list teams with member + client counts
//   GET    /:id                         — single team with members + assignments
//   POST   /                            — create team
//   PATCH  /:id                         — partial update (name/description/status)
//   POST   /:id/members                 — add member to team
//   DELETE /:id/members/:memberId       — remove member
//   POST   /:id/clients                 — assign client to team
//   DELETE /:id/clients/:clientId       — unassign client

const express = require('express');
const crypto = require('crypto');

function slugifyTeamId(name) {
  const base = String(name || 'team')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return base || 'team';
}

function rowToTeamBase(r) {
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    description: r.description || null,
    status: r.status || 'active',
    member_count: Number(r.member_count || 0),
    lead_name: r.lead_name || null,
    client_count: Number(r.client_count || 0),
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function rowToMember(r) {
  if (!r) return null;
  return {
    id: r.id,
    team_id: r.team_id,
    member_name: r.member_name,
    member_email: r.member_email || null,
    role: r.role || 'member',
    joined_at: r.joined_at,
  };
}

function rowToAssignment(r) {
  if (!r) return null;
  return {
    id: r.id,
    team_id: r.team_id,
    client_id: r.client_id,
    client_name: r.client_name || r.client_id,
    client_domain: r.client_domain || null,
    role: r.role || 'primary',
    assigned_at: r.assigned_at,
    assigned_by: r.assigned_by || null,
  };
}

module.exports = function registerTeamsRoutes(app, db, dbAll, dbGet, dbRun, requireAdminAuth) {
  const router = express.Router();
  router.use(requireAdminAuth);

  async function fetchTeamDetail(id) {
    const team = await dbGet(
      `SELECT t.*,
              (SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id) AS member_count,
              (SELECT COUNT(*) FROM team_assignments a WHERE a.team_id = t.id) AS client_count,
              (SELECT m.member_name FROM team_members m WHERE m.team_id = t.id AND m.role='lead' ORDER BY m.joined_at ASC LIMIT 1) AS lead_name
       FROM teams t
       WHERE t.id = ?`,
      [id]
    );
    if (!team) return null;
    const members = await dbAll(
      `SELECT * FROM team_members WHERE team_id = ? ORDER BY role ASC, joined_at ASC`,
      [id]
    );
    const assignments = await dbAll(
      `SELECT a.*, c.nama AS client_name, c.domain AS client_domain
       FROM team_assignments a
       LEFT JOIN clients c ON c.client_id = a.client_id
       WHERE a.team_id = ?
       ORDER BY a.role ASC, a.assigned_at DESC`,
      [id]
    );
    return {
      team: rowToTeamBase(team),
      members: (members || []).map(rowToMember),
      assignments: (assignments || []).map(rowToAssignment),
    };
  }

  // LIST teams
  router.get('/', async (req, res) => {
    try {
      const { status, limit = '100', offset = '0' } = req.query;
      const where = [];
      const params = [];
      if (status) {
        where.push('t.status = ?');
        params.push(String(status));
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const lim = Math.max(1, Math.min(parseInt(String(limit), 10) || 100, 500));
      const off = Math.max(0, parseInt(String(offset), 10) || 0);

      const rows = await dbAll(
        `SELECT t.*,
                (SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id) AS member_count,
                (SELECT COUNT(*) FROM team_assignments a WHERE a.team_id = t.id) AS client_count,
                (SELECT m.member_name FROM team_members m WHERE m.team_id = t.id AND m.role='lead' ORDER BY m.joined_at ASC LIMIT 1) AS lead_name
         FROM teams t
         ${whereSql}
         ORDER BY t.status ASC, t.name ASC
         LIMIT ? OFFSET ?`,
        [...params, lim, off]
      );
      const totalRow = await dbGet(`SELECT COUNT(*) AS n FROM teams t ${whereSql}`, params);
      const total = totalRow ? totalRow.n : 0;

      const summary = {
        total_teams: total,
        active_teams: rows.filter((r) => r.status === 'active').length,
        archived_teams: rows.filter((r) => r.status === 'archived').length,
        total_members: rows.reduce((acc, r) => acc + Number(r.member_count || 0), 0),
        total_assignments: rows.reduce((acc, r) => acc + Number(r.client_count || 0), 0),
      };

      res.json({
        teams: (rows || []).map(rowToTeamBase),
        summary,
        total,
        limit: lim,
        offset: off,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      console.error('[teams-routes] GET / failed:', err);
      res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: String(err.message || err) } });
    }
  });

  // GET single team
  router.get('/:id', async (req, res) => {
    try {
      const detail = await fetchTeamDetail(String(req.params.id));
      if (!detail || !detail.team) {
        return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Tim tidak ditemukan' } });
      }
      res.json({ ...detail, timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[teams-routes] GET /:id failed:', err);
      res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: String(err.message || err) } });
    }
  });

  // CREATE team
  router.post('/', async (req, res) => {
    try {
      const b = req.body || {};
      const name = String(b.name || '').trim();
      if (!name) {
        return res.status(400).json({ ok: false, error: { code: 'VALIDATION', message: 'name wajib diisi' } });
      }
      const status = ['active', 'archived'].includes(String(b.status)) ? String(b.status) : 'active';
      const providedId = String(b.id || '').trim();
      const baseId = providedId || `team_${slugifyTeamId(name)}`;
      // Ensure uniqueness — append random suffix if collision
      let id = baseId;
      const existing = await dbGet('SELECT id FROM teams WHERE id = ?', [id]);
      if (existing) {
        id = `${baseId}_${crypto.randomBytes(2).toString('hex')}`;
      }

      await dbRun(
        `INSERT INTO teams (id, name, description, status) VALUES (?, ?, ?, ?)`,
        [id, name, b.description ? String(b.description) : null, status]
      );

      const detail = await fetchTeamDetail(id);
      res.status(201).json({ ...detail, timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[teams-routes] POST / failed:', err);
      if (String(err.message || '').includes('UNIQUE')) {
        return res.status(409).json({ ok: false, error: { code: 'DUPLICATE', message: 'id tim sudah dipakai' } });
      }
      res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: String(err.message || err) } });
    }
  });

  // UPDATE team
  router.patch('/:id', async (req, res) => {
    try {
      const id = String(req.params.id);
      const existing = await dbGet('SELECT id FROM teams WHERE id = ?', [id]);
      if (!existing) {
        return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Tim tidak ditemukan' } });
      }
      const b = req.body || {};
      const allowed = ['name', 'description', 'status'];
      const sets = [];
      const vals = [];
      for (const k of allowed) {
        if (b[k] !== undefined) {
          if (k === 'status' && !['active', 'archived'].includes(String(b[k]))) {
            return res.status(400).json({ ok: false, error: { code: 'VALIDATION', message: 'status harus active atau archived' } });
          }
          sets.push(`${k} = ?`);
          vals.push(b[k]);
        }
      }
      if (!sets.length) {
        return res.status(400).json({ ok: false, error: { code: 'VALIDATION', message: 'Tidak ada field yang diupdate' } });
      }
      sets.push("updated_at = CURRENT_TIMESTAMP");
      vals.push(id);
      await dbRun(`UPDATE teams SET ${sets.join(', ')} WHERE id = ?`, vals);
      const detail = await fetchTeamDetail(id);
      res.json({ ...detail, timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[teams-routes] PATCH /:id failed:', err);
      res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: String(err.message || err) } });
    }
  });

  // ADD MEMBER
  router.post('/:id/members', async (req, res) => {
    try {
      const teamId = String(req.params.id);
      const team = await dbGet('SELECT id FROM teams WHERE id = ?', [teamId]);
      if (!team) {
        return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Tim tidak ditemukan' } });
      }
      const b = req.body || {};
      const memberName = String(b.member_name || '').trim();
      if (!memberName) {
        return res.status(400).json({ ok: false, error: { code: 'VALIDATION', message: 'member_name wajib diisi' } });
      }
      const role = ['lead', 'member'].includes(String(b.role)) ? String(b.role) : 'member';
      const id = `tm_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;

      await dbRun(
        `INSERT INTO team_members (id, team_id, member_name, member_email, role) VALUES (?, ?, ?, ?, ?)`,
        [id, teamId, memberName, b.member_email ? String(b.member_email) : null, role]
      );

      const detail = await fetchTeamDetail(teamId);
      res.status(201).json({ ...detail, timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[teams-routes] POST /:id/members failed:', err);
      res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: String(err.message || err) } });
    }
  });

  // REMOVE MEMBER
  router.delete('/:id/members/:memberId', async (req, res) => {
    try {
      const teamId = String(req.params.id);
      const memberId = String(req.params.memberId);
      const existing = await dbGet(
        'SELECT id FROM team_members WHERE id = ? AND team_id = ?',
        [memberId, teamId]
      );
      if (!existing) {
        return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Anggota tidak ditemukan di tim ini' } });
      }
      await dbRun('DELETE FROM team_members WHERE id = ?', [memberId]);
      const detail = await fetchTeamDetail(teamId);
      res.json({ ...detail, timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[teams-routes] DELETE /:id/members/:memberId failed:', err);
      res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: String(err.message || err) } });
    }
  });

  // ASSIGN CLIENT
  router.post('/:id/clients', async (req, res) => {
    try {
      const teamId = String(req.params.id);
      const team = await dbGet('SELECT id FROM teams WHERE id = ?', [teamId]);
      if (!team) {
        return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Tim tidak ditemukan' } });
      }
      const b = req.body || {};
      const clientId = String(b.client_id || '').trim();
      if (!clientId) {
        return res.status(400).json({ ok: false, error: { code: 'VALIDATION', message: 'client_id wajib diisi' } });
      }
      const client = await dbGet('SELECT client_id FROM clients WHERE client_id = ?', [clientId]);
      if (!client) {
        return res.status(400).json({ ok: false, error: { code: 'VALIDATION', message: `Client ${clientId} tidak ditemukan` } });
      }
      const role = ['primary', 'supporting'].includes(String(b.role)) ? String(b.role) : 'primary';

      // Check existing assignment
      const existing = await dbGet(
        'SELECT id, role FROM team_assignments WHERE team_id = ? AND client_id = ?',
        [teamId, clientId]
      );
      if (existing) {
        // Update role if differs
        if (existing.role !== role) {
          await dbRun('UPDATE team_assignments SET role = ? WHERE id = ?', [role, existing.id]);
        }
      } else {
        const id = `ta_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
        await dbRun(
          `INSERT INTO team_assignments (id, team_id, client_id, role, assigned_by) VALUES (?, ?, ?, ?, ?)`,
          [id, teamId, clientId, role, req.admin?.username || 'admin']
        );
      }
      const detail = await fetchTeamDetail(teamId);
      res.status(201).json({ ...detail, timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[teams-routes] POST /:id/clients failed:', err);
      res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: String(err.message || err) } });
    }
  });

  // UNASSIGN CLIENT
  router.delete('/:id/clients/:clientId', async (req, res) => {
    try {
      const teamId = String(req.params.id);
      const clientId = String(req.params.clientId);
      const existing = await dbGet(
        'SELECT id FROM team_assignments WHERE team_id = ? AND client_id = ?',
        [teamId, clientId]
      );
      if (!existing) {
        return res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Assignment tidak ditemukan' } });
      }
      await dbRun('DELETE FROM team_assignments WHERE id = ?', [existing.id]);
      const detail = await fetchTeamDetail(teamId);
      res.json({ ...detail, timestamp: new Date().toISOString() });
    } catch (err) {
      console.error('[teams-routes] DELETE /:id/clients/:clientId failed:', err);
      res.status(500).json({ ok: false, error: { code: 'INTERNAL', message: String(err.message || err) } });
    }
  });

  app.use('/api/admin/teams', router);
  console.log('[teams-routes] Mounted /api/admin/teams');
};

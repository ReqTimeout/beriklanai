/**
 * P0-20 — Keyword Miner Admin Routes
 * Read-only endpoints (intel feeds) + bulk-action mutation endpoint:
 *   GET  /api/admin/keywords/intelligence   — AI-generated keyword opportunities from keyword_intelligence
 *   GET  /api/admin/keywords/seo            — SEO keyword tracking from `keywords` (GSC submitted/indexed)
 *   GET  /api/admin/keywords/zero-cpc       — Zero-CPC keyword discovery from `zero_cpc_keywords`
 *   POST /api/admin/keywords/bulk-action    — Boss workflow: approve / reject / push_to_strategy / mark_seo / apply_zero_cpc / push_to_seo
 *
 * Zero-CPC keywords are high-impression, zero-click keywords discovered from GSC data.
 * Used to identify opportunities for creating free ad groups targeting these terms.
 *
 * All endpoints are admin-only, use the existing express-rate-limit + requireAdminAuth,
 * and follow the established pattern: dbAll(sql, params) with explicit params array.
 */

module.exports = function registerKeywordRoutes(app, db, dbAll, dbGet, dbRun, requireAdminAuth) {
    // ── 1) AI keyword intelligence (discovery + negative + match_type_change) ──
    app.get('/api/admin/keywords/intelligence', requireAdminAuth, async (req, res) => {
        try {
            const clientFilter = String(req.query.client_id || '').trim();
            const categoryFilter = String(req.query.category || '').trim();
            const sourceFilter = String(req.query.source || '').trim();
            const priorityFilter = String(req.query.priority || '').trim();
            const statusFilter = String(req.query.status || '').trim();
            const approvalFilter = String(req.query.approval_status || '').trim();
            const limit = Math.min(parseInt(String(req.query.limit || '100'), 10) || 100, 500);
            const offset = Math.max(parseInt(String(req.query.offset || '0'), 10) || 0, 0);

            const where = [];
            const params = [];
            if (clientFilter) { where.push('ki.client_id = ?'); params.push(clientFilter); }
            if (categoryFilter) { where.push('ki.category = ?'); params.push(categoryFilter); }
            if (sourceFilter) { where.push('ki.source = ?'); params.push(sourceFilter); }
            if (priorityFilter) { where.push('ki.priority = ?'); params.push(priorityFilter); }
            if (statusFilter) { where.push('ki.status = ?'); params.push(statusFilter); }
            if (approvalFilter) { where.push('ki.approval_status = ?'); params.push(approvalFilter); }
            const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';

            // 1) Total count
            const totalRow = await dbGet(`SELECT COUNT(*) AS c FROM keyword_intelligence ki ${whereSql}`, params);
            const total = totalRow?.c || 0;

            // 2) List with client join
            const listParams = params.concat([limit, offset]);
            const intelligence = await dbAll(`
                SELECT ki.id, ki.client_id, ki.campaign_id, ki.keyword_id, ki.keyword_text,
                       ki.match_type, ki.category, ki.source, ki.priority, ki.source_ref,
                       ki.evidence_json, ki.reason, ki.status, ki.approval_status,
                       ki.approved_at, ki.approved_by, ki.applied_at, ki.result_feedback,
                       ki.result_score, ki.created_at, ki.updated_at,
                       cl.nama AS client_name, cl.domain AS client_domain
                FROM keyword_intelligence ki
                LEFT JOIN clients cl ON cl.client_id = ki.client_id
                ${whereSql}
                ORDER BY
                    CASE ki.priority WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END,
                    ki.created_at DESC
                LIMIT ? OFFSET ?
            `, listParams);

            // 3) Aggregations
            const byCategory = {};
            for (const r of intelligence) {
                const c = r.category || 'unknown';
                if (!byCategory[c]) byCategory[c] = { category: c, total: 0, pending: 0, approved: 0, rejected: 0, applied: 0 };
                byCategory[c].total += 1;
                if (r.approval_status === 'pending') byCategory[c].pending += 1;
                if (r.approval_status === 'approved' || r.approval_status === 'auto_approved') byCategory[c].approved += 1;
                if (r.approval_status === 'rejected') byCategory[c].rejected += 1;
                if (r.status === 'applied') byCategory[c].applied += 1;
            }
            const bySource = {};
            for (const r of intelligence) {
                const s = r.source || 'unknown';
                bySource[s] = (bySource[s] || 0) + 1;
            }
            const byPriority = {};
            for (const r of intelligence) {
                const p = r.priority || 'unknown';
                byPriority[p] = (byPriority[p] || 0) + 1;
            }
            const byClient = {};
            for (const r of intelligence) {
                const k = r.client_id || 'unknown';
                if (!byClient[k]) byClient[k] = { client_id: k, client_name: r.client_name, total: 0, pending: 0, approved: 0, applied: 0 };
                byClient[k].total += 1;
                if (r.approval_status === 'pending') byClient[k].pending += 1;
                if (r.approval_status === 'approved' || r.approval_status === 'auto_approved') byClient[k].approved += 1;
                if (r.status === 'applied') byClient[k].applied += 1;
            }

            // 4) Global counters (from full table, not filtered list)
            const pendingApproval = await dbGet(`SELECT COUNT(*) AS c FROM keyword_intelligence WHERE approval_status = 'pending'`);
            const autoApproved = await dbGet(`SELECT COUNT(*) AS c FROM keyword_intelligence WHERE approval_status = 'auto_approved'`);
            const highPriPending = await dbGet(`SELECT COUNT(*) AS c FROM keyword_intelligence WHERE approval_status = 'pending' AND priority IN ('high','critical')`);
            const applied7d = await dbGet(`SELECT COUNT(*) AS c FROM keyword_intelligence WHERE status = 'applied' AND applied_at >= datetime('now','-7 days')`);
            const withFeedback = await dbGet(`SELECT COUNT(*) AS c FROM keyword_intelligence WHERE result_feedback IS NOT NULL AND result_feedback != ''`);
            const avgScore = await dbGet(`SELECT AVG(result_score) AS s FROM keyword_intelligence WHERE result_score IS NOT NULL`);
            const oldestPending = await dbGet(`SELECT MIN(created_at) AS d FROM keyword_intelligence WHERE approval_status = 'pending'`);

            let oldestDays = null;
            if (oldestPending?.d) {
                oldestDays = Math.floor((Date.now() - new Date(oldestPending.d).getTime()) / 86400000);
            }

            const summary = {
                intelligence_total: total,
                intelligence_returned: intelligence.length,
                intelligence_by_category: Object.values(byCategory).sort((a, b) => b.total - a.total),
                intelligence_by_source: Object.entries(bySource).map(([source, t]) => ({ source, total: t })).sort((a, b) => b.total - a.total),
                intelligence_by_priority: Object.entries(byPriority).map(([priority, t]) => ({ priority, total: t })).sort((a, b) => {
                    const order = { critical: 1, high: 2, medium: 3, low: 4 };
                    return (order[a.priority] || 9) - (order[b.priority] || 9);
                }),
                intelligence_by_client: Object.values(byClient).sort((a, b) => b.total - a.total),
                pending_approval: pendingApproval?.c || 0,
                auto_approved: autoApproved?.c || 0,
                high_priority_pending: highPriPending?.c || 0,
                applied_last_7d: applied7d?.c || 0,
                with_feedback: withFeedback?.c || 0,
                avg_result_score: avgScore?.s != null ? Number(avgScore.s.toFixed(2)) : null,
                oldest_pending_days: oldestDays,
            };

            res.json({
                intelligence,
                summary,
                total,
                limit,
                offset,
                timestamp: new Date().toISOString(),
            });
        } catch (err) {
            console.error('[admin] /api/admin/keywords/intelligence failed:', err);
            res.status(500).json({ error: err.message, code: 'INTELLIGENCE_QUERY_FAILED' });
        }
    });

    // ── 2) SEO keyword tracking ──
    app.get('/api/admin/keywords/seo', requireAdminAuth, async (req, res) => {
        try {
            const clientFilter = String(req.query.client_id || '').trim();
            const statusFilter = String(req.query.status || '').trim();
            const limit = Math.min(parseInt(String(req.query.limit || '100'), 10) || 100, 500);
            const offset = Math.max(parseInt(String(req.query.offset || '0'), 10) || 0, 0);

            const where = [];
            const params = [];
            if (clientFilter) { where.push('k.client_id = ?'); params.push(clientFilter); }
            if (statusFilter) { where.push('k.status = ?'); params.push(statusFilter); }
            const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';

            const totalRow = await dbGet(`SELECT COUNT(*) AS c FROM keywords k ${whereSql}`, params);
            const total = totalRow?.c || 0;

            const listParams = params.concat([limit, offset]);
            const seo_keywords = await dbAll(`
                SELECT k.id, k.client_id, k.domain, k.keyword, k.related_keywords, k.status,
                       k.url_publikasi, k.published_at, k.gsc_submitted, k.gsc_verdict,
                       k.gsc_position, k.gsc_clicks_30d, k.gsc_impressions_30d,
                       k.last_gsc_check, k.created_at, k.retry_count, k.backlink_submitted,
                       cl.nama AS client_name
                FROM keywords k
                LEFT JOIN clients cl ON cl.client_id = k.client_id
                ${whereSql}
                ORDER BY k.gsc_clicks_30d DESC, k.created_at DESC
                LIMIT ? OFFSET ?
            `, listParams);

            // Aggregations
            const byStatus = {};
            for (const r of seo_keywords) {
                const s = r.status || 'unknown';
                byStatus[s] = (byStatus[s] || 0) + 1;
            }
            const indexedCount = seo_keywords.filter(r => r.gsc_verdict && r.gsc_verdict.includes('Indexed')).length;
            const notIndexedCount = seo_keywords.filter(r => r.gsc_verdict && r.gsc_verdict.includes('Not Indexed')).length;
            const pendingIndexCount = seo_keywords.filter(r => r.gsc_submitted === 1 && !r.gsc_verdict).length;
            const positionsForAvg = seo_keywords.filter(r => typeof r.gsc_position === 'number' && r.gsc_position > 0);
            const avgPos = positionsForAvg.length > 0
                ? Number((positionsForAvg.reduce((sum, r) => sum + r.gsc_position, 0) / positionsForAvg.length).toFixed(2))
                : null;
            const totalClicks = seo_keywords.reduce((sum, r) => sum + (r.gsc_clicks_30d || 0), 0);
            const totalImpressions = seo_keywords.reduce((sum, r) => sum + (r.gsc_impressions_30d || 0), 0);
            const withBacklink = seo_keywords.filter(r => r.backlink_submitted === 1).length;
            const byClient = {};
            for (const r of seo_keywords) {
                const k = r.client_id || 'unknown';
                if (!byClient[k]) byClient[k] = { client_id: k, client_name: r.client_name, total: 0, indexed: 0 };
                byClient[k].total += 1;
                if (r.gsc_verdict && r.gsc_verdict.includes('Indexed')) byClient[k].indexed += 1;
            }

            const summary = {
                total,
                by_status: Object.entries(byStatus).map(([status, t]) => ({ status, total: t })).sort((a, b) => b.total - a.total),
                indexed: indexedCount,
                not_indexed: notIndexedCount,
                pending_index: pendingIndexCount,
                avg_position: avgPos,
                total_clicks_30d: totalClicks,
                total_impressions_30d: totalImpressions,
                with_backlink: withBacklink,
                by_client: Object.values(byClient).sort((a, b) => b.total - a.total),
            };

            res.json({
                seo_keywords,
                summary,
                total,
                limit,
                offset,
                timestamp: new Date().toISOString(),
            });
        } catch (err) {
            console.error('[admin] /api/admin/keywords/seo failed:', err);
            res.status(500).json({ error: err.message, code: 'SEO_KEYWORDS_QUERY_FAILED' });
        }
    });

    // ── 3) Zero-CPC keyword discovery ──
    app.get('/api/admin/keywords/zero-cpc', requireAdminAuth, async (req, res) => {
        try {
            const clientFilter = String(req.query.client_id || '').trim();
            const statusFilter = String(req.query.status || '').trim();
            const competitionFilter = String(req.query.competition_level || '').trim();
            const limit = Math.min(parseInt(String(req.query.limit || '100'), 10) || 100, 500);
            const offset = Math.max(parseInt(String(req.query.offset || '0'), 10) || 0, 0);

            const where = [];
            const params = [];
            if (clientFilter) { where.push('z.client_id = ?'); params.push(clientFilter); }
            if (statusFilter) { where.push('z.status = ?'); params.push(statusFilter); }
            if (competitionFilter) { where.push('z.competition_level = ?'); params.push(competitionFilter); }
            const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';

            const totalRow = await dbGet(`SELECT COUNT(*) AS c FROM zero_cpc_keywords z ${whereSql}`, params);
            const total = totalRow?.c || 0;

            const listParams = params.concat([limit, offset]);
            const keywords = await dbAll(`
                SELECT z.id, z.client_id, z.keyword, z.search_volume, z.competition_level,
                       z.impressions, z.clicks, z.status, z.applied_to_campaign,
                       z.source, z.discovered_at, z.applied_at, z.created_at,
                       cl.nama AS client_name
                FROM zero_cpc_keywords z
                LEFT JOIN clients cl ON cl.client_id = z.client_id
                ${whereSql}
                ORDER BY z.discovered_at DESC, z.impressions DESC
                LIMIT ? OFFSET ?
            `, listParams);

            // Aggregations
            const byStatus = {};
            for (const r of keywords) {
                const s = r.status || 'unknown';
                byStatus[s] = (byStatus[s] || 0) + 1;
            }
            const byCompetition = {};
            for (const r of keywords) {
                const c = r.competition_level || 'unknown';
                byCompetition[c] = (byCompetition[c] || 0) + 1;
            }
            const byClient = {};
            for (const r of keywords) {
                const k = r.client_id || 'unknown';
                if (!byClient[k]) byClient[k] = { client_id: k, client_name: r.client_name, total: 0, discovered: 0, applied: 0 };
                byClient[k].total += 1;
                if (r.status === 'discovered') byClient[k].discovered += 1;
                if (r.status === 'applied') byClient[k].applied += 1;
            }

            const discoveredLast7d = await dbGet(`SELECT COUNT(*) AS c FROM zero_cpc_keywords z ${whereSql ? whereSql + ' AND' : 'WHERE'} z.discovered_at >= datetime('now','-7 days')`, params);
            const appliedTotal = await dbGet(`SELECT COUNT(*) AS c FROM zero_cpc_keywords z ${whereSql ? whereSql + ' AND' : 'WHERE'} z.status = 'applied'`, params);

            const summary = {
                total,
                by_status: Object.entries(byStatus).map(([status, t]) => ({ status, total: t })).sort((a, b) => b.total - a.total),
                by_competition: Object.entries(byCompetition).map(([competition_level, t]) => ({ competition_level, total: t })).sort((a, b) => b.total - a.total),
                by_client: Object.values(byClient).sort((a, b) => b.total - a.total),
                discovered_last_7d: discoveredLast7d?.c || 0,
                applied_total: appliedTotal?.c || 0,
            };

            res.json({
                keywords,
                summary,
                total,
                limit,
                offset,
                timestamp: new Date().toISOString(),
            });
        } catch (err) {
            console.error('[admin] /api/admin/keywords/zero-cpc failed:', err);
            res.status(500).json({ error: err.message, code: 'ZERO_CPC_QUERY_FAILED' });
        }
    });

    // ── 4) BULK ACTION — Boss workflow for managing keyword pipeline end-to-end ──
    // Workflow:
    //   1) DISCOVER   cron 0 */6 keyword-intelligence + 0 */12 zero-cpc-miner
    //   2) CLASSIFY   in keyword-intelligence.js — NLP scoring + intent
    //   3) APPROVE    Boss at /admin/intel/keywords (this endpoint)
    //   4) APPLY      seo-writer (0 */2) OR winning-engine apply to Ads
    //
    // Request body:
    //   { ids: number[], action: string, source: 'intelligence' | 'zero-cpc' | 'seo' }
    //
    // Actions for source='intelligence':
    //   - 'approve'           — set approval_status='approved'
    //   - 'reject'            — set approval_status='rejected'
    //   - 'push_to_strategy'  — INSERT into strategy_action_queue + mark approved (worker will apply to Ads)
    //   - 'mark_seo'          — INSERT OR IGNORE into keywords (seo_writer will pick it up) + mark approved
    //
    // Actions for source='zero-cpc':
    //   - 'apply_zero_cpc'    — mark status='applied' (delegated to winning-engine)
    //   - 'push_to_seo'       — INSERT OR IGNORE into keywords + mark applied
    //   - 'reject'            — mark status='rejected'
    //
    // Actions for source='seo':
    //   - 'mark_indexed'      — set gsc_verdict='Indexed' manually
    //   - 'mark_indexing'     — set gsc_submitted=1
    //   - 'reject'            — set status='rejected'
    app.post('/api/admin/keywords/bulk-action', requireAdminAuth, async (req, res) => {
        try {
            const { ids, action, source } = req.body || {};
            if (!Array.isArray(ids) || !ids.length) {
                return res.status(400).json({ error: 'ids required (number[])' });
            }
            if (!action) {
                return res.status(400).json({ error: 'action required' });
            }
            const sourceType = String(source || 'intelligence');
            if (!['intelligence', 'zero-cpc', 'seo'].includes(sourceType)) {
                return res.status(400).json({ error: `Unknown source: ${sourceType}` });
            }

            // Normalize ids to numbers, dedupe, drop nulls
            const cleanIds = [...new Set(ids.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0))];
            if (!cleanIds.length) {
                return res.status(400).json({ error: 'No valid ids provided' });
            }
            const placeholders = cleanIds.map(() => '?').join(',');
            let affected = 0;
            const details = { inserted_strategy: 0, inserted_seo: 0, marked_indexed: 0 };

            if (sourceType === 'intelligence') {
                switch (action) {
                    case 'approve': {
                        await dbRun(
                            `UPDATE keyword_intelligence
                             SET approval_status = 'approved', approved_at = datetime('now'),
                                 updated_at = datetime('now')
                             WHERE id IN (${placeholders})`,
                            cleanIds
                        );
                        affected = cleanIds.length;
                        break;
                    }
                    case 'reject': {
                        await dbRun(
                            `UPDATE keyword_intelligence
                             SET approval_status = 'rejected', updated_at = datetime('now')
                             WHERE id IN (${placeholders})`,
                            cleanIds
                        );
                        affected = cleanIds.length;
                        break;
                    }
                    case 'push_to_strategy': {
                        // SELECT first so we can build rich strategy recommendations
                        const items = await dbAll(
                            `SELECT id, client_id, campaign_id, keyword_text, match_type, reason, source, priority
                             FROM keyword_intelligence
                             WHERE id IN (${placeholders})`,
                            cleanIds
                        );
                        for (const item of items) {
                            const reco = `Apply keyword "${item.keyword_text}" (${item.match_type}) — ${item.reason || 'AI suggestion'}`;
                            await dbRun(
                                `INSERT INTO strategy_action_queue
                                    (client_id, action_area, recommendation, delegated_worker,
                                     priority, status, approval_status, queue_type, created_at, updated_at)
                                 VALUES (?, ?, ?, ?, ?, 'proposed', 'pending', 'human', datetime('now'), datetime('now'))`,
                                [
                                    item.client_id,
                                    'keyword-optimization',
                                    reco,
                                    'Ads-Patrol',
                                    item.priority || 'medium',
                                ]
                            );
                            details.inserted_strategy += 1;
                        }
                        // Mark intelligence rows as approved
                        await dbRun(
                            `UPDATE keyword_intelligence
                             SET approval_status = 'approved', approved_at = datetime('now'),
                                 updated_at = datetime('now')
                             WHERE id IN (${placeholders})`,
                            cleanIds
                        );
                        affected = items.length;
                        break;
                    }
                    case 'mark_seo': {
                        const items = await dbAll(
                            `SELECT id, client_id, keyword_text
                             FROM keyword_intelligence
                             WHERE id IN (${placeholders})`,
                            cleanIds
                        );
                        for (const item of items) {
                            await dbRun(
                                `INSERT OR IGNORE INTO keywords (client_id, keyword, status, created_at)
                                 VALUES (?, ?, 'pending', datetime('now'))`,
                                [item.client_id, item.keyword_text]
                            );
                            details.inserted_seo += 1;
                        }
                        await dbRun(
                            `UPDATE keyword_intelligence
                             SET approval_status = 'approved', approved_at = datetime('now'),
                                 updated_at = datetime('now')
                             WHERE id IN (${placeholders})`,
                            cleanIds
                        );
                        affected = items.length;
                        break;
                    }
                    default:
                        return res.status(400).json({ error: `Unknown action for intelligence: ${action}` });
                }
            } else if (sourceType === 'zero-cpc') {
                switch (action) {
                    case 'apply_zero_cpc': {
                        await dbRun(
                            `UPDATE zero_cpc_keywords
                             SET status = 'applied', applied_at = datetime('now')
                             WHERE id IN (${placeholders})`,
                            cleanIds
                        );
                        affected = cleanIds.length;
                        break;
                    }
                    case 'push_to_seo': {
                        const items = await dbAll(
                            `SELECT id, client_id, keyword
                             FROM zero_cpc_keywords
                             WHERE id IN (${placeholders})`,
                            cleanIds
                        );
                        for (const item of items) {
                            await dbRun(
                                `INSERT OR IGNORE INTO keywords (client_id, keyword, status, created_at)
                                 VALUES (?, ?, 'pending', datetime('now'))`,
                                [item.client_id, item.keyword]
                            );
                            details.inserted_seo += 1;
                        }
                        // Mark zero-cpc rows as applied
                        await dbRun(
                            `UPDATE zero_cpc_keywords
                             SET status = 'applied', applied_at = datetime('now')
                             WHERE id IN (${placeholders})`,
                            cleanIds
                        );
                        affected = items.length;
                        break;
                    }
                    case 'reject': {
                        await dbRun(
                            `UPDATE zero_cpc_keywords
                             SET status = 'rejected'
                             WHERE id IN (${placeholders})`,
                            cleanIds
                        );
                        affected = cleanIds.length;
                        break;
                    }
                    default:
                        return res.status(400).json({ error: `Unknown action for zero-cpc: ${action}` });
                }
            } else if (sourceType === 'seo') {
                switch (action) {
                    case 'mark_indexed': {
                        await dbRun(
                            `UPDATE keywords
                             SET gsc_verdict = 'Indexed', last_gsc_check = datetime('now')
                             WHERE id IN (${placeholders})`,
                            cleanIds
                        );
                        affected = cleanIds.length;
                        details.marked_indexed = cleanIds.length;
                        break;
                    }
                    case 'mark_indexing': {
                        await dbRun(
                            `UPDATE keywords
                             SET gsc_submitted = 1, last_gsc_check = datetime('now')
                             WHERE id IN (${placeholders})`,
                            cleanIds
                        );
                        affected = cleanIds.length;
                        break;
                    }
                    case 'reject': {
                        await dbRun(
                            `UPDATE keywords
                             SET status = 'rejected'
                             WHERE id IN (${placeholders})`,
                            cleanIds
                        );
                        affected = cleanIds.length;
                        break;
                    }
                    default:
                        return res.status(400).json({ error: `Unknown action for seo: ${action}` });
                }
            }

            res.json({
                success: true,
                source: sourceType,
                action,
                affected,
                total: cleanIds.length,
                details,
                message: `${affected} item(s) ${action}d successfully`,
                timestamp: new Date().toISOString(),
            });
        } catch (err) {
            console.error('[admin] /api/admin/keywords/bulk-action failed:', err);
            res.status(500).json({ error: err.message, code: 'KEYWORD_BULK_ACTION_FAILED' });
        }
    });
};

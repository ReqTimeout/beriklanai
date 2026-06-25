// api-diagnosis-routes.js — Initial Diagnosis API endpoints
// All routes require admin auth and are mounted under /api/admin/
'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const WORKSPACE = '/root/.openclaw/workspace';

function mountDiagnosisRoutes(app, { requireAdminAuth, dbAll, dbGet }) {

    // ─── Get Diagnosis Status ────────────────────────────────────────────────────
    app.get('/api/admin/diagnosis/:clientId/status', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId || '').trim();
            if (!clientId) return res.status(400).json({ error: 'Missing clientId' });

            const memoryDir = path.join(WORKSPACE, 'memory', 'clients', clientId);
            const jsonPath = path.join(memoryDir, 'initial-diagnosis.json');
            const mdPath = path.join(memoryDir, 'initial-diagnosis.md');

            const hasDiagnosis = fs.existsSync(jsonPath);
            let diagnosis = null;

            if (hasDiagnosis) {
                try {
                    diagnosis = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
                } catch (_) {
                    diagnosis = null;
                }
            }

            res.json({
                clientId,
                hasDiagnosis,
                status: diagnosis?.status || 'not_started',
                completedAt: diagnosis?.completedAt || null,
                scores: diagnosis?.scores || null,
                recommendations: diagnosis?.recommendations?.filter(r => r.recommended).map(r => r.division) || [],
                timestamp: new Date().toISOString()
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── Get Diagnosis Full Report ───────────────────────────────────────────────
    app.get('/api/admin/diagnosis/:clientId/report', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId || '').trim();
            if (!clientId) return res.status(400).json({ error: 'Missing clientId' });

            const memoryDir = path.join(WORKSPACE, 'memory', 'clients', clientId);
            const jsonPath = path.join(memoryDir, 'initial-diagnosis.json');
            const mdPath = path.join(memoryDir, 'initial-diagnosis.md');

            if (!fs.existsSync(jsonPath)) {
                return res.status(404).json({ error: 'Diagnosis not found. Run diagnosis first.' });
            }

            const format = req.query.format || 'json';
            
            if (format === 'markdown') {
                if (fs.existsSync(mdPath)) {
                    const content = fs.readFileSync(mdPath, 'utf8');
                    return res.type('text/markdown').send(content);
                }
                return res.status(404).json({ error: 'Markdown report not found.' });
            }

            const diagnosis = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
            res.json({ ...diagnosis, timestamp: new Date().toISOString() });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── Run Initial Diagnosis (async) ──────────────────────────────────────────
    app.post('/api/admin/diagnosis/:clientId/run', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId || '').trim();
            if (!clientId) return res.status(400).json({ error: 'Missing clientId' });

            // Verify client exists
            const client = await dbGet('SELECT client_id, nama, domain FROM clients WHERE client_id = ?', [clientId]);
            if (!client) {
                return res.status(404).json({ error: 'Client not found' });
            }

            // Spawn diagnosis process (non-blocking)
            const scriptPath = path.join(WORKSPACE, 'scripts', 'skill-initial-diagnosis.js');
            
            const diagnosis = spawn('node', [scriptPath, `--client=${clientId}`], {
                cwd: WORKSPACE,
                detached: true,
                stdio: 'ignore'
            });

            diagnosis.unref();

            res.json({
                success: true,
                message: `Diagnosis started for ${client.nama || clientId}. This runs in background.`,
                clientId,
                clientName: client.nama,
                domain: client.domain,
                status: 'running',
                estimatedTime: '30-60 seconds',
                checkStatusUrl: `/api/admin/diagnosis/${clientId}/status`,
                timestamp: new Date().toISOString()
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── Run Diagnosis (synchronous, with timeout) ───────────────────────────────
    app.post('/api/admin/diagnosis/:clientId/run-sync', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId || '').trim();
            if (!clientId) return res.status(400).json({ error: 'Missing clientId' });

            // Verify client exists
            const client = await dbGet('SELECT client_id, nama, domain FROM clients WHERE client_id = ?', [clientId]);
            if (!client) {
                return res.status(404).json({ error: 'Client not found' });
            }

            // Dynamic import for ES module compatibility
            const scriptPath = path.join(WORKSPACE, 'scripts', 'skill-initial-diagnosis.js');
            
            // Run synchronously with timeout
            const { runInitialDiagnosis } = require(scriptPath);
            const result = await Promise.race([
                runInitialDiagnosis(clientId),
                new Promise((_, reject) => 
                    setTimeout(() => reject(new Error('Diagnosis timeout (60s)')), 60000)
                )
            ]);

            res.json({
                success: true,
                clientId,
                status: result.status,
                scores: result.scores,
                recommendations: result.recommendations?.filter(r => r.recommended).map(r => r.division) || [],
                reportUrl: `/api/admin/diagnosis/${clientId}/report`,
                timestamp: new Date().toISOString()
            });
        } catch (e) {
            res.status(500).json({ 
                error: e.message,
                hint: 'Try running diagnosis asynchronously with POST /api/admin/diagnosis/{clientId}/run'
            });
        }
    });

    // ─── Save KPI Settings ───────────────────────────────────────────────────────
    app.post('/api/admin/diagnosis/:clientId/kpis', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId || '').trim();
            if (!clientId) return res.status(400).json({ error: 'Missing clientId' });

            const kpis = req.body?.kpis;
            if (!kpis) return res.status(400).json({ error: 'Missing kpis in body' });

            // Load existing diagnosis
            const memoryDir = path.join(WORKSPACE, 'memory', 'clients', clientId);
            const jsonPath = path.join(memoryDir, 'initial-diagnosis.json');

            let diagnosis = {};
            if (fs.existsSync(jsonPath)) {
                diagnosis = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
            }

            // Update KPIs
            diagnosis.kpis = { ...diagnosis.kpis, ...kpis };
            diagnosis.kpisUpdatedAt = new Date().toISOString();

            // Save
            fs.writeFileSync(jsonPath, JSON.stringify(diagnosis, null, 2));

            res.json({
                success: true,
                clientId,
                kpis: diagnosis.kpis,
                timestamp: new Date().toISOString()
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── Get KPI Settings ───────────────────────────────────────────────────────
    app.get('/api/admin/diagnosis/:clientId/kpis', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId || '').trim();
            if (!clientId) return res.status(400).json({ error: 'Missing clientId' });

            const jsonPath = path.join(WORKSPACE, 'memory', 'clients', clientId, 'initial-diagnosis.json');

            if (!fs.existsSync(jsonPath)) {
                return res.status(404).json({ error: 'Diagnosis not found' });
            }

            const diagnosis = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
            res.json({
                clientId,
                kpis: diagnosis.kpis || null,
                kpisUpdatedAt: diagnosis.kpisUpdatedAt || null,
                timestamp: new Date().toISOString()
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── List All Clients with Diagnosis Status ──────────────────────────────────
    app.get('/api/admin/diagnosis', requireAdminAuth, async (req, res) => {
        try {
            const clients = await dbAll(`
                SELECT c.client_id, c.nama, c.domain, c.status, c.created_at,
                       d.status as diagnosis_status,
                       d.completed_at as diagnosis_completed_at,
                       d.scores as diagnosis_scores
                FROM clients c
                LEFT JOIN (
                    SELECT client_id, 
                           'completed' as status,
                           json_extract(value, '$.completedAt') as completed_at,
                           value as scores
                    FROM client_metadata
                    WHERE key = 'initial_diagnosis'
                ) d ON c.client_id = d.client_id
                ORDER BY c.created_at DESC
            `);

            const memoryDir = path.join(WORKSPACE, 'memory', 'clients');
            
            const clientsWithDiagnosis = await Promise.all(clients.map(async (client) => {
                const jsonPath = path.join(memoryDir, client.client_id, 'initial-diagnosis.json');
                const hasDiagnosis = fs.existsSync(jsonPath);
                
                let diagnosisInfo = {
                    hasDiagnosis,
                    status: 'not_started',
                    completedAt: null,
                    scores: null,
                    recommendations: []
                };

                if (hasDiagnosis) {
                    try {
                        const diag = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
                        diagnosisInfo = {
                            hasDiagnosis: true,
                            status: diag.status || 'unknown',
                            completedAt: diag.completedAt || null,
                            scores: diag.scores || null,
                            recommendations: diag.recommendations?.filter(r => r.recommended).map(r => r.division) || []
                        };
                    } catch (_) {}
                }

                return {
                    ...client,
                    ...diagnosisInfo
                };
            }));

            res.json({
                clients: clientsWithDiagnosis,
                total: clientsWithDiagnosis.length,
                diagnosedCount: clientsWithDiagnosis.filter(c => c.hasDiagnosis).length,
                timestamp: new Date().toISOString()
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ─── Delete Diagnosis ────────────────────────────────────────────────────────
    app.delete('/api/admin/diagnosis/:clientId', requireAdminAuth, async (req, res) => {
        try {
            const clientId = String(req.params.clientId || '').trim();
            if (!clientId) return res.status(400).json({ error: 'Missing clientId' });

            const memoryDir = path.join(WORKSPACE, 'memory', 'clients', clientId);
            const jsonPath = path.join(memoryDir, 'initial-diagnosis.json');
            const mdPath = path.join(memoryDir, 'initial-diagnosis.md');

            let deleted = false;
            if (fs.existsSync(jsonPath)) {
                fs.unlinkSync(jsonPath);
                deleted = true;
            }
            if (fs.existsSync(mdPath)) {
                fs.unlinkSync(mdPath);
            }

            res.json({
                success: true,
                clientId,
                deleted,
                timestamp: new Date().toISOString()
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    console.log('[Diagnosis-Routes] 8 diagnosis endpoints mounted.');
}

module.exports = { mountDiagnosisRoutes };

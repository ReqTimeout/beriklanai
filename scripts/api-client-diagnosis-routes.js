// api-client-diagnosis-routes.js — Client-facing Diagnosis API
// Reads from memory files (new diagnosis system) and transforms for client portal
'use strict';

const fs = require('fs');
const path = require('path');

const WORKSPACE = '/root/.openclaw/workspace';

function mountClientDiagnosisRoutes(app, { requireClientAuth, dbGet }) {

    // Helper: Transform memory file format to client portal format
    function transformDiagnosisForClient(diagnosis, clientInfo) {
        if (!diagnosis) return null;

        // Parse division recommendations into baselines and strategy plans
        const recommendations = diagnosis.recommendations || [];
        const scores = diagnosis.scores || {};

        const divisionBaselines = {};
        const strategyPlans = {};
        const kpiTargets = {};
        const priorityFocus = [];

        const divisionMap = {
            'google_ads': 'googleAds',
            'google-ads': 'googleAds',
            'seo': 'seo',
            'meta_ads': 'metaAds',
            'meta-ads': 'metaAds',
            'analytics': 'analytics',
            'outbound': 'outbound'
        };

        const reverseDivisionMap = {
            'googleAds': 'google_ads',
            'seo': 'seo',
            'metaAds': 'meta_ads',
            'analytics': 'analytics',
            'outbound': 'outbound'
        };

        // Build division baselines from recommendations
        recommendations.forEach((rec, idx) => {
            const divKey = rec.division || '';
            const normalizedKey = divisionMap[divKey] || divKey;

            // Health score based on recommendation status
            let healthScore = 0;
            let status = 'not_started';
            if (rec.recommended) {
                healthScore = rec.priority === 'HIGH' ? 80 : rec.priority === 'MEDIUM' ? 60 : 40;
                status = 'pending';
            }

            divisionBaselines[normalizedKey] = {
                status,
                health_score: healthScore
            };

            // Build strategy plans from quick wins
            const quickWins = rec.quickWins || [];
            const phase1Actions = quickWins.slice(0, 4);
            const phase2Actions = quickWins.slice(4, 8);
            const phase3Actions = quickWins.slice(8);

            strategyPlans[normalizedKey] = {
                phase1: {
                    period: 'Bulan 1',
                    actions: phase1Actions,
                    target: `Budget: ${rec.budget ? formatRupiah(rec.budget) : 'TBD'}`
                },
                phase2: {
                    period: 'Bulan 2-3',
                    actions: phase2Actions,
                    target: `Target CPA: ${rec.targetCpa ? formatRupiah(rec.targetCpa) : 'TBD'}`
                },
                phase3: {
                    period: 'Bulan 4-6',
                    actions: phase3Actions,
                    target: `Scale & Optimize`
                }
            };

            // Build KPI targets
            if (rec.division === 'google_ads' || rec.division === 'google-ads') {
                kpiTargets.google_ads = {
                    monthly_spend: rec.budget || 0,
                    cpa: rec.targetCpa || 0,
                    roas: 0
                };
            } else if (rec.division === 'seo') {
                kpiTargets.seo = {
                    traffic: 0,
                    keywords_top20: rec.targetRankings || 0,
                    domain_authority: 0
                };
            } else if (rec.division === 'meta_ads' || rec.division === 'meta-ads') {
                kpiTargets.meta_ads = {
                    monthly_spend: rec.budget || 0,
                    cpm: 0,
                    roas: 0
                };
            } else if (rec.division === 'analytics') {
                kpiTargets.analytics = {
                    ga4_events: 0
                };
            } else if (rec.division === 'outbound') {
                kpiTargets.outbound = {
                    prospects: 0,
                    response_rate: 0,
                    leads: 0
                };
            }

            // Build priority focus
            if (rec.recommended) {
                priorityFocus.push({
                    priority: priorityFocus.length + 1,
                    area: normalizedKey,
                    recommendation: rec.reason || rec.quickWins?.[0] || 'Optimize this division'
                });
            }
        });

        // Add missing divisions with default values
        ['seo', 'google_ads', 'meta_ads', 'analytics', 'outbound', 'briefing', 'strategy'].forEach(div => {
            const key = div === 'google_ads' ? 'googleAds' : div === 'meta_ads' ? 'metaAds' : div;
            if (!divisionBaselines[key]) {
                divisionBaselines[key] = { status: 'not_started', health_score: 0 };
            }
            if (!strategyPlans[key]) {
                strategyPlans[key] = {
                    phase1: { period: 'Bulan 1', actions: [], target: '' },
                    phase2: { period: 'Bulan 2-3', actions: [], target: '' },
                    phase3: { period: 'Bulan 4-6', actions: [], target: '' }
                };
            }
        });

        // Build website services from business data
        const business = diagnosis.business || {};
        const products = business.products || [];
        const websiteServices = business.services || products;

        // Build competitors from diagnosis data
        const rawCompetitors = diagnosis.competitors?.competitors || [];
        console.log('[DEBUG] competitors:', JSON.stringify(rawCompetitors).substring(0, 200));
        const competitors = rawCompetitors;

        // Executive summary
        const execSummary = `Diagnosis menunjukkan skor keseluruhan ${scores.overall || 0}/100. ` +
            `Rekomendasi divisi: ${recommendations.filter(r => r.recommended).map(r => r.division).join(', ') || 'Belum ada'}. ` +
            `Estimasi budget: ${formatRupiah(recommendations.reduce((sum, r) => sum + (r.budget || 0), 0))}/bulan.`;

        return {
            client_id: diagnosis.clientId || clientInfo?.id || '',
            diagnosis_version: 'v2',
            diagnosis_status: diagnosis.status || 'not_started',
            created_at: diagnosis.diagnosisDate || null,
            updated_at: diagnosis.completedAt || null,
            website_url: diagnosis.website?.url || business.domain || null,
            website_business_name: business.name || null,
            website_tagline: business.uniqueSellingPoint || null,
            website_services: websiteServices,
            website_meta_title: diagnosis.website?.title || null,
            website_meta_description: diagnosis.website?.description || null,
            website_speed_score: diagnosis.website?.wordCount ? Math.max(0, 100 - Math.floor(diagnosis.website.wordCount / 100)) : null,
            competitors,
            market_position: {},
            division_baselines: divisionBaselines,
            strategy_plans: strategyPlans,
            kpi_targets: kpiTargets,
            executive_summary: execSummary,
            priority_focus: priorityFocus,
            // Extra data from memory file
            _raw_scores: scores,
            _raw_recommendations: recommendations,
            _raw_kpis: diagnosis.kpis,
            _raw_competitors: diagnosis.competitors?.competitors || []
        };
    }

    function formatRupiah(num) {
        if (!num) return 'Rp 0';
        return new Intl.NumberFormat('id-ID', {
            style: 'currency',
            currency: 'IDR',
            minimumFractionDigits: 0
        }).format(num);
    }

    // GET /api/client/diagnosis — Get own diagnosis for client portal
    app.get('/api/client/diagnosis', requireClientAuth, async (req, res) => {
        try {
            const clientId = String(req.clientAuth?.clientId || '').trim();
            if (!clientId) {
                return res.status(401).json({ success: false, error: 'Client authentication required' });
            }

            // Try to read from memory files first (new system)
            const memoryDir = path.join(WORKSPACE, 'memory', 'clients', clientId);
            const jsonPath = path.join(memoryDir, 'initial-diagnosis.json');

            let diagnosis = null;

            if (fs.existsSync(jsonPath)) {
                try {
                    const rawDiagnosis = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
                    diagnosis = transformDiagnosisForClient(rawDiagnosis, req.clientAuth);
                } catch (parseErr) {
                    console.error('Error parsing diagnosis JSON:', parseErr.message);
                }
            }

            // If no memory file, try the old table-based system
            if (!diagnosis) {
                const tableDiagnosis = await dbGet(`
                    SELECT * FROM client_business_context WHERE client_id = ?
                `, [clientId]);

                if (tableDiagnosis) {
                    diagnosis = {
                        ...tableDiagnosis,
                        website_services: parseJsonSafe(tableDiagnosis.website_services, []),
                        website_tech_signals: parseJsonSafe(tableDiagnosis.website_tech_signals, {}),
                        competitors: [],
                        market_position: {},
                        division_baselines: parseJsonSafe(tableDiagnosis.division_baselines, {}),
                        strategy_plans: parseJsonSafe(tableDiagnosis.strategy_plans, {}),
                        kpi_targets: parseJsonSafe(tableDiagnosis.kpi_targets, {}),
                        priority_focus: parseJsonSafe(tableDiagnosis.priority_focus, [])
                    };
                }
            }

            if (!diagnosis) {
                return res.status(404).json({
                    success: false,
                    error: 'Diagnosis not found. Please contact support.'
                });
            }

            res.json({ success: true, data: diagnosis });

        } catch (error) {
            console.error('Error getting client diagnosis:', error.message);
            res.status(500).json({ success: false, error: `Failed to get diagnosis: ${error.message}` });
        }
    });

    // GET /api/client/diagnosis/status — Quick status check
    app.get('/api/client/diagnosis/status', requireClientAuth, async (req, res) => {
        try {
            const clientId = String(req.clientAuth?.clientId || '').trim();
            if (!clientId) {
                return res.status(401).json({ success: false, error: 'Client authentication required' });
            }

            const memoryDir = path.join(WORKSPACE, 'memory', 'clients', clientId);
            const jsonPath = path.join(memoryDir, 'initial-diagnosis.json');

            if (fs.existsSync(jsonPath)) {
                try {
                    const diagnosis = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
                    return res.json({
                        success: true,
                        hasDiagnosis: true,
                        status: diagnosis.status || 'unknown',
                        completedAt: diagnosis.completedAt || null,
                        scores: diagnosis.scores || null
                    });
                } catch (_) {}
            }

            res.json({
                success: true,
                hasDiagnosis: false,
                status: 'not_started',
                completedAt: null,
                scores: null
            });

        } catch (error) {
            res.status(500).json({ success: false, error: error.message });
        }
    });

    // GET /api/client/diagnosis/report — Get markdown report
    app.get('/api/client/diagnosis/report', requireClientAuth, async (req, res) => {
        try {
            const clientId = String(req.clientAuth?.clientId || '').trim();
            if (!clientId) {
                return res.status(401).json({ success: false, error: 'Client authentication required' });
            }

            const memoryDir = path.join(WORKSPACE, 'memory', 'clients', clientId);
            const mdPath = path.join(memoryDir, 'initial-diagnosis.md');

            if (fs.existsSync(mdPath)) {
                const content = fs.readFileSync(mdPath, 'utf8');
                return res.type('text/markdown').json({
                    success: true,
                    report: content
                });
            }

            res.status(404).json({
                success: false,
                error: 'Report not found'
            });

        } catch (error) {
            res.status(500).json({ success: false, error: error.message });
        }
    });

    function parseJsonSafe(raw, fallback) {
        try {
            return JSON.parse(raw || '');
        } catch {
            return fallback;
        }
    }

    console.log('[Client-Diagnosis-Routes] 3 client diagnosis endpoints mounted.');
}

module.exports = { mountClientDiagnosisRoutes };
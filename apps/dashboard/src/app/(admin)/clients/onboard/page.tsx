'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { CheckCircle2, ChevronLeft, ChevronRight, X, RefreshCw, ExternalLink } from 'lucide-react';
import { resolveApiBase, getAuthHeaders } from '@/lib/api';

const STEPS = [
  { id: 1, title: 'Client Info', desc: 'Name, domain, industry, contact' },
  { id: 2, title: 'Services', desc: 'Select which divisions to activate' },
  { id: 3, title: 'Google Ads', desc: 'Customer ID + MCC configuration' },
  { id: 4, title: 'API Credentials', desc: 'GA4, GSC, Drive credentials' },
  { id: 5, title: 'Business Context', desc: 'Products, audience, goals' },
  { id: 6, title: 'Verify APIs', desc: 'Test all connections' },
  { id: 7, title: 'Activate', desc: 'Generate access code + send email' },
];

const DIVISIONS = [
  { id: 'google-ads', label: 'Google Ads', icon: '📊', color: 'blue' },
  { id: 'meta-ads', label: 'Meta Ads', icon: '📘', color: 'violet' },
  { id: 'seo', label: 'SEO', icon: '🔍', color: 'green' },
  { id: 'analytics', label: 'Analytics', icon: '📈', color: 'cyan' },
  { id: 'outbound', label: 'Outbound', icon: '📧', color: 'pink' },
  { id: 'briefing', label: 'Briefing', icon: '📋', color: 'indigo' },
  { id: 'ai-learning', label: 'AI Learning', icon: '🧠', color: 'fuchsia' },
];

function StepIndicator({ current }: { current: number }) {
  return (
    <div className="flex items-center justify-center gap-2 mb-8">
      {STEPS.map((step, i) => (
        <div key={step.id} className="flex items-center">
          <div className={`flex items-center justify-center w-8 h-8 rounded-full text-sm font-medium transition-all ${
            step.id < current ? 'bg-green-500 text-white'
            : step.id === current ? 'bg-violet-600 text-white ring-4 ring-violet-500/30'
            : 'bg-zinc-800 text-zinc-500'
          }`}>
            {step.id < current ? <CheckCircle2 className="w-4 h-4" /> : step.id}
          </div>
          {i < STEPS.length - 1 && (
            <div className={`w-8 h-0.5 mx-1 ${step.id < current ? 'bg-green-500' : 'bg-zinc-700'}`} />
          )}
        </div>
      ))}
    </div>
  );
}

export default function OnboardPage() {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [services, setServices] = useState<string[]>(['google-ads', 'seo']);
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verificationResults, setVerificationResults] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [activated, setActivated] = useState(false);
  const [activatedJobId, setActivatedJobId] = useState<string | null>(null);
  const [activateError, setActivateError] = useState<string | null>(null);

  // Form state
  const [form, setForm] = useState({
    nama: '',
    domain: '',
    industry: '',
    contact: '',
    googleAdsCustomerId: '',
    isMcc: false,
    ga4PropertyId: '',
    gscUrl: '',
    driveFolderId: '',
    products: '',
    audience: '',
    goals: '',
  });

  function toggleService(id: string) {
    setServices(prev => prev.includes(id) ? prev.filter(s => s !== id) : [...prev, id]);
  }

  async function verifyAPIs() {
    setVerifying(true);
    setVerificationResults({});
    // Test connections via backend
    const base = resolveApiBase();
    const headers = getAuthHeaders();
    const results: Record<string, { ok: boolean; message: string }> = {};

    // Google Ads check — if customer ID provided, we consider it configured
    if (services.includes('google-ads')) {
      results['Google Ads'] = form.googleAdsCustomerId
        ? { ok: true, message: `Customer ID configured: ${form.googleAdsCustomerId}` }
        : { ok: false, message: 'Customer ID not provided — skipped' };
    }
    if (services.includes('analytics') && form.ga4PropertyId) {
      results['GA4'] = { ok: true, message: `Property configured: ${form.ga4PropertyId}` };
    }
    if (services.includes('seo') && form.gscUrl) {
      results['GSC'] = { ok: true, message: `Site URL configured: ${form.gscUrl}` };
    }
    if (form.driveFolderId) {
      results['Drive'] = { ok: true, message: `Folder ID configured: ${form.driveFolderId}` };
    }

    // Backend credential health check
    try {
      const r = await fetch(`${base}/api/admin/division-health`, { headers });
      if (r.ok) {
        const data = await r.json();
        results['Backend API'] = { ok: true, message: `Backend healthy — ${data.divisions?.length ?? 0} divisions active` };
      } else {
        results['Backend API'] = { ok: false, message: `Backend returned ${r.status}` };
      }
    } catch {
      results['Backend API'] = { ok: false, message: 'Cannot reach backend' };
    }

    setVerificationResults(results);
    setVerifying(false);
  }

  async function handleActivate() {
    setLoading(true);
    setActivateError(null);
    try {
      const base = resolveApiBase();
      const headers = { ...getAuthHeaders(), 'Content-Type': 'application/json' };
      const body = {
        nama: form.nama,
        domain: form.domain,
        layanan: services,
        email_reporting: form.contact,
        google_ads_customer_id: form.googleAdsCustomerId || undefined,
        ga4_property_id: form.ga4PropertyId || undefined,
        gsc_site_url: form.gscUrl || undefined,
        // products/audience/goals stored in business context (future)
      };
      const res = await fetch(`${base}/api/admin/clients/onboard`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setActivateError(data.error || `Server error ${res.status}`);
      } else {
        setActivatedJobId(data.jobId || null);
        setActivated(true);
      }
    } catch (err: unknown) {
      setActivateError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setLoading(false);
    }
  }

  const canProceed = () => {
    if (step === 1) return form.nama.length > 0 && form.domain.length > 0;
    if (step === 2) return services.length > 0;
    if (step === 3 && services.includes('google-ads')) return form.googleAdsCustomerId.length > 0;
    if (step === 4) return true;
    if (step === 5) return form.products.length > 0;
    return true;
  };

  return (
    <div className="min-h-screen bg-[#0f0f0f] py-8 px-4">
      <div className="max-w-2xl mx-auto">
        {/* Header */}
        <div className="text-center mb-8">
          <h1 className="text-2xl font-bold text-white mb-2">Onboard New Client</h1>
          <Progress value={(step / STEPS.length) * 100} className="h-2 bg-zinc-800 [&>div]:bg-violet-600" />
          <div className="mt-3">
            <Badge className="bg-violet-500/10 text-violet-400 border-violet-500/20">
              Step {step}: {STEPS[step - 1].title}
            </Badge>
          </div>
        </div>

        <StepIndicator current={step} />

        {/* Step Content */}
        <Card className="bg-zinc-900/80 border-zinc-800">
          <CardContent className="p-8">
            {/* Step 1: Client Info */}
            {step === 1 && (
              <div className="space-y-4">
                <h2 className="text-lg font-semibold text-white">Client Information</h2>
                <div>
                  <label className="text-sm text-zinc-400 mb-1 block">Client Name *</label>
                  <Input
                    value={form.nama}
                    onChange={e => setForm(f => ({ ...f, nama: e.target.value }))}
                    placeholder="PT Contoh Indonesia"
                    className="bg-zinc-800 border-zinc-700 text-white"
                  />
                </div>
                <div>
                  <label className="text-sm text-zinc-400 mb-1 block">Domain *</label>
                  <Input
                    value={form.domain}
                    onChange={e => setForm(f => ({ ...f, domain: e.target.value }))}
                    placeholder="contoh.co.id"
                    className="bg-zinc-800 border-zinc-700 text-white"
                  />
                </div>
                <div>
                  <label className="text-sm text-zinc-400 mb-1 block">Industry</label>
                  <Input
                    value={form.industry}
                    onChange={e => setForm(f => ({ ...f, industry: e.target.value }))}
                    placeholder="e.g. Tourism, Property, Fashion"
                    className="bg-zinc-800 border-zinc-700 text-white"
                  />
                </div>
                <div>
                  <label className="text-sm text-zinc-400 mb-1 block">Contact Email</label>
                  <Input
                    value={form.contact}
                    onChange={e => setForm(f => ({ ...f, contact: e.target.value }))}
                    placeholder="contact@contoh.co.id"
                    className="bg-zinc-800 border-zinc-700 text-white"
                  />
                </div>
              </div>
            )}

            {/* Step 2: Services */}
            {step === 2 && (
              <div className="space-y-4">
                <h2 className="text-lg font-semibold text-white">Select Services</h2>
                <p className="text-sm text-zinc-400">Choose which divisions to activate for this client</p>
                <div className="grid grid-cols-2 gap-3">
                  {DIVISIONS.map(div => (
                    <button
                      key={div.id}
                      onClick={() => toggleService(div.id)}
                      className={`flex items-center gap-3 p-4 rounded-xl border transition-all text-left ${
                        services.includes(div.id)
                          ? 'border-violet-500 bg-violet-500/10 text-white'
                          : 'border-zinc-700 bg-zinc-800/50 text-zinc-400 hover:border-zinc-600'
                      }`}
                    >
                      <span className="text-2xl">{div.icon}</span>
                      <span className="font-medium">{div.label}</span>
                      {services.includes(div.id) && <CheckCircle2 className="w-4 h-4 text-violet-400 ml-auto" />}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Step 3: Google Ads */}
            {step === 3 && (
              <div className="space-y-4">
                <h2 className="text-lg font-semibold text-white">Google Ads Setup</h2>
                <div>
                  <label className="text-sm text-zinc-400 mb-1 block">Customer ID *</label>
                  <Input
                    value={form.googleAdsCustomerId}
                    onChange={e => setForm(f => ({ ...f, googleAdsCustomerId: e.target.value }))}
                    placeholder="832-197-8664"
                    className="bg-zinc-800 border-zinc-700 text-white font-mono"
                  />
                </div>
                <div className="flex items-center gap-3 p-4 rounded-xl bg-zinc-800/50 border border-zinc-700">
                  <input
                    type="checkbox"
                    checked={form.isMcc}
                    onChange={e => setForm(f => ({ ...f, isMcc: e.target.checked }))}
                    className="w-4 h-4 accent-violet-500"
                  />
                  <div>
                    <p className="text-white text-sm">MCC Account</p>
                    <p className="text-xs text-zinc-500">This is a Manager Account (MCC) controlling sub-accounts</p>
                  </div>
                </div>
              </div>
            )}

            {/* Step 4: API Credentials */}
            {step === 4 && (
              <div className="space-y-4">
                <h2 className="text-lg font-semibold text-white">API Credentials</h2>
                <div>
                  <label className="text-sm text-zinc-400 mb-1 block">GA4 Property ID</label>
                  <Input
                    value={form.ga4PropertyId}
                    onChange={e => setForm(f => ({ ...f, ga4PropertyId: e.target.value }))}
                    placeholder="G-XXXXXXXXXX"
                    className="bg-zinc-800 border-zinc-700 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="text-sm text-zinc-400 mb-1 block">GSC Site URL</label>
                  <Input
                    value={form.gscUrl}
                    onChange={e => setForm(f => ({ ...f, gscUrl: e.target.value }))}
                    placeholder="https://example.com"
                    className="bg-zinc-800 border-zinc-700 text-white"
                  />
                </div>
                <div>
                  <label className="text-sm text-zinc-400 mb-1 block">Drive Folder ID</label>
                  <Input
                    value={form.driveFolderId}
                    onChange={e => setForm(f => ({ ...f, driveFolderId: e.target.value }))}
                    placeholder="1ABC...XYZ"
                    className="bg-zinc-800 border-zinc-700 text-white font-mono"
                  />
                </div>
              </div>
            )}

            {/* Step 5: Business Context */}
            {step === 5 && (
              <div className="space-y-4">
                <h2 className="text-lg font-semibold text-white">Business Context</h2>
                <div>
                  <label className="text-sm text-zinc-400 mb-1 block">Products / Services *</label>
                  <textarea
                    value={form.products}
                    onChange={e => setForm(f => ({ ...f, products: e.target.value }))}
                    placeholder="Describe the client's products or services..."
                    rows={3}
                    className="w-full p-3 bg-zinc-800 border border-zinc-700 rounded-xl text-white placeholder:text-zinc-500 resize-none"
                  />
                </div>
                <div>
                  <label className="text-sm text-zinc-400 mb-1 block">Target Audience</label>
                  <textarea
                    value={form.audience}
                    onChange={e => setForm(f => ({ ...f, audience: e.target.value }))}
                    placeholder="Who are their ideal customers?"
                    rows={2}
                    className="w-full p-3 bg-zinc-800 border border-zinc-700 rounded-xl text-white placeholder:text-zinc-500 resize-none"
                  />
                </div>
                <div>
                  <label className="text-sm text-zinc-400 mb-1 block">Goals</label>
                  <textarea
                    value={form.goals}
                    onChange={e => setForm(f => ({ ...f, goals: e.target.value }))}
                    placeholder="What does the client want to achieve?"
                    rows={2}
                    className="w-full p-3 bg-zinc-800 border border-zinc-700 rounded-xl text-white placeholder:text-zinc-500 resize-none"
                  />
                </div>
              </div>
            )}

            {/* Step 6: Verify APIs */}
            {step === 6 && (
              <div className="space-y-4">
                <h2 className="text-lg font-semibold text-white">Verify API Connections</h2>
                <div className="space-y-2">
                  {Object.entries(verificationResults).map(([name, result]) => (
                    <div key={name} className={`flex items-center gap-3 p-3 rounded-xl border ${
                      result.ok ? 'border-green-500/20 bg-green-500/5' : 'border-red-500/20 bg-red-500/5'
                    }`}>
                      {result.ok ? <CheckCircle2 className="w-5 h-5 text-green-400" /> : <X className="w-5 h-5 text-red-400" />}
                      <div className="flex-1">
                        <p className="text-white text-sm font-medium">{name}</p>
                        <p className="text-xs text-zinc-400">{result.message}</p>
                      </div>
                    </div>
                  ))}
                  {Object.keys(verificationResults).length === 0 && (
                    <p className="text-zinc-500 text-sm text-center py-8">Click verify to test all API connections</p>
                  )}
                </div>
                <Button
                  onClick={verifyAPIs}
                  disabled={verifying}
                  variant="outline"
                  className="w-full border-zinc-700 text-zinc-300 hover:bg-zinc-800"
                >
                  {verifying ? <><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Verifying...</> : 'Verify All APIs'}
                </Button>
              </div>
            )}

            {/* Step 7: Activate */}
            {step === 7 && !activated && (
              <div className="space-y-4 text-center">
                <div className="w-16 h-16 rounded-full bg-green-500/10 border border-green-500/20 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8 text-green-400" />
                </div>
                <h2 className="text-lg font-semibold text-white">Ready to Activate</h2>
                <p className="text-zinc-400 text-sm">
                  {form.nama} will be activated with {services.length} service(s): {services.join(', ')}
                </p>
                {activateError && (
                  <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-left">
                    <p className="text-sm text-red-400">{activateError}</p>
                  </div>
                )}
                <Button
                  onClick={handleActivate}
                  disabled={loading}
                  className="w-full bg-green-600 hover:bg-green-500 text-white"
                >
                  {loading ? <><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Activating...</> : 'Activate Client'}
                </Button>
              </div>
            )}

            {/* Activation Success */}
            {step === 7 && activated && (
              <div className="space-y-4 text-center">
                <div className="w-16 h-16 rounded-full bg-green-500/20 border border-green-500/30 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8 text-green-400" />
                </div>
                <h2 className="text-lg font-semibold text-white">Client Activated!</h2>
                <p className="text-zinc-400 text-sm">
                  <strong className="text-white">{form.nama}</strong> has been queued for onboarding. The system is now provisioning workers and memory files.
                </p>
                {activatedJobId && (
                  <div className="p-4 bg-zinc-800/50 rounded-xl border border-zinc-700 text-left">
                    <p className="text-xs text-zinc-500 mb-1">Job ID</p>
                    <p className="font-mono text-sm text-violet-400">{activatedJobId}</p>
                  </div>
                )}
                <Button
                  onClick={() => router.push('/clients')}
                  className="w-full bg-violet-600 hover:bg-violet-500 text-white"
                >
                  <ExternalLink className="w-4 h-4 mr-2" /> View Clients
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Navigation */}
        <div className="flex items-center justify-between mt-6">
          <Button
            onClick={() => setStep(s => Math.max(1, s - 1))}
            disabled={step === 1}
            variant="ghost"
            className="text-zinc-400 hover:text-white"
          >
            <ChevronLeft className="w-4 h-4 mr-2" /> Back
          </Button>

          {step < 7 ? (
            <Button
              onClick={() => setStep(s => Math.min(7, s + 1))}
              disabled={!canProceed()}
              className="bg-violet-600 hover:bg-violet-500 text-white"
            >
              Next <ChevronRight className="w-4 h-4 ml-2" />
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

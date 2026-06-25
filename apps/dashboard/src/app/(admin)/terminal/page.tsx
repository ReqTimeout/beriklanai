'use client';
import { useState, useRef, useEffect } from 'react';
import { useTerminalHistory, useExecuteTerminal, useClearTerminal } from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RefreshCw, Terminal as TerminalIcon, Send, Trash2, Zap } from 'lucide-react';
import { Breadcrumb } from '@/components/admin/breadcrumb';
import { useAutoRefresh } from '@/lib/use-auto-refresh';

export default function TerminalPage() {
  const { data, isLoading, refetch } = useTerminalHistory();
  const execMutation = useExecuteTerminal();
  const clearMutation = useClearTerminal();
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [localMessages, setLocalMessages] = useState<any[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const { forceRefresh, isRefreshing } = useAutoRefresh({
    interval: 30000,
    onRefresh: refetch,
    immediate: false,
  });

  const history = data?.history || [];

  async function handleSend() {
    if (!input.trim() || sending) return;
    setSending(true);
    const cmd = input.trim();
    setInput('');
    try {
      await execMutation.mutateAsync(cmd);
      refetch();
    } catch (e: any) {
      setLocalMessages(prev => [...prev, { role: 'error', content: e.message || 'Command failed' }]);
    } finally {
      setSending(false);
    }
  }

  if (isLoading) return (
    <div className="space-y-6 animate-fade-in">
      <Breadcrumb />
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-2 border-green-500 border-t-transparent rounded-full animate-spin"></div>
      </div>
    </div>
  );

  const allMessages = [...history, ...localMessages];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-white flex items-center gap-3">
            <div className="p-2 rounded-xl bg-gradient-to-br from-green-500/20 to-emerald-500/20">
              <TerminalIcon className="w-6 h-6 text-green-400" />
            </div>
            Terminal
          </h1>
          <p className="text-sm text-zinc-500 ml-1">AI command terminal + execution history</p>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={() => refetch()} variant="outline" size="sm" className="border-zinc-700/50 text-zinc-300 hover:bg-zinc-800/80 transition-all">
            <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
          </Button>
          <Button onClick={() => clearMutation.mutate()} variant="outline" size="sm" className="border-red-500/30 text-red-400 hover:bg-red-500/10">
            <Trash2 className="w-4 h-4 mr-2" /> Clear
          </Button>
        </div>
      </div>

      {/* Terminal Output */}
      <Card className="bg-zinc-950/80 border-zinc-800 rounded-xl overflow-hidden">
        <CardContent className="p-0">
          <div className="h-96 overflow-y-auto p-4 space-y-3 font-mono text-sm">
            {allMessages.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-zinc-600">
                <TerminalIcon className="w-10 h-10 mb-3" />
                <p>No terminal history yet</p>
              </div>
            ) : allMessages.map((msg: any, i: number) => (
              <div key={i} className="flex items-start gap-3">
                <span className={`text-[10px] font-bold mt-0.5 ${msg.role === 'user' ? 'text-green-400' : 'text-violet-400'}`}>
                  {msg.role === 'user' ? '>' : '<'}
                </span>
                <div>
                  <p className={`${msg.role === 'user' ? 'text-green-300' : 'text-zinc-300'} whitespace-pre-wrap`}>{msg.content}</p>
                  {msg.ts && <p className="text-[10px] text-zinc-600 mt-0.5">{new Date(msg.ts).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta' })}</p>}
                </div>
              </div>
            ))}
            <div ref={bottomRef} />
          </div>
        </CardContent>
      </Card>

      {/* Input */}
      <div className="flex items-center gap-3">
        <div className="flex-1 flex items-center gap-2 bg-zinc-900/80 border border-zinc-700/50 rounded-xl px-4 py-3">
          <Zap className="w-4 h-4 text-green-400 flex-shrink-0" />
          <input
            type="text"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleSend()}
            placeholder="Type a command..."
            className="flex-1 bg-transparent text-white text-sm outline-none placeholder:text-zinc-600"
          />
        </div>
        <Button onClick={handleSend} disabled={sending || !input.trim()} className="bg-green-600 hover:bg-green-500 text-white px-5">
          {sending ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        </Button>
      </div>

      <p className="text-xs text-zinc-600 text-center">
        Source: /api/admin/chat-terminal/history · Provider: {data?.provider || '—'}
      </p>
    </div>
  );
}
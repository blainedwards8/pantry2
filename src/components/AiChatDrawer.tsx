import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  pb,
  PantryItemRecord,
  LocationRecord,
  ItemUnitRecord,
  formatShortDate,
} from '../lib/pb';
import {
  MessageCircle,
  X,
  Send,
  Settings,
  Trash2,
  Sparkles,
  Loader2,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

type ThinkingMode = 'low' | 'off' | 'default';

interface ChatConfig {
  baseUrl: string;
  apiMode: 'llamacpp' | 'openwebui';
  apiKey: string;
  model: string;
  includeContext: boolean;
  thinkingMode: ThinkingMode;
}

const STORAGE_KEY = 'pantry_ai_chat_config';

const DEFAULT_CONFIG: ChatConfig = {
  baseUrl: 'https://chat.a13.in',
  apiMode: 'llamacpp',
  apiKey: '',
  model: '',
  includeContext: true,
  thinkingMode: 'low',
};

function loadConfig(): ChatConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CONFIG;
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_CONFIG;
  }
}

function daysUntil(dateStr?: string): number | null {
  if (!dateStr) return null;
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null;
  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

interface AiChatDrawerProps {
  items: PantryItemRecord[];
  locations: LocationRecord[];
}

export const AiChatDrawer: React.FC<AiChatDrawerProps> = ({ items, locations }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [config, setConfig] = useState<ChatConfig>(loadConfig);
  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      // Ignore storage errors
    }
  }, [config]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const fetchModels = useCallback(async () => {
    setLoadingModels(true);
    setError(null);
    try {
      const cleanBase = config.baseUrl.trim().replace(/\/+$/, '');
      const modelsPath = config.apiMode === 'llamacpp' ? '/v1/models' : '/api/models';
      const headers: Record<string, string> = {};
      if (config.apiKey.trim()) {
        headers.Authorization = `Bearer ${config.apiKey.trim()}`;
      }
      const res = await fetch(`${cleanBase}${modelsPath}`, { headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const list: string[] = Array.isArray(json?.data)
        ? json.data.map((m: any) => String(m.id || m.name || '')).filter(Boolean)
        : [];
      setModels(list);
      if (list.length > 0 && !config.model) {
        setConfig((prev) => ({ ...prev, model: list[0] }));
      }
    } catch (err: any) {
      setError(`Could not load models: ${err?.message || 'Network/CORS error'}`);
    } finally {
      setLoadingModels(false);
    }
  }, [config.baseUrl, config.apiMode, config.apiKey, config.model]);

  useEffect(() => {
    if (isOpen && showSettings && models.length === 0) {
      fetchModels();
    }
  }, [isOpen, showSettings, models.length, fetchModels]);

  const buildPantryContext = async (): Promise<string> => {
    const locMap = new Map(locations.map((l) => [l.id, l.name]));
    const itemLines = items.map((i) => {
      const loc = (i.location && locMap.get(i.location)) || 'Unassigned';
      const stock = Number(i.in_stock ?? 0);
      const target = Math.max(1, Number(i.target_amount ?? 1));
      const unit = i.unit || 'pcs';
      const lowTag = stock <= 0 ? ' [OUT OF STOCK]' : stock < target ? ' [LOW]' : '';
      return `- ${i.name}: ${stock}/${target} ${unit} (${loc})${lowTag}`;
    });

    const lowCount = items.filter(
      (i) => Number(i.in_stock ?? 0) < Math.max(1, Number(i.target_amount ?? 1))
    ).length;

    let packsSection = '';
    try {
      const units = await pb.collection('item_units').getFullList<ItemUnitRecord>({
        sort: 'expires_at',
      });
      const active = units.filter((u) => u.status !== 'consumed');
      if (active.length > 0) {
        const itemNameMap = new Map(items.map((i) => [i.id, i.name]));
        const packLines = active.slice(0, 40).map((u) => {
          const d = daysUntil(u.expires_at);
          const expNote = u.expires_at
            ? `exp ${formatShortDate(u.expires_at)}${d !== null ? ` (${d}d)` : ''}`
            : 'no exp date';
          const wt = u.weight ? `${u.weight} ${u.weight_unit || 'lb'}, ` : '';
          return `- ${itemNameMap.get(u.item) || u.label || 'Pack'} [${u.code}]: ${wt}${expNote}`;
        });
        packsSection = `\n\nTagged freezer/butcher packs (${active.length} in stock):\n${packLines.join('\n')}`;
      }
    } catch {
      // Non-fatal if item_units isn't available
    }

    return (
      `You are PantryKeeper Assistant, a helpful kitchen and food storage assistant.\n` +
      `Today is ${new Date().toLocaleDateString()}.\n` +
      `Summary: ${items.length} products tracked, ${lowCount} low/out of stock.\n\n` +
      `Current inventory:\n${itemLines.join('\n') || '(No items yet)'}` +
      packsSection +
      `\n\nAnswer concisely and accurately based on the inventory above.`
    );
  };

  const sendMessage = async (textOverride?: string) => {
    const content = (textOverride ?? input).trim();
    if (!content || sending) return;

    const nextMessages: ChatMessage[] = [...messages, { role: 'user', content }];
    setMessages(nextMessages);
    setInput('');
    setSending(true);
    setError(null);

    try {
      const cleanBase = config.baseUrl.trim().replace(/\/+$/, '');
      const chatPath =
        config.apiMode === 'llamacpp' ? '/v1/chat/completions' : '/api/chat/completions';

      const payloadMessages: { role: string; content: string }[] = [];
      if (config.includeContext) {
        payloadMessages.push({
          role: 'system',
          content: await buildPantryContext(),
        });
      }
      payloadMessages.push(...nextMessages);

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (config.apiKey.trim()) {
        headers.Authorization = `Bearer ${config.apiKey.trim()}`;
      }

      const body: Record<string, any> = {
        messages: payloadMessages,
        stream: false,
      };
      if (config.model.trim()) {
        body.model = config.model.trim();
      }
      if (config.thinkingMode === 'low') {
        body.reasoning_effort = 'low';
        body.chat_template_kwargs = { reasoning_effort: 'low' };
        if (config.apiMode === 'llamacpp') {
          body.reasoning_budget_tokens = 256;
        }
      } else if (config.thinkingMode === 'off') {
        body.reasoning_effort = 'none';
        body.chat_template_kwargs = { enable_thinking: false };
        if (config.apiMode === 'llamacpp') {
          body.reasoning_budget_tokens = 0;
        }
      }

      const res = await fetch(`${cleanBase}${chatPath}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}${errText ? `: ${errText.slice(0, 140)}` : ''}`);
      }

      const data = await res.json();
      const reply =
        data?.choices?.[0]?.message?.content ||
        data?.message?.content ||
        '(No response text returned)';

      setMessages((prev) => [...prev, { role: 'assistant', content: String(reply) }]);
    } catch (err: any) {
      setError(
        err?.message === 'Failed to fetch'
          ? `Could not reach ${config.baseUrl} from the browser. Check CORS headers on your chat server or verify the URL/endpoint mode in Settings.`
          : err?.message || 'Failed to send message.'
      );
    } finally {
      setSending(false);
    }
  };

  const quickPrompts = [
    "What's low or out of stock?",
    'What freezer packs expire soon?',
    'Build my shopping list',
    'What can I cook tonight?',
  ];

  return (
    <>
      {/* Floating launcher button */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="fixed bottom-20 md:bottom-6 right-4 md:right-6 z-40 h-14 w-14 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white shadow-xl flex items-center justify-center transition active:scale-95 cursor-pointer"
          title="Ask Pantry AI"
        >
          <MessageCircle className="h-6 w-6" />
        </button>
      )}

      {/* Slide-up / side chat drawer */}
      {isOpen && (
        <div className="fixed bottom-0 md:bottom-6 right-0 md:right-6 z-50 w-full md:w-[400px] h-[85vh] md:h-[580px] bg-white md:rounded-3xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
          {/* Header */}
          <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
                <Sparkles className="h-4 w-4 text-emerald-300" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-sm truncate">Pantry AI Chat</h3>
                <p className="text-[11px] text-slate-400 truncate">
                  {config.baseUrl.replace(/^https?:\/\//, '')}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMessages([])}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
                  title="Clear chat"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowSettings((v) => !v)}
                className={`p-1.5 rounded-lg cursor-pointer ${
                  showSettings
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800'
                }`}
                title="Chat settings"
              >
                <Settings className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
                title="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Settings Panel */}
          {showSettings && (
            <div className="p-3.5 bg-slate-50 border-b border-slate-200 space-y-2.5 text-xs shrink-0">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Server URL</label>
                <input
                  type="text"
                  value={config.baseUrl}
                  onChange={(e) => setConfig((p) => ({ ...p, baseUrl: e.target.value }))}
                  placeholder="https://chat.a13.in"
                  className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-mono text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">API Mode</label>
                  <select
                    value={config.apiMode}
                    onChange={(e) =>
                      setConfig((p) => ({
                        ...p,
                        apiMode: e.target.value as 'llamacpp' | 'openwebui',
                      }))
                    }
                    className="w-full px-2 py-1.5 rounded-xl bg-white border border-slate-200 text-xs"
                  >
                    <option value="llamacpp">llama.cpp (/v1)</option>
                    <option value="openwebui">Open WebUI (/api)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">
                    API Key (optional)
                  </label>
                  <input
                    type="password"
                    value={config.apiKey}
                    onChange={(e) => setConfig((p) => ({ ...p, apiKey: e.target.value }))}
                    placeholder="Bearer key"
                    className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs"
                  />
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold text-slate-600">Model</label>
                  <button
                    type="button"
                    onClick={fetchModels}
                    disabled={loadingModels}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 cursor-pointer"
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingModels ? 'animate-spin' : ''}`} />
                    Load models
                  </button>
                </div>
                {models.length > 0 ? (
                  <select
                    value={config.model}
                    onChange={(e) => setConfig((p) => ({ ...p, model: e.target.value }))}
                    className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs"
                  >
                    <option value="">Default server model</option>
                    {models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={config.model}
                    onChange={(e) => setConfig((p) => ({ ...p, model: e.target.value }))}
                    placeholder="Leave blank for llama.cpp default"
                    className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs"
                  />
                )}
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Thinking</label>
                <select
                  value={config.thinkingMode}
                  onChange={(e) =>
                    setConfig((p) => ({
                      ...p,
                      thinkingMode: e.target.value as ThinkingMode,
                    }))
                  }
                  className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs"
                >
                  <option value="low">Low (fast, capped)</option>
                  <option value="off">Off (fastest, no thinking)</option>
                  <option value="default">Server default</option>
                </select>
              </div>
              <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={config.includeContext}
                  onChange={(e) => setConfig((p) => ({ ...p, includeContext: e.target.checked }))}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                Include live pantry &amp; freezer inventory in prompt
              </label>
            </div>
          )}

          {/* Error banner */}
          {error && (
            <div className="mx-3 mt-3 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2 shrink-0">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col justify-center items-center text-center gap-3 px-2">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <Sparkles className="h-6 w-6" />
                </div>
                <div>
                  <p className="font-bold text-slate-900 text-sm">Ask about your pantry</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Connected to {config.baseUrl} ({config.apiMode === 'llamacpp' ? 'llama.cpp' : 'Open WebUI'})
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                  {quickPrompts.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => sendMessage(p)}
                      className="px-3 py-1.5 rounded-full bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 text-slate-700 text-xs font-medium transition cursor-pointer"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] px-3.5 py-2.5 rounded-2xl text-xs leading-relaxed whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-emerald-600 text-white rounded-br-sm'
                        : 'bg-slate-100 text-slate-900 rounded-bl-sm'
                    }`}
                  >
                    {m.content}
                  </div>
                </div>
              ))
            )}
            {sending && (
              <div className="flex justify-start">
                <div className="px-3.5 py-2.5 rounded-2xl rounded-bl-sm bg-slate-100 text-slate-500 text-xs inline-flex items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Thinking...
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Input bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="p-3 border-t border-slate-200 bg-white flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about stock, recipes, freezer..."
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="p-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white cursor-pointer transition shrink-0"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      )}
    </>
  );
};

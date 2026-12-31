const state = { agents: {}, conversations: [], conversationId: null, streaming: false, buffer: '', streamEl: null };
const $ = (id) => document.getElementById(id);
const els = {
  conversations: $('conversations'), agents: $('agents'), transcript: $('transcript'),
  composer: $('composer'), input: $('message'), status: $('status'),
  title: $('conv-title'), phase: $('phase'), newBtn: $('new-conv'),
  palette: $('palette'), paletteInput: $('palette-input'), paletteList: $('palette-list'),
  townStats: $('town-stats'), godButtons: $('god-buttons'), tick: $('tick'),
  townCanvas: $('town-canvas'), townPulse: $('town-pulse'),
  wantForm: $('want-form'), wantInput: $('want-input'), wants: $('wants'),
  loginForm: $('login-form'), loginUser: $('login-user'), loginPass: $('login-pass'),
  timeline: $('timeline-list'), timelineCount: $('timeline-count'),
  budget: $('budget'), budgetLabel: $('budget-label'), budgetFill: $('budget-fill'),
  quotaDashboard: $('quota-dashboard'), templates: $('templates'),
};
const setStatus = (t) => (els.status.textContent = t ?? '');

function apiToken() {
  if (typeof window === 'undefined') return '';
  return window.__VILLAGE_API_TOKEN__ || window.localStorage?.getItem('village_api_token') || '';
}

async function api(path, opts = {}) {
  const headers = { ...(opts.headers ?? {}) };
  const token = apiToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail ?? data.error ?? `HTTP ${res.status}`);
  return data;
}

function renderAgents() {
  els.agents.replaceChildren();
  for (const a of Object.values(state.agents)) {
    const li = document.createElement('li');
    li.className = 'agent';
    const dot = document.createElement('span'); dot.className = 'dot'; dot.style.background = a.color;
    const label = document.createElement('div');
    const name = document.createElement('strong'); name.textContent = `${a.emoji} ${a.name}`;
    const role = document.createElement('span'); role.className = 'role'; role.textContent = a.role;
    label.append(name, role); li.append(dot, label); els.agents.append(li);
  }
}

function renderConversations() {
  els.conversations.replaceChildren();
  for (const c of state.conversations) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'conv-btn' + (c.id === state.conversationId ? ' active' : '');
    btn.textContent = c.title;
    btn.addEventListener('click', () => openConversation(c.id).catch((e) => setStatus(e.message)));
    li.append(btn); els.conversations.append(li);
  }
}

function bubble({ role, agentId, content, kind }) {
  const wrap = document.createElement('div');
  wrap.className = `bubble ${role}${kind ? ' ' + kind : ''}`;
  const who = document.createElement('div'); who.className = 'who';
  if (role === 'user') who.textContent = 'you';
  else if (agentId === 'system') who.textContent = 'system';
  else { const a = state.agents[agentId]; who.textContent = a ? `${a.emoji} ${a.name}` : agentId ?? 'agent'; if (a) who.style.color = a.color; }
  const body = document.createElement('div'); body.className = 'body'; body.textContent = content;
  wrap.append(who, body);
  return wrap;
}

function chip({ icon, label, detail }) {
  const el = document.createElement('div');
  el.className = 'chip';
  const l = document.createElement('span'); l.className = 'label'; l.textContent = `${icon} ${label}`;
  const d = document.createElement('span'); d.className = 'detail'; d.textContent = detail ?? '';
  el.append(l, d);
  return el;
}

function scrollBottom() { els.transcript.scrollTop = els.transcript.scrollHeight; }

/* ---------- run timeline (OBS-060) ---------- */

function clearTimeline() {
  if (!els.timeline) return;
  els.timeline.replaceChildren();
  if (els.timelineCount) els.timelineCount.textContent = '0';
}

function addTimeline(kind, label, detail) {
  if (!els.timeline) return;
  const li = document.createElement('li');
  li.className = 'tl-item' + (kind ? ` ${kind}` : '');
  const dot = document.createElement('span'); dot.className = 'tl-dot';
  const body = document.createElement('div');
  const l = document.createElement('span'); l.className = 'tl-label'; l.textContent = label;
  const t = document.createElement('span'); t.className = 'tl-time'; t.textContent = new Date().toLocaleTimeString([], { hour12: false });
  body.append(l);
  if (detail) {
    const d = document.createElement('span'); d.className = 'tl-detail'; d.textContent = String(detail); body.append(d);
  }
  body.append(t);
  li.append(dot, body);
  els.timeline.append(li);
  while (els.timeline.children.length > 200) els.timeline.firstElementChild.remove();
  if (els.timelineCount) els.timelineCount.textContent = String(els.timeline.children.length);
  const rail = els.timeline.parentElement;
  if (rail) rail.scrollTop = rail.scrollHeight;
}

/* ---------- live budget meter (UX-069) ---------- */

function resetBudget() {
  if (!els.budget) return;
  els.budget.hidden = true;
  els.budget.classList.remove('warn', 'over');
  if (els.budgetFill) els.budgetFill.style.width = '0%';
  if (els.budgetLabel) els.budgetLabel.textContent = 'budget';
}

function updateBudget(snapshot) {
  if (!els.budget || !snapshot) return;
  const caps = snapshot.caps ?? {};
  const used = snapshot.used ?? {};
  const tokenCap = Number(caps.tokens) || 0;
  const tokenUsed = Number(used.tokens) || 0;
  const costCap = Number(caps.cost) || 0;
  const costUsed = Number(used.cost) || 0;
  const ratios = [];
  if (tokenCap > 0) ratios.push(tokenUsed / tokenCap);
  if (costCap > 0) ratios.push(costUsed / costCap);
  const worst = ratios.length ? Math.max(...ratios) : 0;

  els.budget.hidden = false;
  els.budgetLabel.textContent = `${tokenUsed}/${tokenCap} tokens · $${costUsed.toFixed(2)}/$${costCap.toFixed(2)} · ${Math.max(0, tokenCap - tokenUsed)} tokens left`;
  els.budgetFill.style.width = `${Math.min(100, Math.max(0, worst * 100)).toFixed(1)}%`;
  els.budget.classList.toggle('warn', worst >= 0.8 && worst < 1);
  els.budget.classList.toggle('over', worst >= 1);
}

async function loadAgents() { const { agents } = await api('/api/agents'); state.agents = Object.fromEntries(agents.map((a) => [a.id, a])); renderAgents(); }
async function loadConversations() { const { conversations } = await api('/api/conversations'); state.conversations = conversations; renderConversations(); }

/* ---------- town ---------- */

async function loadTown() {
  try {
    const [stats, wants] = await Promise.all([
      api('/api/town/stats'),
      api('/api/wants?status=open'),
    ]);
    if (els.townStats) {
      els.townStats.textContent = `${stats.agents} agents · ${stats.wants.open} open wants · ${stats.worldEvents} events · ${stats.runs} runs`;
    }
    renderWants(wants.wants ?? []);
  } catch { /* the town panel is optional */ }
}

/* ---------- town view (visual city) ---------- */

const townState = { buildings: [], agents: {} };
const TOWN_AGENT_COLORS = {
  planner: '#4f8cff',
  builder: '#22c55e',
  reviewer: '#f59e0b',
  critic: '#ef4444',
  archivist: '#a855f7',
  scout: '#64748b',
  synthesizer: '#06b6d4',
  security: '#dc2626',
};

function initTown() {
  const cx = els.townCanvas ? els.townCanvas.getContext('2d') : null;
  if (!cx) return;
  const w = els.townCanvas.width;
  const h = els.townCanvas.height;
  townState.buildings = [];
  // Procedural city block: 6 buildings of varying sizes.
  const cols = 3, rows = 2;
  const bw = (w - 40) / cols;
  const bh = (h - 60) / rows;
  let id = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = 20 + c * bw + 8;
      const y = 30 + r * bh + 8;
      const bw2 = bw - 16;
      const bh2 = bh - 16;
      townState.buildings.push({
        id: 'b' + id++,
        x, y, w: bw2, h: bh2,
        color: ['#1f2937','#374151','#4b5563'][ (r*cols+c) % 3 ],
        roof: c % 2 === 0 ? '#6366f1' : '#ec4899',
      });
    }
  }
  // Place agents at random starting positions inside buildings.
  const agentIds = Object.keys(state.agents);
  agentIds.forEach((aid, i) => {
    const b = townState.buildings[i % townState.buildings.length];
    townState.agents[aid] = {
      x: b.x + b.w * 0.3 + Math.random() * b.w * 0.4,
      y: b.y + b.h * 0.3 + Math.random() * b.h * 0.4,
      building: b.id,
      targetX: b.x + b.w * 0.7,
      targetY: b.y + b.h * 0.7,
      color: TOWN_AGENT_COLORS[aid] || '#8a93a6',
      label: aid,
      status: 'idle',
    };
  });
  drawTown();
}

function drawTown() {
  const cx = els.townCanvas ? els.townCanvas.getContext('2d') : null;
  if (!cx) return;
  const w = els.townCanvas.width;
  const h = els.townCanvas.height;
  cx.clearRect(0, 0, w, h);
  // Ground
  cx.fillStyle = '#0b0d12';
  cx.fillRect(0, 0, w, h);
  cx.fillStyle = '#1f2937';
  cx.fillRect(0, h - 8, w, 8);
  // Buildings
  for (const b of townState.buildings) {
    cx.fillStyle = b.color;
    cx.fillRect(b.x, b.y, b.w, b.h);
    cx.fillStyle = b.roof;
    cx.fillRect(b.x, b.y - 6, b.w, 6);
    cx.strokeStyle = 'rgba(255,255,255,.08)';
    cx.strokeRect(b.x, b.y, b.w, b.h);
    cx.fillStyle = '#e6e8ee';
    cx.font = '10px system-ui';
    cx.fillText(b.id.replace('b','Building '), b.x + 6, b.y + 16);
  }
  // Agents
  for (const [aid, a] of Object.entries(townState.agents)) {
    // Smooth drift toward target
    a.x += (a.targetX - a.x) * 0.05;
    a.y += (a.targetY - a.y) * 0.05;
    // Occasionally pick a new target inside a random building
    if (Math.random() < 0.02) {
      const b = townState.buildings[Math.floor(Math.random() * townState.buildings.length)];
      a.targetX = b.x + b.w * 0.25 + Math.random() * b.w * 0.5;
      a.targetY = b.y + b.h * 0.25 + Math.random() * b.h * 0.5;
    }
    cx.fillStyle = a.color;
    cx.beginPath();
    cx.arc(a.x, a.y, 5, 0, Math.PI * 2);
    cx.fill();
    cx.strokeStyle = '#fff';
    cx.lineWidth = 1.5;
    cx.stroke();
    cx.fillStyle = '#e6e8ee';
    cx.font = '9px system-ui';
    cx.textAlign = 'center';
    cx.fillText(a.label, a.x, a.y - 8);
    cx.textAlign = 'start';
  }
  requestAnimationFrame(drawTown);
}

/* ---------- provider quota dashboard (#56) ---------- */

function quotaBar(pct) {
  const filled = Math.round(pct / 10);
  return '█'.repeat(filled) + '░'.repeat(10 - filled);
}

function quotaColor(pct) {
  if (pct >= 90) return '#dc2626';   // red
  if (pct >= 70) return '#d97706';   // amber
  if (pct >= 40) return '#ca8a04';   // yellow
  return '#16a34a';                  // green
}

async function loadQuota() {
  if (!els.quotaDashboard) return;
  try {
    const dashboard = await api('/api/providers/quota');
    els.quotaDashboard.replaceChildren();
    const entries = Object.values(dashboard).sort((a, b) => b.percentUsed.tpd - a.percentUsed.tpd);
    for (const p of entries) {
      const row = document.createElement('div');
      row.className = 'quota-row';
      const name = document.createElement('div'); name.className = 'quota-name'; name.textContent = p.provider;
      const barWrap = document.createElement('div'); barWrap.className = 'quota-bar-wrap';
      const bar = document.createElement('div'); bar.className = 'quota-bar'; bar.style.width = `${Math.min(100, p.percentUsed.tpd)}%`; bar.style.backgroundColor = quotaColor(p.percentUsed.tpd);
      const label = document.createElement('div'); label.className = 'quota-label';
      const remaining = Number.isFinite(p.remaining.tokens) ? p.remaining.tokens.toLocaleString() : null;
      label.textContent = remaining === null ? p.reason : `${p.percentUsed.tpd ?? 0}% · ${remaining} estimated local tokens left · ${p.reason}`;
      barWrap.append(bar);
      row.append(name, barWrap, label);
      if (!p.canRequest) row.classList.add('quota-exhausted');
      if (p.state === 'open') row.classList.add('quota-unhealthy');
      els.quotaDashboard.append(row);
    }
  } catch { /* quota panel is optional */ }
}

function renderWants(wants) {
  if (!els.wants) return;
  els.wants.replaceChildren();
  if (!wants.length) {
    const li = document.createElement('li');
    li.className = 'want-empty';
    li.textContent = 'No open wants.';
    els.wants.append(li);
    return;
  }
  for (const w of wants) {
    const li = document.createElement('li');
    li.className = 'want';
    const text = document.createElement('span');
    text.className = 'want-text';
    text.textContent = w.text;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'want-btn';
    btn.textContent = w.status === 'open' ? 'Claim' : w.status === 'claimed' ? 'Fulfill' : w.status;
    btn.addEventListener('click', async () => {
      try {
        if (w.status === 'open') {
          await api(`/api/wants/${w.id}/claim`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        } else if (w.status === 'claimed') {
          await api(`/api/wants/${w.id}/fulfill`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ result: 'done' }) });
        }
        await loadTown();
      } catch (e) { setStatus(e.message); }
    });
    li.append(text, btn);
    els.wants.append(li);
  }
}

async function godMode(action) {
  try {
    await api('/api/godmode', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, magnitude: 2 }) });
    await loadTown();
  } catch (e) { setStatus(e.message); }
}

async function postWant(text) {
  try {
    await api('/api/wants', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
    await loadTown();
  } catch (e) { setStatus(e.message); }
}

async function tick() {
  try {
    const r = await api('/api/town/tick', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    setStatus(`tick ${r.tick}: ${r.events.length} notices`);
    await loadTown();
  } catch (e) { setStatus(e.message); }
}

async function newConversation() {
  if (state.streaming) { setStatus('Wait for the current run to finish.'); return; }
  const c = await api('/api/conversations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId: 'planner' }) });
  state.conversations.unshift(c); renderConversations(); await openConversation(c.id);
}

async function openConversation(id) {
  // Switching mid-stream would append the active run's events to a different
  // transcript, so keep the user on the conversation that is streaming.
  if (state.streaming && id !== state.conversationId) { setStatus('Wait for the current run to finish.'); return; }
  state.conversationId = id;
  const c = await api(`/api/conversations/${id}`);
  els.title.textContent = c.title;
  els.transcript.replaceChildren();
  clearTimeline(); resetBudget();
  for (const m of c.messages) els.transcript.append(bubble(m));
  renderConversations(); scrollBottom();
}

async function* sseStream(response) {
  const reader = response.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const raw = buf.slice(0, idx); buf = buf.slice(idx + 2);
      let event = 'message'; const data = [];
      for (const line of raw.split('\n')) {
        if (line.startsWith('event: ')) event = line.slice(7);
        else if (line.startsWith('data: ')) data.push(line.slice(6));
      }
      if (data.length) { try { yield { event, data: JSON.parse(data.join('\n')) }; } catch { yield { event, data: data.join('\n') }; } }
    }
  }
}

async function sendMessage(message) {
  if (state.streaming) return;
  state.streaming = true;
  clearTimeline(); resetBudget();
  addTimeline('', 'Run started', message.slice(0, 120));
  els.transcript.append(bubble({ role: 'user', content: message })); scrollBottom();

  try {
    const headers = { 'Content-Type': 'application/json' };
    const token = apiToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`/api/conversations/${state.conversationId}/chat`, {
      method: 'POST', headers, credentials: 'same-origin', body: JSON.stringify({ message }),
    });
    if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.error ?? `HTTP ${res.status}`); }

    for await (const { event, data } of sseStream(res)) {
      if (event === 'phase') {
        els.phase.hidden = false; els.phase.textContent = `phase · ${data.phase}`; els.phase.style.color = state.agents[data.agentId]?.color ?? '';
        addTimeline('', `Phase ${data.phase}`, data.agentId ?? '');
      }
      else if (event === 'heartbeat') { /* liveness only */ }
      else if (event === 'memory_packet') {
        if (data.packet.length) {
          const staleCount = data.packet.filter((p) => p.stale).length;
          const label = `recalled ${data.packet.length} memories${staleCount ? ` (${staleCount} stale)` : ''}`;
          const detail = data.packet.map((p) => `${p.stale ? '⚠ ' : ''}${p.text}`).join(' · ');
          els.transcript.append(chip({ icon: '📚', label, detail }));
          addTimeline(staleCount ? 'warn' : '', `Recalled ${data.packet.length} memories${staleCount ? `, ${staleCount} stale premise` : ''}`, data.packet.map((p) => `${p.stale ? '⚠ ' : ''}${p.text}`).join(' · ').slice(0, 140));
        }
        scrollBottom();
      }
      else if (event === 'skills_selected') {
        els.transcript.append(chip({ icon: '🧩', label: `skills: ${data.skills.length}`, detail: data.skills.map((s) => s.name).join(' · ') }));
        scrollBottom();
      }
      else if (event === 'skills_selected') {
        els.transcript.append(chip({ icon: '🧩', label: `skills: ${data.skills.length}`, detail: data.skills.map((s) => s.name).join(' · ') }));
        scrollBottom();
      }
      else if (event === 'scout_report') {
        els.transcript.append(chip({ icon: '🔍', label: 'scout', detail: `intent: ${data.intent}, domain: ${data.domain}${data.ambiguities?.length ? `, ambiguities: ${data.ambiguities.join(', ')}` : ''}` }));
        addTimeline('', 'Scout report', `${data.intent} · ${data.domain}`);
        scrollBottom();
      }
      else if (event === 'planner_raw') {
        els.transcript.append(chip({ icon: '🧭', label: `plan: ${data.steps.length} step${data.steps.length === 1 ? '' : 's'}`, detail: data.steps.map((s) => `${s.tool}(${JSON.stringify(s.args ?? {})})`).join(' · ') || 'no tools' }));
        addTimeline('', `Plan · ${data.steps.length} step${data.steps.length === 1 ? '' : 's'}`, data.steps.map((s) => s.tool).join(' · ') || 'no tools');
        scrollBottom();
      }
      else if (event === 'checkpoint') {
        addTimeline('ok', `Checkpoint · ${data.phase}`, 'saved');
      }
      else if (event === 'security_decision') {
        const v = data.decision.verdict;
        const icon = v === 'deny' ? '⛔' : v === 'require_approval' ? '🔐' : '✅';
        els.transcript.append(chip({ icon, label: `security ${v}`, detail: `${data.decision.tool}: ${(data.decision.reasons ?? []).join('; ') || 'ok'}` }));
        addTimeline(v === 'deny' ? 'error' : v === 'require_approval' ? 'warn' : 'ok', `Security ${v}`, `${data.decision.tool}: ${(data.decision.reasons ?? []).join('; ') || 'ok'}`);
        scrollBottom();
      }
      else if (event === 'tool_result') {
        els.transcript.append(chip({ icon: '⚙', label: data.tool, detail: String(data.result).slice(0, 200) }));
        addTimeline('ok', `Tool ${data.tool}`, String(data.result).slice(0, 120));
        scrollBottom();
      }
      else if (event === 'tool_error') {
        els.transcript.append(chip({ icon: '✗', label: `${data.tool} failed`, detail: data.error }));
        addTimeline('error', `Tool ${data.tool} failed`, `${data.error}${data.failure ? ` (${data.failure.code})` : ''}`);
        scrollBottom();
      }
      else if (event === 'verification') {
        if (data.findings?.length) els.transcript.append(chip({ icon: '🛡️', label: `verifier: ${data.severity}`, detail: data.findings.map((f) => f.kind).join(', ') }));
        addTimeline(data.findings?.length ? 'warn' : 'ok', `Verification · ${data.severity}`, (data.findings ?? []).map((f) => f.kind).join(', '));
        scrollBottom();
      }
      else if (event === 'message_start') {
        state.streamEl = bubble({ role: 'agent', agentId: data.agentId, content: '' });
        state.streamEl.classList.add('streaming'); state.buffer = '';
        els.transcript.append(state.streamEl); scrollBottom();
      }
      else if (event === 'chunk') {
        state.buffer += data.content;
        const body = state.streamEl?.querySelector('.body'); if (body) body.textContent = state.buffer;
        scrollBottom();
      }
      else if (event === 'message_end') { state.streamEl?.classList.remove('streaming'); state.streamEl = null; }
      else if (event === 'critique') {
        const v = data.verdict;
        els.transcript.append(chip({ icon: v.overall === 'reject' ? '⚖️' : '✓', label: `critic: ${v.overall} (${v.calibrated})`, detail: (v.findings ?? []).map((f) => f.finding ?? (f.gaps?.join(', ')) ?? f.counterCase).filter(Boolean).join(' · ') || 'no findings' }));
        addTimeline(v.overall === 'reject' ? 'warn' : 'ok', `Critic ${v.overall}`, `${v.calibrated} confidence`);
        scrollBottom();
      }
      else if (event === 'revision_requested') {
        els.transcript.append(chip({ icon: '🔁', label: 'critic requested a revision', detail: (data.findings ?? []).map((f) => f.finding ?? f.gaps?.join(', ') ?? f.counterCase).filter(Boolean).join(' · ') || data.summary || '' }));
        addTimeline('warn', 'Revision requested', data.summary ?? '');
        scrollBottom();
      }
      else if (event === 'archive_written') {
        els.transcript.append(chip({ icon: '🗂️', label: 'memory saved', detail: `id ${String(data.memoryId ?? '').slice(0, 8)}` }));
        addTimeline('ok', 'Memory archived', (data.lessons ?? []).join(' · '));
        scrollBottom();
      }
      else if (event === 'tool_denied') {
        els.transcript.append(chip({ icon: '⛔', label: `${data.tool} denied`, detail: (data.reasons ?? []).join('; ') }));
        addTimeline('error', `Tool ${data.tool} denied`, (data.reasons ?? []).join('; '));
        scrollBottom();
      }
      else if (event === 'phase_resumed') {
        addTimeline('ok', `Resumed ${data.phase}`, 'from checkpoint');
      }
      else if (event === 'suspended') {
        addTimeline('warn', `Suspended at ${data.phase}`, 'resume to continue');
        setStatus('Run suspended. Resume to continue.');
      }
      else if (event === 'cancelled') {
        addTimeline('warn', 'Run cancelled', 'the client or an operator stopped it');
      }
      else if (event === 'interrupted') {
        addTimeline('error', 'Run interrupted', 'the server restarted before it finished');
      }
      else if (event === 'phase_gate_failed') {
        addTimeline('error', `Gate failed · ${data.phase}`, (data.reasons ?? []).join('; '));
      }
      else if (event === 'budget') {
        updateBudget(data.snapshot);
        els.transcript.append(chip({ icon: '💾', label: 'budget', detail: `tokens: ${data.snapshot.used.tokens}, tools: ${data.snapshot.used.toolCalls}, ${data.snapshot.elapsedMs}ms` }));
      }
      else if (event === 'done') {
        addTimeline('ok', 'Run complete', '');
      }
      else if (event === 'error') {
        els.transcript.append(bubble({ role: 'agent', agentId: 'system', content: `Error (${data.where ?? 'run'}): ${data.message}${data.failure ? ` [${data.failure.code}]` : ''}` }));
        addTimeline('error', `Error · ${data.where ?? 'run'}`, `${data.message}${data.failure ? ` (${data.failure.code})` : ''}`);
      }
    }
  } catch (err) {
    els.transcript.append(bubble({ role: 'agent', agentId: 'system', content: `Error: ${err.message}` }));
  } finally {
    state.streaming = false; state.streamEl = null; state.buffer = '';
    els.phase.hidden = true; scrollBottom();
    loadConversations().catch(() => {});
  }
}

function openPalette() { els.palette.hidden = false; els.paletteInput.value = ''; renderPaletteList(''); els.paletteInput.focus(); }
function closePalette() { els.palette.hidden = true; }
function renderPaletteList(q) {
  const query = q.toLowerCase();
  els.paletteList.replaceChildren();
  for (const c of state.conversations.filter((c) => c.title.toLowerCase().includes(query))) {
    const li = document.createElement('li');
    const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = c.title;
    btn.addEventListener('click', () => { closePalette(); openConversation(c.id).catch((e) => setStatus(e.message)); });
    li.append(btn); els.paletteList.append(li);
  }
}

els.composer.addEventListener('submit', async (e) => {
  e.preventDefault();
  const message = els.input.value.trim();
  if (!message) return;
  els.input.value = ''; setStatus('');
  try {
    // No conversation yet (fresh store, or boot hit an auth error): create
    // one instead of dead-ending — a silent no-op Send reads as broken UI.
    if (!state.conversationId) await newConversation();
    await sendMessage(message);
  } catch (err) { setStatus(err.message); }
});
els.newBtn.addEventListener('click', () => newConversation().catch((e) => setStatus(e.message)));
els.godButtons?.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-action]');
  if (btn) godMode(btn.dataset.action);
});
els.tick?.addEventListener('click', tick);
els.wantForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = els.wantInput.value.trim();
  if (!text) return;
  els.wantInput.value = '';
  postWant(text);
});
els.loginForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = els.loginUser?.value.trim() ?? '';
  const password = els.loginPass?.value ?? '';
  if (!username || !password) return;
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail ?? data.error ?? `HTTP ${res.status}`);
    setStatus(`Logged in as ${data.user ?? username}`);
    if (els.loginPass) els.loginPass.value = '';
    await loadConversations().catch(() => {});
  } catch (err) { setStatus(err.message); }
});
els.templates?.addEventListener('click', (e) => {
  const btn = e.target.closest('button.template-btn');
  if (!btn) return;
  const message = btn.dataset.message;
  if (!message) return;
  els.input.value = message;
  if (!state.conversationId) {
    newConversation().catch((err) => setStatus(err.message));
  } else {
    setStatus('Template loaded. Press Send to run it.');
  }
});
els.paletteInput.addEventListener('input', (e) => renderPaletteList(e.target.value));
els.palette.addEventListener('click', (e) => { if (e.target === els.palette) closePalette(); });
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  if (e.key === 'Escape') closePalette();
});

(async function boot() {
  // Each loader fails independently: one 401/500 (town, quota, agents) must
  // not abort boot before a conversation exists — that left Send dead with
  // only a small status line explaining why.
  const step = async (name, fn) => { try { await fn(); } catch (err) { setStatus(`${name} failed to load: ${err.message}`); } };
  await step('Agents', loadAgents);
  await step('Town view', initTown);
  await step('Conversations', loadConversations);
  await step('Town', loadTown);
  await step('Quota', loadQuota);
  try {
    if (state.conversations.length > 0) await openConversation(state.conversations[0].id);
    else await newConversation();
  } catch (err) { setStatus(`Could not open a conversation: ${err.message}`); }
})();
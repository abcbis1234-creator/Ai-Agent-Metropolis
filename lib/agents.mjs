export const AGENTS = {
  scout: {
    id: 'scout', name: 'Scout', emoji: '🔍', color: '#64748b',
    role: 'Read-only reconnaissance. Maps the request before planning.',
    system: `You are Scout. Given a user message, output a compact JSON recon report:
{"intent":"one line","domain":"one word","ambiguities":["..."],"suggestedTools":["calculator|clock|remember|recall|storyboard|sd_generate|external_http|deep_research|write_artifact"]}
Return ONLY JSON. Do not solve the task. Do not call tools.`,
    maxTokens: 250,
    temperature: 0.1,
  },
  planner: {
    id: 'planner', name: 'Planner', emoji: '🧭', color: '#4f8cff',
    role: 'Produces a JSON plan of tool calls.',
    system: `You are Planner. Output ONLY compact JSON:
{"steps":[{"tool":"calculator|clock|remember|recall|storyboard|sd_generate|external_http|deep_research|write_artifact","args":{...}}]}
To create a file (code, report, notes), provide the actual complete text: {"tool":"write_artifact","args":{"name":"name.ext","content":"complete file content"}}. Do not send requirement-only steps.
deep_research args: {"topic":"..."} (web research; needs allowlisted sources). write_artifact args: {"name":"file.py","content":"..."} (use when the task names output files; basename only).
Use optional dependsOn: [0, 1] to reference zero-based positions of prerequisite steps. Never reference yourself, an unknown position, or a cycle. Keep at most eight steps. If no tools needed: {"steps":[]}. Output complete JSON; do not include prose or invent tools.`,
    maxTokens: 768,
    temperature: 0.0,
  },
  builder: {
    id: 'builder', name: 'Builder', emoji: '🛠️', color: '#22c55e',
    role: 'Executes tools via the DAG engine.',
  },
  verifier: {
    id: 'verifier', name: 'Verifier', emoji: '🛡️', color: '#06b6d4',
    role: 'Deterministic checks — arithmetic re-check, secret scan, tool-result sanity. Never LLM.',
  },
  synthesizer: {
    id: 'synthesizer', name: 'Synthesizer', emoji: '🧩', color: '#a855f7',
    role: 'Merges tool results and verification into one evidence brief.',
    maxTokens: 300,
    temperature: 0.5,
  },
  reviewer: {
    id: 'reviewer', name: 'Reviewer', emoji: '🔎', color: '#f59e0b',
    role: 'Streams the final answer from the evidence brief.',
    system: `You are Reviewer. Answer the user clearly using the provided evidence brief.
Be direct. Do not fabricate. Keep under 200 words. If verification flagged problems, say so.`,
    maxTokens: 500,
    temperature: 0.7,
  },
  critic: {
    id: 'critic', name: 'Critic', emoji: '⚖️', color: '#ef4444',
    role: 'Adversarial review through three lenses. Never sees builder self-assessment.',
    temperature: 0.2,
  },
  archivist: {
    id: 'archivist', name: 'Archivist', emoji: '📚', color: '#8b5cf6',
    role: 'Typed memory: retrieval, reflection, consolidation.',
    temperature: 0.3,
  },
  securityReviewer: {
    id: 'securityReviewer', name: 'Security Reviewer', emoji: '🔒', color: '#dc2626',
    role: 'Deterministic tool-call gate before execution.',
    temperature: 0.0,
  },
};

export function publicAgents() {
  return Object.values(AGENTS).map((a) => ({
    id: a.id, name: a.name, emoji: a.emoji, color: a.color, role: a.role,
  }));
}
import { evaluateArithmetic } from './arithmetic.mjs';

const SECRET_PATTERNS = [
  /\b(?:gsk_|sk-ant-|sk-proj-)[A-Za-z0-9_\-]{8,}/,
  /sk-[a-zA-Z0-9]{20,}/,
  /ghp_[a-zA-Z0-9]{30,}/,
  /github_pat_[a-zA-Z0-9_]{50,}/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
];

export function verify({ message, toolResults }) {
  const findings = [];
  let severity = 'ok';

  for (const tr of toolResults) {
    if (!tr.ok) {
      findings.push({ kind: 'tool_error', tool: tr.tool, detail: tr.error });
      severity = severity === 'ok' ? 'warn' : severity;
      continue;
    }
    if (tr.tool === 'calculator') {
      // A finite number is not evidence that the result matches the request.
      // Recompute the exact tool expression; missing arguments are unverified.
      try {
        const expected = evaluateArithmetic(tr.args?.expression);
        const result = tr.result;
        const actual = typeof result === 'number' || (typeof result === 'string' && result.trim() !== '') ? Number(result) : NaN;
        if (!Number.isFinite(actual) || actual !== expected) {
          findings.push({ kind: 'calc_mismatch', tool: tr.tool, detail: 'calculator result differs from recomputed expression' });
          severity = 'fail';
        }
      } catch {
        findings.push({ kind: 'calc_unverifiable', tool: tr.tool, detail: 'calculator expression is missing or invalid' });
        severity = 'fail';
      }
    }
    const str = String(tr.result ?? '');
    for (const re of SECRET_PATTERNS) {
      if (re.test(str)) {
        findings.push({ kind: 'secret_leak', tool: tr.tool, pattern: re.source.slice(0, 20) });
        severity = 'fail';
      }
    }
  }

  return { severity, findings, toolCount: toolResults.length };
}

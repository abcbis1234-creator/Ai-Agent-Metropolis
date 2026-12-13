// lib/json-stream.mjs — streaming partial JSON parser with snapshots.
//
// Research basis: partial-json-repair, repair-json-stream, streamparse,
// mend-json — all zero-dependency, ReDoS-safe, stack-based state machines
// that tolerate LLM-isms (trailing commas, single quotes, unquoted keys,
// code fences, prose wrappers, thinking blocks, truncation).
//
// `push(chunk)` accumulates bytes and exposes `value` — the best-effort
// typed object buildable from whatever has arrived so far. `snapshot()`
// returns a valid, JSON.parse-able value at any cut point without consuming
// the stream. Never throws; returns undefined when nothing meaningful is
// present yet.
//
// Designed for streaming LLM tool-calls and structured outputs where the
// host must render partial results and act only on complete ones.

const WS = new Set([' ', '\t', '\n', '\r']);
const OPEN = new Set(['{', '[']);
const CLOSE = new Map([['}', '{'], [']', '[']]);
const QUOTE = new Set(['"', "'"]);

function isIdentStart(c) { return /[A-Za-z_$]/.test(c); }
function isIdentPart(c) { return /[A-Za-z0-9_$-]/.test(c); }
function isDigit(c) { return /[0-9]/.test(c); }

// Strip LLM wrappers from a complete string before parsing.
function stripWrapper(src) {
  let s = src;
  // Markdown fences.
  const fence = s.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fence) s = fence[1];
  // Thinking blocks (DeepSeek / Claude).
  s = s.replace(/<thinking>[\s\S]*?<\/thinking>/g, '');
  s = s.replace(/<thought>[\s\S]*?<\/thought>/g, '');
  // JSONP wrappers.
  s = s.replace(/^[A-Za-z_$][\w$]*\s*\(\s*/, '');
  s = s.replace(/\s*\)\s*$/, '');
  return s.trim();
}

export class JsonStreamParser {
  constructor({ lenient = true, maxDepth = 32, maxStringLength = 10_000_000 } = {}) {
    this.lenient = lenient;
    this.maxDepth = maxDepth;
    this.maxStringLength = maxStringLength;
    this.buf = '';
    this.depth = 0;
    this.inString = false;
    this.stringQuote = null;
    this.escape = false;
    this.complete = false;
    this.value = undefined;
    this.events = [];
  }

  push(chunk) {
    if (this.complete) return;
    this.buf += String(chunk ?? '');
    this._parse();
  }

  end() {
    if (this.complete) return this.value;
    this._parse();
    // Attempt to close any open structures from what we have.
    const repaired = this._attemptClose(this.buf);
    if (repaired !== undefined) {
      this.complete = true;
      this.value = repaired;
    }
    return this.value;
  }

  snapshot() {
    if (this.value !== undefined) return this.value;
    this._parse();
    const repaired = this._attemptClose(this.buf);
    return repaired;
  }

  reset() {
    this.buf = '';
    this.depth = 0;
    this.inString = false;
    this.stringQuote = null;
    this.escape = false;
    this.complete = false;
    this.value = undefined;
    this.events = [];
  }

  // ---------- internal ----------

  _parse() {
    if (this.complete) return;
    const s = this.buf;
    let i = 0;
    let n = s.length;

    // Re-parse from scratch on each push so open structures from earlier
    // chunks can be closed by new data. Reset state for a clean parse.
    this.depth = 0;
    this.inString = false;
    this.stringQuote = null;
    this.escape = false;

    // Scan for the first { or [.
    while (i < n) {
      const c = s[i];
      if (OPEN.has(c)) { this.depth = 1; this._rootType = c; this._start(i); i++; break; }
      if (this.lenient && c === '"') {
        // Could be prose before JSON; skip to find structure.
        i++;
        continue;
      }
      i++;
    }
    if (this.depth === 0) return; // no structure yet

    while (i < n) {
      const c = s[i];
      if (this.inString) {
        if (this.escape) { this.escape = false; i++; continue; }
        if (c === '\\') { this.escape = true; i++; continue; }
        if (c === this.stringQuote) { this.inString = false; this.stringQuote = null; i++; continue; }
        if (c === '\n' || c === '\r') {
          // Unterminated string at newline — tolerant: close string here.
          this.inString = false; this.stringQuote = null;
        }
        i++;
        continue;
      }

      if (WS.has(c)) { i++; continue; }

      if (c === '/' && this.lenient && i + 1 < n && s[i + 1] === '/') {
        i += 2;
        while (i < n && s[i] !== '\n') i++;
        continue;
      }
      if (c === '/' && this.lenient && i + 1 < n && s[i + 1] === '*') {
        i += 2;
        while (i < n - 1 && !(s[i] === '*' && s[i + 1] === '/')) i++;
        i = Math.min(n, i + 2);
        continue;
      }

      if (c === '{' || c === '[') {
        this.depth++;
        i++;
        continue;
      }
      if (c === '}' || c === ']') {
        this.depth--;
        const end = i + 1;
        i++;
        if (this.depth === 0) {
          this.complete = true;
          this.value = this._evaluate(s.slice(this._rootStart, end));
          return;
        }
        continue;
      }

      if (c === '"' || c === "'") {
        this.inString = true;
        this.stringQuote = c;
        i++;
        continue;
      }

      i++;
    }
  }

  _start(i) { this._rootStart = i; }

  _attemptClose(src) {
    // If we have a root and it's structurally balanced enough, try to close.
    if (this.depth === 0) return undefined;
    // Close open strings (tolerant).
    let s = src;
    if (this.inString) {
      // Close at current position; drop escape state.
      s = src;
    }
    // Close open brackets.
    let toClose = this.depth;
    while (toClose-- > 0) {
      const open = this._rootType === '{' ? '}' : ']';
      s += open;
    }
    return this._evaluate(s);
  }

  _evaluate(src) {
    try {
      const v = JSON.parse(src);
      return v;
    } catch {
      // Fall back to tolerant loose parse (from json.mjs logic, inline).
      return parseLoose(src);
    }
  }
}

// Minimal tolerant parser used as fallback for malformed-but-repairable input.
function parseLoose(src) {
  const s = stripWrapper(src);
  if (!s) return undefined;
  let i = 0;
  const n = s.length;
  function skip() {
    while (i < n) {
      const c = s[i];
      if (WS.has(c)) { i++; continue; }
      if (c === '/' && s[i + 1] === '/') { i += 2; while (i < n && s[i] !== '\n') i++; continue; }
      if (c === '/' && s[i + 1] === '*') { i += 2; while (i < n - 1 && !(s[i] === '*' && s[i + 1] === '/')) i++; i = Math.min(n, i + 2); continue; }
      break;
    }
  }
  function value() {
    skip();
    if (i >= n) return null;
    const c = s[i];
    if (c === '{') return object();
    if (c === '[') return array();
    if (c === '"' || c === "'") return str();
    const num = number();
    if (num !== null) return num;
    return literal();
  }
  function object() {
    const obj = {};
    i++; // {
    while (i < n) {
      skip();
      if (i >= n) break;
      if (s[i] === '}') { i++; break; }
      const key = (s[i] === '"' || s[i] === "'") ? str() : bareKey();
      skip();
      if (s[i] === ':' || s[i] === '=') i++;
      const val = value();
      if (key && key !== '__proto__' && key !== 'constructor' && key !== 'prototype') obj[key] = val;
      skip();
      if (i >= n) break;
      if (s[i] === ',') { i++; continue; }
      if (s[i] === '}' || s[i] === ']') { i++; break; }
      i++; // skip stray punctuation
    }
    return obj;
  }
  function array() {
    const arr = [];
    i++; // [
    while (i < n) {
      skip();
      if (i >= n) break;
      if (s[i] === ']' || s[i] === '}') { i++; break; }
      arr.push(value());
      skip();
      if (i >= n) break;
      if (s[i] === ',') { i++; continue; }
      if (s[i] === ']' || s[i] === '}') { i++; break; }
      i++;
    }
    return arr;
  }
  function str() {
    const quote = s[i++];
    let out = '';
    while (i < n) {
      const c = s[i];
      if (c === '\\') { i += 2; if (i < n) out += s[i - 1]; continue; }
      if (c === quote) { i++; return out; }
      out += c; i++;
    }
    return out;
  }
  function bareKey() {
    const start = i;
    while (i < n) {
      const c = s[i];
      if (c === ':' || c === '=' || WS.has(c) || c === ',' || c === '}' || c === '{' || c === '[' || c === ']') break;
      i++;
    }
    return s.slice(start, i).replace(/^['"]|['"]$/g, '');
  }
  function number() {
    const rest = s.slice(i);
    const m = rest.match(/^[+-]?(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/);
    if (!m) return null;
    i += m[0].length;
    const v = Number(m[0]);
    return Number.isFinite(v) ? v : null;
  }
  function literal() {
    const rest = s.slice(i);
    const m = rest.match(/^[A-Za-z_$][A-Za-z0-9_$-]*/);
    if (!m) { i++; return null; }
    i += m[0].length;
    const word = m[0].toLowerCase();
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (word === 'null' || word === 'undefined' || word === 'nan' || word === 'infinity') return null;
    return m[0];
  }
  skip();
  if (i >= n) return undefined;
  if (s[i] === '{') return object();
  if (s[i] === '[') return array();
  return undefined;
}

// Convenience: parse a complete (possibly malformed) string and return value or undefined.
export function parsePartial(src) {
  const p = new JsonStreamParser();
  p.push(src);
  return p.end();
}

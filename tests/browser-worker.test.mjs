import test from 'node:test';
import assert from 'node:assert/strict';
import { createStubBrowserWorker, checkBrowserUrlPolicy } from '../lib/research/browser-worker.mjs';
import { validateBrowserWorker } from '../lib/contracts.mjs';

const HTML = '<html><head><title>Budget Laptops</title></head><body>'
  + '<h1>Findings</h1><p>According to the report data, tested models vary widely.</p>'
  + '<a href="https://www.nasa.gov/study">Full study</a> '
  + '<a href="/relative/page">Relative</a> '
  + '<a href="https://www.nasa.gov/study">Duplicate</a>'
  + '<script>steal()</script></body></html>';

const stubFetcher = async (url) => ({ url, ok: true, content: HTML, contentType: 'text/html' });

test('stub worker satisfies the browser worker contract', () => {
  const worker = createStubBrowserWorker({ allowlist: ['nasa.gov'], fetchFn: stubFetcher });
  assert.equal(validateBrowserWorker(worker).ok, true);
});

test('fetchPage returns a structured evidence bundle for allowlisted hosts', async () => {
  const worker = createStubBrowserWorker({ allowlist: ['nasa.gov'], fetchFn: stubFetcher });
  const evidence = await worker.fetchPage('https://www.nasa.gov/laptop-study');
  assert.equal(evidence.title, 'Budget Laptops');
  assert.match(evidence.text, /tested models vary widely/);
  assert.ok(!evidence.text.includes('steal()'), 'script content stripped');
  assert.equal(evidence.links.length, 2, 'links deduped and resolved');
  assert.equal(evidence.links[1].url, 'https://www.nasa.gov/relative/page');
  assert.match(evidence.retrievedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(evidence.via, 'stub-fetcher');
  await worker.close();
});

test('policy denies by default and re-checks every request', async () => {
  const worker = createStubBrowserWorker({ allowlist: ['nasa.gov'], fetchFn: stubFetcher });
  await assert.rejects(worker.fetchPage('https://evil.example/phish'), (e) => e.code === 'BROWSER_NOT_ALLOWLISTED');
  const noAllow = createStubBrowserWorker({ allowlist: [], fetchFn: stubFetcher });
  await assert.rejects(noAllow.fetchPage('https://www.nasa.gov/laptop-study'), (e) => e.code === 'BROWSER_NOT_ALLOWLISTED');
});

test('policy denies private, link-local, metadata and credential URLs', () => {
  const allow = ['nasa.gov', '169.254.169.254', '127.0.0.1', 'localhost'];
  assert.equal(checkBrowserUrlPolicy('http://169.254.169.254/latest/meta-data/', allow).code, 'BROWSER_DESTINATION_DENIED');
  assert.equal(checkBrowserUrlPolicy('http://127.0.0.1:11434/api', allow).code, 'BROWSER_DESTINATION_DENIED');
  assert.equal(checkBrowserUrlPolicy('http://localhost:3000/', allow).code, 'BROWSER_DESTINATION_DENIED');
  assert.equal(checkBrowserUrlPolicy('http://10.0.0.5/', allow).code, 'BROWSER_DESTINATION_DENIED');
  assert.equal(checkBrowserUrlPolicy('file:///etc/passwd', allow).code, 'BROWSER_SCHEME_DENIED');
  assert.equal(checkBrowserUrlPolicy('https://user:pass@www.nasa.gov/x', allow).code, 'BROWSER_URL_DENIED');
  assert.equal(checkBrowserUrlPolicy('https://www.nasa.gov/x', allow), null);
  assert.equal(checkBrowserUrlPolicy('not a url', allow).code, 'BROWSER_URL_INVALID');
});

test('closed worker refuses further fetches; search is explicitly unsupported', async () => {
  const worker = createStubBrowserWorker({ allowlist: ['nasa.gov'], fetchFn: stubFetcher });
  await worker.close();
  await assert.rejects(worker.fetchPage('https://www.nasa.gov/x'), (e) => e.code === 'BROWSER_WORKER_CLOSED');
  await assert.rejects(worker.search('laptops'), (e) => e.code === 'BROWSER_SEARCH_UNSUPPORTED');
});

test('fetcher failure surfaces as BROWSER_FETCH_FAILED without fabricating content', async () => {
  const failing = async (url) => ({ url, ok: false, error: 'dns failed' });
  const worker = createStubBrowserWorker({ allowlist: ['nasa.gov'], fetchFn: failing });
  await assert.rejects(worker.fetchPage('https://www.nasa.gov/x'), (e) => e.code === 'BROWSER_FETCH_FAILED' && /dns failed/.test(e.message));
});

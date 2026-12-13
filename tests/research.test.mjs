import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchWebContent, isTextContent } from '../lib/research/web-fetch.mjs';
import { filterWebContent, filterBatch } from '../lib/research/filtration.mjs';

test('fetchWebContent rejects non-http(s) urls', async () => {
  const r = await fetchWebContent('file:///etc/passwd');
  assert.equal(r.ok, false);
  assert.match(r.error, /http\(s\)/);
});

test('fetchWebContent rejects malformed urls', async () => {
  const r = await fetchWebContent('not-a-url');
  assert.equal(r.ok, false);
});

test('isTextContent detects text mime types', () => {
  assert.equal(isTextContent('text/html'), true);
  assert.equal(isTextContent('text/plain'), true);
  assert.equal(isTextContent('application/json'), true);
  assert.equal(isTextContent('image/png'), false);
  assert.equal(isTextContent('application/pdf'), false);
  assert.equal(isTextContent(''), false);
});

test('filterWebContent passes reliable domain with substantial content', () => {
  const result = filterWebContent({
    url: 'https://nasa.gov/article',
    ok: true,
    content: 'NASA published a report on January 15, 2024. According to the study, the data shows clear trends. The research was authored by the team and published in a journal.',
  });
  assert.equal(result.ok, true);
  assert.equal(result.pass, true);
  assert.ok(result.score >= 0.5);
  assert.equal(result.reason, 'pass');
});

test('filterWebContent fails low-credibility domain', () => {
  const result = filterWebContent({
    url: 'https://random-blog.example.com/post',
    ok: true,
    content: 'Hi there. This is a short post.',
  });
  assert.equal(result.ok, true);
  assert.equal(result.pass, false);
  assert.match(result.reason, /low-credibility/);
  assert.ok(result.score < 0.5);
});

test('filterWebContent fails thin content', () => {
  const result = filterWebContent({
    url: 'https://reuters.com/short',
    ok: true,
    content: 'Short.',
  });
  assert.equal(result.ok, true);
  assert.equal(result.pass, false);
  assert.match(result.reason, /thin/);
});

test('filterWebContent fails sensationalist content', () => {
  const result = filterWebContent({
    url: 'https://random-blog.example.com/article',
    ok: true,
    content: 'SHOCKING miracle cure they dont want you to know. Doctors hate this trick. 100% guaranteed.',
  });
  assert.equal(result.ok, true);
  assert.equal(result.pass, false);
  assert.ok(result.score < 0.5);
  assert.ok(result.reason.includes('sensationalist') || result.reason.includes('low-credibility'));
});

test('filterWebContent fails fetch error', () => {
  const result = filterWebContent({
    url: 'https://example.com',
    ok: false,
    error: 'egress denied: example.com not in allowlist',
  });
  assert.equal(result.ok, false);
  assert.equal(result.pass, false);
  assert.equal(result.score, 0);
  assert.match(result.reason, /egress denied/);
});

test('filterBatch processes multiple results', () => {
  const results = [
    { url: 'https://nasa.gov/a', ok: true, content: 'NASA report from January 15, 2024. According to sources, the research data is clear.' },
    { url: 'https://spam.example.com/b', ok: true, content: 'SHOCKING miracle cure they dont want you to know!' },
    { url: 'https://example.com/c', ok: false, error: 'blocked' },
  ];
  const batch = filterBatch(results);
  assert.equal(batch.length, 3);
  assert.equal(batch[0].pass, true);
  assert.equal(batch[1].pass, false);
  assert.equal(batch[2].pass, false);
});

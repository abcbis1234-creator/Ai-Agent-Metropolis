import test from 'node:test';
import assert from 'node:assert/strict';
import { JsonStreamParser, parsePartial } from '../lib/json-stream.mjs';

test('parsePartial handles clean JSON object', () => {
  const v = parsePartial('{"name":"alice","age":30}');
  assert.deepEqual(v, { name: 'alice', age: 30 });
});

test('parsePartial strips markdown fences', () => {
  const v = parsePartial('```json\n{"a":1}\n```');
  assert.deepEqual(v, { a: 1 });
});

test('parsePartial strips thinking blocks', () => {
  const v = parsePartial('<thinking>some thought</thinking>\n{"result":"ok"}');
  assert.deepEqual(v, { result: 'ok' });
});

test('parsePartial tolerates trailing commas', () => {
  const v = parsePartial('{"a":1,"b":2,}');
  assert.deepEqual(v, { a: 1, b: 2 });
});

test('parsePartial tolerates single quotes', () => {
  const v = parsePartial("{'a':'b'}");
  assert.deepEqual(v, { a: 'b' });
});

test('parsePartial tolerates unquoted keys', () => {
  const v = parsePartial('{name: "alice"}');
  assert.deepEqual(v, { name: 'alice' });
});

test('parsePartial tolerates truncation (open object)', () => {
  const v = parsePartial('{"a":1,');
  assert.deepEqual(v, { a: 1 });
});

test('parsePartial returns undefined for non-JSON prose', () => {
  const v = parsePartial('just some prose text');
  assert.equal(v, undefined);
});

test('JsonStreamParser push returns value incrementally', () => {
  const p = new JsonStreamParser();
  p.push('{"a":1,');
  assert.equal(p.value, undefined);
  p.push('"b":2}');
  assert.deepEqual(p.value, { a: 1, b: 2 });
  assert.equal(p.complete, true);
});

test('JsonStreamParser snapshot works before completion', () => {
  const p = new JsonStreamParser();
  p.push('{"a":1,');
  const snap = p.snapshot();
  assert.deepEqual(snap, { a: 1 });
});

test('JsonStreamParser handles nested arrays', () => {
  const p = new JsonStreamParser();
  p.push('[1, [2, 3],');
  p.push('{"x":true}]');
  assert.deepEqual(p.value, [1, [2, 3], { x: true }]);
});

test('parsePartial handles numbers and booleans', () => {
  assert.deepEqual(parsePartial('{n: 42, f: true, b: null}'), { n: 42, f: true, b: null });
});

test('parsePartial repairs NaN/Infinity to null', () => {
  assert.deepEqual(parsePartial('{n: NaN}'), { n: null });
  assert.deepEqual(parsePartial('{n: Infinity}'), { n: null });
});

test('parsePartial returns undefined for non-JSON prose', () => {
  assert.equal(parsePartial('just some prose text'), undefined);
  assert.equal(parsePartial('no structure here'), undefined);
});

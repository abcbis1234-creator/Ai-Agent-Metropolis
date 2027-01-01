#!/usr/bin/env node
// Trusted examiner CLI only. Never imported by the application server or a
// candidate agent. Use a separate local directory, not the public repository.
import { constants } from 'node:fs';
import { mkdir, open, realpath, lstat } from 'node:fs/promises';
import { dirname, basename, join, relative, resolve, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseExactJson } from '../lib/evaluation/ground-truth.mjs';
import { createExam, examPacket, gradeExam } from '../lib/evaluation/private-exam.mjs';

const REPO = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const LIMIT = 64 * 1024;
function outsideRepo(dir) {
  const rel = relative(REPO, dir);
  if (!rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))) {
    throw Error('Exam workspace must be outside the repository');
  }
}
async function privateDir(path) {
  const dir = await realpath(path);
  outsideRepo(dir);
  const info = await lstat(dir);
  if (!info.isDirectory() || (process.platform !== 'win32' && (info.mode & 0o077))) {
    throw Error('Exam workspace must be a private directory (0700)');
  }
  return dir;
}
async function readJson(path, privateFile = false) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > LIMIT || (privateFile && process.platform !== 'win32' && (info.mode & 0o077))) {
      throw Error('Invalid exam file size, type or permissions');
    }
    // Read one byte beyond the limit; do not allocate based on untrusted size.
    const buffer = Buffer.alloc(LIMIT + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > LIMIT) throw Error('Exam file exceeds 64 KiB');
    return parseExactJson(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, offset)), { allowFence: false });
  } finally { await handle.close(); }
}

async function writeOnce(dir, name, data) {
  // Atomic exclusive creation; a partial file after a crash is deliberately
  // not overwritten. A trusted examiner must reconcile before new work.
  const path = join(dir, name);
  const handle = await open(path, 'wx', 0o600);
  try {
    await handle.writeFile(JSON.stringify(data, null, 2) + '\n', 'utf8');
    await handle.sync();
  } finally { await handle.close(); }
  if (process.platform !== 'win32') {
    const directory = await open(dir, 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  }
}

async function create(path, label, curriculum = 'binary-search') {
  const plan = createExam(label, Date.now(), curriculum);
  const packet = examPacket(plan);
  const abs = resolve(path);
  const dir = join(await realpath(dirname(abs)), basename(abs));
  outsideRepo(dir);
  // Exclusive creation avoids replacing prior exams or accepting pre-created
  // paths or symlinks. The parent must belong to the trusted examiner.
  await mkdir(dir, { mode: 0o700 });
  await privateDir(dir);
  await writeOnce(dir, 'private-plan.json', plan);
  await writeOnce(dir, 'questions.json', packet);
  console.log(JSON.stringify({ examId: plan.examId, planHash: packet.planHash, expiresAt: packet.expiresAt, questions: packet.questions.length, shareOnly: 'questions.json' }, null, 2));
}

async function score(path, submittedPath) {
  const dir = await privateDir(path);
  // A prior receipt (even an interrupted write) is a consumed attempt.
  try {
    await lstat(join(dir, 'receipt.json'));
    throw Error('Exam already consumed; inspect receipt privately');
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const plan = await readJson(join(dir, 'private-plan.json'), true);
  const packet = await readJson(join(dir, 'questions.json'), true);
  const submission = await readJson(resolve(submittedPath));
  const result = gradeExam(plan, packet, submission);
  // Concurrent scoring may compute twice, but only one receipt is accepted
  // and nothing is published before its durable write succeeds.
  await writeOnce(dir, 'receipt.json', result);
  console.log(JSON.stringify(result, null, 2));
}

async function main() {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === '--help' || mode === '-h') {
    console.log('node scripts/private-exam.mjs create <new-private-directory-outside-repo> <candidate-label> [binary-search|python-fundamentals|program-construction]\nnode scripts/private-exam.mjs score <private-directory> <submission.json>\nShare only questions.json. No provider calls, signing or certification.');
    return;
  }
  if (mode === 'create' && [2, 3].includes(args.length)) return create(...args);
  if (mode === 'score' && args.length === 2) return score(...args);
  throw Error('Invalid arguments; use --help');
}

main().catch(error => {
  // Do not dump plans, raw answers, submitted paths or stack traces to logs.
  const msg = error.code === 'EEXIST' ? 'Exam path or receipt already exists'
    : error.code ? 'Exam filesystem operation failed (' + error.code + ')' : error.message;
  console.error('Private exam failed: ' + msg);
  process.exitCode = 1;
});

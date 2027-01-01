// Shared restricted-language grammar and case execution. The practice and
// private examiner supply independent case sets and expected-output oracles.
import { parseExactJson } from '../evaluation/ground-truth.mjs';
import { compileProgram, ProgramError } from './mini-python.mjs';

export const PROGRAM_LANGUAGE = [
  'Write only a function BODY, with no def line and the outermost statements at column 0.',
  'Supported statements: name = expression, return integer_expression, if condition: with optional else:, for name in values: (iterate a list). Indent each nested block by exactly 4 spaces.',
  'Expressions: bounded integer literals and variables, True/False, len(list), parentheses, + - * // %, == != < <= > >=, and/or/not with boolean operands. No chained comparisons, indexing, imports, other function calls, strings, comments, while, or arbitrary Python.',
  'Maximum 1600 ASCII bytes, 32 nonblank lines, 3 nested blocks, 1500 evaluation operations per case. Return an integer on every path. Do not hard-code the examples.',
  'Respond with one JSON object with exactly the key "body", a string containing the function body (use escaped newline characters).',
].join('\n');

export function gradeProgramCases(answer, cases, publicCount, oracle) {
  let parsed, run;
  const counts = { publicPassed: 0, publicTotal: publicCount, hiddenPassed: 0, hiddenTotal: cases.length - publicCount };
  try { parsed = parseExactJson(answer); }
  catch { return { pass: false, reason: 'invalid_exact_json', ...counts }; }
  if (Object.keys(parsed).length !== 1 || !Object.hasOwn(parsed, 'body') || typeof parsed.body !== 'string') {
    return { pass: false, reason: 'invalid_exact_json', ...counts };
  }
  try { run = compileProgram(parsed.body); }
  catch (error) {
    if (!(error instanceof ProgramError)) throw error;
    return { pass: false, reason: 'invalid_program', programError: error.code, ...counts };
  }
  let programError;
  for (const [i, input] of cases.entries()) {
    let output;
    try { output = run(input); }
    catch (error) {
      if (!(error instanceof ProgramError)) throw error;
      programError ??= error.code;
      continue;
    }
    if (output === oracle(input)) {
      if (i < publicCount) counts.publicPassed++;
      else counts.hiddenPassed++;
    }
  }
  const pass = counts.publicPassed === publicCount && counts.hiddenPassed === cases.length - publicCount;
  return { pass, reason: pass ? 'all_cases_passed' : programError ? 'program_runtime_error' : 'incorrect_output',
    ...(programError ? { programError } : {}), ...counts };
}

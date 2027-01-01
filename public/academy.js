// Same-origin session authentication; no API credentials are stored or requested here.
const $ = id => document.getElementById(id);
const ui = Object.fromEntries(['citizen', 'track', 'curriculum', 'lesson', 'model-controls', 'model-status', 'model-attempt', 'model-discard', 'refresh', 'create-citizen', 'name', 'status', 'topics', 'topic-title', 'phase', 'goal', 'start', 'answer-form', 'prompt', 'answer-label', 'answer', 'feedback', 'history-title', 'history'].map(id => [id, $(id)]));
let overview = null, selected = null, busy = false;
const phaseNames = { diagnostic: 'Diagnostic', practice: 'Guided practice', transfer: 'Fresh transfer', practice_complete: 'Practice complete', attempt_limit: 'Attempt limit reached' };
const active = () => overview?.topics.find(topic => topic.id === selected);
const modelTrack = () => ui.track.value === 'model';
const base = () => '/api/citizens/' + encodeURIComponent(ui.citizen.value) + '/academy' + (modelTrack() ? '/model' : '');
const endpoint = action => base() + '/' + encodeURIComponent(selected) + '/' + action;

async function api(url, body) {
  const response = await fetch(url, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw Error(response.status === 401 ? 'Log in on the Metropolis home page, then refresh Academy.' : result.detail ?? result.error ?? 'Request failed');
  return result;
}

function render() {
  const topic = active();
  ui.topics.replaceChildren();
  for (const t of overview?.topics ?? []) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'topic'; button.disabled = busy;
    button.setAttribute('aria-pressed', String(t.id === selected));
    const label = document.createElement('strong'); label.textContent = t.title;
    const caption = document.createElement('small'); caption.textContent = 'Practice level ' + t.practiceLevel + '/5 · ' + (phaseNames[t.phase] ?? t.phase);
    const meter = document.createElement('progress'); meter.max = 5; meter.value = t.practiceLevel; meter.setAttribute('aria-label', t.title + ' practice level');
    button.append(label, caption, meter);
    button.addEventListener('click', () => { selected = t.id; ui.answer.value = ''; ui.feedback.textContent = ''; render(); });
    ui.topics.append(button);
  }
  ui['topic-title'].textContent = topic?.title ?? 'Select a topic';
  ui.phase.textContent = topic ? phaseNames[topic.phase] ?? topic.phase : '';
  ui.goal.textContent = topic?.goal ?? 'Choose or create a citizen to begin.';
  ui.lesson.textContent = topic?.lesson ?? '';
  // Show concept notes only during guided practice, never during diagnostics or transfer.
  ui.lesson.hidden = !topic?.lesson || topic.phase !== 'practice';
  ui.start.hidden = !topic || !!topic.question || ['practice_complete', 'attempt_limit'].includes(topic.phase);
  const programBody = topic?.submissionFormat === 'program_body';
  ui['answer-label'].textContent = programBody ? 'Function body (restricted Python)' : 'JSON answer';
  ui.answer.maxLength = programBody ? 1600 : 4096;
  ui.answer.rows = programBody ? 10 : 5;
  ui.answer.placeholder = programBody ? 'Enter the function body, without def. Indent nested blocks by four spaces.' : 'Enter the requested JSON object';
  ui['answer-form'].hidden = !topic?.question || modelTrack();
  ui.prompt.hidden = !topic?.question;
  ui['model-controls'].hidden = !modelTrack() || !topic?.question;
  const reservation = topic?.modelAttempt;
  ui['model-attempt'].hidden = !!reservation;
  ui['model-discard'].hidden = !topic?.question;
  ui['model-status'].textContent = reservation?.status === 'failed'
    ? 'Not graded: ' + reservation.reason + '. Discard and start a fresh exercise.'
    : reservation?.status === 'in_flight'
      ? 'Reserved or interrupted. Refresh to check the outcome; discard only after the request has stopped.'
      : 'One governed exercise, with permitted fallback before output. No simulated answers. Progress measures practice, not model training or certification.';
  ui.prompt.textContent = topic?.question?.prompt ?? '';
  ui['history-title'].hidden = !topic?.history.length;
  ui.history.replaceChildren();
  for (const entry of (topic?.history ?? []).slice().reverse()) {
    const li = document.createElement('li');
    li.textContent = (entry.pass ? 'Passed' : 'Not passed') + ' · ' + (phaseNames[entry.phase] ?? entry.phase) + ' · Level ' + entry.levelAfter
      + (Number.isInteger(entry.hiddenTotal) ? ' · ' + (entry.publicPassed + entry.hiddenPassed) + '/' + (entry.publicTotal + entry.hiddenTotal) + ' cases' : '')
      + (entry.provenance ? ' · Requested ' + entry.provenance.provider + '/' + entry.provenance.model : '');
    ui.history.append(li);
  }
  for (const control of [ui.citizen, ui.track, ui.curriculum, ui['model-attempt'], ui['model-discard'], ui.refresh, ui.name, ui.start, ui.answer, ...ui['create-citizen'].querySelectorAll('button'), ...ui['answer-form'].querySelectorAll('button')]) control.disabled = busy;
}

async function action(fn) {
  if (busy) return;
  busy = true; ui.status.textContent = ''; render();
  try { await fn(); }
  catch (error) { ui.status.textContent = error.message; }
  finally { busy = false; render(); }
}

async function loadOverview() {
  overview = null;
  if (!ui.citizen.value) { selected = null; return; }
  overview = await api(base() + '?curriculum=' + encodeURIComponent(ui.curriculum.value));
  // Registry is server-owned; new curricula become selectable without JS edits.
  const chosen = overview.curriculumId;
  ui.curriculum.replaceChildren(...overview.curricula.map(c => new Option(c.title, c.id)));
  ui.curriculum.value = chosen;
  if (!overview.topics.some(t => t.id === selected)) selected = overview.topics[0]?.id ?? null;
}

async function loadCitizens(preferred = ui.citizen.value) {
  const { citizens } = await api('/api/citizens');
  ui.citizen.replaceChildren();
  if (!citizens.length) {
    const option = new Option('No citizens yet', ''); ui.citizen.add(option);
  } else for (const c of citizens) ui.citizen.add(new Option(c.name, c.id));
  if (citizens.some(c => c.id === preferred)) ui.citizen.value = preferred;
  await loadOverview();
}

function replaceTopic(progress) {
  overview.topics = overview.topics.map(t => t.id === progress.topicId ? { ...t, ...progress } : t);
}

ui.refresh.addEventListener('click', () => action(async () => { ui.answer.value = ''; ui.feedback.textContent = ''; await loadCitizens(); }));
ui.curriculum.addEventListener('change', () => action(async () => { ui.answer.value = ''; ui.feedback.textContent = ''; await loadOverview(); }));
ui.track.addEventListener('change', () => action(async () => { ui.answer.value = ''; ui.feedback.textContent = ''; await loadOverview(); }));
ui.citizen.addEventListener('change', () => action(async () => { ui.answer.value = ''; ui.feedback.textContent = ''; await loadOverview(); }));
ui['create-citizen'].addEventListener('submit', event => {
  event.preventDefault();
  action(async () => {
    const citizen = await api('/api/citizens', { name: ui.name.value.trim(), role: 'builder' });
    ui.name.value = ''; ui.answer.value = ''; ui.feedback.textContent = '';
    await loadCitizens(citizen.id);
  });
});
ui.start.addEventListener('click', () => action(async () => {
  replaceTopic(await api(endpoint('start'), {}));
  ui.answer.value = ''; ui.feedback.textContent = '';
}));
ui['answer-form'].addEventListener('submit', event => {
  event.preventDefault();
  action(async () => {
    const { result, progress } = await api(endpoint('submit'), { questionId: active().question.id, answer: active().submissionFormat === 'program_body' ? JSON.stringify({ body: ui.answer.value }) : ui.answer.value });
    replaceTopic(progress); ui.feedback.textContent = result.feedback; ui.answer.value = '';
  });
});
ui['model-attempt'].addEventListener('click', () => action(async () => {
  const { result, progress } = await api(endpoint('attempt'), { questionId: active().question.id });
  replaceTopic(progress);
  ui.feedback.textContent = result ? result.feedback + ' Requested model: ' + result.provenance.provider + '/' + result.provenance.model : 'No grade recorded.';
}));
ui['model-discard'].addEventListener('click', () => action(async () => {
  replaceTopic(await api(endpoint('discard'), { questionId: active().question.id }));
  ui.feedback.textContent = 'Exercise discarded without a grade. Start a fresh exercise.';
}));
action(loadCitizens);

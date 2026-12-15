// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: AGPL-3.0-or-later

// The scan walk: setup, then one screen per switch, then a summary.
// The phone creates the scan (outbox.js uploads it). From then on the probe does the
// reading and writes each stop, device and cable to PocketBase itself; this page
// follows along through PocketBase realtime: the probe's `state` moves the steps,
// and the scan's records fill in the names and where to go next.

const MINUTE = 60 * 1000;      // milliseconds, the unit Date.now() uses

const me = requireLogin();

// Filled by init() from PocketBase.
let buildings = [];   // { id, name }
let probes = [];      // { id, name, last_seen }

// The steps listed under the ask, the same for every stop.
const STEPS = ['console found', 'logged in', 'identified', 'neighbors read', 'done'];

// The states of one stop, in order: the values of probes.state the probe sets.
//   step:    the line of STEPS it is on
//   working: the probe is busy on that step (● pulsing); otherwise the step has just finished (✓)
//   ask:     what the screen says; "identified" says the switch's name instead
const STATES = [
  { id: 'waiting',    step: 0, working: true,  ask: "plug the rollover cable into the switch's console port." },
  { id: 'login',      step: 1, working: true,  ask: 'logging in…' },
  { id: 'identified', step: 2, working: false, ask: '' },
  { id: 'reading',    step: 3, working: true,  ask: 'reading neighbors…' },
  { id: 'done',       step: 4, working: false, ask: 'unplug and go to the next switch.' },
];

// A device name that never breaks at its hyphens.
function dev(name) {
  const span = document.createElement('span');
  span.className = 'dev';
  span.textContent = name;
  return span;
}

// Failures and findings replace the ask and keep the step list (docs/design.md, "The scan walk").
//   state:   where the stop is when it happens
//   mark:    how that step is shown: failed ✕, finding ◆, stale ▲
//   ask:     text, and device names from dev()

// Failures and findings the probe reports (docs/design.md, "The scan walk").
//   mark: how that step is shown: failed ✕, finding ◆
//   step: the line of STEPS it is shown on
//   ask:  replaces the ask, for failures only; a finding keeps the stop going
const CASES = {
  failed: {
    mark: 'failed', step: 1,
    ask: "that password didn't work. check the console password in the probe's settings, or go to the next switch.",
  },
  session_open: { mark: 'finding', step: 1, note: 'session left open' },
  cdp_off:      { mark: 'finding', step: 3, note: 'CDP off' },
};

// How each step is drawn, and the word a screen reader says instead of the glyph.
const MARKS = {
  done:    { glyph: '✓', word: 'done' },
  now:     { glyph: '●', word: 'in progress' },
  todo:    { glyph: '○', word: 'to do' },
  failed:  { glyph: '✕', word: 'failed' },
  finding: { glyph: '◆', word: 'finding' },
  stale:   { glyph: '▲', word: 'already scanned' },
};

// Everything the walk knows so far.
const walk = {
  building: '',     // its name
  isNew: false,     // added during this walk, not in the database yet
  where: '',        // only for a new building
  probe: '',
  mode: 'one',      // console password: one for all, from the probe's settings
  state: 'waiting', // the probe's state, as it last reported it
};

// The scan's records as the probe uploads them, read back from PocketBase.
const live = { stops: [], devices: [], links: [], findings: [] };


// The scan as it goes to PocketBase (docs/schema.md, "On the phone"), made at `start scan`.
// Saved to this phone after every change; uploaded after each stop and at the end.
let scan = null;

// Uploads run one at a time, in order. A failed one just waits for the next try:
// everything is on the phone, and the buildings page tries again too.
let sending = Promise.resolve();
function save() {
  outbox.save(scan).catch(err => console.error('could not keep the scan on this phone:', err));
}
function send() {
  sending = sending
    .then(() => outbox.save(scan))
    .then(() => outbox.upload(scan))
    .catch(err => console.warn('upload stopped, will retry:', err));
  return sending;
}

// ---- Parked: the phone recording stops itself ----
// Before the probe could write to PocketBase, the phone kept every stop, device and
// cable in `scan` and outbox.js uploaded them. Nothing calls these while the probe
// uploads directly; they stay for the offline (basement) version after the midterm.

// A stop's record by its number, made the first time something happens at it.
function stopRecord(number) {
  let stop = scan.stops.find(s => s.number === number);
  if (!stop) {
    stop = { id: outbox.newId(), number, result: '', raw: '' };
    scan.stops.push(stop);
  }
  return stop;
}

// A device by its CDP id, made the first time it's seen or heard of.
function deviceRecord(deviceId) {
  let device = scan.devices.find(d => d.device_id === deviceId);
  if (!device) {
    device = { id: outbox.newId(), device_id: deviceId, platform: '', version: '', mgmt_ip: '', capabilities: '', stop: '' };
    scan.devices.push(device);
  }
  return device;
}

// The switch at stop `number` confirms itself, and reports its neighbors and the cables to them.
//   sw: { name, domain, platform, version, ip, capabilities, neighbors: [{ name, port, remote }] }
function recordSwitch(sw, number) {
  const stop = stopRecord(number);
  stop.result = 'done';
  const self = deviceRecord(sw.name + '.' + sw.domain);
  Object.assign(self, { platform: sw.platform, version: sw.version, mgmt_ip: sw.ip, capabilities: sw.capabilities, stop: stop.id });
  for (const n of sw.neighbors) {
    const neighbor = deviceRecord(n.name);   // heard: no stop until a stop confirms it
    if (!scan.links.some(l => l.device === self.id && l.local_port === n.port)) {
      scan.links.push({ id: outbox.newId(), device: self.id, local_port: n.port, neighbor: neighbor.id, remote_port: n.remote, native_vlan: 1 });
    }
  }
}

// plural(1, 'scan', 'scans') -> "1 scan", plural(3, 'scan', 'scans') -> "3 scans"
function plural(n, one, many) {
  return n + ' ' + (n === 1 ? one : many);
}

// "3h ago", the short form from buildings.js.
function ago(date) {
  const seconds = (Date.now() - date.getTime()) / 1000;
  for (const [unit, size] of [['day', 86400], ['hour', 3600], ['minute', 60]]) {
    const n = Math.floor(seconds / size);
    if (n >= 1) return n + unit[0] + ' ago';
  }
  return 'just now';
}

// Probes check in with the server regularly. Silent for 2 minutes = offline.
function isOnline(probe) {
  return Date.now() - probe.last_seen.getTime() < 2 * MINUTE;
}

// A symbol that screen readers skip, because the word next to it says the same thing.
function icon(symbol) {
  const span = document.createElement('span');
  span.setAttribute('aria-hidden', 'true');
  span.textContent = symbol;
  return span;
}

// Adds one "label  value" line to a <dl>.
function addRow(dl, label, value) {
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = label;
  dd.textContent = value;
  dl.append(dt, dd);
  return dd;
}


// The switch a stop confirmed: the device whose stop is that stop.
function deviceAt(stop) {
  return stop ? live.devices.find(d => d.stop === stop.id) : undefined;
}

// Neighbors heard that no stop has visited yet, each with where it was first heard:
// the device that reported it and that device's port.
function unvisited() {
  const list = [];
  for (const d of live.devices) {
    if (d.stop) continue;
    const link = live.links.find(l => l.neighbor === d.id);
    const from = link && live.devices.find(x => x.id === link.device);
    list.push({ name: d.device_id, from, port: link ? link.local_port : '' });
  }
  return list;
}

// ---- Screens ----

const screens = [
  document.getElementById('setup'),
  document.getElementById('stop'),
  document.getElementById('summary'),
];

// Shows one screen and moves focus to its top, so keyboard and screen reader users start there.
function show(id) {
  for (const screen of screens) screen.hidden = screen.id !== id;
  document.querySelector('#' + id + ' [tabindex="-1"]').focus();
}

// ---- 1. Setup ----

const setupForm = document.getElementById('setup-form');

const picker = document.getElementById('picker');
const picked = document.getElementById('picked');
const buildingFilter = document.getElementById('building-filter');
const buildingList = document.getElementById('building-list');
const buildingNone = document.getElementById('building-none');
const addButton = document.getElementById('add-building');
const whereField = document.getElementById('where-field');

// One radio per building, A to Z. A new building's value is 'new'.
function buildingChoice(id, name, isNew) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  label.className = 'choice';
  label.dataset.name = name;   // what the filter matches against, and the name shown when picked
  input.type = 'radio';
  input.name = 'building';
  input.value = id;
  label.append(input, ' ' + name);
  if (isNew) {
    const tag = document.createElement('span');
    tag.className = 'new';
    tag.textContent = ' · new';
    label.append(tag);
  }
  return label;
}


function chosenBuilding() {
  return buildingList.querySelector('input:checked');   // null until one is picked
}

// The closed accordion's line shows the pick. A new building also gets the "where" field.
function updatePicked() {
  const chosen = chosenBuilding();
  picked.textContent = chosen ? chosen.parentElement.textContent.trim() : 'choose a building';
  picked.classList.toggle('placeholder', !chosen);
  whereField.hidden = !chosen || chosen.value !== 'new';
}

// Hides buildings whose name doesn't contain the typed text. Nothing left: offer to add it.
function filterBuildings() {
  const query = buildingFilter.value.trim();
  let shown = 0;
  for (const label of buildingList.children) {
    label.hidden = !label.dataset.name.toLowerCase().includes(query.toLowerCase());
    if (!label.hidden) shown++;
  }
  const offer = query !== '' && shown === 0;
  buildingNone.hidden = !offer;
  addButton.hidden = !offer;
  buildingNone.textContent = offer ? `no building matches "${query}".` : '';
  addButton.textContent = `add "${query}"`;
}

// A building no one has scanned yet. It is saved together with the scan, not now,
// so it works offline too.
function addBuilding(name) {
  const old = buildingList.querySelector('input[value="new"]');
  if (old) old.parentElement.remove();   // one new building per scan
  const label = buildingChoice('new', name, true);
  buildingList.prepend(label);
  label.querySelector('input').checked = true;
  buildingFilter.value = '';
  filterBuildings();
  updatePicked();
  picker.open = false;
  document.getElementById('where').focus();   // the next thing to fill in
}

buildingFilter.addEventListener('input', filterBuildings);
// Enter in the filter would send the whole form; here it means "add what I typed".
buildingFilter.addEventListener('keydown', event => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  if (!addButton.hidden) addBuilding(buildingFilter.value.trim());
});
addButton.addEventListener('click', () => addBuilding(buildingFilter.value.trim()));
buildingList.addEventListener('change', updatePicked);

// A tap on a building closes the accordion. Arrow keys pick too, but their clicks
// have detail 0, so the list stays open while the keyboard moves through it.
buildingList.addEventListener('click', event => {
  if (event.detail > 0 && event.target.closest('label')) {
    picker.open = false;
    picker.querySelector('summary').focus();
  }
});

// Loads buildings and probes, and fills in the setup form with them.
async function init() {
  [buildings, probes] = await Promise.all([
    pb.collection('buildings').getFullList({ fields: 'id,name' }),
    pb.collection('probes').getFullList({ sort: 'name', fields: 'id,name,last_seen' }),
  ]);
  for (const p of probes) p.last_seen = pbDate(p.last_seen) || new Date(0);

  buildings.sort((a, b) => a.name.localeCompare(b.name));
  for (const b of buildings) buildingList.append(buildingChoice(b.id, b.name, false));

  // From the buildings page: ?building=b1 picks it, ?add=Warehouse%204 adds it,
  // ?add on its own goes straight to the filter to type a name.
  const params = new URLSearchParams(location.search);
  const fromLink = buildingList.querySelector(`input[value="${CSS.escape(params.get('building') || '')}"]`);
  if (fromLink) {
    fromLink.checked = true;
    updatePicked();
    picker.open = false;
  } else if (params.get('add')) {
    addBuilding(params.get('add').trim());
  } else if (params.has('add')) {
    buildingFilter.focus();
  }

  // One radio per probe. An offline probe can't be picked, and the line under it says why.
  let firstOnline = true;
  for (const p of probes) {
    const online = isOnline(p);
    const label = document.createElement('label');
    const input = document.createElement('input');
    const mark = document.createElement('span');
    input.type = 'radio';
    input.name = 'probe';
    input.value = p.id;
    input.required = true;
    input.disabled = !online;
    if (online && firstOnline) {
      input.checked = true;
      firstOnline = false;
    }
    label.className = online ? 'choice' : 'choice disabled';
    mark.className = online ? 'status ok' : 'status offline';
    mark.append(icon(online ? '●' : '○'), online ? ' online' : ' offline');
    label.append(input, ' ' + p.name + ' ', mark);
    document.getElementById('probes').append(label);

    if (!online) {
      const why = document.createElement('p');
      why.className = 'help';
      why.id = 'why-' + p.id;
      why.textContent = `last seen ${ago(p.last_seen)}, so it can't scan. switch it on and reload this page.`;
      input.setAttribute('aria-describedby', why.id);
      document.getElementById('probes').append(why);
    }
  }
  if (probes.length === 0) {
    const none = document.createElement('p');
    none.className = 'help';
    none.textContent = 'no probes yet. add one in the PocketBase dashboard, under probes.';
    document.getElementById('probes').append(none);
  }

  await resume();
}

// A walk this phone started and never finished (the page was reloaded, the phone slept,
// the tab was closed) picks up where it was, instead of the setup form starting a second
// scan while the probe keeps writing to the first.
async function resume() {
  const mine = (await outbox.all())
    .filter(s => s.status === 'running' && s.technician === me.id)
    .sort((a, b) => b.started.localeCompare(a.started));
  if (mine.length === 0) return;
  scan = mine[0];
  walk.probe = scan.probe;
  walk.isNew = !!scan.building.isNew;
  walk.building = walk.isNew ? scan.building.name : buildings.find(b => b.id === scan.building.id)?.name || '';
  walk.where = walk.isNew ? scan.building.location || '' : '';
  const probe = await pb.collection('probes').getOne(scan.probe, { fields: 'state' }).catch(() => null);
  walk.state = probe?.state || 'waiting';
  show('stop');
  renderStop();
  follow();
}

// Starting a new walk ends any older one of this phone's that's still running,
// so a probe is only ever bound to one scan (it reads the newest running one).
async function abandonOlder() {
  for (const old of await outbox.all()) {
    if (old.status !== 'running' || old.technician !== me.id) continue;
    old.status = 'abandoned';
    old.finished = new Date().toISOString();
    await outbox.save(old);
    outbox.upload(old).catch(err => console.warn('could not mark scan', old.id, 'abandoned yet:', err));
  }
}

init().catch(err => {
  const message = document.getElementById('setup-message');
  message.textContent = loadError(err);
  setupForm.querySelector('button.primary').disabled = true;
});

setupForm.addEventListener('submit', async event => {
  event.preventDefault();   // the walk carries on on this page
  const chosen = chosenBuilding();
  if (!chosen) {
    picker.open = true;
    buildingNone.hidden = false;
    buildingNone.textContent = 'choose a building, or type a name to add one.';
    buildingFilter.focus();
    return;
  }
  walk.building = chosen.parentElement.dataset.name;
  walk.isNew = chosen.value === 'new';
  walk.where = walk.isNew ? document.getElementById('where').value.trim() : '';
  walk.probe = setupForm.elements.probe.value;
  await abandonOlder();
  // A new building goes up together with the scan, first, so this works offline too.
  scan = {
    id: outbox.newId(),
    building: walk.isNew
      ? { id: outbox.newId(), name: walk.building, location: walk.where, isNew: true }
      : { id: chosen.value },
    probe: walk.probe,
    technician: me.id,
    started: new Date().toISOString(),
    finished: null,
    status: 'running',
    password_mode: walk.mode,
    stops: [],
    devices: [],
    links: [],
    findings: [],
    sent: {},
  };
  send();
  // The probe uses the console password from its own settings (menuconfig):
  // it never goes through the phone or the database.
  show('stop');
  renderStop();
  follow();
});

// ---- 2. Stop ----

const count = document.getElementById('count');
const ask = document.getElementById('ask');
const steps = document.getElementById('steps');
const finishButton = document.getElementById('finish');

// Reads the scan's records again. Called when anything in them changes.
async function refresh() {
  const filter = pb.filter('scan = {:id}', { id: scan.id });
  [live.stops, live.devices, live.links, live.findings] = await Promise.all(
    ['stops', 'devices', 'links', 'findings'].map(name => pb.collection(name).getFullList({ filter })),
  );
  live.stops.sort((a, b) => a.number - b.number);
  renderStop();
}

// Follows the probe and the scan live, from `start scan` to `finish scan`.
// Many records arrive at once after a stop, so redraws are bunched into one.
let unsubscribe = [];
async function follow() {
  let queued = null;
  const later = () => {
    queued ??= setTimeout(() => { queued = null; refresh().catch(console.error); }, 300);
  };
  const filter = pb.filter('scan = {:id}', { id: scan.id });
  unsubscribe = await Promise.all([
    pb.collection('probes').subscribe(walk.probe, e => {
      walk.state = e.record.state || 'waiting';
      later();
    }),
    ...['stops', 'devices', 'links', 'findings'].map(name => pb.collection(name).subscribe('*', later, { filter })),
  ]);
  later();
}

// The result shown under a finished step.
function noteFor(step, device) {
  if (step === 0) return '9600 8N1';
  if (!device) return '';
  if (step === 2) return device.device_id;
  if (step === 3) return plural(live.links.filter(l => l.device === device.id).length, 'neighbor', 'neighbors');
  return '';
}

// One <li> in the step list: glyph, hidden state word, step name, and a result under it.
function stepLine(label, kind, note) {
  const li = document.createElement('li');
  const glyph = icon(MARKS[kind].glyph);
  const text = document.createElement('span');
  const word = document.createElement('span');
  word.className = 'visually-hidden';
  word.textContent = MARKS[kind].word + ': ';
  text.append(word, label);
  if (note) {
    const span = document.createElement('span');
    span.className = 'note';
    span.textContent = note;
    text.append(span);
  }
  if (kind === 'now') {
    li.className = 'is-now';
    glyph.className = 'pulse';
  } else if (kind === 'failed' || kind === 'finding' || kind === 'stale') {
    li.className = 'is-' + kind;
  }
  li.append(glyph, text);
  return li;
}

// One row of NextStops: the name as CDP reported it, then which port to follow.
function nextLine(name, via) {
  const li = document.createElement('li');
  const span = document.createElement('span');
  span.className = 'via';
  span.textContent = via;
  li.append(dev(name), span);
  return li;
}

// NextStops: this stop's unvisited neighbors by port, then older ones still waiting.
// Returns true when nothing is left to visit.

// NextStops: this stop's unvisited neighbors by port, then older ones still waiting.
// Returns true when nothing is left to visit.
function renderNext(device) {
  const left = unvisited();
  const here = left
    .filter(u => u.from && device && u.from.id === device.id)
    .sort((a, b) => a.port.localeCompare(b.port, 'en', { numeric: true }));   // Gi1/0/2 before Gi1/0/10
  const earlier = left.filter(u => !here.includes(u));
  const from = u => u.from ? `from ${shortName(u.from.device_id)} ${u.port}` : '';

  document.getElementById('next-here-list').replaceChildren(...here.map(u => nextLine(u.name, 'from ' + u.port)));
  document.getElementById('next-earlier-list').replaceChildren(...earlier.map(u => nextLine(u.name, from(u))));
  document.getElementById('next-here').hidden = here.length === 0;
  document.getElementById('next-earlier').hidden = earlier.length === 0;
  document.getElementById('next-empty').hidden = left.length > 0;
  return left.length === 0;
}

function renderStop() {
  // The stop on screen: the latest one, unless the probe is waiting for the next switch.
  const latest = live.stops[live.stops.length - 1];
  let stateId = walk.state;
  // Before the first stop, or after the cable came out, "done" and "failed" are old news.
  if (!latest || stateId === 'idle') stateId = 'waiting';
  const stop = stateId === 'waiting' ? null : latest;
  const number = stop ? stop.number : live.stops.length + 1;
  const device = deviceAt(stop);

  // "failed" is a state of its own on the probe; here it's a failure at the login step.
  const failed = stateId === 'failed' || (stop && stop.result === 'failed');
  const state = STATES.find(s => s.id === (failed ? 'login' : stateId)) || STATES[0];
  const findings = stop ? live.findings.filter(f => f.stop === stop.id) : [];

  count.textContent = `stop ${number} · ${walk.building}`;

  ask.className = 'ask';
  if (failed) {
    ask.textContent = CASES.failed.ask;
    ask.classList.add('is-failed');
  } else if (state.id === 'identified' && device) {
    // <wbr>: on a narrow phone the domain may go to the next line, the hostname never splits
    const [host, ...domain] = device.device_id.split('.');
    ask.replaceChildren(dev(host), document.createElement('wbr'), domain.length ? '.' + domain.join('.') : '');
  } else {
    ask.textContent = state.ask;
  }

  steps.replaceChildren();
  STEPS.forEach((label, i) => {
    let kind = 'todo';
    if (i < state.step || (i === state.step && !state.working)) kind = 'done';
    else if (i === state.step) kind = 'now';
    let note = kind === 'done' ? noteFor(i, device) : '';
    if (failed && i === CASES.failed.step) kind = 'failed';
    for (const f of findings) {
      const c = CASES[f.kind];
      if (c && i === c.step && kind === 'done') {
        kind = c.mark;
        note = c.note;
      }
    }
    steps.append(stepLine(label, kind, note));
  });

  const showNext = state.id === 'done' && !failed;
  document.getElementById('next').hidden = !showNext;
  const allVisited = showNext && renderNext(device);
  // "finish scan" is always there, but only the primary action once every neighbor is visited
  finishButton.classList.toggle('primary', allVisited);
}

finishButton.addEventListener('click', showSummary);

// ---- 3. Summary ----

// Only the lines there is data for.
async function showSummary() {
  for (const off of unsubscribe) off();
  await refresh().catch(console.error);   // the last word from the probe
  const left = unvisited();
  const done = live.stops.filter(s => s.result === 'done');

  scan.status = 'finished';
  scan.finished = new Date().toISOString();
  scan.device_count = live.devices.length;
  // devices_down and devices_stale stay 0 until their meaning is settled
  // (docs/schema.md, "Open questions").

  const dl = document.getElementById('summary-list');
  dl.replaceChildren();
  if (walk.building) addRow(dl, 'building', walk.building + (walk.isNew ? ' · new' : ''));
  if (walk.where) addRow(dl, 'where', walk.where);
  addRow(dl, 'stops', String(done.length));
  addRow(dl, 'devices', String(live.devices.length));
  if (live.findings.length > 0) {
    const where = f => shortName(deviceAt(live.stops.find(s => s.id === f.stop))?.device_id || '?');
    addRow(dl, 'findings', live.findings.map(f => `${CASES[f.kind]?.note || f.kind} on ${where(f)}`).join(' · '));
  }
  if (left.length > 0) addRow(dl, 'unvisited', left.map(u => shortName(u.name)).join(' · '));
  const sending = addRow(dl, 'sent', 'sending…');
  show('summary');

  // Offline, the scan stays on this phone (IndexedDB) and goes up when the
  // buildings page is opened with signal; that page counts it as unsent.
  await send();
  if (outbox.pending(scan).length === 0) {
    sending.textContent = 'yes';
    await outbox.remove(scan.id);
  } else {
    sending.previousElementSibling.textContent = 'unsent';
    sending.textContent = 'kept on this phone until it is back online';
  }
}

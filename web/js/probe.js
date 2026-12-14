// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: AGPL-3.0-or-later

// One probe: whether it's online, and the scan it's bound to. probe.html?id=<probe id>,
// or the first probe by name when there's no id (the nav's "probe" link).
// What it is doing comes from probes.state, which the probe sets as it works.

requireLogin();

const MINUTE = 60 * 1000;
const info = document.getElementById('probe-info');
const message = document.getElementById('probe-message');

// "12s ago": the probe checks in every few seconds, so seconds matter here.
function ago(date) {
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  for (const [unit, size] of [['d', 86400], ['h', 3600], ['m', 60]]) {
    if (seconds >= size) return Math.floor(seconds / size) + unit + ' ago';
  }
  return seconds + 's ago';
}

function addRow(label, ...value) {
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = label;
  dd.append(...value);
  info.append(dt, dd);
  return dd;
}

// probes.state in words.
const DOING = {
  idle: 'nothing: no scan running',
  waiting: 'waiting for a console cable',
  login: 'logging in',
  identified: 'identified the switch',
  reading: 'reading neighbors',
  done: 'done with this switch',
  failed: "couldn't log in to this switch",
};

let probe = null;
let scan = null;   // its running scan, if any

function render() {
  info.replaceChildren();
  const seen = pbDate(probe.last_seen);
  const online = seen && Date.now() - seen.getTime() < 2 * MINUTE;   // silent for 2 minutes = offline

  const status = addRow('status');
  const glyph = document.createElement('span');
  glyph.setAttribute('aria-hidden', 'true');
  if (online && scan) {
    status.className = 'status live';
    glyph.className = 'pulse';
    glyph.textContent = '●';
    status.append(glyph, ' online');
  } else if (online) {
    status.className = 'status ok';
    glyph.textContent = '●';
    status.append(glyph, ' online');
  } else {
    status.className = 'status offline';
    glyph.textContent = '○';
    status.append(glyph, ' offline');
  }

  if (scan) {
    const a = document.createElement('a');
    a.href = 'scan.html?id=' + encodeURIComponent(scan.id);
    a.textContent = scan.expand?.building?.name || 'running scan';
    addRow('bound scan', a);
  }
  if (online && probe.state) addRow('doing', DOING[probe.state] || probe.state);
  addRow('last seen', seen ? ago(seen) : 'never');
}

async function load() {
  const id = new URLSearchParams(location.search).get('id');
  probe = id
    ? await pb.collection('probes').getOne(id)
    : (await pb.collection('probes').getList(1, 1, { sort: 'name' })).items[0];
  if (!probe) {
    message.textContent = 'no probes yet. add one in the PocketBase dashboard, under probes.';
    return;
  }
  document.getElementById('probe-name').textContent = probe.name;
  document.title = probe.name + ' · openprobe';

  const findScan = async () => {
    const running = await pb.collection('scans').getList(1, 1, {
      filter: pb.filter('probe = {:id} && status = "running"', { id: probe.id }),
      sort: '-started',
      expand: 'building',
    });
    scan = running.items[0] || null;
  };
  await findScan();
  render();

  // Follow its check-ins and scans live; redraw every few seconds so "12s ago" counts.
  pb.collection('probes').subscribe(probe.id, e => { probe = e.record; render(); });
  pb.collection('scans').subscribe('*', () => findScan().then(render), { filter: pb.filter('probe = {:id}', { id: probe.id }) });
  setInterval(render, 5000);
}

load().catch(err => {
  message.textContent = err.status === 404 ? 'this probe does not exist.' : loadError(err);
});

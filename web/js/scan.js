// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: AGPL-3.0-or-later

// One scan: every device it knows about, as a table. scan.html?id=<scan id>
// While the scan is running, the table follows it live.

requireLogin();

const scanId = new URLSearchParams(location.search).get('id');
const tbody = document.getElementById('devices');
const message = document.getElementById('scan-message');

// "3 days ago", the long form from buildings.js.
const longFormat = new Intl.RelativeTimeFormat('en');
function ago(date) {
  const seconds = (Date.now() - date.getTime()) / 1000;
  for (const [unit, size] of [['day', 86400], ['hour', 3600], ['minute', 60]]) {
    const n = Math.floor(seconds / size);
    if (n >= 1) return longFormat.format(-n, unit);
  }
  return 'just now';
}

function cell(text, className) {
  const td = document.createElement('td');
  td.textContent = text ?? '';
  if (className) td.className = className;
  return td;
}

// The status line under the heading.
function renderStatus(scan) {
  const status = document.getElementById('scan-status');
  status.replaceChildren();
  if (scan.status === 'running') {
    status.className = 'status live';
    const dot = document.createElement('span');
    dot.className = 'pulse';
    dot.setAttribute('aria-hidden', 'true');
    dot.textContent = '●';
    status.append(dot, ' live');
    return;
  }
  status.className = 'status ok';
  const when = pbDate(scan.finished) || pbDate(scan.started);
  const who = scan.expand?.technician?.name;
  status.textContent = (scan.status === 'abandoned' ? 'abandoned ' : 'finished ') + ago(when) + (who ? ' by ' + who : '');
}

async function renderDevices() {
  const [devices, links] = await Promise.all([
    pb.collection('devices').getFullList({ filter: pb.filter('scan = {:id}', { id: scanId }), expand: 'stop' }),
    pb.collection('links').getFullList({ filter: pb.filter('scan = {:id}', { id: scanId }), sort: 'created' }),
  ]);

  // DeviceTable's port and vlan come from the link a device was heard on:
  // the first cable that reached it, from the device's own end.
  const heardOn = {};
  for (const link of links) heardOn[link.neighbor] ??= link;

  // By stop, then name. Only heard from a neighbor (no stop yet): last.
  const stopOf = d => d.expand?.stop?.number ?? Infinity;
  devices.sort((a, b) => stopOf(a) - stopOf(b) || a.device_id.localeCompare(b.device_id));

  tbody.replaceChildren(...devices.map(d => {
    const tr = document.createElement('tr');
    const link = heardOn[d.id];
    const stop = d.expand?.stop;
    if (!stop) tr.className = 'heard';
    tr.append(
      cell(shortName(d.device_id)),
      cell(link?.remote_port),
      cell(d.platform),
      cell(d.version),
      cell(d.mgmt_ip),
      cell(link?.native_vlan || ''),
      cell(stop ? 'stop ' + stop.number : 'not yet', 'stop'),
    );
    return tr;
  }));
  message.textContent = devices.length === 0 ? 'no devices in this scan yet.' : '';
}

async function load() {
  if (!scanId) {
    message.textContent = 'no scan chosen. open one from the buildings page.';
    return;
  }
  const scan = await pb.collection('scans').getOne(scanId, { expand: 'building,technician' });
  const name = scan.expand?.building?.name || '';
  document.getElementById('building-name').textContent = name;
  document.title = name + ' · openprobe';
  renderStatus(scan);
  await renderDevices();

  if (scan.status === 'running') {
    // Redraw when the phone walking it uploads something. Coalesced, so a burst
    // of uploads after a stop is one redraw.
    let queued = null;
    const redraw = () => {
      queued ??= setTimeout(() => { queued = null; renderDevices().catch(console.error); }, 500);
    };
    const filter = pb.filter('scan = {:id}', { id: scanId });
    await pb.collection('devices').subscribe('*', redraw, { filter });
    await pb.collection('links').subscribe('*', redraw, { filter });
    await pb.collection('scans').subscribe(scanId, e => renderStatus({ ...e.record, expand: scan.expand }));
  }
}

load().catch(err => {
  message.textContent = err.status === 404 ? 'this scan does not exist, or was removed.' : loadError(err);
});

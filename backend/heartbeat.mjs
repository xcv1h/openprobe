// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: AGPL-3.0-or-later

// Stands in for a probe's check-in until the firmware does it: logs in as the
// probe and sets its last_seen every 30 seconds, so the frontend shows it online.
// Uses the probe's own login, so it also exercises the probes updateRule.
//
//   PB_URL=http://127.0.0.1:8090 PROBE_EMAIL=probe-01@openprobe.test PROBE_PASSWORD=openprobe-demo node backend/heartbeat.mjs
//
// Ctrl-C to stop; the probe shows offline 2 minutes later.

const url = (process.env.PB_URL || 'http://127.0.0.1:8090').replace(/\/$/, '');
const email = process.env.PROBE_EMAIL || 'probe-01@openprobe.test';
const password = process.env.PROBE_PASSWORD || 'openprobe-demo';

async function api(method, path, body, token = '') {
  const res = await fetch(url + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: token },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
  return data;
}

const { token, record } = await api('POST', '/api/collections/probes/auth-with-password', { identity: email, password });

async function beat() {
  try {
    await api('PATCH', `/api/collections/probes/records/${record.id}`, { last_seen: new Date().toISOString() }, token);
    console.log(new Date().toISOString(), record.name, 'checked in');
  } catch (err) {
    console.error(err.message);
  }
}

await beat();
setInterval(beat, 30 * 1000);

// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: AGPL-3.0-or-later

// Fills a PocketBase that has the openprobe schema with demo data: the same
// buildings, technicians and probes the frontend used as placeholders.
// For a development instance only. It refuses to run if any building exists.
//
//   PB_URL=http://127.0.0.1:8090 PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... node backend/seed.mjs
//
// Node 22 or later (it uses the built-in fetch). No packages to install.

const url = (process.env.PB_URL || 'http://127.0.0.1:8090').replace(/\/$/, '');
const email = process.env.PB_ADMIN_EMAIL;
const password = process.env.PB_ADMIN_PASSWORD;
// Every demo technician and probe gets this password, so you can log in as one.
const demoPassword = process.env.DEMO_PASSWORD || 'openprobe-demo';

if (!email || !password) {
  console.error('set PB_ADMIN_EMAIL and PB_ADMIN_PASSWORD (a superuser of that instance)');
  process.exit(1);
}

let token = '';

async function api(method, path, body) {
  const res = await fetch(url + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: token },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
  return data;
}

const create = (collection, record) => api('POST', `/api/collections/${collection}/records`, record);

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const now = Date.now();
const at = ms => new Date(now - ms).toISOString().replace('T', ' ');

// One small network per building: the switches a walk visits, and what they report.
//   stops: device_ids visited, in walk order
//   heard: [reporter, local_port, neighbor, remote_port] per cable
const NETWORKS = {
  // Two hops deep, with every case the map draws: a dual-homed switch (SW-ACCESS-02),
  // a cable between two switches on the same row, devices only heard (the router,
  // SW-ACCESS-02, an access point), a finding, and a switch with CDP off (no links).
  'Building B': {
    domain: 'bldb.local',
    devices: [
      ['SW-CORE-01', 'cisco WS-C3850-24T', '16.12.4', '10.0.0.3', 'R S I'],
      ['SW-DIST-01', 'cisco WS-C2960X-48TS-L', '15.2(7)E8', '10.0.0.11', 'S I'],
      ['SW-DIST-02', 'cisco WS-C2960X-48TS-L', '15.2(7)E8', '10.0.0.12', 'S I'],
      ['SW-ACCESS-01', 'cisco WS-C2960X-24TS-L', '15.2(7)E8', '10.0.0.21', 'S I'],
      ['SW-ACCESS-02', 'cisco WS-C2960X-24TS-L', '15.2(7)E8', '10.0.0.22', 'S I'],
      ['RTR-EDGE-01', 'cisco CISCO1941/K9', '15.7(3)M8', '10.0.0.1', 'R B S I'],
      ['AP-3F-01', 'cisco AIR-AP2802I-E-K9', '8.10.185.0', '10.0.0.40', 'T I'],
      ['SW-LAB-01', 'cisco WS-C2960-24TT-L', '15.0(2)SE11', '10.0.0.31', 'S I'],
    ],
    stops: ['SW-CORE-01', 'SW-DIST-01', 'SW-DIST-02', 'SW-ACCESS-01', 'SW-LAB-01'],
    heard: [
      ['SW-CORE-01', 'GigabitEthernet1/0/1', 'SW-DIST-01', 'GigabitEthernet0/1'],
      ['SW-CORE-01', 'GigabitEthernet1/0/2', 'SW-DIST-02', 'GigabitEthernet0/1'],
      ['SW-CORE-01', 'GigabitEthernet1/0/24', 'RTR-EDGE-01', 'GigabitEthernet0/1'],
      ['SW-DIST-01', 'GigabitEthernet0/1', 'SW-CORE-01', 'GigabitEthernet1/0/1'],
      ['SW-DIST-01', 'GigabitEthernet0/2', 'SW-ACCESS-01', 'GigabitEthernet0/1'],
      ['SW-DIST-01', 'GigabitEthernet0/3', 'SW-ACCESS-02', 'GigabitEthernet0/1'],
      ['SW-DIST-01', 'GigabitEthernet0/48', 'SW-DIST-02', 'GigabitEthernet0/48'],
      ['SW-DIST-02', 'GigabitEthernet0/1', 'SW-CORE-01', 'GigabitEthernet1/0/2'],
      ['SW-DIST-02', 'GigabitEthernet0/3', 'SW-ACCESS-02', 'GigabitEthernet0/2'],
      ['SW-DIST-02', 'GigabitEthernet0/5', 'AP-3F-01', 'GigabitEthernet0'],
      ['SW-DIST-02', 'GigabitEthernet0/48', 'SW-DIST-01', 'GigabitEthernet0/48'],
      ['SW-ACCESS-01', 'GigabitEthernet0/1', 'SW-DIST-01', 'GigabitEthernet0/2'],
    ],
    // [the switch at that stop, kind, note]
    findings: [
      ['SW-ACCESS-01', 'session_open', 'the console was at a privileged prompt before the probe logged in'],
      ['SW-LAB-01', 'cdp_off', 'CDP is not enabled on this switch'],
    ],
  },
  'Warehouse 3': {
    domain: 'wh3.local',
    devices: [
      ['SW-WH3-01', 'cisco WS-C2960X-24TS-L', '15.2(7)E8', '10.3.0.2', 'S I'],
      ['SW-WH3-02', 'cisco WS-C2960X-24TS-L', '15.2(7)E8', '10.3.0.3', 'S I'],
    ],
    stops: ['SW-WH3-01', 'SW-WH3-02'],
    heard: [
      ['SW-WH3-01', 'GigabitEthernet1/0/1', 'SW-WH3-02', 'GigabitEthernet1/0/1'],
      ['SW-WH3-02', 'GigabitEthernet1/0/1', 'SW-WH3-01', 'GigabitEthernet1/0/1'],
    ],
  },
  'Main office': {
    domain: 'office.local',
    devices: [
      ['SW-OFF-CORE', 'cisco C9300-24T', '17.9.4', '10.1.0.1', 'R S I'],
      ['SW-OFF-01', 'cisco C9200L-48T-4G', '17.9.4', '10.1.0.11', 'S I'],
      ['SW-OFF-02', 'cisco C9200L-48T-4G', '17.9.4', '10.1.0.12', 'S I'],
    ],
    stops: ['SW-OFF-CORE', 'SW-OFF-01', 'SW-OFF-02'],
    heard: [
      ['SW-OFF-CORE', 'GigabitEthernet1/0/1', 'SW-OFF-01', 'GigabitEthernet1/1/1'],
      ['SW-OFF-CORE', 'GigabitEthernet1/0/2', 'SW-OFF-02', 'GigabitEthernet1/1/1'],
      ['SW-OFF-01', 'GigabitEthernet1/1/1', 'SW-OFF-CORE', 'GigabitEthernet1/0/1'],
      ['SW-OFF-02', 'GigabitEthernet1/1/1', 'SW-OFF-CORE', 'GigabitEthernet1/0/2'],
    ],
  },
  'Library': {
    domain: 'lib.local',
    devices: [['SW-LIB-01', 'cisco WS-C2960-24TT-L', '15.0(2)SE11', '10.4.0.2', 'S I']],
    stops: ['SW-LIB-01'],
    heard: [],
  },
};

// [building, location, scans: [ago, technician, down, stale, status]]
const BUILDINGS = [
  ['Building B', 'server room, 2nd floor', [
    [2 * HOUR, 'j.doe', 2, 1], [9 * DAY, 'j.doe', 0, 0], [30 * DAY, 'm.ito', 0, 1]]],
  ['Warehouse 3', 'basement B-012, key at reception', [
    [3 * DAY, 'a.kovacs', 0, 2], [20 * DAY, 'a.kovacs', 0, 0]]],
  // Main office: an older finished scan, and probe-01 walking it right now.
  ['Main office', '', [[5 * DAY, 'j.doe', 0, 0], [40 * MINUTE, 'j.doe', 0, 0, 'running']]],
  ['Library', 'ground floor, cabinet behind the desk', [
    [12 * DAY, 'm.ito', 0, 0], [60 * DAY, 'm.ito', 1, 0]]],
  ['Annex', 'east wing, rack 1', []],
  ['Gym', '', []],
];

async function seedScan(scan, net) {
  const fqdn = name => `${name}.${net.domain}`;
  const running = scan.status === 'running';
  // A running scan has only reached its first stop.
  const stopNames = running ? net.stops.slice(0, 1) : net.stops;

  const stopIds = {};
  for (const [i, name] of stopNames.entries()) {
    const stop = await create('stops', { scan: scan.id, number: i + 1, result: running ? '' : 'done' });
    stopIds[name] = stop.id;
  }

  // Only devices this scan visited, or heard from a visited switch.
  const heard = net.heard.filter(([from]) => stopNames.includes(from));
  const known = new Set([...stopNames, ...heard.map(h => h[2])]);
  const deviceIds = {};
  for (const [name, platform, version, mgmt_ip, capabilities] of net.devices) {
    if (!known.has(name)) continue;
    const device = await create('devices', {
      scan: scan.id, device_id: fqdn(name), platform, version, mgmt_ip, capabilities,
      stop: stopIds[name] || '',
    });
    deviceIds[name] = device.id;
  }

  for (const [from, local_port, to, remote_port] of heard) {
    await create('links', {
      scan: scan.id, device: deviceIds[from], local_port,
      neighbor: deviceIds[to], remote_port, native_vlan: 1,
    });
  }

  for (const [at, kind, note] of net.findings || []) {
    if (stopIds[at]) await create('findings', { scan: scan.id, stop: stopIds[at], kind, note });
  }
  return known.size;
}

async function main() {
  const auth = await api('POST', '/api/collections/_superusers/auth-with-password',
    { identity: email, password });
  token = auth.token;

  const existing = await api('GET', '/api/collections/buildings/records?perPage=1');
  if (existing.totalItems > 0) {
    console.error(`${url} already has buildings; the seed is for an empty instance. Nothing changed.`);
    process.exit(1);
  }

  const users = {};
  for (const name of ['j.doe', 'm.ito', 'a.kovacs']) {
    users[name] = await create('users', {
      email: `${name}@openprobe.test`, name, password: demoPassword, passwordConfirm: demoPassword,
      verified: true,
    });
  }

  const probes = {};
  for (const [name, seen] of [['probe-01', 12 * 1000], ['probe-02', 3 * HOUR]]) {
    probes[name] = await create('probes', {
      email: `${name}@openprobe.test`, name, last_seen: at(seen),
      password: demoPassword, passwordConfirm: demoPassword, verified: true,
    });
  }

  for (const [name, location, scans] of BUILDINGS) {
    const building = await create('buildings', { name, location });
    for (const [ago, technician, down, stale, status = 'finished'] of scans) {
      const running = status === 'running';
      const scan = await create('scans', {
        building: building.id,
        probe: running ? probes['probe-01'].id : probes[ago > 10 * DAY ? 'probe-02' : 'probe-01'].id,
        technician: users[technician].id,
        started: at(ago),
        finished: running ? '' : at(ago - 25 * MINUTE),
        status,
        password_mode: 'one',
      });
      const count = await seedScan(scan, NETWORKS[name]);
      if (!running) {
        await api('PATCH', `/api/collections/scans/records/${scan.id}`,
          { device_count: count, devices_down: down, devices_stale: stale });
      }
    }
  }

  console.log(`seeded ${url}`);
  console.log(`log in as j.doe@openprobe.test (or m.ito, a.kovacs) with password "${demoPassword}"`);
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});

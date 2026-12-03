// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: AGPL-3.0-or-later

/// <reference path="../pb_data/types.d.ts" />

// The collections from docs/schema.md. PocketBase runs this once, on `serve`
// or `migrate up`, and records that it did in its _migrations table.

const USER = '@request.auth.collectionName = "users"';
const OWN_SCAN = 'scan.technician = @request.auth.id';

// PocketBase only adds `id` to a collection made from code; the dashboard
// also adds these two, so do the same.
const timestamps = [
  { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
  { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
];

const relation = (name, collection, required) => ({
  name, type: 'relation', required,
  collectionId: collection.id, maxSelect: 1, cascadeDelete: false,
});

const select = (name, values) => ({ name, type: 'select', values, maxSelect: 1 });

migrate((app) => {
  // users (built-in): technicians see each other's names ("by j.doe").
  // Emails stay hidden from other users unless emailVisibility is set.
  const users = app.findCollectionByNameOrId('users');
  users.listRule = USER;
  users.viewRule = USER;
  app.save(users);

  const probes = new Collection({
    type: 'auth',
    name: 'probes',
    listRule: `${USER} || id = @request.auth.id`,
    viewRule: `${USER} || id = @request.auth.id`,
    createRule: null,
    updateRule: 'id = @request.auth.id',
    deleteRule: null,
    fields: [
      { name: 'name', type: 'text', required: true },
      { name: 'last_seen', type: 'date' },
      ...timestamps,
    ],
  });
  app.save(probes);

  const buildings = new Collection({
    type: 'base',
    name: 'buildings',
    listRule: USER,
    viewRule: USER,
    createRule: USER,
    updateRule: USER,
    deleteRule: null,
    fields: [
      { name: 'name', type: 'text', required: true },
      { name: 'location', type: 'text' },
      ...timestamps,
    ],
    indexes: ['CREATE UNIQUE INDEX idx_buildings_name ON buildings (name COLLATE NOCASE)'],
  });
  app.save(buildings);

  const scans = new Collection({
    type: 'base',
    name: 'scans',
    listRule: USER,
    viewRule: USER,
    createRule: '@request.body.technician = @request.auth.id',
    updateRule: 'technician = @request.auth.id',
    deleteRule: null,
    fields: [
      relation('building', buildings, true),
      relation('probe', probes, true),
      relation('technician', users, true),
      { name: 'started', type: 'date', required: true },
      { name: 'finished', type: 'date' },
      select('status', ['running', 'finished', 'abandoned']),
      select('password_mode', ['none', 'one', 'ask']),
      { name: 'device_count', type: 'number', onlyInt: true },
      { name: 'devices_down', type: 'number', onlyInt: true },
      { name: 'devices_stale', type: 'number', onlyInt: true },
      ...timestamps,
    ],
    indexes: ['CREATE INDEX idx_scans_building ON scans (building, started)'],
  });
  app.save(scans);

  // stops, devices, links, findings: readable by any technician,
  // writable only by the one who walked the scan.
  const scanRules = {
    listRule: USER, viewRule: USER,
    createRule: OWN_SCAN, updateRule: OWN_SCAN, deleteRule: null,
  };

  const stops = new Collection({
    type: 'base',
    name: 'stops',
    ...scanRules,
    fields: [
      relation('scan', scans, true),
      { name: 'number', type: 'number', required: true, onlyInt: true, min: 1 },
      select('result', ['done', 'skipped', 'failed']),
      // show cdp neighbors detail can be long: 5 MB is plenty for console text
      { name: 'raw', type: 'file', maxSelect: 1, maxSize: 5242880, mimeTypes: ['text/plain'] },
      ...timestamps,
    ],
    indexes: ['CREATE UNIQUE INDEX idx_stops_number ON stops (scan, number)'],
  });
  app.save(stops);

  const devices = new Collection({
    type: 'base',
    name: 'devices',
    ...scanRules,
    fields: [
      relation('scan', scans, true),
      { name: 'device_id', type: 'text', required: true },
      { name: 'platform', type: 'text' },
      { name: 'version', type: 'text' },
      { name: 'mgmt_ip', type: 'text' },
      { name: 'capabilities', type: 'text' },
      relation('stop', stops, false),
      ...timestamps,
    ],
    indexes: ['CREATE UNIQUE INDEX idx_devices_id ON devices (scan, device_id)'],
  });
  app.save(devices);

  const links = new Collection({
    type: 'base',
    name: 'links',
    ...scanRules,
    fields: [
      relation('scan', scans, true),
      relation('device', devices, true),
      { name: 'local_port', type: 'text', required: true },
      relation('neighbor', devices, true),
      { name: 'remote_port', type: 'text' },
      { name: 'native_vlan', type: 'number', onlyInt: true },
      ...timestamps,
    ],
    indexes: ['CREATE UNIQUE INDEX idx_links_port ON links (scan, device, local_port)'],
  });
  app.save(links);

  const findings = new Collection({
    type: 'base',
    name: 'findings',
    ...scanRules,
    fields: [
      relation('scan', scans, true),
      relation('stop', stops, true),
      select('kind', ['session_open', 'cdp_off']),
      { name: 'note', type: 'text' },
      ...timestamps,
    ],
  });
  app.save(findings);
}, (app) => {
  // Undo: drop in reverse order, so nothing is still pointed at when it goes.
  for (const name of ['findings', 'links', 'devices', 'stops', 'scans', 'buildings', 'probes']) {
    app.delete(app.findCollectionByNameOrId(name));
  }
  const users = app.findCollectionByNameOrId('users');
  users.listRule = 'id = @request.auth.id';
  users.viewRule = 'id = @request.auth.id';
  app.save(users);
});

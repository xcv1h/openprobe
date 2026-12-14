// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: AGPL-3.0-or-later

/// <reference path="../pb_data/types.d.ts" />

// The probe writes what it reads straight to PocketBase (docs/schema.md, "Who writes what").
// This migration lets it:
//   - say what it is doing right now (probes.state), so the walk screen can follow it
//   - find its running scan (scans list/view)
//   - read and write the stops, devices, links and findings of that scan
// Technicians keep every right they had.

const USER = '@request.auth.collectionName = "users"';
const OWN_SCAN = 'scan.technician = @request.auth.id';
const PROBES_SCAN = 'scan.probe = @request.auth.id';

const STATES = ['idle', 'waiting', 'login', 'identified', 'reading', 'done', 'failed'];

migrate((app) => {
  const probes = app.findCollectionByNameOrId('probes');
  probes.fields.add(new SelectField({ name: 'state', values: STATES, maxSelect: 1 }));
  app.save(probes);

  const scans = app.findCollectionByNameOrId('scans');
  scans.listRule = `${USER} || probe = @request.auth.id`;
  scans.viewRule = scans.listRule;
  app.save(scans);

  for (const name of ['stops', 'devices', 'links', 'findings']) {
    const c = app.findCollectionByNameOrId(name);
    c.listRule = `${USER} || ${PROBES_SCAN}`;
    c.viewRule = c.listRule;
    c.createRule = `${OWN_SCAN} || ${PROBES_SCAN}`;
    c.updateRule = c.createRule;
    app.save(c);
  }
}, (app) => {
  // Undo: back to the rules of 1764720000_openprobe_schema.js.
  for (const name of ['stops', 'devices', 'links', 'findings']) {
    const c = app.findCollectionByNameOrId(name);
    c.listRule = USER;
    c.viewRule = USER;
    c.createRule = OWN_SCAN;
    c.updateRule = OWN_SCAN;
    app.save(c);
  }

  const scans = app.findCollectionByNameOrId('scans');
  scans.listRule = USER;
  scans.viewRule = USER;
  app.save(scans);

  const probes = app.findCollectionByNameOrId('probes');
  probes.fields.removeByName('state');
  app.save(probes);
});

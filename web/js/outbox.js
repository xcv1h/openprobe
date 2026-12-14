// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: AGPL-3.0-or-later

// Scans kept on this phone until they're uploaded (docs/schema.md, "On the phone").
// A scan is one object, saved to IndexedDB after every change, and every record in it
// has its id from the phone. Uploading sends only what changed since the last try,
// so a dropped connection loses nothing. Load after pb.js.

const outbox = (() => {
  const DB = 'openprobe';
  const STORE = 'scans';

  // 15 random characters from a-z0-9, the same shape as PocketBase's own ids.
  function newId() {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const bytes = crypto.getRandomValues(new Uint8Array(15));
    return Array.from(bytes, b => chars[b % 36]).join('');
  }

  let opening = null;
  function open() {
    opening ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return opening;
  }

  // One request in its own transaction, as a promise.
  async function run(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  const all = () => run('readonly', s => s.getAll());
  const save = scan => run('readwrite', s => s.put(scan));
  const remove = id => run('readwrite', s => s.delete(id));

  // What gets uploaded for each record: its fields as the collection has them.
  // The order matters: each one refers to the ones before it.
  function records(scan) {
    const list = [];
    if (scan.building.isNew) {
      list.push(['buildings', { id: scan.building.id, name: scan.building.name, location: scan.building.location || '' }]);
    }
    list.push(['scans', {
      id: scan.id,
      building: scan.building.id,
      probe: scan.probe,
      technician: scan.technician,
      started: scan.started,
      finished: scan.finished || '',
      status: scan.status,
      password_mode: scan.password_mode,
      device_count: scan.device_count ?? 0,
      devices_down: scan.devices_down ?? 0,
      devices_stale: scan.devices_stale ?? 0,
    }]);
    const s = { scan: scan.id };
    for (const r of scan.stops) list.push(['stops', { id: r.id, ...s, number: r.number, result: r.result || '', raw: r.raw || '' }]);
    for (const r of scan.devices) {
      list.push(['devices', {
        id: r.id, ...s, device_id: r.device_id, platform: r.platform || '', version: r.version || '',
        mgmt_ip: r.mgmt_ip || '', capabilities: r.capabilities || '', stop: r.stop || '',
      }]);
    }
    for (const r of scan.links) {
      list.push(['links', {
        id: r.id, ...s, device: r.device, local_port: r.local_port, neighbor: r.neighbor,
        remote_port: r.remote_port || '', native_vlan: r.native_vlan ?? null,
      }]);
    }
    for (const r of scan.findings) list.push(['findings', { id: r.id, ...s, stop: r.stop, kind: r.kind, note: r.note || '' }]);
    return list;
  }

  // Records not uploaded yet, or changed since: what "unsent" counts.
  function pending(scan) {
    return records(scan).filter(([, data]) => JSON.stringify(data) !== scan.sent[data.id]);
  }

  // The stop's console output is a file field. The phone keeps it as text.
  function body(collection, data) {
    if (collection !== 'stops' || !data.raw) {
      const { raw, ...rest } = data;
      return collection === 'stops' ? rest : data;
    }
    return { ...data, raw: new File([data.raw], `stop-${data.number}.txt`, { type: 'text/plain' }) };
  }

  // Another technician added a building with the same name first: use theirs.
  async function adoptBuilding(scan) {
    const existing = await pb.collection('buildings')
      .getFirstListItem(pb.filter('name:lower = {:name}', { name: scan.building.name.toLowerCase() }));
    scan.building = { id: existing.id };
  }

  // Sends what's pending, in order, saving after each success.
  // Returns true once nothing is left. Throws on the first error it can't explain.
  async function upload(scan) {
    for (;;) {
      const next = pending(scan)[0];
      if (!next) return true;
      const [collection, data] = next;
      const wasSent = data.id in scan.sent;
      try {
        if (wasSent) await pb.collection(collection).update(data.id, body(collection, data));
        else await pb.collection(collection).create(body(collection, data));
      } catch (err) {
        const fields = err.response?.data || {};
        if (err.status === 400 && collection === 'buildings' && fields.name) {
          await adoptBuilding(scan);   // the scan now points at theirs; the building is no longer pending
          await save(scan);
          continue;
        }
        if (!(err.status === 400 && fields.id && !wasSent)) throw err;
        // Our own id exists: an earlier try got through, its reply didn't.
      }
      scan.sent[data.id] = JSON.stringify(data);
      await save(scan);
    }
  }

  // Tries every scan on this phone. A finished scan that's fully sent is removed.
  // Never throws: whatever fails stays here and is tried again next time.
  let flushing = null;
  function flush() {
    flushing ??= (async () => {
      for (const scan of await all()) {
        try {
          const done = await upload(scan);
          if (done && scan.status !== 'running') await remove(scan.id);
        } catch (err) {
          console.warn('upload of scan', scan.id, 'stopped:', err);
        }
      }
    })().finally(() => { flushing = null; });
    return flushing;
  }

  // Unsent scans per building id, for the buildings page.
  async function unsentByBuilding() {
    const counts = {};
    for (const scan of await all()) {
      if (pending(scan).length > 0) counts[scan.building.id] = (counts[scan.building.id] || 0) + 1;
    }
    return counts;
  }

  return { newId, all, save, remove, upload, flush, pending, unsentByBuilding };
})();

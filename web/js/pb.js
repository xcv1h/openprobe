// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: AGPL-3.0-or-later

// Shared by every page: the PocketBase client, the login check, and small helpers.
// Load after vendor/pocketbase.umd.js, before the page's own script.

// The frontend is served by PocketBase itself (`--publicDir web`), so the API is on
// the same origin. If you serve web/ from somewhere else, put the PocketBase URL here.
const PB_URL = location.origin;

const pb = new PocketBase(PB_URL);

// The SDK cancels a request when the same one starts again before it finished.
// The pages never mean that, and the upload sends many similar requests in a row.
pb.autoCancellation(false);

// Every page but the login one is for technicians. Not logged in (or the
// session expired, or this is a probe's login): back to the login page.
function requireLogin() {
  const record = pb.authStore.record;
  if (!pb.authStore.isValid || !record || record.collectionName !== 'users') {
    location.replace('login.html');
    throw new Error('not logged in');   // stop the page's script here
  }
  return record;
}

// PocketBase dates look like "2026-11-09 14:02:00.000Z". Safari only reads them
// with a T in the middle. Empty means not set.
function pbDate(value) {
  return value ? new Date(value.replace(' ', 'T')) : null;
}

// The part of a CDP device id before the domain: "SW-ACCESS-01.lab.local" -> "SW-ACCESS-01".
function shortName(deviceId) {
  return deviceId.split('.')[0];
}

// A line saying why the page has no data. Offline gets its own words: the
// technician is often in a basement, and that's not an error.
function loadError(err) {
  if (!navigator.onLine) return 'no signal. reload once the phone is back online.';
  if (err && err.status === 0) return "can't reach the server. reload to try again.";
  return 'something went wrong loading this page: ' + (err && err.message ? err.message : err);
}

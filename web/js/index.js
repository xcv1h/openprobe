// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: AGPL-3.0-or-later

// Login page. The nav's "log out" links here with ?logout ("./?logout": PocketBase
// redirects index.html to ./ and would drop the query).

const form = document.getElementById('login');
const message = document.getElementById('login-message');

if (new URLSearchParams(location.search).has('logout')) {
  pb.authStore.clear();
  history.replaceState(null, '', './');   // so a reload doesn't log out again
} else if (pb.authStore.isValid && pb.authStore.record?.collectionName === 'users') {
  location.replace('buildings.html');   // already logged in
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  message.textContent = '';
  try {
    await pb.collection('users').authWithPassword(form.elements.email.value.trim(), form.elements.password.value);
    location.replace('buildings.html');
  } catch (err) {
    // PocketBase answers a wrong email and a wrong password the same way, on purpose.
    message.textContent = err.status === 400 ? "that email and password don't match." : loadError(err);
    form.elements.password.select();
  } finally {
    button.disabled = false;
  }
});

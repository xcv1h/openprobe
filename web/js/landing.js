// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: AGPL-3.0-or-later

// The landing page. Three small jobs:
//   1. logged in already: the "log in" links go to the buildings instead
//   2. the walk demo plays once, when it scrolls into view
//   3. a photo or video that isn't there yet hides its whole block

// 1. pb.js keeps the login in localStorage, so this works without asking the server.
if (pb.authStore.isValid && pb.authStore.record?.collectionName === 'users') {
  for (const link of document.querySelectorAll('a[href="login.html"]')) {
    link.href = 'buildings.html';
    link.textContent = 'open buildings';
  }
}

// 2. Without this script, or with reduced motion asked for, the demo map just shows
// its finished state. Otherwise "ready" hides its stops, and "play" (once it's on
// screen) shows them one by one, once (docs/design.md: motion that plays once and ends).
const demo = document.getElementById('demo-map');
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) demo.classList.add('ready');
const seen = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    demo.classList.add('play');
    seen.disconnect();   // once only
  }
}, { threshold: 0.5 });
seen.observe(demo);

// 3. media/probe.jpg and media/walk.mp4 are added by hand. Until they are, their
// blocks would show a broken image or an empty player: hide them instead.
for (const block of document.querySelectorAll('.media')) {
  const img = block.querySelector('img');
  const video = block.querySelector('video');
  const hide = () => { block.hidden = true; };
  if (img) {
    img.addEventListener('error', hide);
    if (img.complete && img.naturalWidth === 0) hide();   // failed before this script ran
  }
  if (video) {
    video.querySelector('source').addEventListener('error', hide);
    if (video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) hide();
  }
}

// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: AGPL-3.0-or-later

// TopologyMap (docs/design.md): every device and cable a scan knows about, drawn with
// Cytoscape.js (vendor/cytoscape.min.js). Layered from the first stop: row 0 is the
// switch at stop 1, each row below is one more hop.
//
//   topology.create(container, onSelect)  once, when the page loads
//   topology.update(scanData)              every time the scan's records change
//   topology.select(deviceId)              from the table: highlight a device
//   topology.fit()                         the "fit" button
//
// Load after vendor/cytoscape.min.js.

const topology = (() => {
  let cy = null;
  let onSelect = () => {};
  let touched = false;      // the user zoomed or panned: stop re-fitting after updates
  let selected = null;      // the device id picked, or null
  let rootId = null;        // the device at stop 1, the top of the layout

  // Motion only says "this just changed" (design.md, States and motion). Off if asked.
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DURATION = reduced ? 0 : 400;

  // A design token from style.css, so colours live in one place.
  const token = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  // Switch square, router circle, anything else diamond. A layer 3 switch
  // reports "R S": it's still a switch.
  // R and S together is either a layer 3 switch or a router with a switch card in it
  // (a 1941 with an EHWIC switch module reports "R S I" too). CDP can't tell them apart,
  // so the platform decides: Cisco's switch families are square, anything else with R is
  // a router.
  const SWITCH_PLATFORM = /\b(WS-C|C9\d{3}|C3\d{3}|C2\d{3}|C1000|IE-?\d|CBS\d|SG\d|Catalyst)/i;

  function shapeOf(capabilities, platform) {
    const letters = (capabilities || '').split(/\s+/);
    const router = letters.includes('R');
    const sw = letters.includes('S');
    if (sw && (!router || SWITCH_PLATFORM.test(platform || ''))) return 'rectangle';
    if (router) return 'ellipse';
    return 'diamond';
  }

  // "GigabitEthernet1/0/24" -> "Gi1/0/24", the way IOS abbreviates them.
  const PORT_NAMES = [
    ['TwentyFiveGigE', 'Twe'], ['HundredGigE', 'Hu'], ['FortyGigabitEthernet', 'Fo'],
    ['TenGigabitEthernet', 'Te'], ['GigabitEthernet', 'Gi'], ['FastEthernet', 'Fa'],
    ['Port-channel', 'Po'], ['Ethernet', 'Eth'],
  ];
  function shortPort(port) {
    for (const [long, short] of PORT_NAMES) {
      if (port && port.startsWith(long)) return short + port.slice(long.length);
    }
    return port || '';
  }

  // Cytoscape's own stylesheet: like CSS, but for what it draws on its canvas.
  function styles() {
    const font = token('--font-mono');
    return [
      {
        selector: 'node',
        style: {
          shape: 'data(shape)',
          width: 26,
          height: 26,
          'background-color': token('--ground'),
          'border-width': 2,
          'border-color': token('--ink'),
          label: 'data(label)',
          'text-wrap': 'wrap',
          'text-valign': 'bottom',
          'text-margin-y': 6,
          'font-family': font,
          'font-size': 11,
          'line-height': 1.4,
          color: token('--ink'),
          'transition-property': 'border-color, color, opacity, background-color',
          'transition-duration': DURATION + 'ms',
        },
      },
      // Only heard from a neighbor: second-hand, brown, dashed, until a stop confirms it.
      { selector: 'node.heard', style: { 'border-color': token('--wire-brown'), 'border-style': 'dashed', color: token('--wire-brown') } },
      // Something the probe noticed at this switch's stop.
      { selector: 'node.finding', style: { 'border-color': token('--wire-orange') } },
      {
        selector: 'edge',
        style: {
          width: 1.5,
          'line-color': token('--line-strong'),
          'curve-style': 'bezier',          // two cables between the same pair stay apart
          'source-label': 'data(sourcePort)',
          'target-label': 'data(targetPort)',
          'source-text-offset': 48,      // past the device's name and stop under it
          'target-text-offset': 48,
          'font-family': font,
          'font-size': 9,
          color: token('--ink-muted'),
          'text-background-color': token('--ground'),
          'text-background-opacity': 1,
          'text-opacity': 0,                // ports only once zoomed in enough to read them
          'transition-property': 'line-color, opacity, text-opacity',
          'transition-duration': DURATION + 'ms',
        },
      },
      { selector: 'edge.ports', style: { 'text-opacity': 1 } },
      // A cable between two devices on the same row would run straight through the ones
      // between them, as if it were cabled to them too: bow it above the row instead.
      { selector: 'edge.same-row', style: { 'curve-style': 'unbundled-bezier', 'control-point-distances': -40, 'control-point-weights': 0.5 } },
      // A tap: the device and its cables lit, everything else dimmed.
      { selector: '.dim', style: { opacity: 0.3 } },
      { selector: 'edge.lit', style: { 'line-color': token('--ink'), width: 2, 'text-opacity': 1 } },
      { selector: 'node.picked', style: { 'background-color': token('--surface-raised'), 'border-width': 3 } },
    ];
  }

  function create(container, onSelectDevice) {
    onSelect = onSelectDevice;
    cy = cytoscape({
      container,
      style: styles(),
      minZoom: 0.3,
      maxZoom: 1.6,               // a small map stays a map, not three giant squares
      boxSelectionEnabled: false,
      autounselectify: true,      // selection is ours (select()), not Cytoscape's
    });

    cy.on('tap', 'node', e => pick(e.target.id()));
    cy.on('tap', e => { if (e.target === cy) pick(null); });   // empty space clears it
    cy.on('zoom', showPorts);

    // Any zoom or pan by hand means "leave my view alone". Cytoscape's own zoom events
    // also fire for fit(), so listen to the person's input instead.
    for (const type of ['wheel', 'pointerdown', 'touchstart']) {
      container.addEventListener(type, () => { touched = true; }, { passive: true });
    }

    // The canvas draws text with whatever font is loaded; redraw once Martian Mono is.
    document.fonts.ready.then(() => cy.style().update());
  }

  function showPorts() {
    cy.edges().toggleClass('ports', cy.zoom() >= 1.2);
  }

  // What the map should show, built from the scan's records.
  //   data: { devices, links, findings, stops }, as PocketBase returns them
  function elementsOf({ devices, links, findings, stops }) {
    const stopNumber = Object.fromEntries(stops.map(s => [s.id, s.number]));
    const flagged = new Set(findings.map(f => f.stop));
    const first = stops.find(s => s.number === 1);
    rootId = first ? devices.find(d => d.stop === first.id)?.id || null : null;

    const nodes = devices.map(d => {
      const name = shortName(d.device_id);
      const finding = d.stop && flagged.has(d.stop);
      return {
        id: d.id,
        label: (finding ? '◆ ' : '') + name + '\n' + (d.stop ? 'stop ' + stopNumber[d.stop] : 'not yet'),
        shape: shapeOf(d.capabilities, d.platform),
        classes: [d.stop ? '' : 'heard', finding ? 'finding' : ''].join(' ').trim(),
      };
    });

    // One cable is often reported from both ends: merge them into one edge.
    const edges = [];
    for (const link of links) {
      const local = shortPort(link.local_port);
      const remote = shortPort(link.remote_port);
      const same = edges.find(e =>
        (e.source === link.neighbor && e.target === link.device && (!e.targetPort || e.targetPort === local)) ||
        (e.source === link.device && e.target === link.neighbor && e.sourcePort === local));
      if (same) {
        if (same.source === link.device) same.targetPort ||= remote;
        else { same.targetPort ||= local; same.sourcePort ||= remote; }
        continue;
      }
      edges.push({ id: 'cable-' + link.id, source: link.device, target: link.neighbor, sourcePort: local, targetPort: remote });
    }
    return { nodes, edges };
  }

  function update(data) {
    cy.resize();   // the box may have just been shown, or the phone turned: measure it again
    const { nodes, edges } = elementsOf(data);
    const wanted = new Set([...nodes.map(n => n.id), ...edges.map(e => e.id)]);
    const first = cy.elements().length === 0;
    const added = new Set();   // ids of the devices new in this update
    let changed = false;

    cy.batch(() => {
      // Gone from the scan: off the map.
      cy.elements().filter(el => !wanted.has(el.id())).forEach(el => { el.remove(); changed = true; });

      for (const n of nodes) {
        const node = cy.getElementById(n.id);
        if (node.length > 0) {
          // Already there: new values, and a heard device turning confirmed fades from brown.
          node.data({ label: n.label, shape: n.shape });
          node.classes(n.classes);
          continue;
        }
        // New: appears by the device that heard it, then slides to its place.
        const neighbor = edges.find(e => e.target === n.id || e.source === n.id);
        const from = neighbor && cy.getElementById(neighbor.source === n.id ? neighbor.target : neighbor.source);
        // (a little below it: a cable between two devices on the same spot can't be drawn)
        const start = from && from.length ? { x: from.position('x'), y: from.position('y') + 60 } : { x: 0, y: 0 };
        cy.add({ group: 'nodes', data: n, classes: n.classes, position: start });
        added.add(n.id);
        changed = true;
      }
      for (const e of edges) {
        const edge = cy.getElementById(e.id);
        if (edge.length > 0) edge.data(e);
        else { cy.add({ group: 'edges', data: e }); changed = true; }
      }
    });

    if (changed) {
      const fresh = cy.nodes().filter(n => added.has(n.id()));
      if (!first && !reduced) {
        fresh.style('opacity', 0);
        // The fade is set on the element itself; take it off afterwards so .dim works again.
        fresh.animate({ style: { opacity: 1 } }, { duration: DURATION, complete: () => fresh.removeStyle('opacity') });
      }
      layout(!first);
    }
    if (selected) highlight(selected);
    showPorts();

    cy.container().setAttribute('aria-label',
      `topology: ${nodes.length} ${nodes.length === 1 ? 'device' : 'devices'}, ${edges.length} ${edges.length === 1 ? 'cable' : 'cables'}`);
  }

  // Rows by hops from stop 1. Animated after the first draw, so devices glide, not jump.
  function layout(animate) {
    const run = cy.layout({
      name: 'breadthfirst',
      roots: rootId ? [rootId] : undefined,
      directed: false,
      spacingFactor: 1.2,
      avoidOverlap: true,
      nodeDimensionsIncludeLabels: true,
      fit: !touched,
      padding: 24,
      animate: animate && !reduced,
      animationDuration: DURATION,
    });
    run.one('layoutstop', markSameRow);
    run.run();
  }

  // After a layout: which cables join two devices on the same row.
  function markSameRow() {
    cy.edges().forEach(e => {
      e.toggleClass('same-row', Math.abs(e.source().position('y') - e.target().position('y')) < 1);
    });
  }

  // Lights one device and its cables, dims the rest. null clears it.
  function highlight(id) {
    cy.elements().removeClass('dim lit picked');
    if (!id) return;
    const node = cy.getElementById(id);
    if (node.length === 0) return;
    const near = node.closedNeighborhood();
    cy.elements().not(near).addClass('dim');
    near.edges().addClass('lit');
    node.addClass('picked');
  }

  // A tap on the map: highlight, and tell the page (it highlights the table row).
  function pick(id) {
    selected = id;
    highlight(id);
    onSelect(id);
  }

  // From the table: highlight without calling back.
  function select(id) {
    selected = id;
    highlight(id);
  }

  function fit() {
    touched = false;
    cy.animate({ fit: { eles: cy.elements(), padding: 24 } }, { duration: reduced ? 0 : 300 });
  }

  return { create, update, select, fit };
})();

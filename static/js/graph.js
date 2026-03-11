// graph.js — Cytoscape, two-phase layout (dagre → cose), backdrop grouping

const GRAPH = (() => {
  let cy          = null;
  let onNodeClick = null;
  let currentLod  = 0;
  let dragOrigin  = null; // for backdrop drag-children

  const TYPE_COLORS = {
    definition: { bg: '#061509', border: '#22c55e', text: '#86efac' },
    theorem:    { bg: '#080620', border: '#818cf8', text: '#c7d2fe' },
    proof:      { bg: '#0e0720', border: '#a78bfa', text: '#ddd6fe' },
    note:       { bg: '#160e03', border: '#f59e0b', text: '#fde68a' },
    problem:    { bg: '#15050a', border: '#fb7185', text: '#fecdd3' },
    default:    { bg: '#0c1124', border: '#3a4060', text: '#8b95b0' },
  };

  // ── Elements: concept/detail nodes only (no backdrop regions yet) ─
  function buildElements(manifest, chapters) {
    const elements = [];
    for (const chMeta of manifest.chapters) {
      const ch = chapters[chMeta.id];
      if (!ch) continue;

      for (const node of ch.nodes || []) {
        const fullId = `${chMeta.id}.${node.id}`;
        elements.push({
          data: {
            id: fullId,
            label: node.label || node.id,
            type: node.type || 'note',
            layer: node.layer ?? 1,
            locked: node.locked ?? true,
            difficulty: node.difficulty ?? null,
            content: node.content || '',
            requires: (node.requires || []).map(r =>
              r.includes('.') ? r : `${chMeta.id}.${r}`
            ),
            chapterId: chMeta.id,
          },
          classes: [node.type || 'note', node.locked ? 'locked' : ''].join(' ').trim(),
        });
      }

      for (const edge of ch.edges || []) {
        const src = edge.from.includes('.') ? edge.from : `${chMeta.id}.${edge.from}`;
        const tgt = edge.to.includes('.')   ? edge.to   : `${chMeta.id}.${edge.to}`;
        elements.push({
          data: { id: `e-${src}-${tgt}`, source: src, target: tgt },
          classes: 'intra',
        });
      }
    }

    for (const edge of manifest.inter_chapter_edges || []) {
      elements.push({
        data: { id: `ie-${edge.from}-${edge.to}`, source: edge.from, target: edge.to },
        classes: 'inter',
      });
    }
    return elements;
  }

  // ── Two-phase layout ──────────────────────────────────────────────
  // Phase 1: dagre sets global vertical ordering (prerequisites below target),
  //          respecting inter-chapter edges.
  // Phase 2: per-chapter cose refines from dagre positions with repulsion +
  //          attraction, but only within each chapter so nodes never cross
  //          chapter boundaries.
  function runLayout() {
    // Phase 1 — dagre for directional skeleton
    cy.layout({
      name: 'dagre',
      rankDir: 'BT',
      ranker: 'longest-path',
      nodeSep: 38,
      rankSep: 65,
      edgeSep: 12,
      padding: 50,
      animate: false,
      fit: false,
    }).run();

    // Phase 2 — per-chapter cose so physics stays within chapter boundaries
    const chapterIds = new Set(
      cy.nodes().map(n => n.data('chapterId')).filter(id => id != null)
    );
    for (const chId of chapterIds) {
      const chNodes = cy.nodes().filter(n => n.data('chapterId') === chId);
      if (chNodes.length < 2) continue;
      chNodes.layout({
        name: 'cose',
        randomize: false,
        animate: false,
        fit: false,
        nodeRepulsion: () => 7000,
        nodeOverlap: 12,
        idealEdgeLength: () => 80,
        edgeElasticity: () => 150,
        gravity: 2.5,        // stronger gravity keeps chapter nodes clustered
        gravityRange: 2.0,
        numIter: 200,
        initialTemp: 150,
        coolingFactor: 0.97,
        minTemp: 1.0,
        nodeDimensionsIncludeLabels: true,
      }).run();
    }
  }

  // ── Backdrops: positioned after layout ───────────────────────────
  function addBackdrops(manifest, chapters) {
    const PAD = 32;
    const backdropIds = new Set();

    // Add ALL chapter backdrop nodes first. If we add edges before nodes exist,
    // Cytoscape may implicitly create placeholder nodes for missing endpoints,
    // which then prevents our real styled backdrop nodes from being added.
    for (const chMeta of manifest.chapters) {
      const ch     = chapters[chMeta.id];
      const chCy   = cy.nodes().filter(n => n.data('chapterId') === chMeta.id);
      let position, w, h;

      if (chCy.length > 0) {
        const bb = chCy.boundingBox();
        position = { x: (bb.x1 + bb.x2) / 2, y: (bb.y1 + bb.y2) / 2 };
        w = Math.max(150, bb.w + PAD * 2);
        h = Math.max(70,  bb.h + PAD * 2);
      } else {
        const allBb  = cy.nodes().length ? cy.nodes().boundingBox() : { x1: 0, y2: 0, w: 400 };
        const idx    = manifest.chapters.indexOf(chMeta);
        const stride = (allBb.w + 40) / Math.max(manifest.chapters.length, 1);
        position = { x: allBb.x1 + stride * idx + stride / 2, y: (allBb.y2 || 0) + 120 };
        w = 170; h = 70;
      }

      cy.add({ group: 'nodes',
        data: {
          id: chMeta.id,
          label: ch?.label || chMeta.label,
          type: 'region', layer: 0, locked: false,
          chapterId: null, isBackdrop: true, unavailable: !ch,
        },
        position,
        classes: 'region' + (!ch ? ' unavailable' : ''),
      });
      cy.$id(chMeta.id).style({ width: w, height: h });
      backdropIds.add(chMeta.id);
    }

    // Backdrop-to-backdrop edges for overview (add after all backdrops exist)
    const seen = new Set();
    for (const edge of manifest.inter_chapter_edges || []) {
      const src = edge.from.split('.')[0];
      const tgt = edge.to.split('.')[0];
      if (src === tgt) continue;
      if (!backdropIds.has(src) || !backdropIds.has(tgt)) continue;
      const key = `${src}|${tgt}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cy.add({
        group: 'edges',
        data: { id: `be-${src}-${tgt}`, source: src, target: tgt },
        classes: 'backdrop-edge',
      });
    }
  }

  // ── LOD visibility (no animation) ────────────────────────────────
  function _setLodVisibility(lod) {
    cy.nodes().forEach(n => {
      n.style('display', (n.data('layer') ?? 0) <= lod ? 'element' : 'none');
    });
    cy.edges('.backdrop-edge').style('display', lod === 0 ? 'element' : 'none');
    cy.edges(':not(.backdrop-edge)').forEach(e => {
      const s = cy.$id(e.data('source'));
      const t = cy.$id(e.data('target'));
      e.style('display',
        s.style('display') !== 'none' && t.style('display') !== 'none'
          ? 'element' : 'none');
    });
  }

  // ── Animated fit helper (always stops previous animation first) ──
  function animateFit(eles, padding, duration) {
    cy.stop(true, true); // clear queue, jump to end of current animation
    cy.animate(
      { fit: { eles, padding: padding ?? 60 } },
      { duration: duration ?? 340, easing: 'ease-in-out', queue: false }
    );
  }

  // ── LOD (public) ─────────────────────────────────────────────────
  function applyLod(lod) {
    if (!cy) return;
    currentLod = lod;
    _setLodVisibility(lod);
    const visible = cy.nodes().filter(n => n.style('display') !== 'none');
    if (visible.length) animateFit(visible, 60, 340);
  }

  // ── Focus chapter (overview click) ───────────────────────────────
  // Sets LOD 2 instantly then does ONE fit animation — no double-animate.
  function focusChapter(chId) {
    if (!cy) return;
    currentLod = 2;
    _setLodVisibility(2);

    const chNodes = cy.nodes().filter(n =>
      n.data('chapterId') === chId || n.id() === chId
    );
    animateFit(chNodes.length ? chNodes : cy.nodes(), 80, 360);
    return 2;
  }

  // ── Backdrop drag: translate all chapter children ─────────────────
  function setupBackdropDrag() {
    cy.on('grab', 'node.region', evt => {
      const chId = evt.target.id();
      dragOrigin = {
        regionStart: { ...evt.target.position() },
        childStarts: {},
      };
      cy.nodes().filter(n => n.data('chapterId') === chId).forEach(n => {
        dragOrigin.childStarts[n.id()] = { ...n.position() };
      });
    });

    cy.on('drag', 'node.region', evt => {
      if (!dragOrigin) return;
      const cur = evt.target.position();
      const dx = cur.x - dragOrigin.regionStart.x;
      const dy = cur.y - dragOrigin.regionStart.y;
      cy.batch(() => {
        for (const [id, orig] of Object.entries(dragOrigin.childStarts)) {
          cy.$id(id).position({ x: orig.x + dx, y: orig.y + dy });
        }
      });
    });

    cy.on('free', 'node.region', () => {
      dragOrigin = null;
    });
  }

  // ── User data ─────────────────────────────────────────────────────
  function applyUserData(userData) {
    if (!cy) return;
    const unlocked  = new Set(userData.unlocked_nodes  || []);
    const completed = new Set(userData.completed_nodes || []);
    cy.nodes().forEach(node => {
      const id = node.id();
      if (node.data('locked') && unlocked.has(id)) {
        node.data('locked', false);
        node.removeClass('locked');
      }
      if (completed.has(id)) node.addClass('completed');
    });
  }

  function setCompleted(nodeId, isComplete) {
    const n = cy?.$id(nodeId);
    if (n) { if (isComplete) n.addClass('completed'); else n.removeClass('completed'); }
  }

  function tryUnlockDependents(userData) {
    if (!cy) return;
    const satisfied = new Set([
      ...(userData.unlocked_nodes  || []),
      ...(userData.completed_nodes || []),
    ]);
    cy.nodes().forEach(n => { if (!n.data('locked')) satisfied.add(n.id()); });

    let changed = true;
    while (changed) {
      changed = false;
      cy.nodes().forEach(node => {
        if (!node.data('locked')) return;
        const req = node.data('requires') || [];
        if (req.length > 0 && req.every(r => satisfied.has(r))) {
          node.data('locked', false);
          node.removeClass('locked');
          if (!userData.unlocked_nodes) userData.unlocked_nodes = [];
          if (!userData.unlocked_nodes.includes(node.id()))
            userData.unlocked_nodes.push(node.id());
          satisfied.add(node.id());
          changed = true;
        }
      });
    }
  }

  function getNodeData(nodeId) {
    return cy?.$id(nodeId)?.data() || null;
  }

  // ── Trackpad ──────────────────────────────────────────────────────
  function setupTrackpad() {
    cy.userZoomingEnabled(false);
    const container = cy.container();
    container.addEventListener('wheel', e => {
      e.preventDefault();
      if (e.ctrlKey) {
        const factor = e.deltaY > 0 ? 0.94 : 1.06;
        const rect   = container.getBoundingClientRect();
        cy.zoom({
          level: Math.max(0.05, Math.min(10, cy.zoom() * factor)),
          renderedPosition: { x: e.clientX - rect.left, y: e.clientY - rect.top },
        });
      } else {
        cy.panBy({ x: -e.deltaX, y: -e.deltaY });
      }
    }, { passive: false });
  }

  // ── Init ──────────────────────────────────────────────────────────
  function init(treeId, manifest, chapters, userData, clickCb) {
    onNodeClick = clickCb;
    if (cy) { cy.destroy(); cy = null; }

    cy = cytoscape({
      container: document.getElementById('cy'),
      elements: buildElements(manifest, chapters),
      style: buildStyle(),
      layout: { name: 'preset' }, // positions set by runLayout() below
    });

    runLayout();
    applyUserData(userData);
    addBackdrops(manifest, chapters);
    setupTrackpad();
    setupBackdropDrag();
    applyLod(0);

    cy.on('tap', 'node.region', evt => {
      if (onNodeClick) onNodeClick({ type: 'region', id: evt.target.id() });
    });
    cy.on('tap', 'node:not(.region)', evt => {
      if (onNodeClick) onNodeClick(evt.target.data());
    });
    cy.on('tap', evt => {
      if (evt.target === cy && onNodeClick) onNodeClick(null);
    });
  }

  // ── Cytoscape stylesheet ──────────────────────────────────────────
  function buildStyle() {
    return [
      {
        selector: 'node',
        style: {
          'label': 'data(label)',
          'text-wrap': 'wrap',
          'text-max-width': '110px',
          'font-family': 'Syne, sans-serif',
          'font-size': '11px',
          'color': '#8b95b0',
          'text-valign': 'center',
          'text-halign': 'center',
          'background-color': '#0c1124',
          'border-color': '#3a4060',
          'border-width': 1.5,
          'padding': '10px',
          'shape': 'roundrectangle',
          'width': 'label',
          'height': 'label',
          'min-width': '90px',
          'min-height': '34px',
          'z-index': 2,   // concept nodes above edges and backdrops
        },
      },
      ...Object.entries(TYPE_COLORS).map(([type, c]) => ({
        selector: `node.${type}`,
        style: { 'background-color': c.bg, 'border-color': c.border, 'color': c.text },
      })),
      // Backdrop (region) nodes — rendered BEHIND edges and concept nodes
      {
        selector: 'node.region',
        style: {
          'background-color': 'rgba(8, 15, 40, 0.44)',
          'background-opacity': 1,
          'border-color': 'rgba(55, 110, 210, 0.20)',
          'border-width': 1,
          'border-style': 'solid',
          'color': '#3d6bb5',
          'font-size': '9.5px',
          'font-weight': '600',
          'text-valign': 'top',
          'text-halign': 'center',
          'text-margin-y': 14,
          'text-background-color': '#090d1e',
          'text-background-opacity': 1,
          'text-background-padding': '4px',
          'text-background-shape': 'roundrectangle',
          'shape': 'roundrectangle',
          'z-index': 0,   // behind edges and concept nodes
          'events': 'yes',
        },
      },
      { selector: 'node.locked',      style: { 'border-style': 'dashed', 'opacity': 0.58 } },
      { selector: 'node.unavailable', style: { 'border-color': '#ff9800', 'border-style': 'dashed', 'opacity': 0.45 } },
      { selector: 'node.completed',   style: { 'border-color': '#34d399', 'border-width': 2 } },
      // Edges rendered between backdrops (z:0) and concept nodes (z:2)
      {
        selector: 'edge',
        style: {
          'width': 1.5,
          'line-color': '#1a2640',
          'target-arrow-color': '#1a2640',
          'target-arrow-shape': 'triangle',
          'curve-style': 'bezier',
          'opacity': 0.9,
          'z-index': 1,   // above backdrops, below concept nodes
        },
      },
      {
        selector: 'edge.inter',
        style: {
          'line-color': '#263550',
          'line-style': 'dashed',
          'target-arrow-color': '#263550',
          'width': 1.5,
          'opacity': 0.7,
          'z-index': 1,
        },
      },
      {
        selector: 'edge.backdrop-edge',
        style: {
          'width': 1.5,
          'line-color': 'rgba(55, 95, 185, 0.30)',
          'target-arrow-color': 'rgba(55, 95, 185, 0.30)',
          'target-arrow-shape': 'triangle',
          'line-style': 'dashed',
          'curve-style': 'bezier',
          'z-index': 1,
        },
      },
      {
        selector: 'node:selected',
        style: { 'border-width': 2.5, 'border-color': '#7ba4f5', 'border-style': 'solid', 'opacity': 1 },
      },
    ];
  }

  return { init, applyLod, applyUserData, setCompleted, tryUnlockDependents, focusChapter, getNodeData };
})();

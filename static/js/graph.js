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
        const gated = node.locked ?? true;
        elements.push({
          data: {
            id: fullId,
            label: node.label || node.id,
            type: node.type || 'note',
            layer: node.layer ?? 1,
            gated,
            locked: gated,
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
  }

  // ── Node ordering within chapters ────────────────────────────────
  // Packs each chapter's nodes into dependency levels so that dependents appear
  // above prerequisites (matching the chapter stacking convention).
  function orderNodesWithinChapters(manifest) {
    const GAP_X = 56;
    const GAP_Y = 70;

    for (const chMeta of manifest.chapters || []) {
      const chId = chMeta.id;
      const nodes = cy.nodes().filter(n => n.data('chapterId') === chId);
      if (nodes.length < 2) continue;

      const nodeIds = new Set(nodes.map(n => n.id()));
      const adj = new Map();
      const indeg = new Map();
      nodeIds.forEach(id => { adj.set(id, new Set()); indeg.set(id, 0); });

      // Only use intra-chapter edges for per-chapter ordering.
      cy.edges('.intra').forEach(e => {
        const s = e.data('source');
        const t = e.data('target');
        if (!nodeIds.has(s) || !nodeIds.has(t)) return;
        if (adj.get(s).has(t)) return;
        adj.get(s).add(t);
        indeg.set(t, (indeg.get(t) || 0) + 1);
      });

      // Kahn topo + longest-path levels.
      const level = new Map([...nodeIds].map(id => [id, 0]));
      const q = [];
      for (const id of nodeIds) if ((indeg.get(id) || 0) === 0) q.push(id);
      const topo = [];
      while (q.length) {
        const u = q.shift();
        topo.push(u);
        for (const v of adj.get(u) || []) {
          level.set(v, Math.max(level.get(v) || 0, (level.get(u) || 0) + 1));
          indeg.set(v, (indeg.get(v) || 0) - 1);
          if ((indeg.get(v) || 0) === 0) q.push(v);
        }
      }
      if (topo.length !== nodeIds.size) continue; // cycle; keep dagre positions

      const maxLevel = Math.max(...[...nodeIds].map(id => level.get(id) || 0), 0);
      const byLevel = new Map();
      for (const id of nodeIds) {
        const l = level.get(id) || 0;
        if (!byLevel.has(l)) byLevel.set(l, []);
        byLevel.get(l).push(id);
      }

      // Anchor: keep the chapter's center roughly where dagre put it.
      const anchorBb = nodes.boundingBox({ includeLabels: true });
      const anchorCenter = { x: (anchorBb.x1 + anchorBb.x2) / 2, y: (anchorBb.y1 + anchorBb.y2) / 2 };

      // Place from maxLevel (most-dependent) at top to 0 (prereqs) at bottom.
      const placements = [];
      let cursorY = 0;
      for (let l = maxLevel; l >= 0; l--) {
        const ids = (byLevel.get(l) || []).slice().sort();
        if (!ids.length) continue;

        const items = ids.map(id => {
          const n = cy.$id(id);
          return { id, n, w: n.outerWidth(), h: n.outerHeight() };
        });
        const lineH = Math.max(...items.map(it => it.h), 34);
        const lineW = items.reduce((sum, it) => sum + it.w, 0) + GAP_X * Math.max(0, items.length - 1);

        let cursorX = -lineW / 2;
        for (const it of items) {
          placements.push({
            id: it.id,
            x: cursorX + it.w / 2,
            y: cursorY + lineH / 2,
          });
          cursorX += it.w + GAP_X;
        }
        cursorY += lineH + GAP_Y;
      }

      // Translate placement bbox to the anchor center.
      const xs = placements.map(p => p.x);
      const ys = placements.map(p => p.y);
      const dx = anchorCenter.x - ((Math.min(...xs) + Math.max(...xs)) / 2);
      const dy = anchorCenter.y - ((Math.min(...ys) + Math.max(...ys)) / 2);

      cy.batch(() => {
        for (const p of placements) {
          cy.$id(p.id).position({ x: p.x + dx, y: p.y + dy });
        }
      });
    }
  }

  // ── Chapter separation (overview packing) ────────────────────────
  // Cytoscape layouts don't inherently "pack" disconnected chapter subgraphs,
  // so chapters can end up on top of each other. After the layout stabilizes,
  // translate each chapter as a rigid group into a dependency-respecting grid.
  // Returns a map of chapterId -> { position, w, h } used for backdrop placement.
  function separateChapters(manifest) {
    const GAP_X = 140;
    const GAP_Y = 160;
    const maxRowW = Math.max(900, (typeof cy.width === 'function' ? cy.width() : 1200) - 160);

    // Build chapter DAG from inter-chapter node edges.
    const chapterIds = (manifest.chapters || []).map(c => c.id);
    const idSet = new Set(chapterIds);
    const adj = new Map(chapterIds.map(id => [id, new Set()]));
    const indeg = new Map(chapterIds.map(id => [id, 0]));

    for (const edge of manifest.inter_chapter_edges || []) {
      const src = edge.from.split('.')[0];
      const tgt = edge.to.split('.')[0];
      if (src === tgt) continue;
      if (!idSet.has(src) || !idSet.has(tgt)) continue;
      if (adj.get(src).has(tgt)) continue;
      adj.get(src).add(tgt);
      indeg.set(tgt, (indeg.get(tgt) || 0) + 1);
    }

    // Kahn topo + longest-path levels (sources=0, dependents increase).
    const level = new Map(chapterIds.map(id => [id, 0]));
    const q = [];
    for (const id of chapterIds) if ((indeg.get(id) || 0) === 0) q.push(id);
    const topo = [];
    while (q.length) {
      const u = q.shift();
      topo.push(u);
      for (const v of adj.get(u) || []) {
        level.set(v, Math.max(level.get(v) || 0, (level.get(u) || 0) + 1));
        indeg.set(v, (indeg.get(v) || 0) - 1);
        if ((indeg.get(v) || 0) === 0) q.push(v);
      }
    }
    // If cycle/invalid topo, fall back to manifest order in one level.
    const hasCycle = topo.length !== chapterIds.length;
    if (hasCycle) chapterIds.forEach((id, idx) => level.set(id, idx));

    const maxLevel = Math.max(...chapterIds.map(id => level.get(id) || 0), 0);
    const rows = new Map();
    for (const id of chapterIds) {
      const l = level.get(id) || 0;
      if (!rows.has(l)) rows.set(l, []);
      rows.get(l).push(id);
    }
    for (const ids of rows.values()) ids.sort(); // stable within a level

    const packed = new Map();
    let cursorX = 0;
    let cursorY = 0;
    let rowH = 0;

    // Iterate from most-dependent (highest level) at the top to prereqs at bottom.
    for (let l = maxLevel; l >= 0; l--) {
      const row = rows.get(l) || [];
      if (!row.length) continue;

      // First pass: compute widths/heights for row height.
      const rowBoxes = row.map(chId => {
        const chNodes = cy.nodes().filter(n => n.data('chapterId') === chId);
        if (chNodes.length) {
          const bb = chNodes.boundingBox({ includeLabels: true });
          return { chId, w: bb.w, h: bb.h, bb };
        }
        return { chId, w: 170, h: 70, bb: null };
      });

      // Partition this dependency level into centered lines (wrap if needed).
      const lines = [];
      let cur = [];
      let curW = 0;
      for (const box of rowBoxes) {
        const addW = (cur.length ? GAP_X : 0) + box.w;
        if (cur.length && curW + addW > maxRowW) {
          lines.push(cur);
          cur = [];
          curW = 0;
        }
        curW += (cur.length ? GAP_X : 0) + box.w;
        cur.push(box);
      }
      if (cur.length) lines.push(cur);

      for (const line of lines) {
        rowH = Math.max(...line.map(b => b.h), 70);
        const lineW = line.reduce((sum, b) => sum + b.w, 0) + GAP_X * Math.max(0, line.length - 1);
        cursorX = -lineW / 2;

        for (const box of line) {
          const tgtCenter = { x: cursorX + box.w / 2, y: cursorY + rowH / 2 };
          packed.set(box.chId, { position: tgtCenter, w: box.w, h: box.h });

          if (box.bb) {
            const curCenter = { x: (box.bb.x1 + box.bb.x2) / 2, y: (box.bb.y1 + box.bb.y2) / 2 };
            const dx = tgtCenter.x - curCenter.x;
            const dy = tgtCenter.y - curCenter.y;
            const chNodes = cy.nodes().filter(n => n.data('chapterId') === box.chId);
            cy.batch(() => {
              chNodes.forEach(n => {
                const p = n.position();
                n.position({ x: p.x + dx, y: p.y + dy });
              });
            });
          }

          cursorX += box.w + GAP_X;
        }

        cursorY += rowH + GAP_Y;
      }
    }

    // Center the packed chapter layout around the origin so it starts visually centered.
    const boxes = [...packed.values()];
    if (boxes.length) {
      const minX = Math.min(...boxes.map(b => b.position.x - b.w / 2));
      const maxX = Math.max(...boxes.map(b => b.position.x + b.w / 2));
      const minY = Math.min(...boxes.map(b => b.position.y - b.h / 2));
      const maxY = Math.max(...boxes.map(b => b.position.y + b.h / 2));

      const dx = -((minX + maxX) / 2);
      const dy = -((minY + maxY) / 2);

      if (dx !== 0 || dy !== 0) {
        cy.batch(() => {
          cy.nodes().filter(n => n.data('chapterId') != null).forEach(n => {
            const p = n.position();
            n.position({ x: p.x + dx, y: p.y + dy });
          });
        });
        for (const v of packed.values()) {
          v.position = { x: v.position.x + dx, y: v.position.y + dy };
        }
      }
    }

    return packed;
  }

  // ── Backdrops: positioned after layout ───────────────────────────
  function addBackdrops(manifest, chapters, packedChapters) {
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
        const packed = packedChapters?.get(chMeta.id);
        if (packed) {
          position = packed.position;
          w = Math.max(170, packed.w + PAD * 2);
          h = Math.max(70,  packed.h + PAD * 2);
        } else {
          const allBb  = cy.nodes().length ? cy.nodes().boundingBox() : { x1: 0, y2: 0, w: 400 };
          const idx    = manifest.chapters.indexOf(chMeta);
          const stride = (allBb.w + 40) / Math.max(manifest.chapters.length, 1);
          position = { x: allBb.x1 + stride * idx + stride / 2, y: (allBb.y2 || 0) + 120 };
          w = 170; h = 70;
        }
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

    // Keep chapter boxes strong in overview, but lighter when showing edges/nodes
    // so edges remain readable through the region fill.
    cy.nodes('node.region').style(lod === 0
      ? {
          'background-color': 'rgba(8, 15, 40, 0.44)',
          'border-color': 'rgba(55, 110, 210, 0.20)',
          'font-size': 22,
          'font-weight': 750,
          'color': '#7ba4f5',
          'text-valign': 'center',
          'text-halign': 'center',
          'text-margin-y': 0,
          'text-wrap': 'wrap',
          'text-max-width': '260px',
          'text-background-opacity': 0,
          'text-outline-color': '#090d1e',
          'text-outline-width': 2,
          'min-zoomed-font-size': 10,
        }
      : {
          'background-color': 'rgba(8, 15, 40, 0.14)',
          'border-color': 'rgba(55, 110, 210, 0.26)',
          'font-size': 9.5,
          'font-weight': 600,
          'color': '#3d6bb5',
          'text-valign': 'top',
          'text-halign': 'center',
          'text-margin-y': 14,
          'text-wrap': 'none',
          'text-max-width': '9999px',
          'text-background-opacity': 1,
          'text-outline-width': 0,
          'min-zoomed-font-size': 0,
        }
    );

    // Show chapter-to-chapter arrows only in Overview.
    cy.edges('.backdrop-edge').style('display', lod === 0 ? 'element' : 'none');
    cy.edges().filter(e => !e.hasClass('backdrop-edge')).forEach(e => {
      const s = cy.$id(e.data('source'));
      const t = cy.$id(e.data('target'));
      e.style('display',
        s.style('display') !== 'none' && t.style('display') !== 'none'
          ? 'element' : 'none');
    });
  }

  // ── Animated fit helper (always stops previous animation first) ──
  function animateFit(eles, padding, duration) {
    // Clear any queued animations, but don't jump to their end-state (that can
    // cause a visible "blink" when starting a new fit immediately after).
    cy.stop(true, false);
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
  function computeAllRequires() {
    if (!cy) return;
    const incoming = new Map(); // targetId -> Set(sourceId)
    cy.edges().filter(e => !e.hasClass('backdrop-edge')).forEach(e => {
      const src = e.data('source');
      const tgt = e.data('target');
      if (!src || !tgt) return;
      if (cy.$id(tgt).empty()) return;
      if (!incoming.has(tgt)) incoming.set(tgt, new Set());
      incoming.get(tgt).add(src);
    });

    // Chapter-level prereqs: if a chapter has any inter-chapter edges coming in,
    // treat those sources as prerequisites for "root" nodes in that chapter.
    const chapterPrereqs = new Map(); // chapterId -> Set(nodeId)
    const getChapterId = (id) => (typeof id === 'string' ? id.split('.')[0] : null);
    cy.edges('.inter').forEach(e => {
      const src = e.data('source');
      const tgt = e.data('target');
      const tgtCh = getChapterId(tgt);
      if (!tgtCh) return;
      if (!chapterPrereqs.has(tgtCh)) chapterPrereqs.set(tgtCh, new Set());
      chapterPrereqs.get(tgtCh).add(src);
    });

    cy.nodes(':not(.region)').forEach(node => {
      const explicit = node.data('requires') || [];
      const inferred = [...(incoming.get(node.id()) || [])];
      let all = [...new Set([...explicit, ...inferred])];

      // If this is a "root" node (no explicit/inferred prereqs) but its chapter
      // has incoming inter-chapter prerequisites, apply them here.
      if (all.length === 0) {
        const chId = node.data('chapterId');
        const chReq = chId ? [...(chapterPrereqs.get(chId) || [])] : [];
        if (chReq.length) all = chReq;
      }

      node.data('allRequires', all);
    });
  }

  function recomputeLocks(userData) {
    if (!cy) return;
    const completedRaw = userData?.completed_nodes || [];
    const notes = userData?.notes || {};
    const hasNote = (id) => {
      const raw = notes?.[id];
      if (!raw) return false;
      if (Array.isArray(raw)) return raw.some(n => (n?.text || '').trim().length > 0);
      if (raw.text) return (raw.text || '').trim().length > 0;
      return false;
    };
    // Only count a node as "done" if it has at least one note, matching the UI rule.
    const userCompleted = new Set(completedRaw.filter(id => hasNote(id)));

    // Effective completion: only counts as "done" if its prerequisites are
    // also effectively done. This prevents invalid completions from unlocking
    // downstream nodes (and lets us render such nodes as still locked).
    const effective = new Set();
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of userCompleted) {
        if (effective.has(id)) continue;
        const n = cy.$id(id);
        if (!n || n.empty()) continue;
        const req = n.data('allRequires') || n.data('requires') || [];
        if (req.length === 0 || req.every(r => effective.has(r))) {
          effective.add(id);
          changed = true;
        }
      }
    }

    cy.nodes(':not(.region)').forEach(node => {
      const gated = node.data('gated') !== false; // default true
      const req = node.data('allRequires') || node.data('requires') || [];
      const satisfied = effective.has(node.id());

      const shouldLock = gated && req.length > 0 && !req.every(r => effective.has(r));
      node.data('satisfied', satisfied);
      node.data('locked', shouldLock);
      node.toggleClass('completed', satisfied);
      node.toggleClass('locked', shouldLock);
    });
  }

  function applyUserData(userData) {
    if (!cy) return;
    recomputeLocks(userData);
  }

  function setCompleted(nodeId, isComplete) {
    // Deprecated: completion styling is derived in recomputeLocks(userData).
    const n = cy?.$id(nodeId);
    if (n) n.toggleClass('completed', !!isComplete);
  }

  function tryUnlockDependents(userData) {
    // Back-compat name: locks are derived solely from completed prerequisites.
    recomputeLocks(userData);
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

    computeAllRequires();
    runLayout();
    orderNodesWithinChapters(manifest);
    const packedChapters = separateChapters(manifest);
    applyUserData(userData);
    addBackdrops(manifest, chapters, packedChapters);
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
          'border-style': 'dashed',
          'padding': '10px',
          'shape': 'roundrectangle',
          'width': 'label',
          'height': 'label',
          'min-width': '90px',
          'min-height': '34px',
          'z-index-compare': 'manual',
          'z-index': 3,   // concept nodes above edges and backdrops
          'shadow-opacity': 0,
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
          'z-index-compare': 'manual',
          'z-index': 0,   // behind edges and concept nodes
          'events': 'yes',
        },
      },
      // Unlocked but undone: dashed + "lit"
      {
        selector: 'node:not(.region):not(.locked):not(.completed)',
        style: {
          'border-width': 2,
          'shadow-color': '#7ba4f5',
          'shadow-blur': 12,
          'shadow-opacity': 0.28,
          'shadow-offset-x': 0,
          'shadow-offset-y': 0,
        },
      },
      // Locked: dashed + muted (no light)
      {
        selector: 'node.locked',
        style: {
          'border-width': 1.5,
          'opacity': 0.58,
          'shadow-opacity': 0,
        },
      },
      { selector: 'node.unavailable', style: { 'border-color': '#ff9800', 'border-style': 'dashed', 'opacity': 0.45 } },
      // Done: solid + lit
      {
        selector: 'node.completed',
        style: {
          'border-style': 'solid',
          'border-color': '#34d399',
          'border-width': 2.5,
          'opacity': 1,
          'shadow-color': '#34d399',
          'shadow-blur': 14,
          'shadow-opacity': 0.25,
          'shadow-offset-x': 0,
          'shadow-offset-y': 0,
        },
      },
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
          'z-index-compare': 'manual',
          'z-index': 2,   // above backdrops, below concept nodes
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
          'z-index-compare': 'manual',
          'z-index': 2,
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
          'z-index-compare': 'manual',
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

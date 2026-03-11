// main.js — tree picker, HUD, wires everything together

(async () => {
  const homeScreen = document.getElementById('home-screen');
  const graphView  = document.getElementById('graph-view');
  const treeCards  = document.getElementById('tree-cards');
  const hudTitle   = document.getElementById('hud-title');
  const lodBtns    = document.querySelectorAll('.lod-btn');
  const hudBack    = document.getElementById('hud-back');
  const hudNotes   = document.getElementById('hud-notes');

  let activeTreeId   = null;
  let activeManifest = null;
  let activeUserData = null;

  // ── Home screen ───────────────────────────────────────────────────
  async function loadHome() {
    const { trees } = await API.getTrees();
    treeCards.innerHTML = '';
    if (!trees.length) {
      treeCards.innerHTML = '<p class="empty">No trees found. Use the tutorgraph skill to generate one.</p>';
      return;
    }
    for (const tree of trees) {
      const card = document.createElement('div');
      card.className = 'tree-card';
      card.innerHTML = `
        <span class="tree-card-arrow">&#8594;</span>
        <h2>${tree.title}</h2>
        <p class="tree-meta">${tree.id}</p>
      `;
      card.addEventListener('click', () => openTree(tree.id));
      treeCards.appendChild(card);
    }
  }

  // ── Open tree ─────────────────────────────────────────────────────
  async function openTree(treeId) {
    activeTreeId = treeId;

    const [manifest, userData] = await Promise.all([
      API.getManifest(treeId),
      API.getUserData(treeId),
    ]);
    activeManifest = manifest;
    activeUserData = userData;

    const chapters = {};
    await Promise.all(
      manifest.chapters.map(async ch => {
        try { chapters[ch.id] = await API.getChapter(treeId, ch.id); }
        catch { chapters[ch.id] = null; }
      })
    );

    hudTitle.textContent = manifest.title;
    setActiveLodBtn(0);

    homeScreen.classList.add('hidden');
    graphView.classList.remove('hidden');

    GRAPH.init(treeId, manifest, chapters, userData, handleNodeClick);
  }

  // ── Node / region click ───────────────────────────────────────────
  function handleNodeClick(nodeData) {
    if (!nodeData) {
      PANEL.close();
      return;
    }

    // Region click at overview → drill into that chapter
    if (nodeData.type === 'region') {
      const newLod = GRAPH.focusChapter(nodeData.id);
      setActiveLodBtn(newLod ?? 2);
      PANEL.close();
      return;
    }

    PANEL.show(nodeData, activeTreeId, activeUserData);
  }

  // ── LOD buttons ───────────────────────────────────────────────────
  lodBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const lod = parseInt(btn.dataset.lod, 10);
      GRAPH.applyLod(lod);
      setActiveLodBtn(lod);
    });
  });

  function setActiveLodBtn(lod) {
    lodBtns.forEach(b => b.classList.toggle('active', parseInt(b.dataset.lod, 10) === lod));
  }

  // ── Back ──────────────────────────────────────────────────────────
  hudBack.addEventListener('click', () => {
    PANEL.close();
    graphView.classList.add('hidden');
    homeScreen.classList.remove('hidden');
    activeTreeId = null;
  });

  // ── All Notes (bottom-left corner) ────────────────────────────────
  hudNotes.addEventListener('click', async () => {
    if (!activeTreeId) return;
    const text = await API.exportNotes(activeTreeId);
    await navigator.clipboard.writeText(text);
    hudNotes.textContent = 'Copied!';
    setTimeout(() => { hudNotes.textContent = 'All Notes'; }, 1800);
  });

  await loadHome();
})();

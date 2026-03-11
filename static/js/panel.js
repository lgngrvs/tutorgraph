// panel.js — side panel, multi-note system, check-off, fullscreen

const PANEL = (() => {
  let currentTreeId   = null;
  let currentNodeId   = null;
  let currentNodeData = null;
  let userDataCache   = null;
  let currentNotes    = [];  // [{text, timestamp}]
  let editingIdx      = -1;
  let isFullscreen    = false;

  const panel        = document.getElementById('panel');
  const typeBadge    = document.getElementById('panel-type-badge');
  const labelEl      = document.getElementById('panel-label');
  const lockIcon     = document.getElementById('panel-lock-icon');
  const contentEl    = document.getElementById('panel-content');
  const diffSection  = document.getElementById('panel-difficulty');
  const diffDots     = document.getElementById('difficulty-dots');
  const notesList    = document.getElementById('notes-list');
  const notesInput   = document.getElementById('notes-input');
  const inputPreview = document.getElementById('notes-input-preview');
  const fsBtn        = document.getElementById('panel-fullscreen-btn');
  const closeBtn     = document.getElementById('panel-close-btn');
  const btnComplete  = document.getElementById('btn-complete');
  const btnCopyAll   = document.getElementById('btn-copy-all');

  fsBtn.addEventListener('click', toggleFullscreen);
  closeBtn.addEventListener('click', close);
  btnCopyAll.addEventListener('click', copyAll);
  btnComplete.addEventListener('click', toggleComplete);

  notesInput.addEventListener('input', () => {
    inputPreview.innerHTML = renderMD(notesInput.value);
  });
  notesInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      if (notesInput.disabled) return;
      const text = notesInput.value.trim();
      if (text) addNote(text);
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && isFullscreen) exitFullscreen();
  });

  // ── Markdown + KaTeX ────────────────────────────────────────────
  function renderMD(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.innerHTML = marked.parse(text);
    if (window.renderMathInElement) {
      renderMathInElement(div, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '$',  right: '$',  display: false },
        ],
        throwOnError: false,
      });
    }
    return div.innerHTML;
  }

  // ── Notes ─────────────────────────────────────────────────────────
  function loadNotes(userData, nodeId) {
    const raw = userData.notes?.[nodeId];
    if (!raw) return [];
    if (Array.isArray(raw)) return raw;
    if (raw.text) return [raw]; // migrate old single-note format
    return [];
  }

  function renderNotesList() {
    if (currentNodeData?.locked) editingIdx = -1;
    notesList.innerHTML = '';
    currentNotes.forEach((note, idx) => {
      const item = document.createElement('div');
      item.className = 'note-item';

      if (editingIdx === idx) {
        const ta = document.createElement('textarea');
        ta.className = 'note-edit-ta';
        ta.value = note.text;
        ta.addEventListener('keydown', e => {
          if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); saveEditNote(idx, ta.value.trim()); }
          if (e.key === 'Escape') cancelEditNote();
        });

        const actions = document.createElement('div');
        actions.className = 'note-edit-actions';
        actions.append(
          mkBtn('✓', 'Save (Shift+Enter)', () => saveEditNote(idx, ta.value.trim())),
          mkBtn('✗', 'Cancel (Esc)', cancelEditNote)
        );
        item.append(ta, actions);

        notesList.appendChild(item);
        requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); });
      } else {
        const rendered = document.createElement('div');
        rendered.className = 'note-rendered';
        rendered.innerHTML = renderMD(note.text);

        const actions = document.createElement('div');
        actions.className = 'note-actions';
        const copyBtn   = mkBtn('&#x29C9;', 'Copy',   () => navigator.clipboard.writeText(note.text));
        actions.append(copyBtn);
        if (!currentNodeData?.locked) {
          const editBtn   = mkBtn('&#x270F;', 'Edit',   () => startEditNote(idx));
          const deleteBtn = mkBtn('&#x2715;', 'Delete', () => deleteNote(idx));
          deleteBtn.classList.add('note-delete-btn');
          actions.prepend(editBtn);
          actions.append(deleteBtn);
        }
        item.append(rendered, actions);
        notesList.appendChild(item);
      }
    });
    updateCompleteButton();
  }

  function mkBtn(html, title, onclick) {
    const b = document.createElement('button');
    b.className = 'note-action-btn';
    b.title = title;
    b.innerHTML = html;
    b.onclick = onclick;
    return b;
  }

  function startEditNote(idx) {
    if (currentNodeData?.locked) return;
    editingIdx = idx;
    renderNotesList();
  }
  function cancelEditNote()   { editingIdx = -1;  renderNotesList(); }

  async function saveEditNote(idx, text) {
    if (currentNodeData?.locked) return;
    if (!text) return;
    currentNotes[idx] = { ...currentNotes[idx], text, timestamp: new Date().toISOString() };
    editingIdx = -1;
    await persistNotes();
    renderNotesList();
  }

  async function deleteNote(idx) {
    if (currentNodeData?.locked) return;
    currentNotes.splice(idx, 1);
    if (editingIdx >= idx) editingIdx = -1;

    // If no notes remain and node was marked complete, unmark it
    if (currentNotes.length === 0 && userDataCache && currentNodeId) {
      if (!userDataCache.completed_nodes) userDataCache.completed_nodes = [];
      const arr = userDataCache.completed_nodes;
      const ci = arr.indexOf(currentNodeId);
      if (ci !== -1) {
        arr.splice(ci, 1);
        GRAPH.tryUnlockDependents(userDataCache);

        const updated = GRAPH.getNodeData(currentNodeId);
        if (updated) {
          currentNodeData = updated;
          lockIcon.textContent = updated.locked ? '🔒' : '';
          contentEl.innerHTML = updated.locked
            ? renderLockedContent(updated, userDataCache)
            : renderMD(updated.content || '');
          notesInput.disabled = !!updated.locked;
          notesInput.placeholder = updated.locked ? 'Locked — complete prerequisites to add notes…' : 'Add a note… (Shift+Enter to save)';
        }
      }
    }

    await persistNotes();
    renderNotesList();
  }

  async function addNote(text) {
    if (currentNodeData?.locked) return;
    currentNotes.push({ text, timestamp: new Date().toISOString() });
    notesInput.value = '';
    inputPreview.innerHTML = '';
    await persistNotes();
    renderNotesList();
  }

  async function persistNotes() {
    if (!currentTreeId || !currentNodeId || !userDataCache) return;
    if (!userDataCache.notes) userDataCache.notes = {};
    userDataCache.notes[currentNodeId] = currentNotes;
    await API.putUserData(currentTreeId, userDataCache);
  }

  // ── Complete / done ──────────────────────────────────────────────
  function updateCompleteButton() {
    const hasNotes = currentNotes.length > 0;
    const isDone   = GRAPH.getNodeData(currentNodeId)?.satisfied
      ?? (userDataCache?.completed_nodes || []).includes(currentNodeId);
    const isLocked = !!currentNodeData?.locked;
    btnComplete.disabled  = !hasNotes || isLocked;
    btnComplete.innerHTML = isDone ? '&#x2611; Done' : '&#x2610; Done';
    btnComplete.classList.toggle('is-complete', isDone);
    btnComplete.title = isLocked
      ? 'Complete prerequisites first'
      : (hasNotes ? (isDone ? 'Mark incomplete' : 'Mark as done') : 'Add a note first');
  }

  async function toggleComplete() {
    if (!userDataCache || !currentNodeId) return;
    if (currentNodeData?.locked) return;
    if (!userDataCache.completed_nodes) userDataCache.completed_nodes = [];
    const arr = userDataCache.completed_nodes;
    const isDone = GRAPH.getNodeData(currentNodeId)?.satisfied
      ?? arr.includes(currentNodeId);
    const markingDone = !isDone;

    if (markingDone) {
      if (!arr.includes(currentNodeId)) arr.push(currentNodeId);
    } else {
      const idx = arr.indexOf(currentNodeId);
      if (idx !== -1) arr.splice(idx, 1);
    }

    GRAPH.tryUnlockDependents(userDataCache);
    await API.putUserData(currentTreeId, userDataCache);
    const updated = GRAPH.getNodeData(currentNodeId);
    if (updated) {
      currentNodeData = updated;
      lockIcon.textContent = updated.locked ? '🔒' : '';
      contentEl.innerHTML = updated.locked
        ? renderLockedContent(updated, userDataCache)
        : renderMD(updated.content || '');
      notesInput.disabled = !!updated.locked;
      notesInput.placeholder = updated.locked ? 'Locked — complete prerequisites to add notes…' : 'Add a note… (Shift+Enter to save)';
    }
    updateCompleteButton();
  }

  // ── Copy all ─────────────────────────────────────────────────────
  function copyAll() {
    if (!currentNodeData) return;
    const notesText = currentNotes.map((n, i) => `Note ${i + 1}: ${n.text}`).join('\n');
    const text = [
      `[${currentNodeData.chapterId} / ${currentNodeData.type}: ${currentNodeData.label}]`,
      `Content: ${(currentNodeData.content || '').trim()}`,
      notesText || '(no notes)',
    ].join('\n');
    navigator.clipboard.writeText(text);
  }

  // ── Locked content with missing prerequisites ────────────────────
  function renderLockedContent(nodeData, userData) {
    const req = nodeData.allRequires || nodeData.requires || [];
    const missing = req.filter(r => {
      const nd = GRAPH.getNodeData(r);
      return !(nd && nd.satisfied);
    });

    let prereqHtml = '';
    if (missing.length > 0) {
      const items = missing.map(r => {
        const nd    = GRAPH.getNodeData(r);
        const label = nd?.label || r.split('.').pop();
        return `<li class="prereq-item">${label}</li>`;
      }).join('');
      prereqHtml = `<ul class="prereq-list">${items}</ul>`;
    }

    return `<p class="locked-msg">🔒 Complete prerequisites first:</p>${prereqHtml}`;
  }

  // ── Show ─────────────────────────────────────────────────────────
  function show(nodeData, treeId, userData) {
    currentTreeId   = treeId;
    currentNodeId   = nodeData.id;
    currentNodeData = nodeData;
    userDataCache   = userData;
    editingIdx      = -1;
    currentNotes    = loadNotes(userData, nodeData.id);

    typeBadge.textContent = nodeData.type || 'node';
    typeBadge.className   = `badge badge-${nodeData.type || 'note'}`;
    labelEl.textContent   = nodeData.label || nodeData.id;
    lockIcon.textContent  = nodeData.locked ? '🔒' : '';

    contentEl.innerHTML = nodeData.locked
      ? renderLockedContent(nodeData, userData)
      : renderMD(nodeData.content || '');

    if (nodeData.type === 'problem' && nodeData.difficulty != null) {
      diffSection.classList.remove('hidden');
      diffDots.innerHTML = '';
      for (let i = 1; i <= 5; i++) {
        const dot = document.createElement('span');
        dot.className = 'diff-dot' + (i <= nodeData.difficulty ? ' filled' : '');
        diffDots.appendChild(dot);
      }
    } else {
      diffSection.classList.add('hidden');
    }

    notesInput.disabled = !!nodeData.locked;
    notesInput.placeholder = nodeData.locked ? 'Locked — complete prerequisites to add notes…' : 'Add a note… (Shift+Enter to save)';
    notesInput.value = '';
    inputPreview.innerHTML = '';
    renderNotesList();
    panel.classList.add('panel-open');
  }

  // ── Close ────────────────────────────────────────────────────────
  function close() {
    if (isFullscreen) exitFullscreen();
    panel.classList.remove('panel-open');
    currentNodeId   = null;
    currentNodeData = null;
  }

  // ── Fullscreen ───────────────────────────────────────────────────
  function toggleFullscreen() {
    if (isFullscreen) exitFullscreen(); else enterFullscreen();
  }
  function enterFullscreen() {
    isFullscreen = true;
    panel.classList.add('fullscreen');
    document.getElementById('cy').classList.add('hidden');
    fsBtn.title   = 'Exit fullscreen';
    fsBtn.innerHTML = '&#x2715;';
  }
  function exitFullscreen() {
    isFullscreen = false;
    panel.classList.remove('fullscreen');
    document.getElementById('cy').classList.remove('hidden');
    fsBtn.title   = 'Toggle fullscreen';
    fsBtn.innerHTML = '&#x26F6;';
  }

  function updateUserData(ud) { userDataCache = ud; }
  return { show, close, updateUserData };
})();

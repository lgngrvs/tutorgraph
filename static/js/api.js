// api.js — thin fetch wrappers for the Flask backend

const API = {
  async getTrees() {
    const r = await fetch('/api/trees');
    return r.json();
  },

  async getManifest(treeId) {
    const r = await fetch(`/api/tree/${treeId}/manifest`);
    if (!r.ok) throw new Error(`Manifest not found for tree ${treeId}`);
    return r.json();
  },

  async getChapter(treeId, chId) {
    const r = await fetch(`/api/tree/${treeId}/chapter/${chId}`);
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      throw Object.assign(new Error(`Chapter ${chId} unavailable`), { body, status: r.status });
    }
    return r.json();
  },

  async getUserData(treeId) {
    const r = await fetch(`/api/tree/${treeId}/userdata`);
    return r.json();
  },

  async putUserData(treeId, data) {
    await fetch(`/api/tree/${treeId}/userdata`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
  },

  async exportNotes(treeId) {
    const r = await fetch(`/api/tree/${treeId}/notes/export`);
    return r.text();
  },
};

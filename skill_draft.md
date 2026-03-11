Title: tutorgraph
Description: Interview the user, then generate an interactive knowledge-graph learning tree (tutorgraph) as YAML/JSON files that can be loaded in the browser app.

---

## What this skill does

1. **Interview** the user to understand their background, reference material, and learning goal.
2. **Plan** the graph: title, chapters (high-level regions), target node, and inter-chapter edges.
3. **Generate** `manifest.json` first, then one YAML chapter file at a time.
4. **Save** all files under `data/<tree_id>/` so the browser app can load them immediately.

---

## Interview flow

Ask these questions conversationally (not all at once):

1. **Reference material** — What are you trying to learn? Do you have a textbook, paper, or topic?
2. **Background** — What do you already know? (math level, CS background, prior exposure)
3. **Goal** — What should you be able to do/explain after working through this tree?
4. **Scope check** — Propose a target node and high-level chapter structure; confirm with user before generating.

---

## Generation order

1. **`data/index.json`** — Add the new tree entry (or create the file if absent).
2. **`data/<tree_id>/manifest.json`** — Full chapter list + inter-chapter edges.
3. **`data/<tree_id>/ch-<name>.yaml`** — One chapter at a time, validated before moving to the next.

---

## File formats

### `data/index.json`
```json
{
  "trees": [
    { "id": "example", "title": "Example Tree", "manifest": "example/manifest.json" }
  ]
}
```

### `data/<tree_id>/manifest.json`
```json
{
  "title": "Generalized Stokes' Theorem",
  "target_node": "ch-stokes.stokes-theorem",
  "chapters": [
    { "id": "ch-linalg",     "label": "Linear Algebra",   "file": "ch-linalg.yaml" },
    { "id": "ch-manifolds",  "label": "Smooth Manifolds",  "file": "ch-manifolds.yaml" }
  ],
  "inter_chapter_edges": [
    { "from": "ch-linalg.dual-space", "to": "ch-manifolds.cotangent-bundle", "label": "prerequisite" }
  ]
}
```

### `data/<tree_id>/ch-*.yaml`
```yaml
chapter_id: ch-linalg
label: "Linear Algebra Foundations"
layer: 0
nodes:
  - id: dual-space
    type: definition        # region | definition | theorem | proof | note | problem
    layer: 1
    label: "Dual Space"
    locked: true
    content: |
      The **dual space** $V^*$ of a vector space $V$ over $\mathbb{F}$ is
      the space of all linear functionals $\phi: V \to \mathbb{F}$.
    requires: []
  - id: problem-dual-basis
    type: problem
    layer: 2
    label: "Compute the dual basis"
    difficulty: 2           # 1–5; required on all problem nodes
    locked: true
    content: |
      Let $\{e_1, e_2\}$ be the standard basis of $\mathbb{R}^2$. Find the dual basis.
    requires: [dual-space]
edges:
  - from: dual-space
    to: linear-map
checkpoints:
  - after_node: dual-space
    problems: [problem-dual-basis]
```

---

## Node conventions

- **Node IDs** are namespaced as `chapter_id.node_id`, e.g. `ch-linalg.dual-space`. Within a chapter file, use the short form (`dual-space`); the app prepends the chapter ID.
- **Types:** `region` | `definition` | `theorem` | `proof` | `note` | `problem`
- **Layers:** 0 = region (always visible), 1 = concept (visible at LOD ≥ 1), 2 = detail/proof/problem (visible at LOD ≥ 2)
- **`locked: true`** by default; set `locked: false` only for entry-point nodes the user already knows.
- **`difficulty`** (1–5) is required on every `problem` node; omit on all others.

---

## Content format

- Use standard Markdown for prose (`**bold**`, `*italic*`, lists, etc.)
- Inline math: `$...$`
- Display math: `$$...$$`
- Keep content concise — the side panel is narrow. Use a `note` node for extended commentary.

---

## Validation checklist (before saving each chapter)

- [ ] Every `requires` entry refers to a node that exists (in this chapter or another).
- [ ] Every checkpoint `problems` entry refers to a node with `type: problem`.
- [ ] Every `problem` node has a `difficulty` field (1–5).
- [ ] No duplicate node IDs within the chapter.
- [ ] `edges` use short-form IDs (within chapter) or `chapter_id.node_id` (cross-chapter).

---

## Where to save

Save directly to `data/<tree_id>/` in the project root so the Flask server can serve them immediately. After saving, tell the user to refresh the browser.

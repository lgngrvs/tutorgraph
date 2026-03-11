import json
import os
from pathlib import Path

import yaml
from flask import Flask, jsonify, request, send_from_directory

app = Flask(__name__, static_folder="static")
DATA_DIR = Path("data")


def load_json(path: Path):
    with open(path) as f:
        return json.load(f)


def save_json(path: Path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w") as f:
        json.dump(data, f, indent=2)


# ── Static ──────────────────────────────────────────────────────────────────

@app.route("/")
def index():
    return send_from_directory("static", "index.html")


# ── API ──────────────────────────────────────────────────────────────────────

@app.route("/api/trees")
def get_trees():
    path = DATA_DIR / "index.json"
    if not path.exists():
        return jsonify({"trees": []})
    return jsonify(load_json(path))


@app.route("/api/tree/<tree_id>/manifest")
def get_manifest(tree_id):
    path = DATA_DIR / tree_id / "manifest.json"
    if not path.exists():
        return jsonify({"error": "manifest not found"}), 404
    return jsonify(load_json(path))


@app.route("/api/tree/<tree_id>/chapter/<ch_id>")
def get_chapter(tree_id, ch_id):
    manifest_path = DATA_DIR / tree_id / "manifest.json"
    if not manifest_path.exists():
        return jsonify({"error": "manifest not found"}), 404
    manifest = load_json(manifest_path)
    chapter_meta = next((c for c in manifest["chapters"] if c["id"] == ch_id), None)
    if chapter_meta is None:
        return jsonify({"error": "chapter not in manifest"}), 404
    yaml_path = DATA_DIR / tree_id / chapter_meta["file"]
    if not yaml_path.exists():
        return jsonify({"error": "chapter file missing", "chapter_id": ch_id}), 404
    with open(yaml_path) as f:
        data = yaml.safe_load(f)
    return jsonify(data)


@app.route("/api/tree/<tree_id>/userdata", methods=["GET"])
def get_userdata(tree_id):
    path = DATA_DIR / tree_id / "user_data.json"
    if not path.exists():
        return jsonify({})
    return jsonify(load_json(path))


@app.route("/api/tree/<tree_id>/userdata", methods=["PUT"])
def put_userdata(tree_id):
    data = request.get_json(force=True)
    path = DATA_DIR / tree_id / "user_data.json"
    save_json(path, data)
    return jsonify({"ok": True})


@app.route("/api/tree/<tree_id>/notes/export")
def export_notes(tree_id):
    manifest_path = DATA_DIR / tree_id / "manifest.json"
    if not manifest_path.exists():
        return "Tree not found", 404
    manifest = load_json(manifest_path)
    userdata_path = DATA_DIR / tree_id / "user_data.json"
    userdata = load_json(userdata_path) if userdata_path.exists() else {}
    notes = userdata.get("notes", {})

    lines = [f"=== Tree: {manifest['title']} ===\n"]
    for ch_meta in manifest["chapters"]:
        yaml_path = DATA_DIR / tree_id / ch_meta["file"]
        if not yaml_path.exists():
            continue
        with open(yaml_path) as f:
            chapter = yaml.safe_load(f)
        for node in chapter.get("nodes", []):
            node_id = f"{ch_meta['id']}.{node['id']}"
            node_type = node.get("type", "node").capitalize()
            label = node.get("label", node["id"])
            content = node.get("content", "").strip()
            note_text = notes.get(node_id, {}).get("text", "(no note)")
            lines.append(f"[{ch_meta['id']} / {node_type}: {label}]")
            lines.append(f"Content: {content[:200]}{'...' if len(content) > 200 else ''}")
            lines.append(f"My note: {note_text}")
            lines.append("")

    return "\n".join(lines), 200, {"Content-Type": "text/plain; charset=utf-8"}


if __name__ == "__main__":
    app.run(debug=True, port=5000)

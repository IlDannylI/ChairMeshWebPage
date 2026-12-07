"""Flask app: five ModelNet40 chair meshes + an IKEA furniture price dataset.

Routes
  /                                  the page
  /api/meshes                        list of the five meshes (IDs, source links, measurements)
  /api/meshes/<model_id>             one mesh: vertices, triangles, measurements
  /api/furniture/by-category         average / median price per category (chart 1)
  /api/furniture/prices?category=X   raw prices, optionally for one category (chart 2)
"""
import json
from pathlib import Path

import pandas as pd
from flask import Flask, abort, jsonify, render_template, request

BASE_DIR = Path(__file__).parent
DATA_DIR = BASE_DIR / "data"
MESH_DIR = DATA_DIR / "meshes"

# ---- Furniture dataset settings: edit these if your CSV differs -------------
FURNITURE_CSV = DATA_DIR / "furniture.csv"
CATEGORY_COL = "category"   # column holding the furniture category
PRICE_COL = "price"         # column holding the numeric price
PRICE_LABEL = "Price (SAR)" # TODO: confirm the currency on the Kaggle page
SOURCE = {
    "name": "IKEA Furniture (IKEA Saudi Arabia web scrape)",
    "author": "ahmedkallam",
    "url": "https://www.kaggle.com/datasets/ahmedkallam/ikea-sa-furniture-web-scraping",
    "as_of": "4/20/2020 (per the Kaggle description)",
    "downloaded": "2026-01-01",  # TODO: put the date you downloaded the CSV
}
# -----------------------------------------------------------------------------

app = Flask(__name__)

# ---- Load mesh metadata once at startup ------------------------------------
MANIFEST = json.loads((DATA_DIR / "mesh_manifest.json").read_text())
MANIFEST_BY_ID = {m["model_id"]: m for m in MANIFEST}
SUMMARY_BY_ID = {
    row["model_id"]: row
    for row in json.loads(pd.read_csv(DATA_DIR / "mesh_summary.csv").to_json(orient="records"))
}


def mesh_info(model_id):
    """Manifest fields worth sending to the browser, plus measured values."""
    m = MANIFEST_BY_ID[model_id]
    return {
        "model_id": model_id,
        "category": m["category"],
        "split": m["split"],
        "source_url": m["source_url"],
        "measurements": SUMMARY_BY_ID.get(model_id, {}),
        "units": "model units (physical scale is not established)",
    }


# ---- Load the furniture CSV once at startup --------------------------------
def find_column(df, wanted):
    for col in df.columns:
        if col.strip().lower() == wanted.lower():
            return col
    raise KeyError(f"Column '{wanted}' not found. Columns are: {list(df.columns)}")


def load_furniture():
    if not FURNITURE_CSV.exists():
        return None, f"Missing file: {FURNITURE_CSV.name}. Put the Kaggle CSV in the data folder."
    try:
        raw = pd.read_csv(FURNITURE_CSV)
        cat = find_column(raw, CATEGORY_COL)
        price = find_column(raw, PRICE_COL)
    except Exception as error:  # surfaced through the API as a readable message
        return None, str(error)
    df = pd.DataFrame({
        "category": raw[cat].astype(str).str.strip(),
        "price": pd.to_numeric(raw[price], errors="coerce"),
    })
    stats = {"rows_total": int(len(df)), "rows_used": int(df["price"].notna().sum())}
    df = df.dropna(subset=["price"])
    df = df[df["category"] != ""]
    return (df, stats), None


FURNITURE, FURNITURE_ERROR = load_furniture()


def furniture_or_503():
    if FURNITURE is None:
        abort(503, description=FURNITURE_ERROR)
    return FURNITURE


@app.errorhandler(404)
@app.errorhandler(503)
def json_error(error):
    return jsonify({"error": error.description}), error.code


# ---- Routes ----------------------------------------------------------------
@app.route("/")
def home():
    return render_template("index.html", source=SOURCE)


@app.route("/api/meshes")
def list_meshes():
    return jsonify([mesh_info(m["model_id"]) for m in MANIFEST])


@app.route("/api/meshes/<model_id>")
def get_mesh(model_id):
    # Only IDs listed in the manifest are allowed, so no arbitrary file access.
    if model_id not in MANIFEST_BY_ID:
        abort(404, description=f"Unknown model_id: {model_id}")
    geometry = json.loads((MESH_DIR / f"{model_id}.json").read_text())
    geometry.update(mesh_info(model_id))
    return jsonify(geometry)


@app.route("/api/furniture/by-category")
def by_category():
    df, stats = furniture_or_503()
    grouped = (
        df.groupby("category")["price"]
        .agg(count="count", mean_price="mean", median_price="median", min_price="min", max_price="max")
        .reset_index()
        .sort_values("mean_price", ascending=False)
    )
    return jsonify({
        "source": SOURCE,
        "price_label": PRICE_LABEL,
        **stats,
        "categories": json.loads(grouped.round(2).to_json(orient="records")),
    })


@app.route("/api/furniture/prices")
def prices():
    df, stats = furniture_or_503()
    category = request.args.get("category")
    if category:
        df = df[df["category"] == category]
        if df.empty:
            abort(404, description=f"No priced rows for category: {category}")
    return jsonify({
        "source": SOURCE,
        "price_label": PRICE_LABEL,
        "category": category or "All categories",
        "count": int(len(df)),
        "prices": df["price"].tolist(),
    })


if __name__ == "__main__":
    app.run(debug=True)  # debug is for local use only; gunicorn runs it when deployed
// ---------- helpers ----------
async function getJSON(url) {
  const response = await fetch(url);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

function showMessage(selector, text) {
  d3.select(selector).html("").append("div").attr("class", "msg").text(text);
}

const fmt = d3.format(",.0f");
const fmt2 = d3.format(",.2f");

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

// ---------- colors ----------
// One color per chair (viewer, chip, stats badge) and one per furniture category
// (shared by both charts so a category keeps its color everywhere).
const CHAIR_COLORS = {
  chair_0884: "#ef6f5e",
  chair_0885: "#1fb5a8",
  chair_0886: "#f5b83d",
  chair_0866: "#5b7cfa",
  chair_0869: "#a678e8",
};
const DEFAULT_CHAIR_COLOR = "#5b7cfa";
const CATEGORY_PALETTE = [
  "#5b7cfa", "#ef6f5e", "#1fb5a8", "#f5b83d", "#a678e8", "#ef476f", "#3fa7d6", "#7bc96f",
  "#ff8c42", "#c44569", "#2ec4b6", "#8d6e63", "#4a7c59", "#e07be0", "#d4a017", "#3b5998", "#6c757d",
];
const categoryColor = d3.scaleOrdinal(CATEGORY_PALETTE);

// ---------- Three.js mesh viewer ----------
const container = document.getElementById("viewer");
const autoRotateBox = document.getElementById("autorotate");
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); // transparent: CSS draws the backdrop
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setClearColor(0x000000, 0);
container.appendChild(renderer.domElement);

const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.autoRotateSpeed = 1.4;
// Dragging takes over from auto-rotate.
controls.addEventListener("start", () => {
  controls.autoRotate = false;
  autoRotateBox.checked = false;
});
autoRotateBox.checked = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
controls.autoRotate = autoRotateBox.checked;
autoRotateBox.addEventListener("change", () => { controls.autoRotate = autoRotateBox.checked; });

scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a2447, 1.0));
const keyLight = new THREE.DirectionalLight(0xffffff, 0.85);
keyLight.position.set(1, 2, 1.5);
scene.add(keyLight);
const rimLight = new THREE.DirectionalLight(0x6ee7ff, 0.6); // cool edge light from behind
rimLight.position.set(-2, 1, -2);
scene.add(rimLight);

let currentMesh = null;
let currentGrid = null;

function resize() {
  const w = container.clientWidth;
  const h = container.clientHeight;
  if (!w || !h) return; // viewer is on a hidden tab
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(container);
resize();

(function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
})();

async function loadMesh(modelId) {
  const data = await getJSON(`/api/meshes/${modelId}`);
  const color = CHAIR_COLORS[modelId] || DEFAULT_CHAIR_COLOR;
  document.documentElement.style.setProperty("--chair", color);

  if (currentMesh) {
    scene.remove(currentMesh);
    currentMesh.geometry.dispose();
    currentMesh.material.dispose();
  }
  if (currentGrid) {
    scene.remove(currentGrid);
    currentGrid.geometry.dispose();
    currentGrid.material.dispose();
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(data.vertices.flat()), 3));
  geometry.setIndex(data.triangles.flat());
  geometry.computeVertexNormals();
  geometry.center(); // some meshes are far from the origin

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    side: THREE.DoubleSide,   // the meshes are not watertight
    flatShading: true,
    roughness: 0.45,
    metalness: 0.15,
    wireframe: document.getElementById("wireframe").checked,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2; // meshes are Z-up, Three.js is Y-up
  scene.add(mesh);
  currentMesh = mesh;

  geometry.computeBoundingSphere();
  const r = geometry.boundingSphere.radius;

  // Floor grid under the chair.
  mesh.updateMatrixWorld(true);
  const floorY = new THREE.Box3().setFromObject(mesh).min.y;
  const grid = new THREE.GridHelper(r * 4, 16, 0x4f7cff, 0x24315c);
  grid.material.transparent = true;
  grid.material.opacity = 0.85;
  grid.position.y = floorY - r * 0.01;
  scene.add(grid);
  currentGrid = grid;

  camera.near = r / 100;
  camera.far = r * 100;
  camera.updateProjectionMatrix();
  camera.position.set(r * 1.8, r * 1.2, r * 2.2);
  controls.target.set(0, 0, 0);
  controls.update();

  renderStats(data);
}

function renderStats(data) {
  const m = data.measurements;
  document.getElementById("mesh-units").textContent = `Coordinates are in ${data.units}.`;
  const rows = [
    ["Category", data.category],
    ["Vertices", fmt(m.vertices)],
    ["Triangles", fmt(m.triangles)],
    ["Extent X", fmt2(m.extent_x)],
    ["Extent Y", fmt2(m.extent_y)],
    ["Extent Z", fmt2(m.extent_z)],
    ["Surface area", fmt2(m.surface_area)],
    ["Watertight", m.watertight ? "Yes" : "No (open surface)"],
  ];
  const dl = d3.select("#mesh-stats").html("");
  dl.append("dt").text("Model ID");
  dl.append("dd").append("span").attr("class", "id-badge").text(data.model_id);
  rows.forEach(([k, v]) => {
    dl.append("dt").text(k);
    dl.append("dd").text(v);
  });
  dl.append("dt").text("Source");
  dl.append("dd").append("a").attr("href", data.source_url).attr("target", "_blank")
    .attr("rel", "noopener").text("Original file");
}

async function initViewer() {
  const chips = document.getElementById("chips");
  try {
    const meshes = await getJSON("/api/meshes");
    setText("kpi-meshes", String(meshes.length));
    meshes.forEach((m) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chip";
      button.dataset.id = m.model_id;
      button.style.setProperty("--c", CHAIR_COLORS[m.model_id] || DEFAULT_CHAIR_COLOR);
      button.setAttribute("aria-pressed", "false");
      button.innerHTML = '<span class="dot"></span>';
      button.append(m.model_id);
      button.addEventListener("click", () => selectMesh(m.model_id));
      chips.appendChild(button);
    });
    document.getElementById("wireframe").addEventListener("change", (e) => {
      if (currentMesh) currentMesh.material.wireframe = e.target.checked;
    });
    await selectMesh(meshes[0].model_id);
    buildCompare(meshes).catch((e) => showMessage("#thumbs", e.message));
  } catch (error) {
    container.textContent = `Could not load meshes: ${error.message}`;
  }
}

async function selectMesh(modelId) {
  document.querySelectorAll(".chip").forEach((chip) => {
    chip.setAttribute("aria-pressed", String(chip.dataset.id === modelId));
  });
  await loadMesh(modelId);
}

// ---------- D3 chart 1: average price by category ----------
let selectedCategory = "";

function highlightCategory(category) {
  selectedCategory = category;
  d3.selectAll("#chart-category .bar")
    .attr("opacity", (d) => (!category || d.category === category ? 1 : 0.28));
}

function drawCategoryChart(payload, onPick) {
  const rows = payload.categories;
  const margin = { top: 8, right: 56, bottom: 40, left: 220 };
  const rowHeight = 28;
  const width = 660;
  const height = rows.length * rowHeight + margin.top + margin.bottom;

  const x = d3.scaleLinear()
    .domain([0, d3.max(rows, (d) => d.mean_price)]).nice()
    .range([margin.left, width - margin.right]);
  const y = d3.scaleBand()
    .domain(rows.map((d) => d.category))
    .range([margin.top, height - margin.bottom]).padding(0.25);

  const svg = d3.select("#chart-category").html("").append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("role", "img")
    .attr("aria-label", "Bar chart of average price by furniture category");

  svg.append("g").attr("class", "grid").attr("transform", `translate(0,${height - margin.bottom})`)
    .call(d3.axisBottom(x).ticks(5).tickSize(-(height - margin.top - margin.bottom)).tickFormat(""));

  svg.append("g").selectAll("rect").data(rows).join("rect")
    .attr("class", "bar")
    .attr("x", x(0)).attr("y", (d) => y(d.category))
    .attr("width", (d) => x(d.mean_price) - x(0)).attr("height", y.bandwidth())
    .attr("rx", 3)
    .attr("fill", (d) => categoryColor(d.category))
    .on("click", (event, d) => onPick(d.category))
    .append("title").text((d) => `${d.category}: mean ${fmt(d.mean_price)}, median ${fmt(d.median_price)}, ${d.count} items`);

  svg.append("g").selectAll("text").data(rows).join("text")
    .attr("x", (d) => x(d.mean_price) + 6).attr("y", (d) => y(d.category) + y.bandwidth() / 2)
    .attr("dy", "0.35em").attr("font-size", 12).attr("fill", "#e9edf9")
    .text((d) => fmt(d.mean_price));

  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - margin.bottom})`)
    .call(d3.axisBottom(x).ticks(5).tickFormat(fmt));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${margin.left - 4},0)`)
    .call(d3.axisLeft(y).tickSize(0)).call((g) => g.select(".domain").remove())
    .call((g) => g.selectAll("text").style("fill", "#dbe2f5"));
  svg.append("text").attr("class", "axis-title")
    .attr("x", (margin.left + width - margin.right) / 2).attr("y", height - 6)
    .attr("text-anchor", "middle").text(`Average ${payload.price_label}`);

  d3.select("#chart-category").append("p").attr("class", "note").style("margin-top", "8px")
    .text(`${payload.rows_used} of ${payload.rows_total} rows had a usable price.`);
}

// ---------- D3 chart 2: price histogram ----------
function drawHistogram(payload) {
  const prices = payload.prices;
  const color = payload.category === "All categories" ? "#4f7cff" : categoryColor(payload.category);
  const margin = { top: 24, right: 16, bottom: 44, left: 48 };
  const width = 560, height = 340;

  const x = d3.scaleLinear().domain([0, d3.max(prices)]).nice()
    .range([margin.left, width - margin.right]);
  const bins = d3.bin().domain(x.domain()).thresholds(18)(prices);
  const y = d3.scaleLinear().domain([0, d3.max(bins, (b) => b.length)]).nice()
    .range([height - margin.bottom, margin.top]);

  const svg = d3.select("#chart-histogram").html("").append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("role", "img")
    .attr("aria-label", `Histogram of prices for ${payload.category}`);

  svg.append("g").attr("class", "grid").attr("transform", `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).ticks(5).tickSize(-(width - margin.left - margin.right)).tickFormat(""));

  svg.append("g").selectAll("rect").data(bins).join("rect")
    .attr("x", (b) => x(b.x0) + 1).attr("y", (b) => y(b.length))
    .attr("width", (b) => Math.max(0, x(b.x1) - x(b.x0) - 1))
    .attr("height", (b) => y(0) - y(b.length))
    .attr("rx", 2)
    .attr("fill", color)
    .append("title").text((b) => `${fmt(b.x0)} to ${fmt(b.x1)}: ${b.length} items`);

  const median = d3.median(prices);
  svg.append("line")
    .attr("x1", x(median)).attr("x2", x(median)).attr("y1", margin.top - 4).attr("y2", height - margin.bottom)
    .attr("stroke", "#e9edf9").attr("stroke-width", 1.5).attr("stroke-dasharray", "5 4");
  svg.append("text").attr("class", "axis-title")
    .attr("x", x(median) + 6).attr("y", margin.top + 4).text(`median ${fmt(median)}`);

  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - margin.bottom})`)
    .call(d3.axisBottom(x).ticks(6).tickFormat(fmt));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).ticks(5));
  svg.append("text").attr("class", "axis-title")
    .attr("x", (margin.left + width - margin.right) / 2).attr("y", height - 6)
    .attr("text-anchor", "middle").text(payload.price_label);
  svg.append("text").attr("class", "axis-title")
    .attr("transform", "rotate(-90)").attr("x", -(height - margin.bottom + margin.top) / 2).attr("y", 12)
    .attr("text-anchor", "middle").text("Number of items");

  const summary = d3.select("#chart-histogram").append("p").attr("class", "summary");
  [
    ["Category", payload.category],
    ["Items", fmt(payload.count)],
    ["Median", fmt(d3.median(prices))],
    ["Mean", fmt(d3.mean(prices))],
  ].forEach(([label, value]) => {
    const item = summary.append("span");
    item.append("span").text(`${label}: `);
    item.append("strong").text(value);
  });
}

async function loadHistogram(category) {
  const query = category ? `?category=${encodeURIComponent(category)}` : "";
  try {
    drawHistogram(await getJSON(`/api/furniture/prices${query}`));
  } catch (error) {
    showMessage("#chart-histogram", error.message);
  }
}

async function initCharts() {
  try {
    const payload = await getJSON("/api/furniture/by-category");
    const cats = payload.categories;
    const itemTotal = d3.sum(cats, (c) => c.count);
    setText("kpi-items", fmt(payload.rows_used));
    setText("kpi-items-sub", `of ${fmt(payload.rows_total)} rows in the CSV`);
    setText("kpi-categories", String(cats.length));
    setText("kpi-avg", fmt(d3.sum(cats, (c) => c.count * c.mean_price) / itemTotal));
    setText("kpi-avg-sub", payload.price_label);
    const select = document.getElementById("category-select");
    select.add(new Option("All categories", ""));
    payload.categories.forEach((c) => select.add(new Option(`${c.category} (${c.count})`, c.category)));

    const pick = (category) => {
      select.value = category;
      highlightCategory(category);
      loadHistogram(category);
    };

    drawCategoryChart(payload, pick);
    drawCategoryCards(payload, (category) => { pick(category); showView("explore"); });
    select.addEventListener("change", () => pick(select.value));

    // Start on the plain "Chairs" category if the dataset has one (not "Sofas & armchairs").
    const chairs = payload.categories.find((c) => /^chairs?$/i.test(c.category));
    pick(chairs ? chairs.category : "");
  } catch (error) {
    showMessage("#chart-category", error.message);
    showMessage("#chart-histogram", error.message);
    showMessage("#cat-cards", error.message);
  }
}

// ---------- tabs ----------
function showView(view) {
  document.querySelectorAll(".tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.view === view)));
  document.querySelectorAll(".view").forEach((el) => { el.hidden = el.id !== `view-${view}`; });
}
document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => showView(t.dataset.view)));

// ---------- category cards (icons are emoji tiles, not product photos) ----------
const ICONS = [
  [/bed/i, "🛏️"], [/sofa|armchair/i, "🛋️"], [/wardrobe/i, "🚪"], [/^chairs?$/i, "🪑"],
  [/book|shelv/i, "📚"], [/drawer|cabinet|cupboard/i, "🗄️"], [/outdoor/i, "🌿"], [/child/i, "🧸"],
  [/nursery/i, "🍼"], [/bar/i, "🍸"], [/caf/i, "☕"], [/tv|media/i, "📺"], [/trolle/i, "🛒"],
  [/sideboard|buffet|console/i, "🍽️"], [/divider/i, "🪟"], [/table|desk/i, "🖥️"],
];
const iconFor = (name) => (ICONS.find(([re]) => re.test(name)) || [null, "🏠"])[1];

function drawCategoryCards(payload, onPick) {
  const cats = payload.categories;
  const top = d3.max(cats, (c) => c.max_price);
  document.getElementById("cat-note").textContent =
    `Click a category to open its price distribution. Range bars share one scale, in ${payload.price_label}.`;
  const box = d3.select("#cat-cards").html("");
  cats.forEach((c) => {
    const card = box.append("button").attr("type", "button").attr("class", "card")
      .style("--c", categoryColor(c.category)).on("click", () => onPick(c.category));
    card.append("div").attr("class", "tile").text(iconFor(c.category));
    card.append("h3").text(c.category);
    card.append("div").attr("class", "sub").text(`${fmt(c.count)} items, median ${fmt(c.median_price)}`);
    card.append("div").attr("class", "range").append("i")
      .style("left", `${(c.min_price / top) * 100}%`)
      .style("width", `${Math.max(2, ((c.max_price - c.min_price) / top) * 100)}%`);
    card.append("div").attr("class", "sub").text(`${fmt(c.min_price)} to ${fmt(c.max_price)}`);
  });
}

// ---------- compare view: still renders + scatter ----------
async function buildCompare(meshes) {
  const full = await Promise.all(meshes.map((m) => getJSON(`/api/meshes/${m.model_id}`)));
  const W = 380, H = 300;
  const tr = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  tr.setSize(W, H);
  const sc = new THREE.Scene();
  sc.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a2447, 1.0));
  const dl = new THREE.DirectionalLight(0xffffff, 0.85);
  dl.position.set(1, 2, 1.5);
  sc.add(dl);
  const cam = new THREE.PerspectiveCamera(45, W / H, 0.1, 1000);

  const box = d3.select("#thumbs").html("");
  full.forEach((d) => {
    const color = CHAIR_COLORS[d.model_id] || DEFAULT_CHAIR_COLOR;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(d.vertices.flat()), 3));
    g.setIndex(d.triangles.flat());
    g.computeVertexNormals();
    g.center();
    const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), side: THREE.DoubleSide, flatShading: true, roughness: 0.45, metalness: 0.15 });
    const mesh = new THREE.Mesh(g, mat);
    mesh.rotation.x = -Math.PI / 2;
    sc.add(mesh);
    g.computeBoundingSphere();
    const r = g.boundingSphere.radius;
    cam.near = r / 100; cam.far = r * 100;
    cam.position.set(r * 1.8, r * 1.2, r * 2.2);
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    tr.render(sc, cam);
    const still = tr.domElement.toDataURL("image/png");
    sc.remove(mesh); g.dispose(); mat.dispose();

    const card = box.append("button").attr("type", "button").attr("class", "thumb")
      .style("--c", color).on("click", () => { selectMesh(d.model_id); showView("explore"); });
    card.append("img").attr("src", still).attr("alt", `Rendered view of ${d.model_id}`);
    card.append("strong").html('<span class="dot"></span>').append("span").text(d.model_id);
    card.append("div").attr("class", "sub").text(`${fmt(d.measurements.triangles)} triangles`);
    card.append("div").attr("class", "sub").text(`${fmt(d.measurements.vertices)} vertices`);
  });
  tr.dispose();
  drawScatter(full);
}

function drawScatter(full) {
  const rows = full.map((d) => ({ id: d.model_id, x: d.measurements.surface_area, y: d.measurements.triangles }));
  const m = { top: 20, right: 40, bottom: 48, left: 64 }, w = 680, h = 380;
  const x = d3.scaleLinear().domain([0, d3.max(rows, (d) => d.x) * 1.08]).nice().range([m.left, w - m.right]);
  const y = d3.scaleLinear().domain([0, d3.max(rows, (d) => d.y) * 1.15]).nice().range([h - m.bottom, m.top]);
  const svg = d3.select("#chart-compare").html("").append("svg").attr("viewBox", `0 0 ${w} ${h}`)
    .attr("role", "img").attr("aria-label", "Scatter plot of triangle count against surface area for the five chairs");
  svg.append("g").attr("class", "grid").attr("transform", `translate(${m.left},0)`)
    .call(d3.axisLeft(y).ticks(5).tickSize(-(w - m.left - m.right)).tickFormat(""));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${h - m.bottom})`).call(d3.axisBottom(x).ticks(6).tickFormat(fmt));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.left},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(fmt));
  svg.append("text").attr("class", "axis-title").attr("x", (m.left + w - m.right) / 2).attr("y", h - 8)
    .attr("text-anchor", "middle").text("Surface area (model units squared)");
  svg.append("text").attr("class", "axis-title").attr("transform", "rotate(-90)").attr("x", -(h - m.bottom + m.top) / 2)
    .attr("y", 14).attr("text-anchor", "middle").text("Triangles");
  const dots = svg.append("g").selectAll("g").data(rows).join("g").attr("transform", (d) => `translate(${x(d.x)},${y(d.y)})`);
  dots.append("circle").attr("r", 9).attr("fill", (d) => CHAIR_COLORS[d.id] || DEFAULT_CHAIR_COLOR)
    .attr("stroke", "#0a0f1f").attr("stroke-width", 2)
    .append("title").text((d) => `${d.id}: ${fmt(d.y)} triangles, area ${fmt(d.x)}`);
  dots.append("text").attr("x", 14).attr("y", 4).attr("font-size", 12).attr("fill", "#dbe2f5").text((d) => d.id);
}

initViewer();
initCharts();
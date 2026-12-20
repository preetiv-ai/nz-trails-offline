(() => {
const TILE_URL = "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png";
const SUBS = ["a", "b", "c"];
const MAX_SAVE_TILES = 400;           // keep downloads polite to the tile server
const $ = s => document.querySelector(s);
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v))
};
const toast = (msg, ms = 2500) => { const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("hidden"), ms); };

// ---------- service worker (offline) ----------
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
const setNet = () => { const n = $("#net"); n.className = "pill " + (navigator.onLine ? "online" : "offline");
  n.textContent = navigator.onLine ? "● Online" : "● Offline"; };
addEventListener("online", setNet); addEventListener("offline", setNet); setNet();

// ---------- map ----------
const map = L.map("map", { zoomControl: false, attributionControl: true, preferCanvas: true }).setView([-41.3, 172.8], 5);
L.tileLayer(TILE_URL, { subdomains: SUBS, maxZoom: 17, crossOrigin: true,
  attribution: '© OpenStreetMap contributors, SRTM | © OpenTopoMap (CC-BY-SA) | Tracks © DOC (CC BY 4.0)' }).addTo(map);

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const slug = s => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
window.TRAILS.forEach(t => t.id = slug(t.name));
const diffColor = { easy: "#2f8f5b", moderate: "#e6a100", hard: "#c0392b" };
const markerLayer = L.layerGroup().addTo(map);
let trailsSource = "curated";

function drawMarkers() {
  markerLayer.clearLayers();
  TRAILS.forEach(t => L.circleMarker([t.lat, t.lng], { radius: 7, weight: 2, color: "#fff",
    fillColor: diffColor[t.difficulty], fillOpacity: 1 }).addTo(markerLayer).on("click", () => showTrail(t.id)));
}

// ---------- DOC open data (CC BY 4.0) ----------
// Department of Conservation "Walking and Tramping Experiences". Fetched by the phone when online,
// then cached so it works offline. Our hand-written safety notes are kept for the trails we curated.
const DOC_SVC = "https://services1.arcgis.com/3JjYDyG3oajxU6HO/arcgis/rest/services/DOC_Walking_Experiences/FeatureServer";
const DOC_POINTS = DOC_SVC + "/0/query?where=1%3D1&outFields=name,introduction,difficulty,completionTime,hasAlerts,walkingAndTrampingWebPage&returnGeometry=true&outSR=4326&f=geojson";
const docDiff = d => { d = String(d || "").toLowerCase();
  if (d.includes("advanced") || d.includes("expert")) return "hard";
  if (d.includes("intermediate")) return "moderate";
  if (d.includes("eas")) return "easy"; return "moderate"; };
const safeUrl = u => /^https:\/\/(www\.)?doc\.govt\.nz\//i.test(u || "") ? u : null;
function applyDoc(geo) {
  const curated = Object.fromEntries(window.TRAILS.map(t => [slug(t.name), t]));
  const seen = new Set(), out = [];
  for (const f of geo.features || []) {
    const p = f.properties || {}, c = f.geometry?.coordinates; if (!p.name || !c) continue;
    const id = slug(p.name); if (seen.has(id)) continue; seen.add(id);
    const cur = curated[id];
    out.push({ id, name: p.name, lat: c[1], lng: c[0], source: "doc",
      region: cur?.region || "", km: cur?.km ?? null, time: p.completionTime || cur?.time || "",
      difficulty: docDiff(p.difficulty), docDifficulty: p.difficulty || "",
      blurb: p.introduction || cur?.blurb || "", safety: cur?.safety || "",
      alerts: String(p.hasAlerts).toLowerCase() === "yes" || p.hasAlerts === true || p.hasAlerts === 1,
      url: safeUrl(p.walkingAndTrampingWebPage) });
  }
  // keep curated trails DOC doesn't list (e.g. Roys Peak on private land)
  for (const t of window.TRAILS_CURATED) if (!seen.has(slug(t.name))) out.push({ ...t, id: slug(t.name) });
  if (out.length > window.TRAILS_CURATED.length) { window.TRAILS = out; trailsSource = "doc"; drawMarkers(); render(); }
}
async function loadDoc() {
  const cache = await caches.open("data-v1");
  const hit = await cache.match("doc-tracks");
  if (hit) { try { applyDoc(await hit.json()); } catch {} }
  const age = Date.now() - store.get("docFetchedAt", 0);
  if (!navigator.onLine || (hit && age < 24 * 3600e3)) return;
  try {
    const r = await fetch(DOC_POINTS); if (!r.ok) throw 0;
    const geo = await r.json(); if (!geo.features?.length) throw 0;
    await cache.put("doc-tracks", new Response(JSON.stringify(geo), { headers: { "Content-Type": "application/json" } }));
    store.set("docFetchedAt", Date.now()); applyDoc(geo);
    if (!hit) toast(`Loaded ${window.TRAILS.length} DOC tracks`);
  } catch { if (!hit) toast("Couldn't load DOC tracks. Showing the starter list."); }
}
async function loadRoute(t) {
  const url = DOC_SVC + "/1/query?where=" + encodeURIComponent(`name='${t.name.replace(/'/g, "''")}'`) +
    "&outFields=name&returnGeometry=true&outSR=4326&maxAllowableOffset=0.00005&f=geojson";
  const cache = await caches.open("data-v1");
  let res = await cache.match(url);
  if (!res && navigator.onLine) { try { const r = await fetch(url); if (r.ok) { await cache.put(url, r.clone()); res = r; } } catch {} }
  if (!res) return null;
  try { const g = await res.json(); return g.features?.length ? g : null; } catch { return null; }
}

// ---------- ratings ("worth it") ----------
// MVP: stored on this phone. Next step: sync to a shared backend so everyone's ratings combine.
const ratingsFor = id => store.get("ratings", []).filter(r => r.trailId === id);
const avg = id => { const r = ratingsFor(id); return r.length ? r.reduce((a, b) => a + b.stars, 0) / r.length : null; };
const starStr = n => n == null ? "No ratings yet" : "★".repeat(Math.round(n)) + "☆".repeat(5 - Math.round(n)) + " " + n.toFixed(1);

// ---------- bottom sheet ----------
const sheet = $("#sheet"), body = $("#sheetBody");
$("#grip").onclick = () => sheet.classList.toggle("collapsed");
let tab = "trails", query = "";
document.querySelectorAll("#tabs button").forEach(b => b.onclick = () => {
  document.querySelectorAll("#tabs button").forEach(x => x.classList.toggle("active", x === b));
  tab = b.dataset.tab; render(); sheet.classList.remove("collapsed");
});

function render() {
  if (tab === "trails") return renderTrails();
  if (tab === "walks") return renderWalks();
  renderAbout();
}
function renderTrails() {
  const c = map.getCenter(), q = query.trim().toLowerCase();
  let list = TRAILS.filter(t => !q || t.name.toLowerCase().includes(q) || (t.region || "").toLowerCase().includes(q));
  list = list.sort((a, b) => map.distance(c, [a.lat, a.lng]) - map.distance(c, [b.lat, b.lng])).slice(0, 40);
  const focused = document.activeElement?.id === "search";
  body.innerHTML = `<input id="search" type="search" placeholder="Search ${TRAILS.length} tracks…" value="${esc(query)}" autocomplete="off">
    <h3 style="margin:8px 0">${q ? "Matching tracks" : "Tracks near the map centre"}</h3>` + list.map(t => `
    <div class="item" data-id="${esc(t.id)}">
      <div class="meta"><h3>${esc(t.name)}</h3><small>${esc([t.region, t.km ? t.km + " km" : "", t.time].filter(Boolean).join(" · "))}</small><br>
        <span class="rating">${starStr(avg(t.id))}</span>${t.alerts ? ' <small style="color:var(--danger)">⚠ alert</small>' : ""}</div>
      <span class="badge ${t.difficulty}">${t.difficulty}</span>
    </div>`).join("") + (list.length ? "" : `<p class="hint">No tracks match.</p>`);
  const s = $("#search");
  s.oninput = () => { query = s.value; renderTrails(); };
  if (focused) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  body.querySelectorAll(".item").forEach(el => el.onclick = () => showTrail(el.dataset.id));
}
let routeLayer = null;
async function showTrail(id) {
  const t = TRAILS.find(x => x.id === id); if (!t) return;
  map.setView([t.lat, t.lng], 13);
  if (routeLayer) { map.removeLayer(routeLayer); routeLayer = null; }
  const r = ratingsFor(id);
  body.innerHTML = `
    <button class="back">‹ All trails</button>
    <h2 style="margin:4px 0">${esc(t.name)}</h2>
    <small>${esc(t.region)}${t.region ? " · " : ""}<span class="badge ${t.difficulty}">${esc(t.docDifficulty || t.difficulty)}</span></small>
    <div class="stats">${t.km ? `<span>📏 ${t.km} km${t.oneWay ? " one way" : ""}</span>` : ""}${t.time ? `<span>⏱ ${esc(t.time)}</span>` : ""}</div>
    ${t.alerts ? `<div class="safety" style="border-color:var(--danger);background:#fbeaea">⚠️ DOC has active alerts for this track. Check them before you go.</div>` : ""}
    <p>${esc(t.blurb)}</p>
    <p class="rating" style="font-size:18px">${starStr(avg(id))} <small style="color:var(--muted)">(${r.length} worth-it rating${r.length === 1 ? "" : "s"})</small></p>
    ${t.safety ? `<div class="safety">⚠️ ${esc(t.safety)}</div>` : ""}
    ${t.url ? `<p><a href="${esc(t.url)}" target="_blank" rel="noopener">Full track info and alerts on DOC ›</a></p>`
            : `<p class="hint">Check <a href="https://www.doc.govt.nz" target="_blank" rel="noopener">doc.govt.nz</a> for alerts before you go.</p>`}
    <p class="hint" id="routeNote">${t.source === "doc" ? "Loading route line…" : "Start point is approximate."}</p>
    <button class="big" id="dlTrail">⬇ Save this trail's map for offline</button>`;
  body.querySelector(".back").onclick = () => { if (routeLayer) { map.removeLayer(routeLayer); routeLayer = null; } renderTrails(); };
  let bounds = L.latLng(t.lat, t.lng).toBounds(Math.max(4000, (t.km || 5) * 700));
  $("#dlTrail").onclick = () => saveArea(bounds, 15);
  sheet.classList.remove("collapsed");
  if (t.source === "doc") {
    const g = await loadRoute(t);
    const note = $("#routeNote"); if (!note) return;
    if (g) {
      routeLayer = L.geoJSON(g, { style: { color: "#d35400", weight: 4 } }).addTo(map);
      const b = routeLayer.getBounds(); bounds = b.pad(0.1);
      const km = g.features.reduce((s, f) => { const lines = f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.coordinates;
        return s + lines.reduce((a, l) => a + l.slice(1).reduce((d, p, i) => d + map.distance([l[i][1], l[i][0]], [p[1], p[0]]), 0), 0); }, 0) / 1000;
      note.textContent = `Route shown in orange (≈${km.toFixed(1)} km of track line).`;
      map.fitBounds(b, { padding: [30, 30] });
    } else note.textContent = navigator.onLine ? "No route line available for this track." : "Route line not saved yet. Open this track online first.";
  }
}
function renderWalks() {
  const walks = store.get("walks", []);
  body.innerHTML = `<h3 style="margin:4px 0 8px">My walks</h3>` + (walks.length ? walks.slice().reverse().map(w => {
    const t = TRAILS.find(x => x.id === w.trailId);
    return `<div class="item" data-id="${w.id}"><div class="meta"><h3>${t ? t.name : "Free walk"}</h3>
      <small>${new Date(w.start).toLocaleDateString("en-NZ")} · ${(w.dist / 1000).toFixed(2)} km · ${fmtTime(w.dur)} · ↑${Math.round(w.gain)} m</small></div>
      <span class="rating">${w.stars ? "★" + w.stars : ""}</span></div>`; }).join("")
    : `<p class="hint">No walks yet. Tap <b>▶ Start walk</b> at the trailhead. Tracking works with no signal.</p>`);
  body.querySelectorAll(".item").forEach(el => el.onclick = () => {
    const w = walks.find(x => x.id === el.dataset.id);
    if (w && w.path.length > 1) { const pl = L.polyline(w.path, { color: "#1e88e5", weight: 5 }).addTo(map);
      map.fitBounds(pl.getBounds(), { padding: [40, 40] }); sheet.classList.add("collapsed");
      setTimeout(() => map.removeLayer(pl), 15000); }
  });
}
function renderAbout() {
  body.innerHTML = `<h3>How it works</h3>
  <p>1. At home on Wi-Fi, open a trail and tap <b>Save this trail's map</b> (or pan anywhere and tap <b>⬇ Save area</b>).</p>
  <p>2. At the trailhead tap <b>▶ Start walk</b>. GPS works without phone signal.</p>
  <p>3. When you finish, rate it: <b>was it worth the effort?</b> Only finished walks can be rated.</p>
  <p class="hint">This is an early prototype: ratings and walks are saved on this phone only. Keep the screen on while tracking; iPhone pauses GPS for web apps when the screen locks.</p>
  <p class="hint">Maps © OpenStreetMap contributors, © OpenTopoMap. Track data: Department of Conservation, Crown copyright, licensed CC BY 4.0. Always check DOC for alerts.</p>`;
}

// ---------- offline area download ----------
const lon2x = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const lat2y = (lat, z) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
async function saveArea(bounds, maxZ = 15) {
  if (!navigator.onLine) return toast("You're offline. Save maps while on Wi-Fi.");
  const urls = [];
  for (let z = 8; z <= maxZ; z++) {
    const x0 = lon2x(bounds.getWest(), z), x1 = lon2x(bounds.getEast(), z);
    const y0 = lat2y(bounds.getNorth(), z), y1 = lat2y(bounds.getSouth(), z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++)
      urls.push(`https://${SUBS[(x + y) % 3]}.tile.opentopomap.org/${z}/${x}/${y}.png`);
  }
  if (urls.length > MAX_SAVE_TILES) return toast(`That area is too big (${urls.length} tiles). Zoom in further.`, 3500);
  const cache = await caches.open("tiles-v1");
  let done = 0, failed = 0;
  for (let i = 0; i < urls.length; i += 6) {
    await Promise.all(urls.slice(i, i + 6).map(async u => {
      try { if (!(await cache.match(u))) { const r = await fetch(u, { mode: "cors" }); if (r.ok) await cache.put(u, r); else failed++; } }
      catch { failed++; }
      done++;
    }));
    toast(`Saving map… ${Math.round(done / urls.length * 100)}%`, 4000);
  }
  toast(failed ? `Saved with ${failed} tiles missing. Try again on better Wi-Fi.` : "✅ Map saved for offline use", 3500);
  if (navigator.storage?.persist) navigator.storage.persist();
}
$("#saveArea").onclick = () => {
  if (map.getZoom() < 11) return toast("Zoom in to the area you'll walk first (≈ zoom 12+).");
  saveArea(map.getBounds(), Math.min(15, map.getZoom() + 2));
};

// ---------- location ----------
let meMarker = null, lastFix = null;
const meIcon = L.divIcon({ className: "", html: '<div class="me"></div>', iconSize: [18, 18] });
function showMe(lat, lng) { if (!meMarker) meMarker = L.marker([lat, lng], { icon: meIcon }).addTo(map); else meMarker.setLatLng([lat, lng]); }
$("#locate").onclick = () => navigator.geolocation.getCurrentPosition(p => {
  lastFix = p; showMe(p.coords.latitude, p.coords.longitude); map.setView([p.coords.latitude, p.coords.longitude], 15);
}, e => toast("Location unavailable: " + e.message), { enableHighAccuracy: true, timeout: 15000 });

// ---------- tracking ----------
let track = null, watchId = null, timer = null, wakeLock = null;
const fmtTime = ms => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${m}:${String(s % 60).padStart(2, "0")}`; };
async function keepAwake() { try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {} }
document.addEventListener("visibilitychange", () => { if (track && document.visibilityState === "visible") keepAwake(); });

function startWalk() {
  if (!("geolocation" in navigator)) return toast("GPS not available on this device.");
  track = { id: String(Date.now()), start: Date.now(), path: [], dist: 0, gain: 0, lastAlt: null, line: L.polyline([], { color: "#1e88e5", weight: 5 }).addTo(map) };
  store.set("activeTrack", { id: track.id, start: track.start, path: [], dist: 0, gain: 0 });
  $("#trackHud").classList.remove("hidden"); $("#startBtn").classList.add("hidden"); sheet.classList.add("collapsed");
  keepAwake();
  watchId = navigator.geolocation.watchPosition(onFix, e => toast("GPS: " + e.message), { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  timer = setInterval(() => $("#hTime").textContent = fmtTime(Date.now() - track.start), 1000);
}
function onFix(p) {
  const { latitude: lat, longitude: lng, accuracy, altitude } = p.coords;
  showMe(lat, lng);
  if (accuracy > 50) { $("#hHint").textContent = `Weak GPS (±${Math.round(accuracy)} m). Waiting for a better fix…`; return; }
  $("#hHint").textContent = "Tracking. Keep the app open; GPS pauses if the screen locks.";
  const pt = [lat, lng];
  const prev = track.path[track.path.length - 1];
  if (prev) { const d = map.distance(prev, pt); if (d < Math.max(5, accuracy / 2)) return; track.dist += d; }
  if (altitude != null) {
    if (track.lastAlt == null) track.lastAlt = altitude;
    else if (altitude - track.lastAlt > 4) { track.gain += altitude - track.lastAlt; track.lastAlt = altitude; }
    else if (track.lastAlt - altitude > 4) track.lastAlt = altitude;
    $("#hAlt").textContent = Math.round(altitude);
  }
  track.path.push(pt); track.line.addLatLng(pt);
  if (track.path.length === 1) map.setView(pt, 15); else map.panTo(pt, { animate: false });
  $("#hDist").textContent = (track.dist / 1000).toFixed(2); $("#hGain").textContent = Math.round(track.gain);
  store.set("activeTrack", { id: track.id, start: track.start, path: track.path, dist: track.dist, gain: track.gain });
}
function stopWalk() {
  navigator.geolocation.clearWatch(watchId); clearInterval(timer); wakeLock?.release?.(); wakeLock = null;
  $("#trackHud").classList.add("hidden"); $("#startBtn").classList.remove("hidden");
  const w = { id: track.id, start: track.start, dur: Date.now() - track.start, dist: track.dist, gain: track.gain, path: track.path, trailId: null, stars: null };
  map.removeLayer(track.line); track = null; localStorage.removeItem("activeTrack");
  const walks = store.get("walks", []); walks.push(w); store.set("walks", walks);
  askRating(w);
}
$("#startBtn").onclick = startWalk;
$("#stopBtn").onclick = () => { if (confirm("Finish this walk?")) stopWalk(); };

// ---------- rate dialog ----------
const labels = ["", "Not worth it", "Meh", "Decent", "Worth it", "Absolutely worth it!"];
function askRating(w) {
  const dlg = $("#rateDlg");
  $("#rateSummary").textContent = `${(w.dist / 1000).toFixed(2)} km · ${fmtTime(w.dur)} · ↑${Math.round(w.gain)} m`;
  const end = w.path[w.path.length - 1] || w.path[0];
  const sorted = [...TRAILS].sort((a, b) => end ? map.distance(end, [a.lat, a.lng]) - map.distance(end, [b.lat, b.lng]) : 0);
  $("#rateTrail").innerHTML = sorted.map(t => `<option value="${t.id}">${t.name}</option>`).join("") + `<option value="">Not on the list</option>`;
  let stars = 0;
  const box = $("#stars"); box.innerHTML = "";
  for (let i = 1; i <= 5; i++) { const b = document.createElement("button"); b.type = "button"; b.textContent = "★";
    b.onclick = () => { stars = i; [...box.children].forEach((c, j) => c.classList.toggle("on", j < i));
      $("#starLabel").textContent = labels[i]; $("#rateSave").disabled = false; }; box.appendChild(b); }
  $("#rateSave").disabled = true; $("#starLabel").innerHTML = "&nbsp;";
  dlg.onclose = () => {
    const walks = store.get("walks", []); const me = walks.find(x => x.id === w.id);
    if (me) me.trailId = $("#rateTrail").value || null;
    if (dlg.returnValue === "save" && stars && me) {
      me.stars = stars;
      if (me.trailId) { const r = store.get("ratings", []); r.push({ trailId: me.trailId, stars, walkId: w.id, at: Date.now() }); store.set("ratings", r); }
      toast("Thanks! Rating saved ⭐");
    }
    store.set("walks", walks); tab = "walks";
    document.querySelectorAll("#tabs button").forEach(x => x.classList.toggle("active", x.dataset.tab === "walks")); render();
  };
  dlg.showModal();
}

// ---------- recover a walk if the app was closed mid-track ----------
const active = store.get("activeTrack", null);
if (active && active.path?.length) {
  if (confirm("You have an unfinished walk. Finish and save it now?")) {
    const w = { id: active.id, start: active.start, dur: Date.now() - active.start, dist: active.dist, gain: active.gain, path: active.path, trailId: null, stars: null };
    const walks = store.get("walks", []); walks.push(w); store.set("walks", walks); localStorage.removeItem("activeTrack"); askRating(w);
  } else localStorage.removeItem("activeTrack");
}

map.on("moveend", () => { if (tab === "trails" && !body.querySelector(".back") && document.activeElement?.id !== "search") renderTrails(); });
drawMarkers();
render();
loadDoc();
})();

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
const map = L.map("map", { zoomControl: false, attributionControl: true }).setView([-41.3, 172.8], 5);
L.tileLayer(TILE_URL, { subdomains: SUBS, maxZoom: 17, crossOrigin: true,
  attribution: '© OpenStreetMap contributors, SRTM | © OpenTopoMap (CC-BY-SA)' }).addTo(map);

const diffColor = { easy: "#2f8f5b", moderate: "#e6a100", hard: "#c0392b" };
const trailMarkers = {};
TRAILS.forEach(t => {
  trailMarkers[t.id] = L.circleMarker([t.lat, t.lng], { radius: 9, weight: 3, color: "#fff",
    fillColor: diffColor[t.difficulty], fillOpacity: 1 }).addTo(map)
    .on("click", () => showTrail(t.id));
});

// ---------- ratings ("worth it") ----------
// MVP: stored on this phone. Next step: sync to a shared backend so everyone's ratings combine.
const ratingsFor = id => store.get("ratings", []).filter(r => r.trailId === id);
const avg = id => { const r = ratingsFor(id); return r.length ? r.reduce((a, b) => a + b.stars, 0) / r.length : null; };
const starStr = n => n == null ? "No ratings yet" : "★".repeat(Math.round(n)) + "☆".repeat(5 - Math.round(n)) + " " + n.toFixed(1);

// ---------- bottom sheet ----------
const sheet = $("#sheet"), body = $("#sheetBody");
$("#grip").onclick = () => sheet.classList.toggle("collapsed");
let tab = "trails";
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
  const c = map.getCenter();
  const list = [...TRAILS].sort((a, b) => map.distance(c, [a.lat, a.lng]) - map.distance(c, [b.lat, b.lng]));
  body.innerHTML = `<h3 style="margin:4px 0 8px">Trails near the map centre</h3>` + list.map(t => `
    <div class="item" data-id="${t.id}">
      <div class="meta"><h3>${t.name}</h3><small>${t.region} · ${t.km} km · ${t.time}</small><br>
        <span class="rating">${starStr(avg(t.id))}</span></div>
      <span class="badge ${t.difficulty}">${t.difficulty}</span>
    </div>`).join("");
  body.querySelectorAll(".item").forEach(el => el.onclick = () => showTrail(el.dataset.id));
}
function showTrail(id) {
  const t = TRAILS.find(x => x.id === id); if (!t) return;
  map.setView([t.lat, t.lng], 13);
  const r = ratingsFor(id);
  body.innerHTML = `
    <button class="back">‹ All trails</button>
    <h2 style="margin:4px 0">${t.name}</h2>
    <small>${t.region} · <span class="badge ${t.difficulty}">${t.difficulty}</span> · ${t.type}</small>
    <div class="stats"><span>📏 ${t.km} km${t.oneWay ? " one way" : ""}</span><span>⏱ ${t.time}</span></div>
    <p>${t.blurb}</p>
    <p class="rating" style="font-size:18px">${starStr(avg(id))} <small style="color:var(--muted)">(${r.length} worth-it rating${r.length === 1 ? "" : "s"})</small></p>
    <div class="safety">⚠️ ${t.safety}</div>
    <p class="hint">Start point is approximate. Check <a href="https://www.doc.govt.nz" target="_blank">doc.govt.nz</a> for alerts before you go.</p>
    <button class="big" id="dlTrail">⬇ Save this trail's map for offline</button>`;
  body.querySelector(".back").onclick = renderTrails;
  $("#dlTrail").onclick = () => saveArea(L.latLng(t.lat, t.lng).toBounds(Math.max(4000, t.km * 700)), 15);
  sheet.classList.remove("collapsed");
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
  <p class="hint">Maps © OpenStreetMap contributors, © OpenTopoMap. Trail info is a summary; always check DOC.</p>`;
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

map.on("moveend", () => { if (tab === "trails" && !body.querySelector(".back")) renderTrails(); });
render();
})();

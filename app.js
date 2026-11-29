/* ============================================================
   Zeiterfassung — App-Logik
   Zustand: aktueller Zähler + lokale Warteschlange, die per
   WebDAV auf eine CSV-Datei auf wolke.ethz.ch synchronisiert wird.

   Nextcloud-Login, proxyFetch/authHeader/davPath, Projektliste,
   Einstellungen-UI usw. kommen aus shared/common.js (gemeinsam mit
   der Auswertung unter dashboard/).
   ============================================================ */

// Alle Schlüssel tragen das Präfix aus shared/common.js -- siehe dort die
// Begründung (localStorage gilt pro Origin, die Büro-Apps liegen auf
// demselben github.io).
const LS_KEYS = {
  current: LS_PREFIX + "current",
  entries: LS_PREFIX + "entries",              // alle lokal bekannten Einträge (für "Heute")
  dirtyBuckets: LS_PREFIX + "dirty_buckets",   // "Datum|Projekt"-Kombis, die noch synchronisiert werden müssen
  comments: LS_PREFIX + "comments"             // Kommentare pro "Datum|Projekt"
};

// Zielordner innerhalb der persönlichen Nextcloud-Dateien (siehe
// DATA_FOLDER_PATH in shared/common.js). Wird bei Bedarf angelegt.
const TARGET_FOLDER_PATH = DATA_FOLDER_PATH;

// Farbpalette für dynamisch erzeugte Projekt-Buttons (zyklisch, falls mehr
// Projekte als Farben vorhanden sind) -- die Farben von LL HIL. Jede Farbe
// hat drei Töne: "brillant" für laufende/volle Flächen, "tonal" für ruhige
// Farbfelder, "text" für Schrift auf hellem Grund. Auf einer
// Brilliant-Fläche steht die Schrift schwarz, nicht weiss -- weiss ist
// darauf zu kontrastarm.
// Dieselbe Palette steht in dashboard/js/dashboard.js, damit ein Projekt in
// App und Auswertung dieselbe Farbe trägt.
const PROJECT_COLOR_PALETTE = [
  { brillant: "#1B86FF", tonal: "#CDE3FB", text: "#005EC9" }, // Blau
  { brillant: "#00C349", tonal: "#C3EAD2", text: "#01722B" }, // Grün
  { brillant: "#B82AFF", tonal: "#EFCEFF", text: "#8B00D5" }, // Violett
  { brillant: "#FFA100", tonal: "#FEF2DE", text: "#9A5C00" }, // Orange
  { brillant: "#FF2235", tonal: "#FFDCDF", text: "#CC0012" }, // Rot
  { brillant: "#464646", tonal: "#E5E5E5", text: "#464646" }  // Grau
];

// Projektliste aus projekte.txt auf der Nextcloud (Array von { id, name },
// siehe shared/common.js, refreshProjekte()) -- die Nummer (id) wird hier
// bewusst NUR zum Herausparsen des reinen Namens verwendet, nicht für
// Zuordnung/Filterung/Farbe -- siehe Kommentar bei stringHash() unten: die
// Liste erlaubt mehrfach dieselbe Nummer für verschiedene
// interne/nicht-projektbezogene Kategorien, darüber liessen die sich nicht
// mehr unterscheiden.
let projectList = projekte;

// Einfacher String-Hash für die Farbzuordnung (siehe projectColor()) --
// deterministisch aus dem Projektnamen, unabhängig von einer eventuell
// nicht eindeutigen Projektnummer (die zentrale Liste erlaubt z.B. mehrere
// interne/nicht-projektbezogene Kategorien mit derselben Nummer "000", etwa
// "000 Büro Allgemein" und "000 Akquisition" -- über die Nummer liessen die
// sich dann nicht mehr unterscheiden).
function stringHash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

let current = loadJSON(LS_KEYS.current, null);       // { action: 'Neubau Werkhof'|'STOP', start: ISOString }
let entries = loadJSON(LS_KEYS.entries, []);          // { id, date, start, end, durationSec, projectId }
let dirtyBuckets = loadJSON(LS_KEYS.dirtyBuckets, []); // ["2026-08-13|Neubau Werkhof", ...] -- Projektname, siehe Kommentar bei projectColor()
let comments = loadJSON(LS_KEYS.comments, {});         // { "2026-08-13|Neubau Werkhof": "Kommentartext" }

let timerHandle = null;

// ---------- Utilities ----------

function saveState() {
  saveJSON(LS_KEYS.current, current);
  saveJSON(LS_KEYS.entries, entries);
  saveJSON(LS_KEYS.dirtyBuckets, dirtyBuckets);
  saveJSON(LS_KEYS.comments, comments);
}
function formatTime(d) {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function formatHMS(totalSec) {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = Math.floor(totalSec % 60);
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}
function formatHM(totalSec) {
  const h = Math.floor(totalSec / 3600);
  const m = Math.round((totalSec % 3600) / 60);
  return h > 0 ? `${h} h ${pad(m)} min` : `${m} min`;
}
// Aktionen ("Projekt-IDs" im weiteren Sinne) sind seit der Umstellung auf
// namensbasierte Zuordnung schlicht der Projektname selbst (oder "STOP")
// -- siehe Kommentar bei projectColor() oben für die Begründung.
// Position in der aktuellen Projektliste (für die Sortierung von
// Buttons/"Heute"-Liste in Dateireihenfolge).
function projectIndexFromAction(action) {
  return projectList.findIndex((p) => p.name === action);
}
function projectLabel(action) {
  return action || "";
}
// Liefert das Farbtripel { brillant, tonal, text } des Projekts.
function projectColor(action) {
  if (!action) return null;
  return PROJECT_COLOR_PALETTE[stringHash(action) % PROJECT_COLOR_PALETTE.length];
}
// Die drei Töne als CSS-Variablen für ein Element -- die Stilvorlage kennt
// keine Projektfarben, sie greift nur auf diese Variablen zu.
function colorVars(farbe) {
  return `--brillant:${farbe.brillant};--tonal:${farbe.tonal};--projtext:${farbe.text}`;
}

// ---------- Zustandsautomat ----------

function handleButton(action) {
  const now = new Date();
  closeCurrentSession(now);

  // "Pause" gab es früher zusätzlich, tat aber exakt dasselbe wie "Stop"
  // (laufenden Zähler beenden, keinen neuen starten) -- der zweite Knopf
  // stiftete nur Verwirrung und ist deshalb entfallen.
  if (action === "STOP") {
    current = null;
  } else {
    current = { action, start: now.toISOString() };
  }
  saveState();
  render();
  trySync();
}

function bucketKey(date, project) {
  return `${date}|${project}`;
}

function markDirty(key) {
  if (!dirtyBuckets.includes(key)) dirtyBuckets.push(key);
}

function closeCurrentSession(now) {
  if (!current) return;
  const start = new Date(current.start);
  const durationSec = Math.round((now - start) / 1000);
  if (durationSec < 5) return; // Miniklicks (Versehen) nicht loggen

  const date = formatDate(start);
  const projectId = current.action; // Projektname, siehe Kommentar bei stringHash() oben
  const entry = { id: uid(), date, start: formatTime(start), end: formatTime(now), durationSec, projectId };
  entries.push(entry);
  markDirty(bucketKey(date, projectId));
}

// ---------- Rendering ----------

function renderProjectButtons() {
  const container = document.getElementById("projectButtons");

  // Keine Projekte -> erklären statt eine leere Knopfreihe zeigen. Ohne das
  // sieht man nur eine leere Seite und weiss nicht, ob die Datei fehlt,
  // anders heisst oder der Ordnerpfad nicht stimmt (Gross-/Kleinschreibung!).
  if (!projectList.length) {
    const grund = !isConfigured()
      ? "Noch nicht angemeldet — Zugangsdaten unter dem Zahnrad eintragen."
      : projekteFehler
        ? `Die Liste liess sich nicht laden: ${escapeHtml(projekteFehler)}`
        : projekteGeladen
          ? "Die Datei ist da, aber leer."
          : "Wird geladen…";
    container.innerHTML =
      `<p class="grid-hinweis">Keine Projekte geladen. ${grund}<br>` +
      `Erwartet wird <code>${escapeHtml(projekteQuellePfad())}</code> in deinem ` +
      `Nextcloud-Dateibereich, ein Projektname pro Zeile. Gross- und ` +
      `Kleinschreibung müssen genau stimmen.</p>`;
    return;
  }

  container.innerHTML = projectList
    .map((p) => {
      const farbe = projectColor(p.name) || PROJECT_COLOR_PALETTE[0];
      // Der Hinweis "● läuft" auf der aktiven Kachel kommt aus der
      // Stilvorlage (.proj-btn.active .proj-top::after) -- hier steht
      // deshalb nur das Farbfeld und der Name.
      return `<button class="proj-btn" data-action="${escapeHtml(p.name)}" style="${colorVars(farbe)}">
        <span class="proj-top"><span class="proj-swatch" aria-hidden="true"></span></span>
        <span class="proj-name">${escapeHtml(p.name)}</span>
      </button>`;
    })
    .join("");
  container.querySelectorAll(".proj-btn").forEach((btn) => {
    btn.addEventListener("click", () => handleButton(btn.dataset.action));
  });
  // Aktiven Zustand nach Neuaufbau sofort wieder anwenden
  container.querySelectorAll(".proj-btn").forEach((btn) => {
    btn.classList.toggle("active", current && current.action === btn.dataset.action);
  });
}

function render() {
  const statusLabel = document.getElementById("statusLabel");

  document.querySelectorAll(".proj-btn").forEach((btn) => {
    btn.classList.toggle("active", current && current.action === btn.dataset.action);
  });

  if (current) {
    statusLabel.textContent = projectLabel(current.action) + " läuft";
    // Punkt in der Projektfarbe (CSS: .status-label.running::before) --
    // nur solange etwas läuft.
    const farbe = projectColor(current.action) || PROJECT_COLOR_PALETTE[0];
    statusLabel.classList.add("running");
    statusLabel.style.setProperty("--dot", farbe.brillant);
    statusLabel.style.setProperty("--dot-ring", farbe.tonal);
  } else {
    // Hiess früher "Pausiert" -- seit der Pause-Knopf weg ist (er tat
    // dasselbe wie Stop) wäre das irreführend: es läuft schlicht nichts.
    statusLabel.textContent = "Nichts läuft";
    statusLabel.classList.remove("running");
  }

  renderHeaderDate();
  renderToday();
  renderSyncLine();
  tickTimer(); // sofort aktualisieren, nicht erst nach 1s
}

// Datum unter dem Titel im Kopf, z.B. "Mittwoch, 25. November".
function renderHeaderDate() {
  const el = document.getElementById("headerDate");
  if (!el) return;
  el.textContent = new Date().toLocaleDateString("de-CH", {
    weekday: "long",
    day: "numeric",
    month: "long"
  });
}

function tickTimer() {
  const statusTimer = document.getElementById("statusTimer");
  const elapsed = current ? Math.max(0, Math.round((Date.now() - new Date(current.start)) / 1000)) : 0;
  // Die Sekunden stehen in einem eigenen Element, damit sie grau gesetzt
  // werden können (siehe .status-timer .sec) -- der Blick soll auf
  // Stunden und Minuten liegen.
  const [h, m, s] = formatHMS(elapsed).split(":");
  statusTimer.innerHTML = `${h}:${m}<span class="sec">:${s}</span>`;
}

function computeTodayTotals(today) {
  const totals = {};
  entries
    .filter((e) => e.date === today)
    .forEach((e) => { totals[e.projectId] = (totals[e.projectId] || 0) + e.durationSec; });
  if (current) {
    const liveSec = Math.max(0, Math.round((Date.now() - new Date(current.start)) / 1000));
    totals[current.action] = (totals[current.action] || 0) + liveSec;
  }
  return totals;
}

function renderToday() {
  const list = document.getElementById("todayList");
  const today = formatDate(new Date());
  const totals = computeTodayTotals(today);
  // Nach numerischem Index sortieren (P1, P2, P10, ...) statt alphabetisch nach Name,
  // damit die Reihenfolge stabil bleibt und zur Button-Reihenfolge passt.
  const projectIds = Object.keys(totals).sort(
    (a, b) => projectIndexFromAction(a) - projectIndexFromAction(b)
  );

  if (projectIds.length === 0) {
    list.innerHTML = '<li class="empty">Noch keine Einträge</li>';
    return;
  }

  list.innerHTML = projectIds
    .map((id) => {
      const commentVal = comments[bucketKey(today, id)] || "";
      const name = projectLabel(id);
      // Die Projektfarbe wird nur noch als Balken links gezeigt (CSS:
      // .today-list li::before), der Name steht schwarz -- farbige Schrift
      // war auf dem hellen Grund schlecht lesbar.
      const farbe = projectColor(id) || PROJECT_COLOR_PALETTE[0];
      return `<li data-project-id="${escapeHtml(id)}" style="${colorVars(farbe)}">
        <div class="today-row-main">
          <span class="proj-name">${escapeHtml(name)}</span>
          <span class="today-row-actions">
            <span class="proj-time" data-role="time">${formatHM(totals[id])}</span>
            <button type="button" class="today-edit-btn" data-project-id="${escapeHtml(id)}"
                    aria-label="Bearbeiten" title="Bearbeiten">✎</button>
          </span>
        </div>
        <input type="text" class="comment-input" data-project-id="${escapeHtml(id)}"
               placeholder="Kommentar: was hast du gemacht?" value="${escapeHtml(commentVal)}">
      </li>`;
    })
    .join("");

  list.querySelectorAll(".comment-input").forEach((input) => {
    input.addEventListener("change", onCommentChange);
  });
  list.querySelectorAll(".today-edit-btn").forEach((btn) => {
    btn.addEventListener("click", () => openEditEntry(today, btn.dataset.projectId));
  });
}

// Wird jede Sekunde aufgerufen -> nur Zeitanzeige aktualisieren, damit
// Kommentarfelder beim Tippen nicht durch renderToday() neu aufgebaut
// (und damit der Fokus verloren) werden.
function updateTodayTimes() {
  const today = formatDate(new Date());
  const totals = computeTodayTotals(today);
  const list = document.getElementById("todayList");
  const rows = list.querySelectorAll("li[data-project-id]");
  const shownIds = new Set(Array.from(rows).map((li) => li.dataset.projectId));
  const currentIds = new Set(Object.keys(totals));

  const sameSet =
    shownIds.size === currentIds.size &&
    [...shownIds].every((id) => currentIds.has(id));

  if (!sameSet) {
    renderToday(); // neues Projekt heute zum ersten Mal -> Liste neu aufbauen
    return;
  }
  rows.forEach((li) => {
    const timeEl = li.querySelector('[data-role="time"]');
    if (timeEl) timeEl.textContent = formatHM(totals[li.dataset.projectId] || 0);
  });
}

function onCommentChange(e) {
  const projectId = e.target.dataset.projectId;
  const today = formatDate(new Date());
  const key = bucketKey(today, projectId);
  comments[key] = e.target.value.replace(/[\r\n]+/g, " ").trim();
  markDirty(key); // auch reine Kommentaränderungen ohne neue Zeit müssen synchronisiert werden
  saveState();
  trySync();
}

// Die Statusplakette oben rechts. Die drei Zustände, die der Text schon
// immer unterschied, sind jetzt auch farbig: grün-tonal, wenn alles
// gespeichert ist, rot-tonal bei einem Fehlschlag, sonst neutral.
function setSyncState(line, zustand) {
  line.classList.toggle("ok", zustand === "ok");
  line.classList.toggle("err", zustand === "err");
}

function renderSyncLine() {
  const line = document.getElementById("syncLine");
  if (!isConfigured()) {
    line.textContent = "Nextcloud noch nicht eingerichtet · Einstellungen ⚙";
    setSyncState(line, "neutral");
    return;
  }
  const tage = `${dirtyBuckets.length} Projekttag${dirtyBuckets.length === 1 ? "" : "e"}`;
  if (dirtyBuckets.length === 0) {
    line.textContent = "Synchronisiert";
    setSyncState(line, "ok");
  } else if (!navigator.onLine) {
    line.textContent = `Offline · ${tage} werden später synchronisiert`;
    setSyncState(line, "neutral");
  } else if (syncFehler) {
    // Den Grund zeigen statt "wird synchronisiert…" zu behaupten, während in
    // Wirklichkeit jeder Versuch scheitert. Die Einträge selbst sind sicher:
    // sie liegen lokal und werden beim nächsten geglückten Versuch
    // nachgeliefert.
    const rest = syncRueckzug.restSek();
    const wann = rest > 0 ? ` · neuer Versuch in ${Math.ceil(rest / 60)} min` : "";
    line.textContent = `${tage} nicht gespeichert: ${syncFehler}${wann}`;
    setSyncState(line, "err");
  } else {
    line.textContent = `${tage} werden synchronisiert…`;
    setSyncState(line, "neutral");
  }
}

// ---------- CSV ----------
// Format: eine Zeile pro (Datum, Projekt) statt pro Sitzung -- mehrere Wechsel
// zum selben Projekt am selben Tag werden zu einer Summe zusammengefasst.
// ProjektID enthält denselben Wert wie "Projekt" (den Projektnamen) --
// Zuordnung/Filter/Farbe laufen namensbasiert, siehe Kommentar bei
// stringHash() oben (eine Projektnummer kann in der zentralen Liste
// mehrfach vergeben sein, z.B. für mehrere interne Kategorien, und wäre
// deshalb keine eindeutige ID). Die Spalte bleibt trotzdem bestehen, um das
// CSV-Format nicht zu ändern.
const CSV_HEADER = "Datum,Projekt,Dauer_Min,Kommentar,Person,ProjektID";

function csvField(v) {
  const s = String(v ?? "");
  if (/[",\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function parseCsvLine(line) {
  const result = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else { inQuotes = false; }
      } else {
        cur += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      result.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  result.push(cur);
  return result;
}

function parseCsvRows(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
  return lines.slice(1).map((line) => {
    const [date, project, durationMin, comment, person, projectId] = parseCsvLine(line);
    return { date, project, durationMin, comment: comment || "", person: person || "", projectId: projectId || "" };
  });
}

function rowToCsvLine(row) {
  return [row.date, row.project, row.durationMin, row.comment || "", row.person || "", row.projectId || ""]
    .map(csvField)
    .join(",");
}

function sumDurationSec(date, projectId) {
  return entries
    .filter((e) => e.date === date && e.projectId === projectId)
    .reduce((sum, e) => sum + e.durationSec, 0);
}

// ---------- Projektliste ----------

async function refreshAppData() {
  try {
    const list = await refreshProjekte();
    const changed = JSON.stringify(list) !== JSON.stringify(projectList);
    projectList = list;
    // Bei leerer Liste IMMER neu zeichnen: der Inhalt der Knopfreihe ist dann
    // die Begründung (siehe renderProjectButtons()), und die ändert sich,
    // ohne dass sich die Liste selbst ändert -- aus "Wird geladen…" wird
    // z.B. "Datei nicht gefunden (404)".
    if (changed || !list.length) renderProjectButtons();
    render();
  } catch (err) {
    // Offline oder Datei (noch) nicht erreichbar -> letzten bekannten Stand
    // weiterverwenden, kein harter Fehler für die Zeiterfassung selbst.
    console.warn("Projektliste konnte nicht geladen werden:", err);
  }
}

// ---------- Manuell nachtragen / bearbeiten ----------

// null -> Dialog im "Nachtragen"-Modus (neue Zeit addieren). Sonst
// { date, projectId } -> Dialog bearbeitet die bereits erfassten Einträge
// dieses "Heute"-Buckets (siehe openEditEntry()).
let editingBucket = null;

function openManualEntry() {
  editingBucket = null;

  const dateInput = document.getElementById("manualDate");
  const today = formatDate(new Date());
  dateInput.value = today;
  dateInput.max = today; // kein Nachtragen in der Zukunft
  dateInput.disabled = false;

  const projectSelect = document.getElementById("manualProject");
  projectSelect.innerHTML = projectList
    .map((p) => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name)}</option>`)
    .join("");
  projectSelect.disabled = false;

  document.getElementById("manualHours").value = "";
  document.getElementById("manualMinutes").value = "";
  document.getElementById("manualComment").value = "";
  document.getElementById("manualResult").textContent = "";

  document.getElementById("manualTitle").textContent = "Zeit nachtragen";
  document.getElementById("saveManualBtn").textContent = "Hinzufügen";
  document.getElementById("deleteManualBtn").style.display = "none";
  document.getElementById("manualOverlay").classList.remove("hidden");
}

// Öffnet denselben Dialog im Bearbeiten-Modus für einen bereits in der
// "Heute"-Liste gezeigten Eintrag (Datum+Projekt): Datum/Projekt sind fix
// (nur für heute aufrufbar), Dauer/Kommentar sind mit der aktuellen Summe
// vorbefüllt und überschreiben beim Speichern die bisherigen Einträge
// dieses Buckets, statt eine weitere Zeit hinzuzuzählen.
function openEditEntry(date, projectId) {
  editingBucket = { date, projectId };

  const dateInput = document.getElementById("manualDate");
  dateInput.value = date;
  dateInput.max = date;
  dateInput.disabled = true;

  const projectSelect = document.getElementById("manualProject");
  projectSelect.innerHTML = `<option value="${escapeHtml(projectId)}">${escapeHtml(projectLabel(projectId))}</option>`;
  projectSelect.value = projectId;
  projectSelect.disabled = true;

  const totalSec = sumDurationSec(date, projectId);
  document.getElementById("manualHours").value = Math.floor(totalSec / 3600) || "";
  document.getElementById("manualMinutes").value = Math.round((totalSec % 3600) / 60) || "";
  document.getElementById("manualComment").value = comments[bucketKey(date, projectId)] || "";
  document.getElementById("manualResult").textContent = "";

  document.getElementById("manualTitle").textContent = "Zeit bearbeiten";
  document.getElementById("saveManualBtn").textContent = "Speichern";
  document.getElementById("deleteManualBtn").style.display = "";
  document.getElementById("manualOverlay").classList.remove("hidden");
}

function closeManualEntry() {
  document.getElementById("manualOverlay").classList.add("hidden");
  editingBucket = null;
}

function deleteBucketEntries(date, projectId) {
  entries = entries.filter((e) => !(e.date === date && e.projectId === projectId));
  const key = bucketKey(date, projectId);
  delete comments[key];
  markDirty(key);
  saveState();
  render();
  trySync();
}

function deleteEditingEntry() {
  if (!editingBucket) return;
  const name = projectLabel(editingBucket.projectId);
  if (!confirm(`Erfasste Zeit für "${name}" heute wirklich löschen?`)) return;
  deleteBucketEntries(editingBucket.date, editingBucket.projectId);
  closeManualEntry();
}

function saveManualEntry() {
  const resultEl = document.getElementById("manualResult");
  const date = document.getElementById("manualDate").value;
  const projectId = document.getElementById("manualProject").value;
  const hours = parseInt(document.getElementById("manualHours").value, 10) || 0;
  const minutes = parseInt(document.getElementById("manualMinutes").value, 10) || 0;
  const commentText = document.getElementById("manualComment").value.trim();

  if (!date) {
    resultEl.textContent = "Bitte ein Datum wählen.";
    resultEl.className = "test-result err";
    return;
  }
  if (!projectId) {
    resultEl.textContent = "Bitte ein Projekt wählen.";
    resultEl.className = "test-result err";
    return;
  }
  const durationSec = hours * 3600 + minutes * 60;
  if (durationSec <= 0) {
    resultEl.textContent = "Bitte eine Dauer grösser als 0 eingeben.";
    resultEl.className = "test-result err";
    return;
  }

  // Bearbeiten-Modus: bisherige Einträge dieses Buckets ersetzen statt eine
  // weitere Zeit hinzuzuzählen (siehe openEditEntry()).
  if (editingBucket) {
    entries = entries.filter((e) => !(e.date === editingBucket.date && e.projectId === editingBucket.projectId));
  }

  const entry = { id: uid(), date, start: "", end: "", durationSec, projectId };
  entries.push(entry);

  const key = bucketKey(date, projectId);
  if (editingBucket) {
    if (commentText) comments[key] = commentText;
    else delete comments[key];
  } else if (commentText) {
    comments[key] = comments[key] ? `${comments[key]}; ${commentText}` : commentText;
  }
  markDirty(key);
  saveState();
  closeManualEntry();
  render();
  trySync();
}

// ---------- WebDAV Sync ----------

function davSegments() {
  return ncSegments(TARGET_FOLDER_PATH);
}

function davFileRelativePath() {
  const year = new Date().getFullYear();
  return davPath([...davSegments(), `zeiterfassung_${year}.csv`].join("/"));
}

function ensureFolder() {
  return ensureFolderPath(davSegments());
}

let syncing = false;
let syncFehler = null; // Grund des letzten Fehlschlags, für die Statuszeile
// Wie bei der Projektliste: bei dauerhaftem Fehlschlag Wartezeit verdoppeln
// statt unbegrenzt alle 30s weiterzuprobieren (siehe rueckzug() in
// shared/common.js). Nicht synchronisierte Einträge bleiben derweil lokal
// liegen und gehen nicht verloren.
const syncRueckzug = rueckzug(30, 900); // 30 s, verdoppelnd bis 15 min

async function trySync() {
  if (syncing) return;
  if (!isConfigured()) { renderSyncLine(); return; }
  if (dirtyBuckets.length === 0) { renderSyncLine(); return; }
  if (!navigator.onLine) { renderSyncLine(); return; }
  if (!syncRueckzug.darf()) { renderSyncLine(); return; }

  syncing = true;
  try {
    await ensureFolder();

    const relPath = davFileRelativePath();
    let existingText = "";
    const getRes = await proxyFetch(relPath, { method: "GET", headers: authHeader() });
    if (getRes.status === 200) {
      existingText = await getRes.text();
    } else if (getRes.status === 404) {
      existingText = CSV_HEADER + "\n";
    } else if (getRes.status === 429) {
      throw new Error("Zu viele Anfragen (429) – Nextcloud bremst ab");
    } else if (getRes.status === 401) {
      throw new Error("Zugangsdaten abgelehnt (401)");
    } else {
      throw new Error(`Lesen fehlgeschlagen (${getRes.status})`);
    }

    const rows = parseCsvRows(existingText);
    const person = personName();
    const keysToSync = [...dirtyBuckets];

    keysToSync.forEach((key) => {
      const sepIdx = key.indexOf("|");
      const date = key.slice(0, sepIdx);
      const projectId = key.slice(sepIdx + 1);
      const totalSec = sumDurationSec(date, projectId);
      const comment = comments[key] || "";
      const idx = rows.findIndex((r) => r.date === date && r.projectId === projectId && r.person === person);

      // Alle Einträge für diesen Bucket wurden gelöscht (siehe
      // deleteBucketEntries()) -> Zeile aus der CSV entfernen statt mit 0
      // Minuten weiterzuführen.
      if (totalSec <= 0 && !comment) {
        if (idx >= 0) rows.splice(idx, 1);
        return;
      }

      const durationMin = (totalSec / 60).toFixed(2);
      const name = projectLabel(projectId); // aktuellen Namen zum Sync-Zeitpunkt auflösen
      const rowObj = { date, project: name, durationMin, comment, person, projectId };
      if (idx >= 0) rows[idx] = rowObj;
      else rows.push(rowObj);
    });

    const updated = CSV_HEADER + "\n" + rows.map(rowToCsvLine).join("\n") + "\n";

    const putRes = await proxyFetch(relPath, {
      method: "PUT",
      headers: { ...authHeader(), "Content-Type": "text/csv" },
      body: updated
    });
    if (!putRes.ok) throw new Error(`Schreiben fehlgeschlagen (${putRes.status})`);

    dirtyBuckets = dirtyBuckets.filter((k) => !keysToSync.includes(k));
    saveState();
    syncRueckzug.erfolg();
    syncFehler = null;
    renderSyncLine();
  } catch (err) {
    syncRueckzug.fehler();
    syncFehler = err.message;
    console.warn("Sync fehlgeschlagen:", err);
    renderSyncLine();
  } finally {
    syncing = false;
  }
}

// ---------- Init ----------

function init() {
  renderProjectButtons(); // Projekt-Buttons dynamisch erzeugen (Klick-Listener inklusive)

  document.querySelectorAll(".control-buttons .proj-btn[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => handleButton(btn.dataset.action));
  });

  initSettingsUI({
    checkRelPath: davFileRelativePath,
    ensureFolderFn: ensureFolder,
    onSaved: () => { render(); trySync(); refreshAppData(); }
  });

  document.getElementById("manualEntryBtn").addEventListener("click", openManualEntry);
  document.getElementById("closeManual").addEventListener("click", closeManualEntry);
  document.getElementById("cancelManualBtn").addEventListener("click", closeManualEntry);
  document.getElementById("saveManualBtn").addEventListener("click", saveManualEntry);
  document.getElementById("deleteManualBtn").addEventListener("click", deleteEditingEntry);

  window.addEventListener("online", trySync);
  window.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") { trySync(); refreshAppData(); }
  });

  render();
  timerHandle = setInterval(() => { tickTimer(); updateTodayTimes(); }, 1000);
  setInterval(trySync, 30000); // periodischer Retry, falls offline verpasst
  setInterval(refreshAppData, 60000); // Projektliste alle 60s neu laden

  refreshAppData();
  if (isConfigured()) trySync();

  registerServiceWorkerWithAutoUpdate();
}

document.addEventListener("DOMContentLoaded", init);

/* ============================================================
   Zeiterfassung — Auswertungs-Dashboard
   Liest die Zeiterfassungs-CSVs aus dem Nextcloud-Ordner der
   angemeldeten Person und stellt sie filterbar dar.

   Datenzugriff läuft über ../shared/common.js, dieselbe Schicht wie
   die Haupt-App: angemeldet -> echte Daten von wolke.ethz.ch, nicht
   angemeldet -> Demo-Beispieldaten.
   ============================================================ */

// Gleiche Palette wie die Haupt-App (siehe app.js), für konsistente Farben
// pro Projekt -- die Farben von LL HIL mit je drei Tönen.
const PROJECT_COLOR_PALETTE = [
  { brillant: "#1B86FF", tonal: "#CDE3FB", text: "#005EC9" }, // Blau
  { brillant: "#00C349", tonal: "#C3EAD2", text: "#01722B" }, // Grün
  { brillant: "#B82AFF", tonal: "#EFCEFF", text: "#8B00D5" }, // Violett
  { brillant: "#FFA100", tonal: "#FEF2DE", text: "#9A5C00" }, // Orange
  { brillant: "#FF2235", tonal: "#FFDCDF", text: "#CC0012" }, // Rot
  { brillant: "#464646", tonal: "#E5E5E5", text: "#464646" }  // Grau
];

// Soll gemäss Pensum: 41 h Vollzeit-Woche x 70 % = 28,7 h, verteilt auf
// fünf Arbeitstage (Mo–Fr). Das ist nur eine Orientierung -- es gibt keine
// Gleitzeit-Abrechnung, Plus-/Minusstunden werden darum nirgends
// aufsummiert oder gespeichert. Feiertage und Ferien kennt die App nicht,
// in solchen Wochen liegt das Soll entsprechend zu hoch.
const SOLL_STUNDEN_VOLLZEIT = 41;
const PENSUM = 0.7;
const SOLL_MIN_PRO_WOCHE = SOLL_STUNDEN_VOLLZEIT * PENSUM * 60;
const SOLL_MIN_PRO_ARBEITSTAG = SOLL_MIN_PRO_WOCHE / 5;

let allRows = [];        // alle geladenen Zeilen, ungefiltert
let geladeneJahre = [];  // Jahre, deren CSVs gerade in allRows liegen

// ---------- CSV-Parsing (gleiche Logik wie Haupt-App) ----------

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

// Die vierte Spalte ("Kommentar") wird nur noch übersprungen: die App
// schreibt keine Kommentare mehr und die Auswertung zeigt keine an. Im
// Format bleibt die Spalte stehen, damit bestehende Dateien weiter
// eingelesen werden können (siehe CSV_HEADER in ../app.js).
function parseCsvRows(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
  return lines.slice(1).map((line) => {
    const [date, project, durationMin, , person, projectId] = parseCsvLine(line);
    return {
      date,
      project,
      durationMin: parseFloat(durationMin) || 0,
      person: person || "",
      projectId: projectId || ""
    };
  });
}

// ---------- Datenladen ----------
//
// proxyFetch/authHeader/davPath/ncSegments/DATA_FOLDER_PATH kommen aus
// ../shared/common.js -- dieselbe Schicht wie in der Haupt-App. Ohne
// gespeicherte Zugangsdaten antwortet dort die Demo-Attrappe mit
// Beispieldaten, das Dashboard braucht dafür keinen eigenen Sonderfall.

const ZEITERFASSUNG_FOLDER_PATH = DATA_FOLDER_PATH;

function zeitSegments() {
  return ncSegments(ZEITERFASSUNG_FOLDER_PATH);
}

const PROPFIND_LIST_BODY =
  '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname/></d:prop></d:propfind>';

// Alle CSV-Dateien im Zeiterfassungs-Ordner. Die Haupt-App legt pro Jahr
// eine Datei an (zeiterfassung_2026.csv); gelesen wird der ganze Ordner,
// damit auch von Hand abgelegte oder anders benannte CSVs mitkommen.
async function listCsvFilenames() {
  const relPath = davPath(zeitSegments().join("/") + "/");
  const res = await proxyFetch(relPath, {
    method: "PROPFIND",
    headers: { ...authHeader(), Depth: "1", "Content-Type": "application/xml" },
    body: PROPFIND_LIST_BODY
  });
  if (!res.ok) throw new Error(`Ordnerinhalt lesen fehlgeschlagen (${res.status})`);
  const doc = new DOMParser().parseFromString(await res.text(), "application/xml");
  return Array.from(doc.getElementsByTagNameNS("DAV:", "href"))
    .map((el) => decodeURIComponent(el.textContent.replace(/\/$/, "").split("/").pop() || ""))
    .filter((name) => name.toLowerCase().endsWith(".csv"));
}

async function fetchCsv(filename) {
  const relPath = davPath([...zeitSegments(), filename].join("/"));
  const res = await proxyFetch(relPath, { method: "GET", headers: authHeader() });
  if (res.status === 404) return "";
  if (!res.ok) throw new Error(`${filename}: Status ${res.status}`);
  return await res.text();
}

async function loadAllData(jahre) {
  const statusLine = document.getElementById("statusLine");
  statusLine.textContent = "Lädt…";
  allRows = [];

  try {
    const alle = await listCsvFilenames();
    // Zu einem Jahr gehören alle Dateien, deren Name die Jahreszahl trägt;
    // Dateien ohne Jahreszahl werden immer mitgelesen und danach über die
    // Datumsspalte gefiltert.
    const passend = alle.filter(
      (n) => jahre.some((j) => n.includes(String(j))) || !/\d{4}/.test(n)
    );
    const texte = await Promise.all(passend.map(fetchCsv));
    const rows = [];
    texte.forEach((t) => {
      if (t) rows.push(...parseCsvRows(t));
    });
    allRows = rows.filter((r) => jahre.some((j) => (r.date || "").startsWith(String(j))));
    geladeneJahre = jahre;

    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const quelle = istDemo() ? "Beispieldaten" : "Stand";
    statusLine.textContent = `${quelle}: ${hh}:${mm} · ${allRows.length} Einträge geladen`;
  } catch (err) {
    console.warn("Auswertung konnte nicht geladen werden:", err);
    statusLine.textContent = navigator.onLine
      ? "Daten konnten nicht geladen werden."
      : "Offline – keine Daten geladen.";
  }
}

// ---------- Filter-UI ----------

// Kein Personen-Filter: die CSVs im eigenen Nextcloud-Ordner stammen alle von
// einer Person. Die Spalte "Person" bleibt trotzdem in der CSV (siehe
// CSV_HEADER in app.js) -- das Format soll zur Büro-App kompatibel bleiben,
// falls der Ordner einmal geteilt wird.
function populateFilters() {
  const projectSelect = document.getElementById("filterProject");
  // Auswahl über das Neuaufbauen hinweg halten, sonst springt der Filter bei
  // jedem Jahreswechsel/Aktualisieren zurück auf "Alle Projekte".
  const bisher = projectSelect.value;
  const projects = [...new Set(allRows.map((r) => r.project))].sort();

  projectSelect.innerHTML =
    '<option value="">Alle Projekte</option>' +
    projects.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join("");
  if (bisher && projects.includes(bisher)) projectSelect.value = bisher;
}

// Erstes Jahr, für das überhaupt Zeiterfassungs-CSVs existieren. Ein fester
// Wert statt z.B. "letzte 3 Jahre", damit ältere Jahre nicht jedes Jahr aufs
// Neue unerreichbar werden. Er begrenzt, wie weit man zurückblättern kann
// (siehe darfRueckwaerts()) -- sonst klickte man sich endlos durch leere
// Wochen.
const EARLIEST_YEAR = 2023;

// ---------- Zeitraum: blättern statt auswählen ----------
//
// Gezeigt wird immer EIN Zeitraum: eine Woche (Mo–So) oder ein Monat, mit
// Pfeilen schrittweise vor und zurück; beim Öffnen die laufende Woche.
// Gemerkt wird dafür nur ein "Anker" -- irgendein Tag im gezeigten Zeitraum;
// die Grenzen rechnet ankerRange() daraus aus. Beim Umschalten zwischen
// Woche und Monat bleibt der Anker stehen, man landet also im Monat der
// Woche, die man gerade ansah, und nicht wieder bei heute.
//
// Der Zeitraum bestimmt mit, welche Jahres-CSVs geladen sein müssen (siehe
// benoetigteJahre()/refresh()) -- anders als früher gibt es keine
// Jahresauswahl mehr, die man danebenstellen und leer laufen lassen könnte.
// Eine Woche über den Jahreswechsel lädt beide Jahre.
let anker = new Date();
// Der zuletzt gewählte Typ, um beim Wechsel auf "frei wählbar" Von/Bis mit
// dem bis dahin gezeigten Zeitraum vorzubelegen.
let letzterTyp = "woche";

function toISODate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
// new Date("YYYY-MM-DD") parst als UTC-Mitternacht -- in Zeitzonen westlich
// von UTC würde das lokal auf den Vortag zurückfallen. Hier bewusst mit den
// einzelnen Zahlen konstruiert, damit es immer der lokale Tag bleibt.
function parseISODate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function startOfWeek(d) {
  // Montag als Wochenbeginn.
  const diff = (d.getDay() + 6) % 7;
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - diff);
  return monday;
}

function periodenTyp() {
  return document.getElementById("filterZeitraum").value;
}

// Grenzen des Zeitraums, in dem "datum" liegt.
function ankerRange(typ, datum) {
  if (typ === "monat") {
    const erster = new Date(datum.getFullYear(), datum.getMonth(), 1);
    const letzter = new Date(datum.getFullYear(), datum.getMonth() + 1, 0);
    return { von: toISODate(erster), bis: toISODate(letzter) };
  }
  const montag = startOfWeek(datum);
  const sonntag = new Date(montag.getFullYear(), montag.getMonth(), montag.getDate() + 6);
  return { von: toISODate(montag), bis: toISODate(sonntag) };
}

function getActiveRange() {
  const typ = periodenTyp();
  if (typ === "frei") {
    const von = document.getElementById("filterVon").value;
    const bis = document.getElementById("filterBis").value;
    // Nur eine Seite gesetzt -> dieser eine Tag. Gar keine (kommt nach dem
    // Vorbelegen in onZeitraumChange() nicht mehr vor) -> die laufende Woche.
    if (!von && !bis) return ankerRange("woche", new Date());
    return { von: von || bis, bis: bis || von };
  }
  return ankerRange(typ, anker);
}

// ---------- Blättern ----------

const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni",
                "Juli", "August", "September", "Oktober", "November", "Dezember"];
const MONATE_KURZ = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni",
                     "Juli", "Aug.", "Sept.", "Okt.", "Nov.", "Dez."];

// ISO-8601-Kalenderwoche: es zählt die Woche, in der der Donnerstag liegt.
function kalenderwoche(d) {
  const donnerstag = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  donnerstag.setDate(donnerstag.getDate() + 3 - ((donnerstag.getDay() + 6) % 7));
  const ersterDonnerstag = new Date(donnerstag.getFullYear(), 0, 4);
  ersterDonnerstag.setDate(ersterDonnerstag.getDate() + 3 - ((ersterDonnerstag.getDay() + 6) % 7));
  // Durch 7 Tage teilen und runden -- das Runden fängt die Stunde ab, die
  // bei einer Zeitumstellung zwischen den beiden Daten fehlt oder zu viel
  // ist.
  return 1 + Math.round((donnerstag - ersterDonnerstag) / (7 * 86400000));
}

// "Mo 23. – So 29. Nov." bzw. "November 2026". Das Jahr steht nur dabei,
// wenn es nicht das laufende ist -- sonst nimmt es in der schmalen Zeile
// bloss Platz weg.
function periodenText() {
  const typ = periodenTyp();
  const jetzt = new Date();
  if (typ === "monat") {
    const jahr = anker.getFullYear();
    return MONATE[anker.getMonth()] + (jahr === jetzt.getFullYear() ? "" : ` ${jahr}`);
  }
  const { von, bis } = ankerRange("woche", anker);
  const a = parseISODate(von);
  const b = parseISODate(bis);
  const vonText = a.getMonth() === b.getMonth()
    ? `${a.getDate()}.`
    : `${a.getDate()}. ${MONATE_KURZ[a.getMonth()]}`;
  // Das Jahr dazuschreiben, sobald eine der beiden Seiten nicht im
  // laufenden Jahr liegt -- sonst wäre "29. Dez. – 4. Jan." nicht zu
  // unterscheiden von derselben Woche ein Jahr später.
  const fremdesJahr = a.getFullYear() !== jetzt.getFullYear() || b.getFullYear() !== jetzt.getFullYear();
  const jahr = fremdesJahr ? ` ${b.getFullYear()}` : "";
  return `KW ${kalenderwoche(a)} · ${vonText} – ${b.getDate()}. ${MONATE_KURZ[b.getMonth()]}${jahr}`;
}

// Zeigt der Stepper den Zeitraum, in dem heute liegt?
function istAktuellerZeitraum() {
  const { von, bis } = ankerRange(periodenTyp(), anker);
  const heute = toISODate(new Date());
  return heute >= von && heute <= bis;
}

// Vorwärts nur bis zum laufenden Zeitraum -- in der Zukunft steht nichts.
function darfVorwaerts() {
  const typ = periodenTyp();
  return ankerRange(typ, anker).von < ankerRange(typ, new Date()).von;
}
// Rückwärts nur, solange der Zeitraum noch Tage enthält, für die es
// überhaupt CSVs geben kann (siehe EARLIEST_YEAR).
function darfRueckwaerts() {
  return ankerRange(periodenTyp(), anker).bis > `${EARLIEST_YEAR}-01-01`;
}

function schritt(richtung) {
  const typ = periodenTyp();
  if (typ === "frei") return;
  if (richtung > 0 ? !darfVorwaerts() : !darfRueckwaerts()) return;
  if (typ === "monat") {
    // Bewusst auf den Monatsersten und nicht auf denselben Tag im Nachbar-
    // monat: vom 31. Januar aus gäbe es sonst keinen 31. Februar und der
    // Schritt landete im März.
    anker = new Date(anker.getFullYear(), anker.getMonth() + richtung, 1);
  } else {
    anker = new Date(anker.getFullYear(), anker.getMonth(), anker.getDate() + 7 * richtung);
  }
  refresh();
}

function zumHeutigenZeitraum() {
  if (periodenTyp() === "frei" || istAktuellerZeitraum()) return;
  anker = new Date();
  refresh();
}

function renderStepper() {
  const stepper = document.getElementById("zeitraumStepper");
  const label = document.getElementById("periodLabelBtn");
  stepper.hidden = periodenTyp() === "frei";
  if (stepper.hidden) return;

  label.textContent = periodenText();
  // Steht man nicht im laufenden Zeitraum, wird die Beschriftung zum Knopf
  // zurück zu heute -- dafür ist sie dann auch als Fläche zu erkennen.
  const abweichend = !istAktuellerZeitraum();
  label.classList.toggle("nicht-aktuell", abweichend);
  label.title = abweichend
    ? (periodenTyp() === "monat" ? "Zum laufenden Monat" : "Zur laufenden Woche")
    : "";
  document.getElementById("prevPeriodBtn").disabled = !darfRueckwaerts();
  document.getElementById("nextPeriodBtn").disabled = !darfVorwaerts();
}

function getFilteredRows() {
  const project = document.getElementById("filterProject").value;
  const { von, bis } = getActiveRange();

  return allRows.filter((r) => {
    if (project && r.project !== project) return false;
    if (r.date < von || r.date > bis) return false;
    return true;
  });
}

// Welche Jahres-CSVs der gezeigte Zeitraum braucht. Meist genau eine; eine
// Woche über den Jahreswechsel braucht beide. Begrenzt auf den Bereich, für
// den es überhaupt Dateien geben kann -- ein weit gefasster freier Zeitraum
// soll nicht Dutzende Abfragen auslösen.
function benoetigteJahre(range) {
  const jetzt = new Date().getFullYear();
  const von = Math.max(Number(range.von.slice(0, 4)), EARLIEST_YEAR);
  const bis = Math.min(Number(range.bis.slice(0, 4)), jetzt);
  const jahre = [];
  for (let j = von; j <= bis; j++) jahre.push(j);
  if (jahre.length) return jahre;
  // Der Zeitraum liegt ganz ausserhalb -- dann das nächstgelegene Jahr
  // behalten statt grundlos auf ein anderes umzuladen; zu sehen ist
  // ohnehin nichts.
  return [Number(range.bis.slice(0, 4)) < EARLIEST_YEAR ? EARLIEST_YEAR : jetzt];
}

function onZeitraumChange() {
  const typ = periodenTyp();
  const vonFeld = document.getElementById("filterVon");
  const bisFeld = document.getElementById("filterBis");
  document.getElementById("freiRangeRow").style.display = typ === "frei" ? "" : "none";

  if (typ === "frei") {
    // Mit dem bisher gezeigten Zeitraum vorbelegen: man sieht beim
    // Umschalten dieselben Zahlen und passt sie an, statt vor leeren
    // Feldern zu stehen. Eine bereits getroffene Wahl bleibt stehen.
    const bisher = ankerRange(letzterTyp === "frei" ? "woche" : letzterTyp, anker);
    if (!vonFeld.value) vonFeld.value = bisher.von;
    if (!bisFeld.value) bisFeld.value = bisher.bis;
  } else if (letzterTyp === "frei" && vonFeld.value) {
    // Zurück auf Woche/Monat: dort weitermachen, wo der freie Zeitraum
    // begann, statt wieder bei heute zu landen.
    anker = parseISODate(vonFeld.value);
  }
  letzterTyp = typ;
  refresh();
}

function onFreiRangeChange() {
  refresh();
}

// ---------- Rendering ----------

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function formatHM(totalMin) {
  const h = Math.floor(totalMin / 60);
  const m = Math.round(totalMin % 60);
  return h > 0 ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
}

// Wie in zeiterfassung/app.js: Farbe wird über einen String-Hash des
// Projektnamens bestimmt, nicht über die (in der zentralen Liste ggf.
// mehrfach vergebene, z.B. "000" für mehrere interne Kategorien) Nummer.
function stringHash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}
// Liefert den Brilliant-Ton des Projekts -- die Auswertung zeigt Farben
// nur als kleine Flächen (Quadrat, Balken), dort trägt der volle Ton.
function projectColorFor(projectName) {
  if (!projectName) return PROJECT_COLOR_PALETTE[5].brillant;
  return PROJECT_COLOR_PALETTE[stringHash(projectName) % PROJECT_COLOR_PALETTE.length].brillant;
}

function renderAll() {
  const rows = getFilteredRows();
  renderStepper();
  renderSummary(rows);
  renderSoll(rows);
  renderBarChart("chartByProject", groupSum(rows, "project"), true);
  renderDayBarChart("chartByDay", groupByDay(rows, getActiveRange()));
  renderTable(rows);
}

function groupSum(rows, field) {
  const map = {};
  rows.forEach((r) => {
    const key = r[field] || "–";
    if (!map[key]) map[key] = { minutes: 0, projectId: r.projectId };
    map[key].minutes += r.durationMin;
  });
  return Object.entries(map)
    .map(([name, v]) => ({ name, minutes: v.minutes, projectId: v.projectId }))
    .sort((a, b) => b.minutes - a.minutes);
}

// Für "Nach Tag": Summe pro Kalendertag -- über den GANZEN sichtbaren
// Zeitraum (range), nicht nur über Tage mit tatsächlichen Einträgen. Tage
// ohne Eintrag landen mit minutes=0 trotzdem in der Liste, damit sie im
// Diagramm als eigene (sehr kleine) Lücke sichtbar bleiben, statt beim
// Rendern stillschweigend übersprungen zu werden -- sonst würden z.B. Montag
// und Mittwoch direkt nebeneinander erscheinen, wenn am Dienstag nichts
// erfasst wurde.
//
// Pro Tag zusätzlich die Aufteilung nach Projekt (parts), damit die Säulen
// nach Projektfarbe gestapelt werden können. Die Teile sind nach
// Projektname sortiert, damit dasselbe Projekt an allen Tagen an derselben
// Stelle im Stapel liegt -- nach Dauer sortiert würde die Reihenfolge von
// Tag zu Tag springen und der Vergleich fiele schwer.
function groupByDay(rows, range) {
  const map = {};
  rows.forEach((r) => {
    const tag = map[r.date] || (map[r.date] = {});
    const name = r.project || "–";
    tag[name] = (tag[name] || 0) + r.durationMin;
  });
  const result = [];
  const end = parseISODate(range.bis);
  for (let d = parseISODate(range.von); d <= end; d.setDate(d.getDate() + 1)) {
    const iso = toISODate(d);
    const parts = Object.entries(map[iso] || {})
      .map(([project, minutes]) => ({ project, minutes }))
      .sort((a, b) => a.project.localeCompare(b.project, "de"));
    const minutes = parts.reduce((sum, p) => sum + p.minutes, 0);
    result.push({ date: iso, minutes, parts });
  }
  return result;
}

function renderSummary(rows) {
  const totalMin = rows.reduce((sum, r) => sum + r.durationMin, 0);
  document.getElementById("summaryTotal").textContent = formatHM(totalMin);
  const wort = rows.length === 1 ? "Eintrag" : "Einträge";
  document.getElementById("summarySub").textContent = `${rows.length} ${wort} im aktuellen Filter`;
}

// ---------- Soll-Vergleich ----------

// Anzahl Arbeitstage (Mo–Fr) von "von" bis und mit "bis", beides ISO-Daten.
function countWorkdays(von, bis) {
  if (von > bis) return 0;
  let n = 0;
  const end = parseISODate(bis);
  for (let d = parseISODate(von); d <= end; d.setDate(d.getDate() + 1)) {
    const wt = d.getDay();
    if (wt !== 0 && wt !== 6) n++;
  }
  return n;
}

function formatStundenDezimal(min) {
  return (min / 60).toFixed(1).replace(".", ",") + " h";
}

// Verglichen wird mit dem Soll BIS UND MIT HEUTE, nicht mit dem ganzen
// Zeitraum -- sonst stünde man am Dienstag immer weit im Minus, obwohl man
// im Plan liegt. Der heutige Tag zählt voll als fällig; morgens liegt man
// darum leicht darunter, das ist für eine grobe Orientierung in Kauf
// genommen. Mit Projektfilter wird kein Soll gezeigt: das Soll gilt für die
// ganze Arbeitszeit, nicht für ein einzelnes Projekt.
function renderSoll(rows) {
  const el = document.getElementById("sollInfo");
  if (document.getElementById("filterProject").value) {
    el.hidden = true;
    return;
  }
  const { von, bis } = getActiveRange();
  const heute = toISODate(new Date());
  const sollGesamt = countWorkdays(von, bis) * SOLL_MIN_PRO_ARBEITSTAG;
  if (sollGesamt <= 0) {
    el.hidden = true;
    return;
  }
  const sollBisHeute = countWorkdays(von, bis < heute ? bis : heute) * SOLL_MIN_PRO_ARBEITSTAG;
  const ist = rows.reduce((sum, r) => sum + r.durationMin, 0);
  const laeuftNoch = bis > heute;
  const vergleich = laeuftNoch ? sollBisHeute : sollGesamt;
  const diff = ist - vergleich;
  const vorzeichen = diff > 0 ? "+" : diff < 0 ? "−" : "±";
  const fortschritt = Math.min(100, (ist / sollGesamt) * 100);
  const marke = Math.min(100, (vergleich / sollGesamt) * 100);

  el.innerHTML = `
    <div class="soll-row">
      <span class="soll-label">Soll ${formatStundenDezimal(sollGesamt)}${laeuftNoch ? ` · bis heute ${formatStundenDezimal(sollBisHeute)}` : ""}</span>
      <span class="soll-diff ${diff < 0 ? "unter" : "ueber"}">${vorzeichen}${formatStundenDezimal(Math.abs(diff))}</span>
    </div>
    <div class="soll-track" title="Ist ${formatStundenDezimal(ist)} von ${formatStundenDezimal(sollGesamt)}">
      <span class="soll-fill" style="width:${fortschritt}%"></span>
      ${laeuftNoch ? `<span class="soll-marke" style="left:${marke}%"></span>` : ""}
    </div>
    <div class="soll-hint">Pensum ${Math.round(PENSUM * 100)} % von ${SOLL_STUNDEN_VOLLZEIT} h · nur zur Orientierung</div>`;
  el.hidden = false;
}

function renderBarChart(containerId, grouped, colorByProject) {
  const container = document.getElementById(containerId);
  if (grouped.length === 0) {
    container.innerHTML = '<div class="bar-empty">Keine Daten für diesen Filter</div>';
    return;
  }
  const max = Math.max(...grouped.map((g) => g.minutes), 1);
  container.innerHTML = grouped
    .map((g) => {
      const pct = Math.max(4, Math.round((g.minutes / max) * 100));
      // Ohne Projektbezug bleibt es bei der Handlungsfarbe Schwarz.
      const color = colorByProject ? projectColorFor(g.name) : "#000";
      return `<div class="bar-row">
        <span class="bar-dot" style="background:${color}"></span>
        <span class="bar-row-name">${escapeHtml(g.name)}</span>
        <span class="bar-track"><span class="bar-fill" style="width:${pct}%;background:${color}"></span></span>
        <span class="bar-row-value">${formatHM(g.minutes)}</span>
      </div>`;
    })
    .join("");
}

// Vertikale Balken nebeneinander, ein Balken pro Tag -- bewusst ohne
// Einzelbeschriftung (bei langen Zeiträumen wären das zu viele Labels);
// stattdessen Datum+Dauer als title-Tooltip beim Hovern/Antippen.
// Jeder Balken ist ein Flex-Item mit flex:1 1 0 (siehe CSS) -- dadurch
// teilen sich alle Balken IMMER die volle Breite des Containers, egal wie
// viele es sind (ganzes Jahr = bis zu 366). Kein horizontales Scrollen
// nötig, und bei einer Fenstergrösse-Änderung passt sich das von allein neu
// an (reines CSS, kein Resize-Listener nötig). Der Zwischenraum wird mit der
// Tagesanzahl kleiner, damit er bei vielen Tagen nicht unverhältnismässig
// viel von der verfügbaren Breite auffrisst.
function renderDayBarChart(containerId, grouped) {
  const container = document.getElementById(containerId);
  if (grouped.length === 0) {
    container.innerHTML = '<div class="bar-empty">Keine Daten für diesen Filter</div>';
    return;
  }
  const max = Math.max(...grouped.map((g) => g.minutes), 1);
  container.style.gap = grouped.length > 120 ? "1px" : grouped.length > 40 ? "2px" : "3px";
  // Fugen zwischen den gestapelten Teilen nur, solange die Säulen breit
  // genug sind -- bei einem ganzen Jahr würden sie die Farben überdecken.
  container.classList.toggle("vbar-dicht", grouped.length > 40);
  container.innerHTML = grouped
    .map((g) => {
      const hasEntry = g.minutes > 0;
      const pct = hasEntry ? Math.max(4, Math.round((g.minutes / max) * 100)) : 0;
      const detail = g.parts.map((p) => `${p.project} ${formatHM(p.minutes)}`).join(", ");
      const title = `${g.date}: ${hasEntry ? `${formatHM(g.minutes)} (${detail})` : "keine Einträge"}`;
      if (!hasEntry) {
        return `<div class="vbar vbar-empty" style="height:0%" title="${escapeHtml(title)}"></div>`;
      }
      const segmente = g.parts
        .map((p) => `<span class="vbar-seg" style="flex:${p.minutes} 1 0;background:${projectColorFor(p.project)}"></span>`)
        .join("");
      return `<div class="vbar" style="height:${pct}%" title="${escapeHtml(title)}">${segmente}</div>`;
    })
    .join("");
}

function renderTable(rows) {
  const body = document.getElementById("entriesBody");
  if (rows.length === 0) {
    body.innerHTML = '<tr class="empty-row"><td colspan="3">Keine Einträge für diesen Filter</td></tr>';
    return;
  }
  const sorted = [...rows].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  body.innerHTML = sorted
    .map(
      (r) => `<tr>
        <td>${escapeHtml(r.date)}</td>
        <td>${escapeHtml(r.project)}</td>
        <td>${formatHM(r.durationMin)}</td>
      </tr>`
    )
    .join("");
}

// ---------- Init ----------

// Neu geladen wird nur, wenn der gezeigte Zeitraum andere Jahres-CSVs
// braucht als die schon geladenen -- Woche für Woche durch dasselbe Jahr zu
// blättern kommt so ohne eine einzige Abfrage aus. "neuLaden" erzwingt es
// trotzdem (Aktualisieren-Knopf, nach dem Speichern der Zugangsdaten).
async function refresh(neuLaden = false) {
  const jahre = benoetigteJahre(getActiveRange());
  if (neuLaden || jahre.join() !== geladeneJahre.join()) {
    await loadAllData(jahre);
    populateFilters();
  }
  renderAll();
}

function pingRelPath() {
  return davPath([...zeitSegments(), "_ping"].join("/"));
}

function init() {
  initSettingsUI({
    checkRelPath: pingRelPath,
    ensureFolderFn: () => ensureFolderPath(zeitSegments()),
    onSaved: () => refresh(true)
  });

  // Startpunkt ist immer die laufende Woche (Mo-So, siehe "selected" in
  // index.html) -- nichts wird über den Seitenaufruf hinaus gemerkt.
  anker = new Date();

  document.getElementById("filterProject").addEventListener("change", renderAll);
  document.getElementById("filterZeitraum").addEventListener("change", onZeitraumChange);
  document.getElementById("filterVon").addEventListener("change", onFreiRangeChange);
  document.getElementById("filterBis").addEventListener("change", onFreiRangeChange);
  document.getElementById("prevPeriodBtn").addEventListener("click", () => schritt(-1));
  document.getElementById("nextPeriodBtn").addEventListener("click", () => schritt(1));
  document.getElementById("periodLabelBtn").addEventListener("click", zumHeutigenZeitraum);
  document.getElementById("refreshBtn").addEventListener("click", () => refresh(true));

  refresh(true);
}

document.addEventListener("DOMContentLoaded", init);

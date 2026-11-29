# Zeiterfassung ETH

Zeit per Knopfdruck auf Projekte erfassen — ein Knopf pro Projekt, Stop,
Nachtragen. Die Einträge werden als CSV auf die **ETH-Nextcloud
(wolke.ethz.ch)** synchronisiert. Läuft offline und synchronisiert, sobald
wieder Netz da ist. Dazu eine filterbare Auswertung unter `dashboard/`.

Herkunft: das Modul `zeiterfassung/` aus
[jonashaldemann/buero-app](https://github.com/jonashaldemann/buero-app),
herausgelöst als eigenständige App und auf die ETH-Nextcloud umgestellt.
Siehe [Unterschiede zur Büro-App](#unterschiede-zur-büro-app) — es sind ein
paar mehr als nur die Adresse.

---

## Geht das mit wolke.ethz.ch? — Ja.

Nachgeprüft am 24.11.2026:

| | |
|---|---|
| Was läuft dort | Nextcloud **35.0.3 Enterprise** (`https://wolke.ethz.ch/status.php`) |
| WebDAV | erreichbar unter `/remote.php/dav/files/<kürzel>/…` |
| Anmeldung von aussen | `WWW-Authenticate: Basic realm="Nextcloud"` → **App-Passwort funktioniert** |
| CORS | **keine** `Access-Control-Allow-Origin`-Header; die OPTIONS-Vorabfrage antwortet mit 401 ganz ohne CORS-Header |

Das heisst: speichern ja, aber eine Seite auf `github.io` kann nicht *direkt*
mit `wolke.ethz.ch` sprechen — der Browser blockiert das. Dazwischen braucht
es einen kleinen Proxy (`worker.js`, Schritt 2 unten). Genau dasselbe Problem
hatte die Büro-App mit ihrer Nextcloud; die Lösung ist dieselbe geblieben.

**Zwei Dinge vorher klären** (siehe [Datenschutz](#datenschutz) unten):

1. Beim Proxy-Weg laufen Inhalte und App-Passwort durch einen Cloudflare
   Worker. Ob das für deine Projektdaten in Ordnung ist, entscheidest du —
   Zeiterfassungsdaten sind keine Forschungsdaten, aber es ist eine bewusste
   Entscheidung.
2. Die elegantere Variante ohne Cloudflare: die D-ARCH-IT bitten, für
   `https://jonashaldemann.github.io` CORS-Header freizuschalten. Dann
   `PROXY_URL = ""` setzen und fertig — die App kann beides.

---

## Ersteinrichtung

### 1. Auf GitHub Pages veröffentlichen

Im Repo: **Settings → Pages → Source: Deploy from a branch → `main` / `/`
(root)**. Nach ein bis zwei Minuten liegt die App unter
`https://jonashaldemann.github.io/eth-zeiterfassung/`.

Auf dem Handy über "Zum Startbildschirm hinzufügen" installieren — es ist
eine PWA, danach startet sie wie eine App und läuft auch offline.

Ohne Zugangsdaten startet alles im **Demomodus** (Beispieldaten, siehe
unten) — man kann also sofort schauen, ob es gefällt, bevor irgendetwas
eingerichtet ist.

### 2. CORS-Proxy deployen (Cloudflare Worker, einmalig, ~10 Minuten)

1. Konto auf [dash.cloudflare.com](https://dash.cloudflare.com) (Free Plan
   reicht, keine Kreditkarte).
2. **Workers & Pages → Create → Create Worker**, Name z.B.
   `eth-zeit-proxy` → **Deploy** (legt erst einen Platzhalter an).
3. **Edit Code**, den kompletten Inhalt von `worker.js` einfügen, **Deploy**.
4. Cloudflare zeigt die Adresse, z.B.
   `https://eth-zeit-proxy.haldejonas.workers.dev`.
5. Diese Adresse in `shared/common.js` bei `PROXY_URL` eintragen, committen,
   pushen. Eingetragen ist `https://eth-zeit-proxy.haldejonas.workers.dev`.

`worker.js` wird **nicht** automatisch mit dem Repo veröffentlicht — nach
Änderungen daran muss der Code im Cloudflare-Dashboard erneut eingefügt und
deployed werden (Copy-Paste, kein CLI nötig).

Der Worker speichert nichts und kennt keine Zugangsdaten: der
`Authorization`-Header kommt bei jedem Request vom Browser und wird nur
durchgereicht. Er lässt ausserdem nur durch, was die App wirklich braucht —
nur die Origins aus `ALLOWED_ORIGINS`, nur Pfade unter `remote.php/dav/`,
nur die Methoden GET/PUT/MKCOL/PROPFIND/DELETE.

### 3. App-Passwort auf wolke.ethz.ch erstellen

[wolke.ethz.ch → Einstellungen → Sicherheit](https://wolke.ethz.ch/settings/user/security)
→ **Neues App-Passwort erstellen**, Name z.B. "Zeiterfassung".

**Nie das ETH-Passwort eintragen.** Ein App-Passwort gilt nur für diese eine
Anwendung und lässt sich dort jederzeit einzeln widerrufen, ohne dass sonst
etwas betroffen ist. Es wird ausschliesslich lokal im Browser gespeichert
(localStorage) und nie ins Repo committet.

Falls die Seite keine App-Passwörter anbietet (kann bei SSO-Anmeldung
vorkommen): bei der D-ARCH-IT nachfragen.

### 4. Projektliste anlegen

Auf wolke.ethz.ch liegt sie unter **`LLHIL_Jonas/Zeiterfassung/Projekte.txt`**
— ein Projekt pro Zeile, der ganze Zeileninhalt ist der Projektname:

```
Digital Passport Explorer
Bauteilkatalog
Aufstockung LLHIL
Lehre / Betreuung
Institut Allgemein
Administration
```

Jede Zeile wird zu einem Knopf, in genau dieser Reihenfolge. Zugeordnet,
gefiltert und eingefärbt wird über den **Namen** — der muss eindeutig sein
(die Farbe ist ein Hash des Namens, dasselbe Projekt bekommt also überall
dieselbe). Ein Projekt umzubenennen trennt bestehende Einträge vom neuen
Namen; eine Zeile zu löschen lässt den Knopf verschwinden, die bereits
erfassten Zeiten bleiben in der CSV stehen.

Projektnummern gibt es hier nicht (die Büro-App parste eine führende
dreistellige Nummer heraus; das ist hier entfernt, damit ein Name, der
zufällig mit Ziffern beginnt, nicht verstümmelt wird).

Ändern geht jederzeit: Datei in Nextcloud bearbeiten, alle Geräte ziehen
spätestens nach 60 Sekunden nach. Kein Deploy nötig.

Pfad und Dateiname stehen als `DATA_FOLDER_PATH` und `PROJEKTE_DATEINAME`
oben in `shared/common.js`. **WebDAV unterscheidet Gross- und
Kleinschreibung** — `Projekte.txt` und `projekte.txt` sind zwei verschiedene
Dateien.

**Falle beim Anlegen unter Windows:** der Explorer blendet bekannte
Dateiendungen aus. Tippt man dort „Projekte.txt", heisst die Datei in
Wirklichkeit `Projekte.txt.txt` — angezeigt wird trotzdem nur „Projekte.txt",
und die App findet sie nicht. Entweder im Explorer nur `Projekte` eingeben
(die Endung kommt von selbst), oder die Datei gleich im Browser auf
wolke.ethz.ch anlegen (**+ → Neue Textdatei**); dort steht immer der volle
Name. Zweite Stolperstelle am selben Ort: was der Nextcloud-Client noch nicht
hochgeladen hat, gibt es für die App nicht — sie liest ausschliesslich vom
Server.

Findet die App die Liste nicht, zeigt sie an der Stelle der Knöpfe den Grund
und listet dazu auf, was im Ordner tatsächlich liegt. Damit sind genau diese
beiden Fälle auf einen Blick zu sehen.

### 5. In der App anmelden

Unten in der Navigationsleiste **Einstellungen** → **Benutzername**
(ETH-Kürzel, z.B. `jonasha`) und **App-Passwort** aus Schritt 3 →
"Verbindung testen" → "Speichern".

Beim ersten Speichern wird der Demomodus verlassen und die Seite neu
geladen; die Beispieldaten sind danach weg.

---

## Ablage auf der ETH-Nextcloud

Alles liegt im persönlichen Dateibereich unter einem Ordner (einstellbar über
`DATA_FOLDER_PATH` in `shared/common.js`):

```
LLHIL_Jonas/
└── Zeiterfassung/
    ├── Projekte.txt              ← von Hand gepflegt (Schritt 4)
    ├── zeiterfassung_2026.csv    ← legt die App selbst an
    └── zeiterfassung_2025.csv
```

Der Ordner wird bei Bedarf automatisch angelegt (`MKCOL`, Ebene für Ebene).

### Datenformat

```
Datum,Projekt,Dauer_Min,Kommentar,Person,ProjektID
2026-11-17,Bauteilkatalog,310.25,Importpfad getestet,Jonasha,Bauteilkatalog
```

- **Eine Zeile pro Tag und Projekt**, nicht pro Start/Stop-Wechsel — mehrere
  Wechsel zum selben Projekt am selben Tag ergeben eine Summe. Beim Sync wird
  die passende Zeile gesucht und aktualisiert; nur wirklich neue
  Tag/Projekt-Kombinationen werden angehängt.
- `Dauer_Min` auf zwei Nachkommastellen.
- `Kommentar` bezieht sich auf die Tagessumme, in der "Heute"-Liste nur für
  den **heutigen** Tag editierbar.
- `Person` wird aus dem Benutzernamen abgeleitet (Teil vor dem `@`, erster
  Buchstabe gross). In der Auswertung wird nicht danach gefiltert — die
  Spalte bleibt trotzdem, damit das Format zur Büro-App kompatibel ist und
  sich auch fremde CSVs auswerten liessen, falls der Ordner mal geteilt wird.
- `ProjektID` enthält denselben Wert wie `Projekt`; die Spalte bleibt nur,
  um das CSV-Format nicht zu ändern.
- Klicks unter 5 Sekunden werden ignoriert (Schutz vor Versehen).

Eine CSV mit Komma-Trennung öffnet Excel auf einem deutschsprachigen Windows
nicht automatisch sauber — in Excel über **Daten → Aus Text/CSV** importieren
und als Trennzeichen das Komma wählen, dann stimmen die Spalten.

---

## Bedienung

- Klick auf einen **Projektknopf** beendet den laufenden Zähler (falls einer
  läuft) und startet sofort einen neuen.
- **Stop** beendet den Zähler, ohne einen neuen zu starten.
- **Nachtragen**: Zeit für ein beliebiges (auch vergangenes) Datum manuell
  eintragen.
- In der "Heute"-Liste lässt sich jeder Eintrag über das Stift-Symbol (✎)
  bearbeiten: Dauer und Kommentar anpassen (überschreibt die bisherige
  Summe) oder über "Löschen" ganz entfernen.
- Unten liegt die **Navigationsleiste** mit den drei Bereichen: Erfassen,
  Auswertung, Einstellungen.
- Alles läuft lokal im Browser (localStorage), auch offline. Nicht
  synchronisierte Einträge werden nachgeliefert, sobald Netz da ist (Retry
  alle 30 s, sofort beim `online`-Ereignis).

### Auswertung (`dashboard/`)

Erreichbar über **Auswertung** in der Navigationsleiste. Gezeigt wird immer
ein Zeitraum: Summe, Balken pro Tag und pro Projekt, dazu die Einzelliste.

Beim Öffnen steht immer die **laufende Woche** (Mo–So) — gemerkt wird
nichts über den Seitenaufruf hinaus. Mit den Pfeilen blättert man Woche für
Woche vor und zurück; die Beschriftung dazwischen (`KW 47 · 16. – 22. Nov.`)
wird ausserhalb der laufenden Woche zum Knopf zurück zu heute. Vorwärts ist
beim laufenden Zeitraum Schluss, rückwärts beim Jahr `EARLIEST_YEAR` in
`dashboard/js/dashboard.js` — davor gibt es keine Daten.

Zwei Filter gibt es dazu:

- **Diese Woche / Dieser Monat / Frei wählbar…** — bei "Dieser Monat"
  blättern die Pfeile monatsweise. "Frei wählbar…" blendet sie aus und
  zeigt stattdessen Von/Bis, vorbelegt mit dem zuletzt gezeigten Zeitraum.
- **Alle Projekte** bzw. ein einzelnes Projekt.

Die Tagessäulen sind nach Projekt gestapelt und tragen dessen Farbe,
innerhalb einer Säule nach Projektnamen sortiert — so liegt dasselbe
Projekt an jedem Tag an derselben Stelle im Stapel. Datum, Tagessumme und
die Aufteilung stehen im `title` der Säule (am Rechner beim Darüberfahren;
auf dem Handy zeigen Browser das in der Regel nicht an).

Den Personen-Filter aus der Büro-App gibt es hier nicht (dort hielt er zwei
Leute auseinander) — und damit auch die Spalte "Person" in der Tabelle
nicht, sie stünde auf jeder Zeile gleich.

Eine Jahresauswahl gibt es nicht mehr: welche Jahres-CSVs geladen sein
müssen, ergibt sich aus dem gezeigten Zeitraum. Eine Woche über den
Jahreswechsel lädt beide Jahre. Nachgeladen wird nur, wenn sich die Jahre
wirklich ändern — Woche für Woche durch dasselbe Jahr zu blättern kommt
ohne eine einzige Abfrage aus.

#### Soll-Vergleich

Unter der Summe steht, wie viel im gewählten Zeitraum nach Pensum zu
erwarten wäre: **41 h Vollzeit-Woche × 70 %**, verteilt auf fünf
Arbeitstage (Mo–Fr). Beide Werte stehen als `SOLL_STUNDEN_VOLLZEIT` und
`PENSUM` oben in `dashboard/js/dashboard.js` — wer ein anderes Pensum hat,
ändert sie dort; in der App einstellbar sind sie nicht.

Läuft der Zeitraum noch (z.B. mitten in der Woche), wird mit dem Soll **bis
und mit heute** verglichen, nicht mit dem ganzen Zeitraum — sonst stünde man
am Dienstag immer tief im Minus. Der Strich im Balken markiert diesen Stand.
Ist der Zeitraum vorbei, zählt das volle Soll.

Das ist bewusst nur eine Orientierung:

- **Feiertage, Ferien und Absenzen kennt die App nicht.** In solchen Wochen
  liegt das Soll entsprechend zu hoch.
- Es wird **nichts aufsummiert und nichts gespeichert** — es gibt keine
  Gleitzeit-Abrechnung und keinen Saldo über mehrere Wochen.
- Mit aktivem **Projektfilter** verschwindet der Vergleich: das Soll gilt
  für die ganze Arbeitszeit, nicht für ein einzelnes Projekt.

Datenquelle sind die Jahres-CSVs im Ordner: er wird per `PROPFIND`
aufgelistet, alle `.csv` darin werden zusammengeführt.

## Demomodus

Ohne gespeicherte Zugangsdaten läuft alles gegen eine Attrappe
(`demoFetch()` in `shared/common.js`) mit Beispieldaten aus
`demo/seed.json`. Änderungen landen nur im localStorage dieses Browsers.

Der Einstiegspunkt sitzt bewusst ganz unten in der Schicht — dort, wo sonst
die Nextcloud angesprochen wird. App und Auswertung kennen den Demomodus
deshalb gar nicht und brauchen keinen Sonderfall.

Abschaltbar mit `DEMO_ENABLED = false` in `shared/common.js`.

---

## Datenschutz

Die Zeitdaten liegen auf der ETH-Nextcloud, das App-Passwort nur im Browser.
Zwei Stellen verdienen trotzdem einen bewussten Blick:

**Der Cloudflare Worker sieht alles.** Er terminiert die Verbindung, also
liegen Inhalte *und* das App-Passwort im Worker im Klartext vor. Er speichert
zwar nichts (siehe `worker.js` — kein KV, kein Log), aber die Daten laufen
durch eine Infrastruktur ausserhalb der ETH. Für eine persönliche
Zeiterfassung ist das meist unproblematisch; wenn in Projektnamen oder
Kommentaren etwas steht, das die ETH nicht verlassen soll, ist es das nicht.

**Die Alternative ohne Cloudflare:** die D-ARCH-IT bitten, für die eigene
GitHub-Pages-Adresse CORS-Header freizuschalten. Dann in `shared/common.js`
`PROXY_URL = ""` setzen — die App spricht direkt mit `wolke.ethz.ch`, der
Worker entfällt komplett. Der Code kann beides, das ist eine Zeile.

**App-Passwort statt ETH-Passwort.** Das ist nicht nur eine Formalie: Ein
App-Passwort lässt sich auf wolke.ethz.ch einzeln widerrufen, z.B. wenn ein
Gerät wegkommt. Das ETH-Passwort gehört nirgends in einen Browser-Speicher.

**Das Repo ist öffentlich.** Es enthält nur Programmcode — Projektliste und
Zeitdaten liegen ausschliesslich auf der Nextcloud, und `.gitignore` fängt
versehentlich hereinkopierte Arbeitskopien ab. Falls das Repo trotzdem
privat werden soll: GitHub Pages braucht dafür einen bezahlten Plan.

---

## Unterschiede zur Büro-App

Mehr als nur die Nextcloud-Adresse — die beiden Apps liegen auf **demselben
Origin** (`https://jonashaldemann.github.io/`), und Browser trennen
localStorage und Cache-Speicher nach Origin, nicht nach Pfad:

- **Eigener localStorage-Namensraum.** Alle Schlüssel tragen das Präfix
  `ethzeit_` (`LS_PREFIX` in `shared/common.js`). Ohne das hätten sich die
  beiden Apps gegenseitig Zugangsdaten und Zeiteinträge überschrieben, weil
  die Büro-App dieselben Namen (`zeit_settings`, `zeit_entries`, …) benutzt.
- **Kein `localStorage.clear()` mehr.** Beim Verlassen des Demomodus und
  beim Zurücksetzen werden nur die eigenen Schlüssel entfernt
  (`clearAppStorage()`) — `clear()` hätte die Büro-App mitgelöscht.
- **Eigenes Cache-Präfix.** Der Service Worker räumt beim Aktivieren nur
  Caches auf, die mit `eth-zeiterfassung-` beginnen. Die Büro-App-Module
  löschen sich dort gegenseitig die Offline-Kopien weg (jedes Modul entfernt
  beim Aktivieren *alle* fremden Caches des Origins); das ist hier nicht
  nachgebaut.
- **Flache Struktur.** Die App liegt im Wurzelverzeichnis statt in
  `zeiterfassung/`, die Auswertung unter `dashboard/`.
- **Keine `config.json`.** Mitarbeitende, Büro-Adresse, Fahrzeuge und die
  übrigen Felder waren für die anderen Module da; geblieben ist die
  Projektliste.
- **Keine Projektnummern** in der Projektliste und **kein Personen-Filter**
  in der Auswertung.
- **`PROXY_URL` darf leer sein** — dann geht es direkt gegen die Nextcloud
  (siehe Datenschutz oben).
- **Andere Schriften.** Statt Nudica (ungeklärte Lizenz für ein zweites
  öffentliches Repo) liegen unter `fonts/` nur noch Instrument Sans und
  Archivo, beide unter der SIL Open Font License — die Weiterverbreitung
  hier ist damit gedeckt. Die Titelschrift Apparat kommt aus einem
  Adobe-Kit (`use.typekit.net`, siehe `index.html`) und ist die **einzige
  externe Adresse** der App; fehlt sie, übernimmt das selbst gehostete
  Archivo 900. Das Kit muss für die ausliefernde Domain freigeschaltet
  sein.

---

## Entwickeln

```sh
# im Repo-Wurzelverzeichnis
python -m http.server 8080
# Browser: http://localhost:8080  (App)  bzw.  /dashboard/  (Auswertung)
```

`http://localhost:8080` steht bereits in `ALLOWED_ORIGINS` von `worker.js`,
lokales Testen gegen die echte Nextcloud funktioniert also auch.

**Vor jedem Deploy:**

```sh
node version.mjs
```

Das zählt die Versionsnummer im `CACHE_NAME` des Service Workers und die
`?v=`-Nummern in den HTML-Dateien gemeinsam hoch. Nötig, weil GitHub Pages
alles mit `Cache-Control: max-age=600` ausliefert: ohne neue Nummer bedient
sich der Browser bis zu zehn Minuten aus seinem eigenen HTTP-Cache und sieht
die neue Fassung nicht — und "Webseite vergessen" im Browser würde die
Zugangsdaten gleich mitlöschen.

### Dateien

| Datei | Zweck |
|---|---|
| `index.html`, `app.js` | die Zeiterfassung selbst |
| `dashboard/` | Auswertung (eigenes HTML/CSS/JS, kein eigener Service Worker) |
| `shared/common.js` | Nextcloud-Schicht: Login, `proxyFetch`, WebDAV-Pfade, Projektliste, Demomodus, Einstellungen-Dialog |
| `worker.js` | CORS-Proxy, läuft bei Cloudflare — **nicht** Teil der veröffentlichten Seite |
| `service-worker.js` | Offline-Cache, netz-zuerst |
| `demo/seed.json` | Beispieldaten für den Demomodus |
| `version.mjs` | Versionsnummern hochzählen |

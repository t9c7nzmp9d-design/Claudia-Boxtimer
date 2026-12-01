# Claudia Boxtimer

Einfacher Boxtimer als Web-App (PWA) fürs iPhone – private, nicht-kommerzielle Nutzung.

## Funktionen
- **Rundenzeit in Grün**, **Pausenzeit in Rot**, Vorbereitungszeit in Gelb – jeweils mit großer Zeitanzeige
- **Pyramide**: Rundenzeiten steigen und fallen (z. B. 0:10 · 0:20 · 0:30 · 0:20 · 0:10) mit gleicher Pause oder Pausen-Pyramide (z. B. 0:10 · 0:20 · 0:20 · 0:10)
- **Workouts**: Runden (mit optionalem Warm-up und Cool-down), Pyramide, Zirkel, Frei
- **Frei**: beliebig viele Phasen mit eigenem Namen, eigener Zeit (5-s-Schritte) und Farbe (Belastung/Pause/Sonstiges) aneinanderreihen, verschieben, duplizieren, löschen
- **Zirkeltraining**: Stationen, Zeit pro Station, Wechselzeit (1-s-Schritte), Durchgänge und Pause nach jedem Durchgang einstellbar
- Vorbereitungszeit in jedem Profil einstellbar (5-Sekunden-Schritte)
- Zeiten im Editor in 10-Sekunden-Schritten
- Beliebig viele **Profile** (anlegen, bearbeiten, duplizieren, löschen, Standardprofile zurücksetzen); Standardprofile: Boxen, Training mit Warm-up und Cool-down, Sparring, Sandsack (Pyramide 10·20·30·20·10 s, Pausen 10·20·20·10 s), HIIT, Zirkeltraining
- **Klopfsignal 5 Sekunden** (einstellbar 0–30 s) vor jedem Wechsel, **Gong** bei jedem Wechsel, dreifacher Gong am Ende
- Start/Pause, nächste Phase überspringen, zurücksetzen
- Rundenzähler, Fortschrittsbalken, Vorschau der nächsten Phase, Restzeit gesamt
- Display bleibt wach (Wake Lock), Hoch- und Querformat (im Querformat Menü als Quadrat in der Ecke, extra große Ziffern), funktioniert offline
- Töne werden auf dem Gerät erzeugt; Lautstärke einstellbar
- Keine Daten verlassen das Gerät (siehe Datenschutzseite in der App)

## Veröffentlichen (GitHub Pages)
1. Diesen Branch nach `main` mergen.
2. Im Repository: **Settings → Pages → Build and deployment → Source: „Deploy from a branch“**, Branch `main`, Ordner **`/docs`** → Save.
3. Nach ca. 1 Minute ist die App unter `https://t9c7nzmp9d-design.github.io/Claudia-Boxtimer/` erreichbar.

## Auf dem iPhone installieren
Seite in **Safari** öffnen → **Teilen** → **„Zum Home-Bildschirm“**.

## Lokal testen
```
cd docs && python3 -m http.server 8000
```

## Neue Version veröffentlichen
Versionsnummer an drei Stellen gleich erhöhen: `VERSION` in `docs/app.js`, `CACHE` in `docs/sw.js` und `docs/version.json`. Die App zeigt dann auf der Info-Seite einen Button „Version … installieren“.

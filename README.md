# Sugar Log

A free, private blood sugar logbook for iPhone and Android. Readings stay on the phone.

**Phase 1 (this version):** Main screen (date/time, 2–3 digit entry, Log, History) and Log Completed screen (with Undo). History shows the last 5 readings as a placeholder until phase 2 (chart, stats, 30/60/90 days, CSV/PDF export).

## Put it online (free, GitHub Pages)

1. Create a public GitHub repository, e.g. `blood-sugar-app`.
2. Upload every file in this folder (keep the `icons/` folder).
3. Settings → Pages → Source: *Deploy from a branch*, branch `main`, folder `/ (root)` → Save.
4. After a minute the app is at `https://<your-username>.github.io/blood-sugar-app/`.

## Install on a phone

- **iPhone:** open the link in Safari → Share → Add to Home Screen → Add.
- **Android:** open the link in Chrome → Install app (or ⋮ → Add to Home screen).

## Try it on your computer

```
cd blood-sugar-app
python -m http.server 8000
```
Then open http://localhost:8000.

## Updating

Upload the changed files and bump `VERSION` in `service-worker.js` (e.g. `sugar-log-v2`) so installed phones pick up the new version.

## Files

| File | Purpose |
| --- | --- |
| index.html | The screens |
| style.css | Large buttons, high contrast, light/dark |
| app.js | Screen logic, validation, clock |
| db.js | Saves readings on the phone (IndexedDB, localStorage fallback) |
| manifest.json | Name, icon and colours for installing |
| service-worker.js | Lets the app open offline |
| icons/ | App icons |

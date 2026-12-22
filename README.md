# Water Loss Screen (working name) · Root 7

Demo of Root 7's water loss screen for South African municipalities: a water balance from billing data, and satellite
screening for likely leaks, joined into one crew list. Static site, no build step; Vercel serves the files as they are.

- `index.html`, `css/`, `js/app.js`: the app.
- `data/hotspots.json`, `data/truecolour.jpg`, `data/moisture.png`: one screening run for Seshego and western Polokwane
  (June to September 2026 against 2023 to 2025). The app reads spots from Root 7's Supabase (`ls_areas`, `ls_spots`) and
  falls back to `data/hotspots.json`.
- `data/balance-sample.json`: sample water balance (test data, not a real municipality).

Contains modified Copernicus Sentinel data 2023 to 2026.

© 2026 Root 7 (Pty) Ltd. All rights reserved.

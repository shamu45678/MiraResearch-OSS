# MiraResearch Web

This directory contains the standalone static web version of MiraResearch.

- It does not import files from `miniprogram/` at runtime.
- `data/journals.js` contains fictional public demo records.
- `npm run sync:data` converts a local authorized import dataset into `data/journals.local.js`.
- `data/journals.local.js` is ignored by Git and loaded after the demo data when present.
- `npm start` serves the web app locally.

```powershell
cd web
npm run sync:data
npm start
```

Do not commit licensed datasets, production identifiers, personal data, or third-party journal covers.

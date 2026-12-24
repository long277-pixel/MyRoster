# Annual roster data

The app loads the official 2027 catalog from `roster-2027.js` for weeks beginning **Monday 1 February 2027** or later. This is printed week 9, counting from the 7 December 2026 cycle anchor. Earlier weeks use the 2026 catalog. New official data is not written into backups; the legacy template overlay still applies to historical weeks and families outside the new catalog.

`roster-2027-evidence.json` holds the audited numeric evidence from the five original PDFs: source, page, printed line code, app line mapping, daily minutes, and independently printed week/subtotal values. It includes the approved exceptions alongside the original values and the reason for each resolution. The source documents and personal names are not stored in the repository. Public-holiday tables were audited but are not part of the recurring catalog.

To prepare another year, extract each original PDF with `pdftotext -table` or an equivalent coordinate reader. Keep columns tied to the printed line and crew role (especially Freshwater), follow the printed calendar, and reconcile every complete cycle against its printed totals. Preserve old family and line IDs wherever possible. Ask for approval before overriding any source cell, then record the approved adjustment in the evidence. Run the compiler with the new evidence and output files, and add the resulting catalog to date-based selection without replacing historical versions.

From the repository root, regenerate or check the current catalog with Node:

```powershell
node scripts\build-roster-catalog.mjs scripts\roster-2027-evidence.json roster-2027.js
node scripts\build-roster-catalog.mjs scripts\roster-2027-evidence.json roster-2027.js --check
node --test scripts\roster-cutover.test.mjs
```

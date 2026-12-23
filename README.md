# Mera Hisab (placeholder name) — personal Hysab Kytab replacement

Mobile-first static PWA. Vanilla HTML/CSS/JS, no build step.
Completely separate from PhysioCare / 92 Health Care.
Layout matches the owner's old app functionally (own design/icons, teal):
bottom tabs Home | Money | + | Savings | Insight; Import/Backup/Budgets/
Categories/PIN live in the top-left menu drawer.

## Rename the app
The name lives in ONE constant: `APP_NAME` at the top of `core.js`.
Change it, then also update `name`/`short_name` in `manifest.webmanifest`
and the `<title>` in `index.html` (home-screen label). Redeploy — done.
Dr. Ali Raza will give the real name later; "Mera Hisab" is a placeholder.

## Where the data lives
ONLY on his phone, in **IndexedDB** (`mera-hisab-db`, key `state-v1`).
10k+ transactions (~3 MB JSON) exceed localStorage limits; legacy
localStorage state (`mera-hisab-v1`) is migrated on first load and removed
after a successful IndexedDB save. No server storage, no login, no
analytics. The Vercel deployment serves static files only; anyone opening
the link gets an empty app. Clearing browser data / losing the phone loses
the data unless a backup file was downloaded — hence the headline Backup
feature. Quota/save failures show a clear Roman Urdu toast telling him to
download a backup immediately.

## Import (Hysab Kytab Export All) — real format
Menu (top-left) or Money → Import shortcut → Import Hysab Kytab Data → select the .xls/.xlsx/.csv file.
SheetJS loads from CDN on first import (needs internet that once; clear
Roman Urdu error if offline), with a jsDelivr fallback.

Real export structure (verified against his actual file, structure only):
- ACTIVITIES headers: `Voucher Type, Voucher Date, Voucher Amount,
  Description, Category Name, Account Name, Tags, Events, Place,
  Travel Currency Rate/Symbol/Amount, Travel Location, Travel Date`.
  Expenses negative, income positive, dates dd/mm/yyyy.
- Transfers are **double-leg** rows: negative leg on source, positive leg
  on destination, same date+amount, category "No Category". Legs are
  paired FIFO (same date+amount+description+tags+events+place) into single
  transfer records; unpaired legs keep `direction: 'out'|'in'` so balances
  stay exact. Same-day same-amount multiples pair correctly for balances.
- ACCOUNT headers: `Title, Opening Balance, Balance Amount, Closing
  Balance` (Balance Amount = movement; header priority ensures Closing is
  not stolen by it). Reconciliation: opening + net = closing AND
  net = Balance Amount, per account, shown pass/fail in the preview.
- Accounts in ACTIVITIES but missing from ACCOUNT (deleted/closed) are
  auto-created with opening 0, `archived: true`, history intact, and
  EXCLUDED from the What You Have total by default (verified: old app total
  = sum of ACCOUNT-sheet closing balances only). Shown in All Accounts
  under Band/Purane; unarchive or include-in-total in the account editor.
- CATEGORY headers: `Title, Balance Amount, Category Type`. Expense
  Balance Amount is a positive magnitude — totals are recomputed from
  transactions, never trusted. "No Category" income/expense kept as real
  categories.
- **Multiset dedupe**: exact-duplicate rows are legitimate and all kept on
  first import; re-importing the same file adds 0 (occurrence counting).
- Preview shows expense/income/transfer counts, date range, accounts
  (+ auto-created count), categories, reconciliation pass/fail with
  per-account balances, new vs duplicate-skip counts. Nothing is applied
  until Confirm; confirm waits for the IndexedDB save.
- Budgets/goals are not in the Hysab export; recreate them in the app
  (Menu → Monthly Budgets; saving goals in the Savings tab), ideally from his screenshots.

## Accounts
Negative balances allowed (people/loan accounts; total and balances show
red when negative). Per-account "Include in What You Have" toggle (total
updates live) and archived toggle, both in the account editor. Archived
auto-created import accounts start excluded from the total. Archived
accounts are hidden on Home tiles and excluded from Add-transaction
dropdowns.

## Performance
All balance/month/category maths is single-pass (`accountBalances`,
`spentByCategory`); history renders 100 rows at a time with "Aur Dikhaein"
(+200) and debounced search. Synthetic 10,643-transaction test: parse
~90 ms, apply ~20 ms, dashboard maths ~3 ms (Node).

## Backup / restore
Menu or Money → Backup shortcut: full JSON download (everything incl.
saving goals, restorable) and
transactions CSV (incl. direction/events; opens in Excel/Sheets). Restore
accepts the JSON file, normalizes older state, and asks for confirmation
before replacing current data.

## Features
Home (What You Have total, All Accounts link, 3-column account tiles +
add tile, Your Monthly Expense donut with category % + details, Your
Budget spent/left, recent transactions), Money (month selector prev |
current | next + calendar jump, total + tiles, circular History/Budget/
Import/Backup shortcuts, Transactions For MON YYYY), centre + add/edit/
delete expense/income/transfer (imported transfer legs keep direction on
edit), Savings goals CRUD with add/withdraw + progress, Insight Charts &
Reports (Income Vs Expense bars, Expense|Income pill toggle, breakdown
donut + details), History (month selector, Sort: Date (Descending),
monthly net + count, search + category/account filters, All Months
toggle), All Accounts (total card, icon rows, archived section),
categories, monthly budgets, optional PIN lock, clearly-labelled sample
data that can be fully cleared, PWA manifest + service worker (offline
shell, network-first so updates arrive on reopen), own "Rs" ledger icon.
Donuts are own SVG (stroke-dasharray segments, `donutSegments` in core).

## Files
- `index.html` shell, `style.css`, `app.js` UI, `core.js` pure logic
  (also loaded by Node tests), `sw.js`, `manifest.webmanifest`, icons.
- Tests: `../tests/test-core.js` — `node ../tests/test-core.js`
  (includes real-header fixture + synthetic 10k-row performance test)

## Deploy
Own NEW Vercel project (never the PhysioCare project), static,
production target. Redeploy the same files to update; his data is
untouched because it never leaves his phone.

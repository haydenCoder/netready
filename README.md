# Netready

A local-first **amateur-radio net-control worksheet** for Hack Club CQ.

**Public app:** https://haydencoder.github.io/netready/

Netready keeps a directed net's check-in roster, speaking order and operator-entered activity. It is not a QSO logbook: there are no ADIF records, signal reports, contest scores or device decoders.

## What works

- Create, start, close and delete multiple net worksheets.
- Add, edit, reorder and remove roster entries, with duplicate-callsign protection.
- Mark routine or priority traffic and see a suggested waiting order.
- Explicitly select any waiting caller, complete the call or return them to the queue, and begin another round. One operator-selected call can be open at a time.
- Review and copy a text cue derived from the worksheet. There is no speech or audio player.
- Inspect chronological activity plus a call report grouped by round: completed, returned, in-progress and unresolved legacy turns remain distinct. Summary counts come from actual turns; no active call is counted as completed.
- Export round-filtered call-report CSV with recorded selection/outcome timestamps and elapsed time between those worksheet marks. CSV is for reading, not exact restoration.
  New turns retain the callsign captured at selection. Older v1 turns without it use a clearly labelled current roster entry, or remain Unresolved with their station ID instead of inventing a callsign. Removing a roster station does not erase these records.
- Inspect operator activity and export formula-neutralized chronological CSV.
- Export versioned JSON backups and restore new networks after an explicit preview. Exact duplicates are skipped; different content with an existing identifier is rejected rather than overwriting it.
- Preserve network, station, turn and event identifiers, relationship links and exact UTC milliseconds during JSON restore.
- Work offline after a successful online service-worker installation. Desktop and narrow mobile layouts share the same underlying records.
- Open a check-in form with `N`, save visible forms with Ctrl/Command+Enter, and close dialogs with Escape.

## Deliberate boundaries

This application does not use a microphone, query a receiver, control a transceiver, identify callers, verify licences or contact emergency services. Check-ins and caller choices are entered by the operator. A cue card is text for that person to review and read if appropriate; copying it does not speak or transmit it. A priority flag describes operator-recorded traffic, not an emergency-dispatch decision or a substitute for appropriate local services.

A suggested queue is guidance, not a replacement for the operator's judgment or the actual net's rules. Callsign and licence authorization are not inferred from a note or roster membership. Check local requirements before transmitting.

Records stay in this browser. Activity entries describe actions marked by the operator, not proof of reception, station identity or an on-air exchange. An open current call is also only a locally saved worksheet state, not live radio telemetry. No radio fixtures are inserted on first load. Browser test records are identified as synthetic entries, not actual contacts.

Use one editing tab. If another tab writes a newer roster, Netready compares the stored snapshots and blocks stale writes. The conflict view offers a JSON copy of this tab’s current worksheets or a reload of the newer saved data; unsubmitted form input is not part of that copy, and separately edited tabs are not automatically merged. JSON backups preserve the v1 application fields listed above; they are not signed audit records, arbitrary future-format importers or uploads to CQ. A bad identifier or broken current-call link makes import fail, rather than triggering an invented replacement ID or time. Compact browser storage and JSON exports are limited to 2,048,000 bytes; larger snapshots are rejected before writing rather than producing a bank Netready cannot reload. Unreadable local data is left intact until its explicit recovery acknowledgement, with the original text available for download.

## Development and verification

Requires Node.js 22.12 or newer.

```sh
npm ci
npm test
npm run typecheck
npm run build
```

The 34 current unit/component tests cover the roster, call/return/round transitions, UTC and identifier validation, exact backup restoration, readable byte limits, formula-safe CSV, stale-tab recovery, dialog interactions, keyboard behavior and scoped offline caching. One service-worker regression proves that a same-scope SVG document navigation cannot replace the cached HTML application shell. Strict TypeScript and the Vite production build pass together.

Browser verification covered station creation, priority selection, caller choice, real clipboard-copy acknowledgement, return/edit actions, native JSON/CSV downloads, deletion and exact restoration of the active turn. A newer call-report pass verified separate round-one and round-two CSV downloads with returned, completed and still-open turns correctly labelled; the unfinished record did not receive a completion timestamp. The mobile report switches to labeled record cards rather than squeezing its six desktop columns into the viewport. It had no page-level overflow, retained 44-pixel report controls and made no microphone request. Captures are `docs/images/005-call-report-in-progress.png` and `docs/images/006-call-report-mobile.png`.

A further report-layout pass uses the remaining workspace width beneath the call card above 1160 px. At **1161 px and 1280 px**, all six columns, including the full worksheet-mark duration, fit without horizontal scrolling. The report and call card do not overlap. Checks at **1160, 1161, 1280, 1010, 780, 620 and 390 px** found no page-wide overflow. Intermediate widths retain the existing table-scroll container. At **620 px and 390 px**, the labeled mobile record cards remain fully visible; a full-width mobile caption box fixes the previous min-content column that wrapped a long title into nine lines. The same example caption now wraps in two lines at 390 px. The layout change does not change the report model, records or the **34 current unit/component tests**.

The new captures are `docs/images/007-wide-desktop-report.png` and `docs/images/008-mobile-report-caption.png`. The accompanying actual CSV is `docs/evidence/desktop-report-layout.csv`, with viewport and caption measurements in `docs/evidence/report-layout-validation.json`. These are browser-generated fixtures: one synthetic N1ABC selection and completion, not an actual radio exchange. Its short duration is between worksheet marks, not radio airtime, application-performance benchmarking or development time. Browser verification then continued with the restored data, which retained the original network ID, station IDs, timestamps and edited note. No microphone request was made. Both the deployed Netready page and its synthetic record survived a cold HTTP-cache-cleared offline navigation with the worker controlling the page.

Two active same-origin Chromium documents also exercised storage-event recovery. A newer saved roster was retained, and the native recovery JSON preserved the original network and station IDs. The recovery controls were measured at 44 pixels with visible borders on desktop and at 390 pixels wide; neither viewport had horizontal overflow.

Screenshots under `docs/images/` are real captures of those synthetic software-test records, not stock images or reported contacts. A different browser profile is used for automated public-page testing, so these local test records are not uploaded as part of the static application.

## Format and attribution

Vite uses a relative base for repository-subpath deployment. The scoped service worker installs the actual generated JS/CSS referenced by the built HTML, retains the application shell and uses network-first navigation with offline fallback. Only root/index navigations returning HTML can replace that shell; other document types under the scope cannot overwrite it. HTTP-cache-cleared offline tests use an ordinary reload: a hard reload may intentionally bypass the service worker.

The roster model, storage schema and UI are specific to Netready. The small service-worker pattern and general React/TypeScript setup are shared with Offset, also authored under this repository owner's account. No transceiver SDK, online callsign service, analytics service or external font service is loaded.

Implementation is AI-assisted with real source, test and browser checks. Tool-driven file activity is not described as manually typed editor time, an independent CQ approval or radio operation. Logged project time is not automatically approved reward time.

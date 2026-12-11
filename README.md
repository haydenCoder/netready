# Netready

A local-first **amateur-radio net-control worksheet**, being built for Hack Club CQ.

Netready is intended to help an operator keep an orderly check-in roster, select the next person to call, prepare a cue card and retain a local record of operator actions. It is a different tool from a QSO logbook: it handles a directed net's roster and speaking order, not ADIF logs, signal reports, competitor scores or RF decoding.

## Safety and data boundaries

This application does not use a microphone, query a receiver, control a transceiver, transmit CW, identify callers, verify licences or contact emergency services. Check-ins and caller choices are entered by the operator. A cue card is only text for that operator to read if appropriate; it is not itself spoken or transmitted. Any priority flag describes operator-recorded traffic, not an emergency-dispatch decision or a substitute for contacting appropriate local services.

Callsign and licence authorization are not inferred from a note or from membership in a net. Operators must check local requirements before transmitting and follow the net controller's actual procedures. A suggested order never overrides that operator's judgment or the net's rules.

The net's records stay in the current browser, with versioned JSON backups and explicit previews. Activity entries describe actions the operator marked, not proof of reception, station identity or an on-air exchange. Any demo data is clearly labeled as test data.

## Implementation

Requires Node.js 22.12 or newer.

```sh
npm ci
npm test
npm run build
```

The intended public delivery is a repository-subpath-safe static PWA, with working desktop/mobile roster controls, offline reload and real UI screenshots. The data model validates bounded callsigns/aliases, ritual metadata and exact UTC instants; stored histories retain their identifiers and recorded times rather than pretending to be live telemetry.

Development is AI-assisted with concrete source, test and browser checks. File-tool activity is not described as manually typed editor time or as radio operation. No independent reviewer approval or CQ reward is claimed by this document.

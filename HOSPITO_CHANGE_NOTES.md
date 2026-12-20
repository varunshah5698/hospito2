# Hospito prototype changes

## Ambulance driver portal and live patient synchronisation

- Added `/driver`: demo driver sign-in, profile/registration/capabilities, equipment checklist, online/offline toggle, notifications, completed trip history and large mobile-first emergency controls.
- Emergency requests are now real shared records in `src/lib/dispatch/` (patient page and driver portal read the same record; the old time-based dispatch view remains only as a fallback for legacy records). A request is offered to the nearest suitable available online ambulance for 15 seconds; expiry or rejection is recorded and the request moves automatically to the next ambulance. Duplicate assignment is rejected on the server.
- Backend-validated transitions: REQUEST_ACCEPTED, EN_ROUTE_TO_PATIENT, ARRIVED_AT_PATIENT, PATIENT_PICKED_UP, EN_ROUTE_TO_HOSPITAL, ARRIVED_AT_HOSPITAL, TRIP_COMPLETED. Each writes a timestamp, the driver ID and a shared event.
- Live device GPS (about every 4 s) is relayed into the shared record; the patient page shows the same position, route geometry and ETA. No coordinates are shown before a real fix. Simulated test GPS is available and clearly labelled on both pages.
- Driving route comes from `/api/route` (TomTom Routing API when TOMTOM_API_KEY is set, OSRM fallback labelled not traffic-aware), with alternatives, traffic-flow overlay tiles and route-deviation recalculation. No TomTom Maps SDK key exists in this repo, so the map renders with MapLibre and TomTom routing/traffic services when configured.
- Patient page additions: optional preferred hospital and callback number. Destination issues from the driver are recorded for dispatcher review and never silently overwrite the patient's chosen hospital.
- Not implemented here: native Android background GPS service (web page only), real hospital receipt or external dispatcher notification delivery, real device/network recovery testing.
- Verified with `npx tsc --noEmit`, `npm run lint`, `npm run build`, `src/lib/__tests__/dispatch-engine.test.ts` (10 tests) and `node scripts/simulate-driver-trip.mjs` against the dev server (offer expiry, reassignment, rejection, accept, GPS/route/status sync, completion).

## Behaviour

- Matching checks active stored hazard circles against routed geometry. Impassable intersections are excluded. Missing geometry cannot clear an impassable hazard. Moderate and high delays remain prototype allowances.
- A route must be available before a hospital is ranked. The dispatcher can request manual verification when no clear route is available. These checks cover known stored hazards only.
- Hospital workspace updates flag affected active cases for human reassessment. A five-minute scheduled check also detects stale readiness. The system does not automatically redirect patients.
- The crew screen reflects browser connectivity. Existing queued status updates retry on reconnection. Recovery still needs a real device and connectivity test.
- Analytics counts the latest matching result per case, including cases with no recommendation and cases without a run.
- Pre-alert records and hospital acknowledgements are shown separately. A SENT record does not establish external delivery.
- Open pre-alerts show a five-minute prototype ETA review reminder on the case and hospital inbox screens. Changes are entered by staff and propagate to the pre-alert record. The reminder does not send an external notification.
- A no-capacity report after arrival keeps the current destination and requests clinical review before a transfer. Dispatch can review alternative hospitals. ETA entry includes an explicit date in IST.
- Weather and peak-hour allowances are unvalidated prototype estimates. Open-Meteo rainfall does not identify flooded roads.

## Verification

After installing the repository dependencies and generating Next.js route types, run:

```
npx next typegen
npm run typecheck
npx vitest run src/lib/__tests__/matching-workflow.test.ts src/lib/__tests__/route-hazards.test.ts src/lib/__tests__/reassessment.test.ts src/lib/__tests__/routing.test.ts src/lib/__tests__/matrix.test.ts src/lib/__tests__/traffic.test.ts
```

The new tests use synthetic inputs and mocked service boundaries. They do not establish live OSRM, deployed Convex, hospital receipt, or device recovery. A deployed end-to-end exercise remains necessary.

## Remaining integration work

Hospital capacity, rosters and fleet positions require verified partner feeds. External alert delivery and acknowledgement need a receiving integration and a recorded receipt. Validate ETA adjustments against observed journeys before using them operationally. Test offline recovery on devices and exercise the full workflow in a staging deployment before release.

## PS-01 scope

The problem statement accepts public and simulated data and does not require a working prototype for this round. Partner feeds, actual hospital delivery, operational validation and device recovery remain unverified. The five-minute review interval is a prototype proposal.

## Transfer and connectivity follow-through

After an arrival capacity review, a dispatcher can approve another destination. Matching uses the previous hospital as the transfer origin, and the crew gets a separate transfer-start action. Handoff records remain associated with their respective hospitals.

The crew queue advances from its last pending status, retries every 30 seconds while online, and displays sync failures. Device storage may be unavailable, in which case the queue is held only in memory. An already loaded page is required for offline use. Real device recovery remains unverified.

When a configured TomTom incident feed is available, reported full road closures are included as approximate buffered route exclusions. Rainfall alone never marks a road impassable. The app indicates when the closure feed is unavailable. Provider availability and geometry still require deployment verification.

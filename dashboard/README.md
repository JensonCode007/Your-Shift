# Your Shift local dashboard

From the repository root with Node 22.18+ and a local shift under runs/shifts, run

    node --experimental-strip-types dashboard/server.ts

Open [Your Shift](http://127.0.0.1:4317). The viewer runs independently of the scheduler. A clean checkout loads the reviewed archive from runs/public/shift.json when there is no local live shift. Never publish private run folders.

- Overview shows the latest live shift by default. Use the run menu to compare rehearsals. Times use the browser's local timezone. The countdown uses the manifest deadline. Memory values are recorded samples. A heartbeat older than 130 seconds triggers a warning.
- Select an agent for its Omega references or a numbered check for an example input. The colored grid measures the effects of deliberate faults. It does not count real defects.
- Evidence shows the sealed test where available, expected failure, fixed reruns and suite. SonarQube links are external and only open on click. This viewer cannot certify a remote quality gate or approve publication.
- Activity includes idle time between logged events. Select a filter to isolate the proof, check, runner or heartbeat events.
- Morning report exports an interim or completed text summary. Keep the full original evidence for review. A successful proof alone cannot establish an uninterrupted window.

The server binds only to IPv4 loopback. It reads local files on demand and offers no control endpoints. The browser refreshes every 15 seconds while visible. The server checks the event hash chain, final log hash when present and verified live test bytes. These are consistency checks within a trusted workspace, not independent attestations. Do not expose this port via a tunnel or proxy.

The tests start an isolated viewer on a free loopback port. Run the local checks from the repository root

    node --import tsx --test dashboard/viewer.test.mjs tests/browser.test.mjs
    node --check dashboard/app.js
    node node_modules/typescript/bin/tsc --noEmit --strict --skipLibCheck --target ES2022 --module NodeNext dashboard/server.ts

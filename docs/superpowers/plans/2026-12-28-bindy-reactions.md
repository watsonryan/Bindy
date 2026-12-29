# Bindy reactions implementation plan

**Goal** — Make Bindy playful in the first second of an ordinary alert.

**Architecture** — The personality controller chooses a finite gesture. CSS animates the SVG inside the stationary button. Electron and the offline demo share the renderer.

**Spec** — [A more expressive Bindy](../specs/2026-12-28-bindy-reactions-design.md)

## Global constraints

Preserve Hide when idle, quiet modes, reduced motion, Professional mode, alert timing and the existing click target. Add no dependencies, extra alerts or background polling.

## Review focus

Check repeated activity snapshots, late timer callbacks, simultaneous requests, hidden windows and interrupted animations.

## Task 1 — Reactions and timers

- [x] In `test/personality.test.cjs`, check single questions, approvals, ordinary completions, failures and overlapping requests. Exercise repeated idle updates, work and cancellation with the fake clock.
- [x] Run `node --test test/personality.test.cjs` and confirm failures against the old controller.
- [x] Update `ui/personality.js` to choose curious, inspect, proud, slip and scramble respectively. Add wink to the idle pool and keep eligible timers intact. Allow blinks between gestures in `ui/appearance.js` and `ui/style.css`.
- [x] Rerun the controller tests. Check quiet and hidden modes and ensure returning to idle creates a fresh deadline.

## Task 2 — Character and previews

- [x] Extend `test/personality.cjs` to sample the new gestures in Electron, including early movement, the stationary button, personality differences and interruption by reduced motion. Verify failure with `npm run test:personality`.
- [x] Add separate eye and brow details in `ui/index.html`. Choreograph the wire, face, glasses and shadow in `ui/gestures.css`. Keep the blink and wink distinct. Expose each gesture in the demo and `src/main.cjs` preview sequence.
- [x] Update `ui/settings.js` and `docs/guide.md` to explain what each mode does. Inspect frames from `node test/personality.cjs --capture` and rerun `npm run check`.
- [x] Review the animation changes independently and commit them separately from the published beta.

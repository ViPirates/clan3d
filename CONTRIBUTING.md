# Contributing to Clan3D

Thanks for helping build the live 3D office for agent clans.

## Setup

```bash
git clone https://github.com/ViPirates/clan3d.git
cd clan3d
npm start     # static server
npm test      # unit tests must pass
```

No build step: vanilla JS modules + Three.js from CDN. Keep it that way unless a change
genuinely needs tooling.

## Ground rules

- **No fake data.** Demo/sample content must be labelled; real modes show only real state.
- **No copied assets or branding** from other projects or providers. Generate visuals in code.
- **Mobile first.** Check 390px width: labels legible, HUD slim, touch orbit/pinch smooth.
- **No overlaps, no flicker.** Layout comes from the coordinate plan in `src/office-life.js` / `src/scaling.js`;
  floors/rugs/markings keep separated heights.
- Provider adapters: dependency-light, forward only real events, document setup in `docs/`.

## Pull requests

Small, focused PRs with a clear description and test output. Run `npm test` and syntax-check
changed JS (`node --check <file>`) before pushing.

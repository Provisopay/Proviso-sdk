# Demo screen

Task: S-14. A small page that steps through one purchase on the in-memory mock and shows where the money sits after each step: available, reserved, spent, and what the seller received. No wallet, no network, no real money.

```bash
pnpm demo          # builds, then serves http://127.0.0.1:4173/
```

- `demo.ts`: the steps and state, with no DOM, so `demo.test.ts` drives it.
- `main.ts`: the page. Every element is built with the DOM API, never from HTML strings.
- `index.html`, `style.css`: fits 360 px wide. Both buttons are real buttons; `N` runs the next step and `R` starts over.
- The totals are announced through a polite live region after each step, so screen readers hear the new numbers without moving focus.
- Start over works at any point and plays the same loop again.

`pnpm demo:build` compiles the page and the mock into `dist/` with `tsc` only. There is no bundler and no dependency.

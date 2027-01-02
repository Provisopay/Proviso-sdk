import { announcement, createDemo, type Demo } from "./demo.ts";

// Task: S-14. The page. Builds every element with the DOM API: no HTML strings (A8).
// Works with a keyboard: the two buttons are real buttons, and N and R are shortcuts.

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className !== undefined) node.className = className;
  return node;
}

function money(value: bigint): string {
  return value.toLocaleString("en-US");
}

export function mount(
  root: HTMLElement,
  demo: Demo,
): { next(): Promise<void>; reset(): Promise<void> } {
  root.replaceChildren();

  const heading = el("h1", "Proviso: one purchase, step by step");
  const intro = el(
    "p",
    "A department has 1,000 in its budget. Watch where the money sits after each step. This runs on the in-memory mock: no wallet, no network, no real money.",
    "intro",
  );

  const totals = el("section", undefined, "totals");
  totals.setAttribute("aria-label", "Budget totals");
  const tiles = new Map<string, HTMLElement>();
  for (const [key, label] of [
    ["available", "Available"],
    ["reserved", "Reserved"],
    ["spent", "Spent"],
    ["seller", "Seller received"],
  ] as const) {
    const tile = el("div", undefined, `tile tile-${key}`);
    tile.append(el("span", label, "label"), el("strong", "", "value"));
    tiles.set(key, tile);
    totals.append(tile);
  }
  const status = el("p", "", "status");

  const live = el("p", "", "live");
  live.setAttribute("aria-live", "polite");
  live.setAttribute("aria-atomic", "true");

  const list = el("ol", undefined, "steps");
  const items = demo.steps.map((step, i) => {
    const item = el("li");
    item.append(el("strong", `${step.actor}: `), el("span", step.title), el("small", step.effect));
    item.setAttribute("aria-current", i === 0 ? "step" : "false");
    list.append(item);
    return item;
  });

  const controls = el("div", undefined, "controls");
  const nextButton = el("button", "Next step (N)");
  nextButton.type = "button";
  const resetButton = el("button", "Start over (R)");
  resetButton.type = "button";
  controls.append(nextButton, resetButton);

  root.append(heading, intro, totals, status, live, controls, list);

  function render(): void {
    const t = demo.totals;
    for (const [key, tile] of tiles) {
      const value = tile.querySelector(".value");
      if (value !== null)
        value.textContent = money(t[key as "available" | "reserved" | "spent" | "seller"]);
    }
    status.textContent = `Order: ${t.orderStatus === "none" ? "not submitted" : t.orderStatus}. Step ${demo.index} of ${demo.steps.length}.`;
    items.forEach((item, i) => {
      item.setAttribute("aria-current", i === demo.index ? "step" : "false");
      item.classList.toggle("done", i < demo.index);
    });
    nextButton.disabled = demo.done;
    nextButton.textContent = demo.done ? "Done: 600, 0, 400" : "Next step (N)";
  }

  let busy = false;
  async function next(): Promise<void> {
    if (busy || demo.done) return;
    busy = true;
    const step = demo.steps[demo.index];
    const t = await demo.next();
    render();
    live.textContent = announcement(step, t);
    busy = false;
  }
  async function reset(): Promise<void> {
    if (busy) return;
    busy = true;
    await demo.reset();
    render();
    live.textContent = announcement(undefined, demo.totals);
    nextButton.focus();
    busy = false;
  }

  nextButton.addEventListener("click", () => void next());
  resetButton.addEventListener("click", () => void reset());
  root.ownerDocument.addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
      return;
    if (event.key === "n" || event.key === "N") void next();
    if (event.key === "r" || event.key === "R") void reset();
  });

  render();
  return { next, reset };
}

const root = document.getElementById("app");
if (root !== null) {
  createDemo().then((demo) => mount(root, demo));
}

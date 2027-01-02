import { describe, expect, it } from "vitest";
import { announcement, createDemo, STEPS } from "./demo.ts";

// Task: S-14. The demo's state machine, without a browser.

describe("demo screen", () => {
  it("moves the totals through the loop and ends at 600, 0, 400", async () => {
    const demo = await createDemo();
    expect(demo.totals).toMatchObject({
      available: 1_000n,
      reserved: 0n,
      spent: 0n,
      seller: 0n,
      orderStatus: "none",
    });
    const seen: string[] = [];
    while (!demo.done) {
      const t = await demo.next();
      seen.push(`${t.available}/${t.reserved}/${t.spent}/${t.seller}`);
    }
    expect(seen).toEqual([
      "1000/0/0/0",
      "1000/0/0/0",
      "500/500/0/0",
      "500/500/0/0",
      "500/500/0/0",
      "500/100/400/400",
      "600/0/400/400",
    ]);
    expect(demo.totals.orderStatus).toBe("Closed");
    expect(demo.history).toHaveLength(STEPS.length);
    // Another next after the end changes nothing.
    await demo.next();
    expect(demo.index).toBe(STEPS.length);
  });

  it("restarts halfway and plays the same loop again", async () => {
    const demo = await createDemo();
    await demo.next();
    await demo.next();
    await demo.next();
    expect(demo.totals.reserved).toBe(500n);
    await demo.reset();
    expect(demo.index).toBe(0);
    expect(demo.history).toEqual([]);
    expect(demo.totals).toMatchObject({
      available: 1_000n,
      reserved: 0n,
      spent: 0n,
      seller: 0n,
      orderStatus: "none",
    });
    while (!demo.done) await demo.next();
    expect(demo.totals).toMatchObject({ available: 600n, reserved: 0n, spent: 400n, seller: 400n });
  });

  it("announces the new totals in plain words for screen readers", async () => {
    const demo = await createDemo();
    for (let i = 0; i < 6; i++) await demo.next();
    const text = announcement(STEPS[5], demo.totals);
    expect(text).toBe(
      "Receiver accepts 8 of 10. Available 500, reserved 100, spent 400, seller received 400.",
    );
    expect(
      announcement(undefined, {
        available: 1_000n,
        reserved: 0n,
        spent: 0n,
        seller: 0n,
        orderStatus: "none",
      }),
    ).toBe("Reset. Available 1000, reserved 0, spent 0, seller received 0.");
  });

  it("has one step per action, each with an actor, a title and an effect", () => {
    expect(STEPS).toHaveLength(7);
    for (const step of STEPS) {
      expect(step.actor.length).toBeGreaterThan(0);
      expect(step.title.length).toBeGreaterThan(0);
      expect(step.effect.length).toBeGreaterThan(0);
    }
  });
});

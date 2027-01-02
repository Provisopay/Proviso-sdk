import { describe, expect, it } from "vitest";
import type { StepRecord } from "./scenarios/run.ts";
import { ids, run, scenario } from "./scenarios/run.ts";
import traceFile from "./scenarios/trace.json" with { type: "json" };

// Task: S-12. The contract's own test runner records what the contract did after every
// scenario step in scenarios/trace.json: balances, order status, delivery status, the
// seller's gain and the result, including which error a failing step got. The mock
// replays the same steps and must match every field of every step. The first
// difference is reported with the scenario, step and field.

const trace = traceFile as Record<string, StepRecord[]>;

function diff(id: string, mock: StepRecord[], contract: StepRecord[]): string | undefined {
  if (mock.length !== contract.length)
    return `${id}: mock ran ${mock.length} steps, contract ${contract.length}`;
  for (const [i, m] of mock.entries()) {
    const c = contract[i] as StepRecord;
    for (const key of Object.keys(c) as (keyof StepRecord)[]) {
      const a = JSON.stringify(m[key]);
      const b = JSON.stringify(c[key]);
      if (a !== b) {
        const step = scenario(id).steps[i];
        return `${id} step ${i + 1} (${step?.actor} ${step?.action}): ${key} is ${a} on the mock but ${b} on the contract`;
      }
    }
  }
  return undefined;
}

describe("mock matches contract (S-12)", () => {
  it("the trace covers exactly the scenarios in the file", () => {
    expect(Object.keys(trace).sort()).toEqual(ids().sort());
  });

  it.each(ids())("%s: same balances, states and errors at every step", async (id) => {
    const records = await run(id);
    const expected = trace[id];
    if (expected === undefined) throw new Error(`${id} missing from trace.json`);
    const difference = diff(id, records, expected);
    expect(difference).toBeUndefined();
  });

  it("the trace records errors and failed transfers, so error order is compared too", () => {
    const results = new Set(
      Object.values(trace)
        .flat()
        .map((r) => r.result),
    );
    expect(results.has("error:InsufficientBudget")).toBe(true);
    expect(results.has("error:DeadlinePassed")).toBe(true);
    expect(results.has("error:RoleConflict")).toBe(true);
    expect(results.has("transfer-failed")).toBe(true);
  });

  it("time edges are part of the trace", () => {
    const times = new Set(
      Object.values(trace)
        .flat()
        .map((r) => r.time),
    );
    // Steps run at the exact end of a window or deadline, never one second early.
    expect(times.has(30 * 86_400)).toBe(true);
    expect(times.has(7 * 86_400)).toBe(true);
  });
});

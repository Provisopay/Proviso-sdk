import { expect, it } from "vitest";
import { ROLES } from "../src/index.ts";

it("gives each role its own bit", () => {
  const all = Object.values(ROLES).reduce((sum, bit) => sum | bit, 0);
  expect(all).toBe(31);
});

import { describe, expect, it } from "vitest";
import { checkInvariants } from "./scenarios/invariants.ts";
import { type Harness, ids, mockHarness, run, startMock } from "./scenarios/run.ts";

// Task: S-04. The 15 scenarios from PRD.md appendix A, replayed from the shared file on
// the mock through the public client interface. The file is pinned in test/scenarios.

describe("shared scenarios on the mock", () => {
  it("the file holds S01 to S15", () => {
    expect(ids()).toEqual(
      Array.from({ length: 15 }, (_, i) => `S${String(i + 1).padStart(2, "0")}`),
    );
  });

  it.each(ids())("%s", async (id) => {
    const started = startMock();
    const base = mockHarness(started);
    // Check the accounting rules after every real step.
    const h: Harness = {
      ...base,
      async execute(handle) {
        const result = await base.execute(handle);
        checkInvariants(started.mock.snapshot());
        return result;
      },
    };
    const records = await run(id, h);
    expect(records.length).toBeGreaterThan(0);
    checkInvariants(started.mock.snapshot());
  });

  it("refuses values the contract's u64 cannot hold, like the real client does", async () => {
    const { mock, actors, budgetId } = startMock();
    const order = (
      lines: { quantity: bigint; unitPrice: bigint }[],
      times: Partial<{ approvalExpiresAt: number; deliveryDeadline: number }> = {},
    ) =>
      mock.submitPo(actors.requester, {
        budgetId,
        receiver: actors.receiver,
        seller: actors.seller,
        arbiter: actors.arbiter,
        lines,
        approvalExpiresAt: mock.clock.now() + 86_400,
        deliveryDeadline: mock.clock.now() + 30 * 86_400,
        metadataHash: "07".repeat(32),
        ...times,
      });
    await expect(order([{ quantity: -10n, unitPrice: 50n }])).rejects.toBeInstanceOf(RangeError);
    await expect(order([{ quantity: 1n << 64n, unitPrice: 50n }])).rejects.toBeInstanceOf(
      RangeError,
    );
    await expect(
      order([{ quantity: 10n, unitPrice: 50n }], { approvalExpiresAt: Number.NaN }),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      order([{ quantity: 10n, unitPrice: 50n }], { deliveryDeadline: 1.5 }),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      mock.setMember(actors.admin, actors.seller, ["owner" as never]),
    ).rejects.toBeInstanceOf(RangeError);
    expect(mock.snapshot().orders.size).toBe(0);
  });

  it("the canonical case: allocate 1,000, order 10 x 50, accept 8, close", async () => {
    const started = startMock();
    const { mock, actors, budgetId } = started;
    const sellerBefore = mock.balance(actors.seller);
    const po = await mock.run(
      mock.submitPo(actors.requester, {
        budgetId,
        receiver: actors.receiver,
        seller: actors.seller,
        arbiter: actors.arbiter,
        lines: [{ quantity: 10n, unitPrice: 50n }],
        approvalExpiresAt: mock.clock.now() + 86_400,
        deliveryDeadline: mock.clock.now() + 30 * 86_400,
        metadataHash: "07".repeat(32),
      }),
    );
    await mock.run(mock.approvePo(actors.approver1, po));
    await mock.run(mock.approvePo(actors.approver2, po));
    await mock.run(mock.acknowledgePo(actors.seller, po));
    await mock.run(mock.submitDelivery(actors.seller, po, [10n], "07".repeat(32)));
    await mock.run(mock.reviewDelivery(actors.receiver, po, [8n], "07".repeat(32)));
    mock.clock.set(mock.clock.now() + 30 * 86_400);
    await mock.run(mock.closePo(actors.finance, po));
    const budget = await mock.budget(budgetId);
    expect([budget.available, budget.reserved, budget.spent]).toEqual([600n, 0n, 400n]);
    expect(mock.balance(actors.seller) - sellerBefore).toBe(400n);
    expect((await mock.po(po)).status).toBe("Closed");
  });
});

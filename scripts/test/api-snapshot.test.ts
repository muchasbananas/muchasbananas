import { describe, expect, it } from "vitest";
import { snapshotProblems } from "../check-api-snapshot.js";

describe("engine snapshot check", () => {
  const snapshot = { version: "0.4.0", rulesetVersion: "2026.12.10.2" };

  it("passes when the snapshot is the live release and data", () => {
    expect(snapshotProblems(snapshot, { ...snapshot })).toEqual([]);
  });

  it("fails when the live API has a later release or data version", () => {
    expect(snapshotProblems(snapshot, { version: "0.5.0", rulesetVersion: "2026.12.11" })).toEqual([
      "release: snapshot 0.4.0, live API 0.5.0",
      "data: snapshot 2026.12.10.2, live API 2026.12.11",
    ]);
  });
});

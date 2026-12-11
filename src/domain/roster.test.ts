import { describe, expect, it } from "vitest";
import { checkIn, createNet, openNet } from "./net";
import {
  cueFor,
  editParticipant,
  moveStation,
  removeStation,
  updateWorksheet,
} from "./roster";
const createdAt = "2026-12-11T00:00:00.000Z";
function roster() {
  let net = openNet(
    createNet({
      id: "net-test",
      title: "Check-in practice",
      operatorCallsign: "N0NET",
      createdAt,
    }),
    "2026-12-11T00:01:00.000Z",
  );
  net = checkIn(net, {
    id: "station-a",
    callsign: "N1AAA",
    name: "One",
    traffic: "routine",
    note: "First",
    checkedInAt: "2026-12-11T00:03:00.000Z",
  });
  net = checkIn(net, {
    id: "station-b",
    callsign: "N2BBB",
    name: "Two",
    traffic: "none",
    note: "",
    checkedInAt: "2026-12-11T00:04:00.000Z",
  });
  return net;
}
describe("operator roster controls", () => {
  it("updates operator text and traffic without changing provenance", () => {
    const original = roster();
    const changed = editParticipant(
      original,
      "station-a",
      { name: "Edited", traffic: "priority", note: "Corrected by operator" },
      "2026-12-11T00:05:00.000Z",
    );
    expect(changed.participants[0]).toMatchObject({
      id: "station-a",
      callsign: "N1AAA",
      name: "Edited",
      traffic: "priority",
      checkedInAt: original.participants[0].checkedInAt,
      sequence: 1,
    });
    expect(original.participants[0].note).toBe("First");
    expect(() =>
      editParticipant(
        original,
        "station-a",
        { callsign: "n2bbb" },
        "2026-12-11T00:05:00.000Z",
      ),
    ).toThrow(/duplicate|already/i);
  });
  it("reorders rows while keeping IDs and preserves no-op moves", () => {
    const net = roster();
    const moved = moveStation(
      net,
      "station-b",
      "up",
      "2026-12-11T00:05:00.000Z",
    );
    expect(moved.participants.map((p) => p.id)).toEqual([
      "station-a",
      "station-b",
    ]);
    expect(moved.participants.map((p) => p.sequence)).toEqual([2, 1]);
    expect(moved.events.at(-1)?.turnId).toBeUndefined();
    expect(moveStation(net, "station-a", "up", createdAt)).toEqual(net);
  });
  it("retains historical calls when a roster row is removed", () => {
    const net = removeStation(
      roster(),
      "station-a",
      "2026-12-11T00:05:00.000Z",
    );
    expect(net.participants.map((p) => p.id)).toEqual(["station-b"]);
    expect(
      net.events.some(
        (e) => e.kind === "station-added" && e.stationId === "station-a",
      ),
    ).toBe(true);
  });
  it("generates a text-only cue and never claims to speak or transmit it", () => {
    expect(cueFor(roster(), "station-a")).toContain(
      "N1AAA, this is N0NET for Check-in practice.",
    );
    const noController = { ...roster(), operatorCallsign: "" };
    expect(cueFor(noController, "station-a")).toContain("this is Net control");
  });
  it("permits worksheet metadata correction without changing operational timestamps", () => {
    const changed = updateWorksheet(
      roster(),
      { title: "Corrected title", operatorCallsign: "" },
      "2026-12-11T00:06:00.000Z",
    );
    expect(changed.title).toBe("Corrected title");
    expect(changed.operatorCallsign).toBe("");
    expect(changed.createdAt).toBe(createdAt);
    expect(changed.openedAt).toBe("2026-12-11T00:01:00.000Z");
    expect(changed.closedAt).toBeNull();
  });
});

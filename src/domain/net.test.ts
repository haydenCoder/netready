import { describe, expect, it } from "vitest";
import {
  beginCall,
  checkIn,
  closeNet,
  completeCall,
  createNet,
  nextRound,
  openNet,
  returnToQueue,
  waitingStations,
} from "./net";

const createdAt = "2026-12-11T00:00:00.000Z";
const rosterTime = "2026-12-11T00:03:00.000Z";

function practicedNet() {
  return openNet(
    createNet({
      title: "Practice net",
      operatorCallsign: "n0ctrl",
      createdAt,
      id: "net-alpha",
    }),
    "2026-12-11T00:01:00.000Z",
  );
}

describe("net-control roster", () => {
  it("opens only from a draft and records bounded stations with UTC timestamps", () => {
    const net = practicedNet();
    expect(net.status).toBe("open");
    expect(net.openedAt).toBe("2026-12-11T00:01:00.000Z");
    expect(net.createdAt).toBe(createdAt);
    expect(net.currentCall).toBeNull();
    const withStation = checkIn(net, {
      id: "station-alpha",
      callsign: "n0abc",
      name: "Guest station",
      traffic: "routine",
      note: "Example",
      checkedInAt: "2026-12-11T00:02:12.345Z",
    });
    expect(withStation.participants[0]).toMatchObject({
      id: "station-alpha",
      callsign: "N0ABC",
      sequence: 1,
      state: "waiting",
      checkedInAt: "2026-12-11T00:02:12.345Z",
      traffic: "routine",
    });
  });

  it("rejects a check-in before opening and duplicate callsigns within one net", () => {
    const draft = createNet({
      title: "Draft net",
      operatorCallsign: "",
      createdAt,
      id: "net-draft",
    });
    expect(() =>
      checkIn(draft, {
        callsign: "N0ABC",
        name: "",
        traffic: "none",
        note: "",
        checkedInAt: rosterTime,
      }),
    ).toThrow(/open|start/i);
    let net = practicedNet();
    net = checkIn(net, {
      callsign: "N0ABC",
      name: "",
      traffic: "none",
      note: "",
      checkedInAt: rosterTime,
    });
    expect(() =>
      checkIn(net, {
        callsign: "n0abc",
        name: "",
        traffic: "none",
        note: "",
        checkedInAt: rosterTime,
      }),
    ).toThrow(/duplicate|already/i);
  });

  it("offers priority traffic first without starting an automatic transmission", () => {
    let net = practicedNet();
    net = checkIn(net, {
      callsign: "N1AAA",
      name: "",
      traffic: "routine",
      note: "",
      checkedInAt: rosterTime,
    });
    net = checkIn(net, {
      callsign: "N2BBB",
      name: "",
      traffic: "priority",
      note: "Operator marked priority",
      checkedInAt: rosterTime,
    });
    expect(waitingStations(net).map((person) => person.callsign)).toEqual([
      "N2BBB",
      "N1AAA",
    ]);
    expect(net.currentCall).toBeNull();
  });

  it("rejects invalid UTC values and unbounded identifier forms without repairing them", () => {
    expect(() =>
      openNet(
        createNet({
          title: "Test",
          operatorCallsign: "",
          createdAt,
          id: "net-a",
        }),
        "2026-02-30T00:00:00.000Z",
      ),
    ).toThrow(/utc|date|time/i);
    expect(() =>
      createNet({ title: "Test", operatorCallsign: "", createdAt, id: " / " }),
    ).toThrow(/identifier/i);
  });

  it("lets the operator explicitly choose a caller and preserves its complete history", () => {
    let net = practicedNet();
    net = checkIn(net, {
      id: "station-normal",
      callsign: "N1AAA",
      name: "",
      traffic: "routine",
      note: "",
      checkedInAt: rosterTime,
    });
    net = checkIn(net, {
      id: "station-priority",
      callsign: "N2BBB",
      name: "",
      traffic: "priority",
      note: "",
      checkedInAt: rosterTime,
    });
    expect(waitingStations(net)[0].callsign).toBe("N2BBB");
    net = beginCall(net, "station-normal", "2026-12-11T00:04:00.000Z");
    expect(net.currentCall).toMatchObject({
      stationId: "station-normal",
      round: 1,
      startedAt: "2026-12-11T00:04:00.000Z",
    });
    expect(net.turns).toHaveLength(1);
    expect(waitingStations(net).map((person) => person.callsign)).toEqual([
      "N2BBB",
    ]);
    net = completeCall(net, "2026-12-11T00:06:00.000Z");
    expect(net.currentCall).toBeNull();
    expect(net.participants[0]).toMatchObject({
      state: "done",
      lastOutcome: "completed",
    });
    expect(net.turns[0]).toMatchObject({
      stationId: "station-normal",
      outcome: "completed",
      endedAt: "2026-12-11T00:06:00.000Z",
    });
    net = beginCall(net, "station-priority", "2026-12-11T00:07:00.000Z");
    net = completeCall(net, "2026-12-11T00:08:00.000Z");
    expect(waitingStations(net)).toEqual([]);
    expect(() =>
      beginCall(net, "station-normal", "2026-12-11T00:09:00.000Z"),
    ).toThrow(/complete|round/i);
    net = nextRound(net, "2026-12-11T00:10:00.000Z");
    expect(net.round).toBe(2);
    expect(waitingStations(net).map((person) => person.callsign)).toEqual([
      "N2BBB",
      "N1AAA",
    ]);
    net = closeNet(net, "2026-12-11T00:11:00.000Z");
    expect(net.status).toBe("closed");
    expect(net.closedAt).toBe("2026-12-11T00:11:00.000Z");
  });

  it("returns a caller to the queue without erasing the returned turn", () => {
    let net = practicedNet();
    net = checkIn(net, {
      id: "station-normal",
      callsign: "N1AAA",
      name: "",
      traffic: "none",
      note: "",
      checkedInAt: rosterTime,
    });
    net = beginCall(net, "station-normal", "2026-12-11T00:04:00.000Z");
    net = returnToQueue(net, "2026-12-11T00:05:00.000Z");
    expect(net.currentCall).toBeNull();
    expect(net.participants[0]).toMatchObject({
      state: "waiting",
      lastOutcome: "returned",
    });
    expect(net.turns[0]).toMatchObject({
      outcome: "returned",
      endedAt: "2026-12-11T00:05:00.000Z",
    });
    net = beginCall(net, "station-normal", "2026-12-11T00:06:00.000Z");
    expect(net.turns).toHaveLength(2);
    expect(net.currentCall?.stationId).toBe("station-normal");
  });

  it("blocks overlapping calls, negative durations and closing with a caller selected", () => {
    let net = practicedNet();
    net = checkIn(net, {
      id: "station-normal",
      callsign: "N1AAA",
      name: "",
      traffic: "none",
      note: "",
      checkedInAt: rosterTime,
    });
    expect(() => completeCall(net, "2026-12-11T00:04:00.000Z")).toThrow(
      /call|selected/i,
    );
    net = beginCall(net, "station-normal", "2026-12-11T00:04:00.000Z");
    expect(() =>
      beginCall(net, "station-normal", "2026-12-11T00:05:00.000Z"),
    ).toThrow(/current|finish|return/i);
    expect(() => completeCall(net, "2026-12-11T00:03:00.000Z")).toThrow(
      /before|duration/i,
    );
    expect(() => nextRound(net, "2026-12-11T00:06:00.000Z")).toThrow(
      /finish|return|current/i,
    );
    expect(() => closeNet(net, "2026-12-11T00:06:00.000Z")).toThrow(
      /finish|return|current/i,
    );
  });
});

import { describe, expect, it } from "vitest";
import {
  MAX_EVENTS,
  beginCall,
  checkIn,
  closeNet,
  completeCall,
  createNet,
  openNet,
} from "./net";
import {
  MAX_BACKUP_BYTES,
  MAX_NETS,
  parseBackup,
  parseStoredNetworks,
  serializeBackup,
  storageText,
} from "./storage";
const createdAt = "2026-12-11T00:00:00.000Z";
function savedNet() {
  let net = openNet(
    createNet({
      id: "recover-A_1",
      title: "Local practice",
      operatorCallsign: "N0NET",
      createdAt,
    }),
    "2026-12-11T00:01:00.000Z",
  );
  net = checkIn(net, {
    id: "stationAlpha_2",
    callsign: "N1AAA",
    name: "Example notes",
    traffic: "priority",
    note: "A note",
    checkedInAt: "2026-12-11T00:02:00.000Z",
  });
  return beginCall(net, "stationAlpha_2", "2026-12-11T00:03:00.000Z");
}
describe("versioned local backups", () => {
  it("round-trips exact identifiers, UTC milliseconds, an open call and turn history", () => {
    const original = savedNet();
    const restored = parseBackup(serializeBackup([original]))[0];
    expect(restored).toEqual(original);
    expect(restored.id).toBe("recover-A_1");
    expect(restored.participants[0].id).toBe("stationAlpha_2");
    expect(restored.participants[0].checkedInAt).toBe(
      "2026-12-11T00:02:00.000Z",
    );
    expect(restored.turns[0].id).toBe(original.currentCall?.turnId);
    expect(restored.currentCall?.startedAt).toBe("2026-12-11T00:03:00.000Z");
  });
  it("fails rather than rewriting a padded identifier, a duplicate callsign or a broken link", () => {
    const base: any = JSON.parse(serializeBackup([savedNet()]));
    base.nets[0].id = " recover-A_1";
    expect(() => parseBackup(JSON.stringify(base))).toThrow(
      /identifier|network|net/i,
    );
    for (const mutate of [
      (b: any) => {
        b.nets[0].participants.push({
          ...b.nets[0].participants[0],
          id: "second",
          callsign: "n1aaa",
        });
      },
      (b: any) => {
        b.nets[0].currentCall.turnId = "missing";
      },
      (b: any) => {
        b.nets[0].turns[0].endedAt = "2026-12-11T00:02:00.000Z";
      },
    ]) {
      const altered: any = JSON.parse(serializeBackup([savedNet()]));
      mutate(altered);
      expect(() => parseBackup(JSON.stringify(altered))).toThrow();
    }
  });
  it("rejects oversized input and unsupported roots without returning a partial network", () => {
    expect(() => parseBackup("not json")).toThrow(/json|valid/i);
    expect(() =>
      parseBackup(
        JSON.stringify({
          schema: "netready.sessions.v1",
          version: 2,
          nets: [],
        }),
      ),
    ).toThrow(/version|supported/i);
    expect(() => parseBackup("x".repeat(2_200_000))).toThrow(
      /large|size|byte/i,
    );
  });
  it("leaves an unreadable stored value untouched for explicit recovery", () => {
    const raw = JSON.stringify({ schema: "netready.net", version: 1 });
    expect(() => parseStoredNetworks(raw)).toThrow(
      /schema|storage|unsupported/i,
    );
    expect(parseStoredNetworks(null)).toEqual([]);
    expect(() =>
      parseBackup(
        JSON.stringify({
          schema: "netready.sessions.v1",
          version: 1,
          nets: Array.from({ length: MAX_NETS + 1 }, () => null),
        }),
      ),
    ).toThrow(/many|limit|at most/i);
  });
  it("preserves the closed status without inventing a fresh open timestamp", () => {
    const original = closeNet(
      completeCall(savedNet(), "2026-12-11T00:04:00.000Z"),
      "2026-12-11T00:05:00.000Z",
    );
    const restored = parseBackup(serializeBackup([original]))[0];
    expect(restored.status).toBe("closed");
    expect(restored.openedAt).toBe(original.openedAt);
    expect(restored.closedAt).toBe("2026-12-11T00:05:00.000Z");
  });
  it("rejects compact browser storage that exceeds its own readable byte limit", () => {
    const original = savedNet();
    const networks = Array.from({ length: 3 }, (_, networkIndex) => {
      const network = structuredClone(original);
      network.id = `large-net-${networkIndex}`;
      const template = network.events[0];
      while (network.events.length < MAX_EVENTS) {
        const index = network.events.length;
        network.events.push({
          id: `bulk-${index}`,
          kind: "station-updated",
          at: new Date(
            Date.parse("2026-12-11T00:04:00.000Z") + index * 1000,
          ).toISOString(),
          detail: "x".repeat(400),
          stationId: network.participants[0].id,
        });
      }
      expect(template.kind).toBe("net-created");
      expect(parseBackup(serializeBackup([network]))[0]).toEqual(network);
      return network;
    });
    const current = JSON.stringify({
      schema: "netready.sessions.v1",
      version: 1,
      nets: networks,
    });
    expect(new TextEncoder().encode(current).length).toBeGreaterThan(
      MAX_BACKUP_BYTES,
    );
    expect(() => parseStoredNetworks(current)).toThrow(/large|size|byte/i);
    expect(() => storageText(networks)).toThrow(/2,048,000|too large|limit/i);
  });
});

import {
  boundedText,
  normalizeCallsign,
  operation,
  utc,
  type Network,
  type Traffic,
} from "./net";

function requireEditable(net: Network): void {
  if (net.status !== "open")
    throw new TypeError("This worksheet is not open for roster changes.");
}

function findParticipant(net: Network, id: string) {
  const participant = net.participants.find((person) => person.id === id);
  if (!participant) throw new TypeError("Choose a station from this roster.");
  return participant;
}

function record(
  net: Network,
  change: Partial<Network>,
  kind: Network["events"][number]["kind"],
  at: string,
  detail: string,
  stationId?: string,
): Network {
  return operation(net, change, {
    kind,
    at: utc(at),
    detail,
    ...(stationId ? { stationId } : {}),
  });
}

export function editParticipant(
  net: Network,
  id: string,
  changes: {
    callsign?: string;
    name?: string;
    traffic?: Traffic;
    note?: string;
  },
  at: string,
): Network {
  requireEditable(net);
  const old = findParticipant(net, id);
  const callsignValue =
    changes.callsign === undefined
      ? old.callsign
      : normalizeCallsign(changes.callsign);
  if (
    net.participants.some(
      (person) => person.id !== id && person.callsign === callsignValue,
    )
  )
    throw new TypeError(
      "Another roster row already has that callsign. Duplicate entries are not allowed.",
    );
  const name =
    changes.name === undefined
      ? old.name
      : boundedText(changes.name, 50, "Display name");
  const note =
    changes.note === undefined
      ? old.note
      : boundedText(changes.note, 140, "Note");
  const traffic = changes.traffic === undefined ? old.traffic : changes.traffic;
  if (!["none", "routine", "priority"].includes(traffic))
    throw new TypeError("Traffic must be none, routine or priority.");
  const next = { ...old, callsign: callsignValue, name, note, traffic };
  if (JSON.stringify(next) === JSON.stringify(old)) return net;
  return record(
    net,
    {
      participants: net.participants.map((person) =>
        person.id === id ? next : person,
      ),
    },
    "station-updated",
    at,
    `Updated ${callsignValue} in the roster.`,
    id,
  );
}

export function moveStation(
  net: Network,
  id: string,
  direction: "up" | "down",
  at: string,
): Network {
  requireEditable(net);
  const ordered = [...net.participants].sort((a, b) => a.sequence - b.sequence);
  const index = ordered.findIndex((person) => person.id === id);
  if (index < 0) throw new TypeError("Choose a station from this roster.");
  const neighbor = index + (direction === "up" ? -1 : 1);
  if (neighbor < 0 || neighbor >= ordered.length) return net;
  const person = ordered[index];
  const other = ordered[neighbor];
  return record(
    net,
    {
      participants: net.participants.map((row) =>
        row.id === person.id
          ? { ...row, sequence: other.sequence }
          : row.id === other.id
            ? { ...row, sequence: person.sequence }
            : row,
      ),
    },
    "station-updated",
    at,
    `Moved ${person.callsign} ${direction} in the operator's order.`,
    id,
  );
}

export function removeStation(net: Network, id: string, at: string): Network {
  requireEditable(net);
  if (net.currentCall?.stationId === id)
    throw new TypeError(
      "Finish or return the current caller before removing that station.",
    );
  const old = findParticipant(net, id);
  return record(
    net,
    { participants: net.participants.filter((person) => person.id !== id) },
    "station-removed",
    at,
    `Removed ${old.callsign} from the roster; retained earlier activity.`,
    id,
  );
}

export function updateWorksheet(
  net: Network,
  settings: { title?: string; operatorCallsign?: string },
  at: string,
): Network {
  const title =
    settings.title === undefined
      ? net.title
      : boundedText(settings.title, 50, "Net name", false);
  const operatorCallsign =
    settings.operatorCallsign === undefined
      ? net.operatorCallsign
      : settings.operatorCallsign.trim()
        ? normalizeCallsign(settings.operatorCallsign)
        : "";
  if (title === net.title && operatorCallsign === net.operatorCallsign)
    return net;
  return record(
    net,
    { title, operatorCallsign },
    "worksheet-updated",
    at,
    `Updated worksheet details for ${title}.`,
  );
}

export function cueFor(net: Network, id: string): string {
  const person = findParticipant(net, id);
  return `${person.callsign}, this is ${net.operatorCallsign || "Net control"} for ${net.title}. Please go ahead with your traffic.`;
}

export type NetworkStatus = "draft" | "open" | "closed";
export type Traffic = "none" | "routine" | "priority";
export type ParticipantState = "waiting" | "done";
export type TurnOutcome = "completed" | "returned";

export interface NetworkSettings {
  id?: string;
  title: string;
  operatorCallsign: string;
  createdAt: string;
}

export interface CheckInInput {
  id?: string;
  callsign: string;
  name: string;
  traffic: Traffic;
  note: string;
  checkedInAt: string;
}

export interface Participant {
  id: string;
  callsign: string;
  name: string;
  traffic: Traffic;
  note: string;
  checkedInAt: string;
  sequence: number;
  state: ParticipantState;
  lastOutcome: TurnOutcome | null;
}

export interface Turn {
  id: string;
  stationId: string;
  /** Present for newly selected calls; older v1 turns can use their current roster entry. */
  callsign?: string;
  round: number;
  calledAt: string;
  endedAt: string | null;
  outcome: TurnOutcome | null;
}

export interface OperationEvent {
  id: string;
  kind:
    | "net-created"
    | "net-opened"
    | "station-added"
    | "called"
    | "station-completed"
    | "station-returned"
    | "round-opened"
    | "net-closed"
    | "station-updated"
    | "station-removed"
    | "worksheet-updated";
  stationId?: string;
  turnId?: string;
  at: string;
  detail: string;
}

export interface Network {
  schema: "netready.net";
  version: 1;
  id: string;
  title: string;
  operatorCallsign: string;
  status: NetworkStatus;
  createdAt: string;
  openedAt: string | null;
  closedAt: string | null;
  round: number;
  participants: Participant[];
  currentCall: {
    stationId: string;
    turnId: string;
    startedAt: string;
    round: number;
  } | null;
  turns: Turn[];
  events: OperationEvent[];
}

export const MAX_STATIONS = 80;
export const MAX_TURNS = 2000;
export const MAX_EVENTS = 2400;

function identifier(value: string | undefined, label: string): string {
  if (!value) return globalThis.crypto.randomUUID();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(value))
    throw new TypeError(`${label} has an invalid identifier.`);
  return value;
}

export function utc(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    throw new RangeError("Expected a UTC timestamp with milliseconds.");
  }
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) {
    throw new RangeError(
      "Expected a real UTC date and time with milliseconds.",
    );
  }
  return value;
}

function callsign(value: string): string {
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9/-]{2,17}$/.test(normalized)) {
    throw new TypeError(
      "Use a callsign or guest identifier of 3–18 ASCII letters, numbers, slashes or hyphens.",
    );
  }
  return normalized;
}

function boundedText(
  value: string,
  maxBytes: number,
  label: string,
  allowBlank = true,
): string {
  const trimmed = value.trim();
  if (
    (!allowBlank && !trimmed) ||
    new TextEncoder().encode(trimmed).length > maxBytes ||
    /[\u0000-\u001F\u007F]/.test(trimmed)
  ) {
    throw new TypeError(
      `${label} is empty, too long or contains unsupported control characters.`,
    );
  }
  return trimmed;
}

export function operation(
  net: Network,
  change: Partial<Network>,
  event: Omit<OperationEvent, "id">,
): Network {
  if (net.events.length >= MAX_EVENTS)
    throw new RangeError(
      `This net has reached the ${MAX_EVENTS}-activity-entry limit. Keep a backup, then save or clear the history.`,
    );
  return {
    ...net,
    ...change,
    events: [
      ...net.events,
      { ...event, id: identifier(undefined, "Activity") },
    ],
  };
}

export function createNet(settings: NetworkSettings): Network {
  const createdAt = utc(settings.createdAt);
  const title = boundedText(settings.title, 50, "Net name", false);
  const operator = settings.operatorCallsign.trim()
    ? callsign(settings.operatorCallsign)
    : "";
  const id = identifier(settings.id, "Net");
  return {
    schema: "netready.net",
    version: 1,
    id,
    title,
    operatorCallsign: operator,
    status: "draft",
    createdAt,
    openedAt: null,
    closedAt: null,
    round: 1,
    participants: [],
    turns: [],
    currentCall: null,
    events: [
      {
        id: identifier(undefined, "Activity"),
        kind: "net-created",
        at: createdAt,
        detail: `Created worksheet ${title}.`,
      },
    ],
  };
}

export function openNet(net: Network, at: string): Network {
  if (net.status !== "draft")
    throw new TypeError("Only a draft worksheet can be started.");
  const openedAt = utc(at);
  if (openedAt < net.createdAt)
    throw new RangeError("A worksheet cannot open before it was created.");
  return operation(
    net,
    { status: "open", openedAt },
    { kind: "net-opened", at: openedAt, detail: "Opened this net worksheet." },
  );
}

export function checkIn(net: Network, input: CheckInInput): Network {
  if (net.status !== "open")
    throw new TypeError("Open this worksheet before adding a check-in.");
  if (net.participants.length >= MAX_STATIONS)
    throw new RangeError(`A worksheet is limited to ${MAX_STATIONS} stations.`);
  const normalizedCallsign = callsign(input.callsign);
  if (
    net.participants.some((person) => person.callsign === normalizedCallsign)
  ) {
    throw new TypeError(
      "That callsign is already in this net. Duplicate callsigns are not allowed in the same worksheet.",
    );
  }
  const checkedInAt = utc(input.checkedInAt);
  if (net.openedAt && checkedInAt < net.openedAt)
    throw new RangeError(
      "Check-in time cannot be before the worksheet opened.",
    );
  if (!["none", "routine", "priority"].includes(input.traffic))
    throw new TypeError("Choose none, routine or priority traffic.");
  const operatorName = boundedText(input.name, 50, "Station display name");
  const note = boundedText(input.note, 140, "Station note");
  const lastSequence = net.participants.reduce(
    (max, person) => Math.max(max, person.sequence),
    0,
  );
  const participant: Participant = {
    id: identifier(input.id, "Station"),
    callsign: normalizedCallsign,
    name: operatorName,
    traffic: input.traffic,
    note,
    checkedInAt,
    sequence: lastSequence + 1,
    state: "waiting",
    lastOutcome: null,
  };
  return operation(
    net,
    { participants: [...net.participants, participant] },
    {
      kind: "station-added",
      at: checkedInAt,
      detail: `Added ${normalizedCallsign} to the roster.`,
      stationId: participant.id,
    },
  );
}

export { callsign as normalizeCallsign, boundedText };

export function waitingStations(net: Network): Participant[] {
  return net.participants
    .filter(
      (person) =>
        person.state === "waiting" && person.id !== net.currentCall?.stationId,
    )
    .sort(
      (a, b) =>
        Number(a.traffic !== "priority") - Number(b.traffic !== "priority") ||
        a.sequence - b.sequence,
    );
}

function requireOpen(net: Network): void {
  if (net.status !== "open") throw new TypeError("This worksheet is not open.");
}

function participant(net: Network, id: string): Participant {
  const found = net.participants.find((person) => person.id === id);
  if (!found) throw new TypeError("Choose a station that belongs to this net.");
  return found;
}

export function beginCall(
  net: Network,
  stationId: string,
  at: string,
): Network {
  requireOpen(net);
  if (net.currentCall)
    throw new TypeError(
      "Finish or return the current caller before choosing another.",
    );
  const person = participant(net, stationId);
  if (person.state === "done")
    throw new TypeError(
      "This station has completed this round. Begin a new round before calling again.",
    );
  const calledAt = utc(at);
  if (net.openedAt && calledAt < net.openedAt)
    throw new RangeError("A call cannot be before the worksheet opened.");
  const previousEnd = net.turns.at(-1)?.endedAt;
  if (previousEnd && calledAt < previousEnd)
    throw new RangeError(
      "A call cannot be earlier than the previous completed turn.",
    );
  if (net.turns.length >= MAX_TURNS)
    throw new RangeError(
      `This worksheet has reached its ${MAX_TURNS}-turn limit. Keep a backup, then save or clear the history.`,
    );
  const turnId = identifier(undefined, "Turn");
  const currentCall = {
    stationId,
    turnId,
    startedAt: calledAt,
    round: net.round,
  };
  const turn: Turn = {
    id: turnId,
    stationId,
    callsign: person.callsign,
    round: net.round,
    calledAt,
    endedAt: null,
    outcome: null,
  };
  const participants = net.participants.map((item) =>
    item.id === stationId ? { ...item, lastOutcome: null } : item,
  );
  return operation(
    net,
    { currentCall, participants, turns: [...net.turns, turn] },
    {
      kind: "called",
      at: calledAt,
      detail: `Operator selected ${person.callsign} to call.`,
      stationId,
      turnId,
    },
  );
}

function endCurrentCall(
  net: Network,
  outcome: TurnOutcome,
  at: string,
): Network {
  requireOpen(net);
  const current = net.currentCall;
  if (!current)
    throw new TypeError("No station is currently selected to call.");
  const turn = net.turns.find((item) => item.id === current.turnId);
  if (
    !turn ||
    turn.stationId !== current.stationId ||
    turn.endedAt !== null ||
    turn.outcome !== null ||
    turn.round !== current.round
  ) {
    throw new TypeError(
      "The current selector and history do not agree. Restore a verified backup rather than inventing a completion.",
    );
  }
  const endedAt = utc(at);
  if (endedAt < turn.calledAt)
    throw new RangeError(
      "An end time cannot be before the call began; negative durations are not allowed.",
    );
  const person = participant(net, current.stationId);
  const participants = net.participants.map((item) =>
    item.id === current.stationId
      ? {
          ...item,
          state:
            outcome === "completed" ? ("done" as const) : ("waiting" as const),
          lastOutcome: outcome,
        }
      : item,
  );
  const turns = net.turns.map((item) =>
    item.id === current.turnId ? { ...item, endedAt, outcome } : item,
  );
  return operation(
    net,
    { currentCall: null, participants, turns },
    {
      kind: outcome === "completed" ? "station-completed" : "station-returned",
      at: endedAt,
      detail: `Operator marked ${person.callsign} ${outcome === "completed" ? "complete" : "returned to the queue"}.`,
      stationId: current.stationId,
      turnId: current.turnId,
    },
  );
}

export function completeCall(net: Network, at: string): Network {
  return endCurrentCall(net, "completed", at);
}

export function returnToQueue(net: Network, at: string): Network {
  return endCurrentCall(net, "returned", at);
}

export function nextRound(net: Network, at: string): Network {
  requireOpen(net);
  if (net.currentCall)
    throw new TypeError(
      "Finish or return the current caller before beginning a new round.",
    );
  if (net.round >= 999)
    throw new RangeError(
      "This worksheet is at its round limit. Keep a backup before starting a new net.",
    );
  const round = net.round + 1;
  const time = utc(at);
  const previousEnd = net.turns.at(-1)?.endedAt;
  if (
    (net.openedAt && time < net.openedAt) ||
    (previousEnd && time < previousEnd)
  )
    throw new RangeError(
      "A new round cannot be earlier than the last recorded turn.",
    );
  return operation(
    net,
    {
      round,
      participants: net.participants.map((person) => ({
        ...person,
        state: "waiting",
      })),
    },
    { kind: "round-opened", at: time, detail: `Started local round ${round}.` },
  );
}

export function closeNet(net: Network, at: string): Network {
  requireOpen(net);
  if (net.currentCall)
    throw new TypeError(
      "Finish or return the current caller before closing the worksheet.",
    );
  const closedAt = utc(at);
  if (net.openedAt && closedAt < net.openedAt)
    throw new RangeError("Closing cannot precede the worksheet opening.");
  if (
    net.participants.some((person) => person.checkedInAt > closedAt) ||
    net.turns.some((turn) => turn.endedAt && turn.endedAt > closedAt)
  )
    throw new RangeError("Closing cannot precede a recorded check-in or turn.");
  return operation(
    net,
    { status: "closed", closedAt },
    {
      kind: "net-closed",
      at: closedAt,
      detail: "Closed this local worksheet.",
    },
  );
}

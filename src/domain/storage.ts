import {
  MAX_EVENTS,
  MAX_STATIONS,
  MAX_TURNS,
  normalizeCallsign,
  utc,
  type Network,
  type OperationEvent,
  type Participant,
  type Turn,
} from "./net";

export const STORE_KEY = "netready.sessions.v1";
export const MAX_NETS = 24;
export const MAX_BACKUP_BYTES = 2_048_000;

function record(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new TypeError(`${path} must be an object.`);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null)
    throw new TypeError(`${path} must be a plain data object.`);
  return value as Record<string, unknown>;
}
function id(value: unknown, path: string): string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(value)
  )
    throw new TypeError(`${path} must be an exact, bounded identifier.`);
  return value;
}
function text(
  value: unknown,
  bytes: number,
  path: string,
  allowEmpty = true,
): string {
  if (
    typeof value !== "string" ||
    new TextEncoder().encode(value).length > bytes ||
    /[\u0000-\u001F\u007F]/.test(value) ||
    (!allowEmpty && !value.trim())
  )
    throw new TypeError(`${path} has an invalid or oversized text value.`);
  return value;
}
function at(value: unknown, path: string): string {
  if (typeof value !== "string")
    throw new TypeError(`${path} must be a UTC timestamp.`);
  return utc(value);
}
function integer(
  value: unknown,
  min: number,
  max: number,
  path: string,
): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  )
    throw new TypeError(`${path} is outside its integer bounds.`);
  return value;
}
function oneOf<T extends readonly string[]>(
  value: unknown,
  options: T,
  path: string,
): T[number] {
  if (
    typeof value !== "string" ||
    !(options as readonly string[]).includes(value)
  )
    throw new TypeError(`${path} is not a supported value.`);
  return value as T[number];
}
function list(value: unknown, max: number, path: string): unknown[] {
  if (!Array.isArray(value) || value.length > max)
    throw new TypeError(
      `${path} has too many or invalid entries (maximum ${max}).`,
    );
  return value;
}
function optionalId(value: unknown, path: string): string | undefined {
  return value === undefined ? undefined : id(value, path);
}

function readNetwork(value: unknown, index: number): Network {
  const path = `Network ${index + 1}`;
  const raw = record(value, path);
  if (raw.schema !== "netready.net" || raw.version !== 1)
    throw new TypeError(`${path} has an unsupported schema or version.`);
  const status = oneOf(
    raw.status,
    ["draft", "open", "closed"] as const,
    `${path}.status`,
  );
  const createdAt = at(raw.createdAt, `${path}.createdAt`);
  const networkId = id(raw.id, `${path}.id`);
  const title = text(raw.title, 50, `${path}.title`, false);
  const operatorRaw = text(
    raw.operatorCallsign,
    18,
    `${path}.operatorCallsign`,
  );
  if (operatorRaw && normalizeCallsign(operatorRaw) !== operatorRaw)
    throw new TypeError(`${path}.operatorCallsign is not in canonical form.`);
  const openedAt =
    raw.openedAt === null ? null : at(raw.openedAt, `${path}.openedAt`);
  const closedAt =
    raw.closedAt === null ? null : at(raw.closedAt, `${path}.closedAt`);
  const round = integer(raw.round, 1, 999, `${path}.round`);
  if (
    status === "draft" &&
    (openedAt !== null || closedAt !== null || round !== 1)
  )
    throw new TypeError(
      `${path} has draft status with started-network fields.`,
    );
  if (status !== "draft" && openedAt === null)
    throw new TypeError(
      `${path}.openedAt is required once the worksheet starts.`,
    );
  if (status === "open" && closedAt !== null)
    throw new TypeError(`${path} cannot be both open and closed.`);
  if (status === "closed" && closedAt === null)
    throw new TypeError(`${path}.closedAt is missing.`);
  if (openedAt && (openedAt < createdAt || (closedAt && closedAt < openedAt)))
    throw new TypeError(`${path} has inconsistent worksheet times.`);

  const seenIds = new Set<string>([networkId]);
  const uniqueId = (value: unknown, label: string) => {
    const result = id(value, label);
    if (seenIds.has(result))
      throw new TypeError(`${label} duplicates an existing identifier.`);
    seenIds.add(result);
    return result;
  };
  const participantRows = list(
    raw.participants,
    MAX_STATIONS,
    `${path}.participants`,
  );
  if (status === "draft" && participantRows.length)
    throw new TypeError("A draft cannot contain operator check-ins.");
  const sequences = new Set<number>();
  const callsigns = new Set<string>();
  const participants: Participant[] = participantRows.map((value, i) => {
    const item = record(value, `${path}.participants[${i}]`);
    const call = text(item.callsign, 18, `${path}.participants[${i}].callsign`);
    if (normalizeCallsign(call) !== call)
      throw new TypeError(
        `${path}.participants[${i}] has a non-canonical callsign.`,
      );
    if (callsigns.has(call))
      throw new TypeError(`${path} contains a duplicate callsign.`);
    callsigns.add(call);
    const sequence = integer(
      item.sequence,
      1,
      MAX_STATIONS,
      `${path}.participants[${i}].sequence`,
    );
    if (sequences.has(sequence))
      throw new TypeError(`${path} has duplicate sequence numbers.`);
    sequences.add(sequence);
    const checkedInAt = at(
      item.checkedInAt,
      `${path}.participants[${i}].checkedInAt`,
    );
    if (openedAt && checkedInAt < openedAt)
      throw new TypeError(`${path} has a check-in before its opening time.`);
    const outcome =
      item.lastOutcome === null
        ? null
        : oneOf(
            item.lastOutcome,
            ["completed", "returned"] as const,
            `${path}.participants[${i}].lastOutcome`,
          );
    return {
      id: uniqueId(item.id, `${path}.participants[${i}].id`),
      callsign: call,
      name: text(item.name, 50, `${path}.participants[${i}].name`),
      traffic: oneOf(
        item.traffic,
        ["none", "routine", "priority"] as const,
        `${path}.participants[${i}].traffic`,
      ),
      note: text(item.note, 140, `${path}.participants[${i}].note`),
      checkedInAt,
      sequence,
      state: oneOf(
        item.state,
        ["waiting", "done"] as const,
        `${path}.participants[${i}].state`,
      ),
      lastOutcome: outcome,
    };
  });

  const turns: Turn[] = list(raw.turns, MAX_TURNS, `${path}.turns`).map(
    (value, i) => {
      const item = record(value, `${path}.turns[${i}]`);
      const calledAt = at(item.calledAt, `${path}.turns[${i}].calledAt`);
      const endedAt =
        item.endedAt === null
          ? null
          : at(item.endedAt, `${path}.turns[${i}].endedAt`);
      const outcome =
        item.outcome === null
          ? null
          : oneOf(
              item.outcome,
              ["completed", "returned"] as const,
              `${path}.turns[${i}].outcome`,
            );
      if (
        (endedAt === null && outcome !== null) ||
        (endedAt !== null && outcome === null)
      )
        throw new TypeError(
          `${path}.turns[${i}] has mismatched completion fields.`,
        );
      if (endedAt && endedAt < calledAt)
        throw new TypeError(`${path}.turns[${i}] has a negative duration.`);
      if (openedAt && calledAt < openedAt)
        throw new TypeError(
          `${path}.turns[${i}] predates the worksheet opening.`,
        );
      const turnCallsign = item.callsign === undefined
        ? undefined
        : text(item.callsign, 18, `${path}.turns[${i}].callsign`);
      if (turnCallsign && normalizeCallsign(turnCallsign) !== turnCallsign)
        throw new TypeError(`${path}.turns[${i}] has a non-canonical callsign.`);
      return {
        id: uniqueId(item.id, `${path}.turns[${i}].id`),
        stationId: id(item.stationId, `${path}.turns[${i}].stationId`),
        ...(turnCallsign ? { callsign: turnCallsign } : {}),
        round: integer(item.round, 1, round, `${path}.turns[${i}].round`),
        calledAt,
        endedAt,
        outcome,
      };
    },
  );
  const eventKinds = [
    "net-created",
    "net-opened",
    "station-added",
    "called",
    "station-completed",
    "station-returned",
    "round-opened",
    "net-closed",
    "station-updated",
    "station-removed",
    "worksheet-updated",
  ] as const;
  const events: OperationEvent[] = list(
    raw.events,
    MAX_EVENTS,
    `${path}.events`,
  ).map((value, i) => {
    const item = record(value, `${path}.events[${i}]`);
    const kind = oneOf(item.kind, eventKinds, `${path}.events[${i}].kind`);
    const stationId = optionalId(
      item.stationId,
      `${path}.events[${i}].stationId`,
    );
    const turnId = optionalId(item.turnId, `${path}.events[${i}].turnId`);
    if (
      ["called", "station-completed", "station-returned"].includes(kind) &&
      (!stationId || !turnId)
    )
      throw new TypeError(`${path}.events[${i}] lacks its station/turn links.`);
    if (
      ["station-added", "station-updated", "station-removed"].includes(kind) &&
      !stationId
    )
      throw new TypeError(`${path}.events[${i}] lacks its station link.`);
    return {
      id: uniqueId(item.id, `${path}.events[${i}].id`),
      kind,
      at: at(item.at, `${path}.events[${i}].at`),
      detail: text(item.detail, 400, `${path}.events[${i}].detail`, false),
      ...(stationId ? { stationId } : {}),
      ...(turnId ? { turnId } : {}),
    };
  });
  if (
    events.length === 0 ||
    events[0].kind !== "net-created" ||
    events[0].at !== createdAt
  )
    throw new TypeError(`${path} has no valid creation record.`);
  for (let i = 1; i < turns.length; i += 1) {
    const previous = turns[i - 1];
    if (
      turns[i].calledAt < previous.calledAt ||
      (previous.endedAt && turns[i].calledAt < previous.endedAt)
    )
      throw new TypeError(`${path} has out-of-order turn records.`);
  }
  const turnIds = new Set(turns.map((turn) => turn.id));
  for (const event of events)
    if (event.turnId && !turnIds.has(event.turnId))
      throw new TypeError(`${path} has an event pointing to a missing turn.`);
  const currentRaw = raw.currentCall;
  let currentCall: Network["currentCall"] = null;
  if (currentRaw !== null) {
    if (status !== "open")
      throw new TypeError(
        `${path} cannot have a current caller after the worksheet closes.`,
      );
    const current = record(currentRaw, `${path}.currentCall`);
    const turnId = id(current.turnId, `${path}.currentCall.turnId`);
    const stationId = id(current.stationId, `${path}.currentCall.stationId`);
    const currentTurn = turns.find((turn) => turn.id === turnId);
    if (
      !currentTurn ||
      currentTurn.stationId !== stationId ||
      currentTurn.endedAt !== null ||
      currentTurn.outcome !== null
    )
      throw new TypeError(
        `${path}.currentCall does not refer to one open turn.`,
      );
    if (current.round !== round || current.round !== currentTurn.round)
      throw new TypeError(`${path}.currentCall has the wrong round.`);
    if (
      currentTurn.calledAt !==
      at(current.startedAt, `${path}.currentCall.startedAt`)
    )
      throw new TypeError(
        `${path}.currentCall does not match its turn timestamp.`,
      );
    const person = participants.find((person) => person.id === stationId);
    if (!person || person.state !== "waiting" || person.lastOutcome !== null)
      throw new TypeError(
        `${path}.currentCall refers to an unavailable station.`,
      );
    currentCall = { stationId, turnId, startedAt: currentTurn.calledAt, round };
  }
  if (
    turns.filter((turn) => turn.endedAt === null).length !==
    (currentCall ? 1 : 0)
  )
    throw new TypeError(`${path} has an unlinked open turn.`);
  for (const person of participants) {
    const currentRoundTurns = turns.filter(
      (turn) => turn.stationId === person.id && turn.round === round,
    );
    const latestOutcome = currentRoundTurns.at(-1)?.outcome;
    if (latestOutcome === "completed" && person.state !== "done")
      throw new TypeError(
        `${path} marks a participant waiting after a completed turn in the current round.`,
      );
    if (person.state === "done" && latestOutcome !== "completed")
      throw new TypeError(
        `${path} marks a participant done without a completed turn in the current round.`,
      );
  }
  const removed = new Set(
    events
      .filter((event) => event.kind === "station-removed")
      .map((event) => event.stationId),
  );
  for (const turn of turns)
    if (
      !removed.has(turn.stationId) &&
      !participants.some((person) => person.id === turn.stationId)
    )
      throw new TypeError(`${path} has a turn pointing to an unknown station.`);
  if (status === "draft" && turns.length)
    throw new TypeError("A draft cannot contain operator turns.");
  if (closedAt) {
    if (
      !events.some(
        (event) => event.kind === "net-closed" && event.at === closedAt,
      )
    )
      throw new TypeError(`${path} has no matching closure event.`);
    for (const turn of turns)
      if (turn.endedAt && turn.endedAt > closedAt)
        throw new TypeError(`${path} closes before a completed turn ends.`);
  }
  return {
    schema: "netready.net",
    version: 1,
    id: networkId,
    title,
    operatorCallsign: operatorRaw,
    status,
    createdAt,
    openedAt,
    closedAt,
    round,
    participants,
    currentCall,
    turns,
    events,
  };
}

export function parseStoredNetworks(serialized: string | null): Network[] {
  if (serialized === null) return [];
  if (new TextEncoder().encode(serialized).length > MAX_BACKUP_BYTES)
    throw new RangeError("Stored data is too large to parse safely.");
  let input: unknown;
  try {
    input = JSON.parse(serialized);
  } catch {
    throw new TypeError("Stored data is not valid JSON.");
  }
  return parseShape(record(input, "Stored root"));
}

function parseShape(raw: Record<string, unknown>): Network[] {
  if (raw.schema !== "netready.sessions.v1" || raw.version !== 1)
    throw new TypeError("Unsupported or unreadable storage schema/version.");
  if (raw.exportedAt !== undefined) at(raw.exportedAt, "Backup exportedAt");
  const entries = list(raw.nets, MAX_NETS, "nets");
  const networks = entries.map(readNetwork);
  const ids = new Set(networks.map((net) => net.id));
  if (ids.size !== networks.length)
    throw new TypeError(
      "A backup cannot contain duplicate network identifiers.",
    );
  return networks;
}

export function parseBackup(serialized: string): Network[] {
  return parseStoredNetworks(serialized);
}

export function serializeBackup(networks: Network[]): string {
  if (networks.length > MAX_NETS)
    throw new RangeError(`Too many networks; choose at most ${MAX_NETS}.`);
  const checked = networks.map(readNetwork);
  const textValue = JSON.stringify(
    {
      schema: "netready.sessions.v1",
      version: 1,
      exportedAt: new Date().toISOString(),
      nets: checked,
    },
    null,
    2,
  );
  if (new TextEncoder().encode(textValue).length > MAX_BACKUP_BYTES)
    throw new RangeError(
      "This backup exceeds 2,048,000 bytes. Export selected networks separately; nothing has been truncated.",
    );
  return textValue;
}

export function storageText(networks: Network[]): string {
  if (networks.length > MAX_NETS)
    throw new RangeError(
      `A browser can hold at most ${MAX_NETS} of these networks.`,
    );
  const serialized = JSON.stringify({
    schema: "netready.sessions.v1",
    version: 1,
    nets: networks.map(readNetwork),
  });
  if (new TextEncoder().encode(serialized).length > MAX_BACKUP_BYTES)
    throw new RangeError(
      "This browser backup exceeds 2,048,000 bytes. The change was not saved and nothing was truncated. Export selected networks separately before removing old worksheets.",
    );
  return serialized;
}

export function mergeNetworks(
  current: Network[],
  incoming: Network[],
): { networks: Network[]; added: number; skipped: number } {
  const combined = [...current];
  let added = 0;
  let skipped = 0;
  for (const candidate of incoming) {
    const existing = current.find((net) => net.id === candidate.id);
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(candidate))
        throw new TypeError(
          `Network ${candidate.id} already exists with different content. Nothing was merged.`,
        );
      skipped += 1;
    } else {
      combined.push(candidate);
      added += 1;
    }
  }
  if (combined.length > MAX_NETS)
    throw new RangeError(
      `This import would exceed the ${MAX_NETS}-network limit. Nothing was merged.`,
    );
  return { networks: combined, added, skipped };
}

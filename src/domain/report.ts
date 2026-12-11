import type { Network } from './net';

export type CallOutcome = 'completed' | 'returned' | 'in-progress' | 'incomplete-history';
export type CallsignSource = 'turn snapshot' | 'current roster' | 'unresolved';
export interface CallReportRow {
  turnId: string;
  round: number;
  stationId: string;
  callsign: string | null;
  callsignSource: CallsignSource;
  outcome: CallOutcome;
  selectedAt: string;
  endedAt: string | null;
  recordedDurationSeconds: number | null;
}

function csvCell(value: string): string {
  const neutralized = /^[ \t]*[=+\-@]/.test(value) ? "'" + value : value;
  return '"' + neutralized.replaceAll('"', '""') + '"';
}

export function callReportRows(net: Network, round?: number): CallReportRow[] {
  if (round !== undefined && (!Number.isInteger(round) || round < 1 || round > 999)) {
    throw new RangeError('Choose a valid worksheet round from 1 to 999.');
  }
  const participants = new Map(net.participants.map(person => [person.id, person]));
  return [...net.turns]
    .filter(turn => round === undefined || turn.round === round)
    .sort((a, b) => a.calledAt.localeCompare(b.calledAt) || a.id.localeCompare(b.id))
    .map(turn => {
      const ended = turn.endedAt !== null;
      if (ended !== (turn.outcome !== null)) throw new TypeError(`Turn ${turn.id} has inconsistent outcome fields.`);
      const duration = turn.endedAt === null ? null : (Date.parse(turn.endedAt) - Date.parse(turn.calledAt)) / 1000;
      if (duration !== null && (!Number.isFinite(duration) || duration < 0)) {
        throw new RangeError(`Turn ${turn.id} ends earlier than it was selected; no duration was invented.`);
      }
      const callsign = turn.callsign ?? participants.get(turn.stationId)?.callsign ?? null;
      const callsignSource: CallsignSource = turn.callsign
        ? 'turn snapshot'
        : participants.has(turn.stationId) ? 'current roster' : 'unresolved';
      const outcome: CallOutcome = turn.outcome
        ?? (net.currentCall?.turnId === turn.id ? 'in-progress' : 'incomplete-history');
      return {
        turnId: turn.id,
        round: turn.round,
        stationId: turn.stationId,
        callsign,
        callsignSource,
        outcome,
        selectedAt: turn.calledAt,
        endedAt: turn.endedAt,
        recordedDurationSeconds: duration,
      };
    });
}

export function callReportCsv(net: Network, round?: number): string {
  const rows = callReportRows(net, round);
  const line = (values: string[]) => values.map(csvCell).join(',') + '\r\n';
  return '\ufeff'
    + line(['round', 'turn_id', 'station_id', 'callsign', 'callsign_source', 'outcome', 'selected_at_utc', 'outcome_at_utc', 'recorded_duration_seconds'])
    + rows.map(row => line([
      String(row.round), row.turnId, row.stationId, row.callsign ?? '', row.callsignSource,
      row.outcome, row.selectedAt, row.endedAt ?? '',
      row.recordedDurationSeconds === null ? '' : String(row.recordedDurationSeconds),
    ])).join('');
}

import { describe, expect, it } from 'vitest';
import { beginCall, checkIn, completeCall, createNet, nextRound, openNet, returnToQueue, type Network, type Turn } from './net';
import { callReportCsv, callReportRows } from './report';

function activeReportFixture(): Network {
  let net = createNet({ id: 'qa-net', title: 'QA report', operatorCallsign: 'QA-NET', createdAt: '2026-12-08T10:00:00.000Z' });
  net = openNet(net, '2026-12-08T10:01:00.000Z');
  net = checkIn(net, { id: 'station-one', callsign: 'QA1ABC', name: 'Alpha', traffic: 'routine', note: 'Synthetic fixture', checkedInAt: '2026-12-08T10:02:00.000Z' });
  net = checkIn(net, { id: 'station-two', callsign: 'QA2XYZ', name: 'Bravo', traffic: 'none', note: '', checkedInAt: '2026-12-08T10:02:30.000Z' });
  net = beginCall(net, 'station-one', '2026-12-08T10:03:00.000Z');
  net = returnToQueue(net, '2026-12-08T10:04:00.000Z');
  net = beginCall(net, 'station-two', '2026-12-08T10:05:00.000Z');
  net = completeCall(net, '2026-12-08T10:06:00.000Z');
  net = nextRound(net, '2026-12-08T10:07:00.000Z');
  return beginCall(net, 'station-one', '2026-12-08T10:08:00.000Z');
}

describe('call and round reporting', () => {
  it('retains completed and returned outcomes and includes an in-progress call', () => {
    const net = activeReportFixture();
    const rows = callReportRows(net);
    expect(rows).toHaveLength(3);
    expect(rows.map(row => row.outcome)).toEqual(['returned', 'completed', 'in-progress']);
    expect(rows.map(row => row.recordedDurationSeconds)).toEqual([60, 60, null]);
    expect(rows[0].callsign).toBe('QA1ABC');
    expect(rows[1].callsign).toBe('QA2XYZ');
    expect(callReportRows(net, 2)).toHaveLength(1);
    expect(callReportRows(net, 2)[0].endedAt).toBeNull();
    expect(rows[0]).toMatchObject({ round: 1, stationId: 'station-one', callsignSource: 'turn snapshot' });
    expect(net.turns[0].callsign).toBe('QA1ABC');
    expect(callReportCsv(net, 1)).toContain('QA1ABC');
    expect(callReportCsv(net, 1)).not.toContain('in-progress');
  });

  it('never invents a callsign for a legacy turn with no current roster entry', () => {
    const net = activeReportFixture();
    const legacyTurn = net.turns[0];
    const turn: Turn = { id: legacyTurn.id, stationId: legacyTurn.stationId, round: 1, calledAt: legacyTurn.calledAt, endedAt: legacyTurn.endedAt, outcome: legacyTurn.outcome };
    const legacyNetwork = { ...net, currentCall: null, participants: [], turns: [turn] };
    expect(callReportRows(legacyNetwork)).toEqual([
      expect.objectContaining({ callsign: null, callsignSource: 'unresolved', stationId: 'station-one', outcome: 'returned' }),
    ]);
    const csv = callReportCsv(legacyNetwork, 1);
    expect(csv).toContain(`"${legacyNetwork.turns[0].id}"`);
    expect(csv).toContain('"station-one","","unresolved","returned"');
  });

  it('orders a report by selected-at UTC, not status, and guards a negative duration', () => {
    const net = activeReportFixture();
    const rows = callReportRows(net);
    expect(rows.map(row => row.selectedAt)).toEqual([...net.turns.map(turn => turn.calledAt)].sort());
    const malformed = { ...net, turns: [{ ...net.turns[0], endedAt: '2026-12-08T10:02:00.000Z' }] };
    expect(() => callReportRows(malformed)).toThrow(/earlier/);
  });
});

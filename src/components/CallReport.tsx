import { useMemo, useState } from 'react';
import type { Network } from '../domain/net';
import { callReportRows } from '../domain/report';

function UtcTime({ value }: { value: string }) {
  return <time dateTime={value} aria-label={value}><span>{value.slice(0, 10)}</span><span>{value.slice(11, -1)} UTC</span></time>;
}

interface Props {
  network: Network;
  onExport: (round: number | null) => void;
}

export function CallReport({ network, onExport }: Props) {
  const [round, setRound] = useState<number | null>(network.round);
  const [visibleCount, setVisibleCount] = useState(50);
  const rows = useMemo(() => callReportRows(network, round ?? undefined), [network, round]);
  const rounds = useMemo(() => [...new Set([network.round, ...network.turns.map(turn => turn.round)])].sort((a, b) => a - b), [network]);
  const completed = rows.filter(row => row.outcome === 'completed').length;
  const returned = rows.filter(row => row.outcome === 'returned').length;
  const inProgress = rows.filter(row => row.outcome === 'in-progress').length;
  const incomplete = rows.filter(row => row.outcome === 'incomplete-history').length;
  const visibleRows = rows.slice(0, visibleCount);
  return (
    <div className="call-report">
      <div className="call-report-tools">
        <label>Call history round
          <select aria-label="Call history round" value={round === null ? 'all' : String(round)} onChange={event => { setRound(event.target.value === 'all' ? null : Number(event.target.value)); setVisibleCount(50); }}>
            <option value="all">All rounds</option>
            {rounds.map(value => <option key={value} value={value}>Round {value}</option>)}
          </select>
        </label>
        <button className="button light" type="button" onClick={() => onExport(round)} disabled={rows.length === 0}>Export this report</button>
      </div>
      <div className="call-report-counts" aria-label="Call report totals">
        <span>{rows.length} selected</span><span>{completed} marked complete</span><span>{returned} returned</span><span>{inProgress} in progress</span>
        {incomplete > 0 && <span>{incomplete} incomplete history</span>}
      </div>
      {rows.length === 0 ? <p className="history-empty">No calls have been recorded in this round. Your check-ins remain in the roster.</p> : (
        <>
          <p className="small-note">Showing {visibleRows.length} of {rows.length} records. CSV export includes all records in the selected round, not just those shown here.</p>
          <div className="call-report-scroll" role="region" aria-label="Call report table; scroll horizontally for all columns" tabIndex={0}>
            <table className="call-report-table">
              <caption>Operator-entered call selections for {network.title}</caption>
              <thead><tr><th scope="col">Round</th><th scope="col">Callsign</th><th scope="col">Outcome</th><th scope="col">Selected at (UTC)</th><th scope="col">Marked at (UTC)</th><th scope="col">Recorded duration</th></tr></thead>
              <tbody>{visibleRows.map(row => (
                <tr key={row.turnId}>
                  <td data-label="Round">{row.round}</td>
                  <td data-label="Callsign">{row.callsign ? <><strong>{row.callsign}</strong><small className="call-record-source">{row.callsignSource}</small></> : <><strong>Unresolved</strong><small>Station ID: {row.stationId}</small></>}</td>
                  <td data-label="Outcome"><span className={`report-status report-status--${row.outcome}`}>{row.outcome === 'completed' ? 'Marked complete' : row.outcome === 'returned' ? 'Returned to queue' : row.outcome === 'in-progress' ? 'In progress' : 'Incomplete history'}</span></td>
                  <td data-label="Selected at (UTC)"><UtcTime value={row.selectedAt} /></td>
                  <td data-label="Marked at (UTC)">{row.endedAt ? <UtcTime value={row.endedAt} /> : '—'}</td>
                  <td data-label="Recorded duration">{row.recordedDurationSeconds === null ? '—' : `${row.recordedDurationSeconds}s between worksheet marks`}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {visibleCount < rows.length && <button type="button" className="text-button" onClick={() => setVisibleCount(count => count + 50)}>Show 50 more call records</button>}
        </>
      )}
      <p className="small-note">New turns retain the callsign captured at selection time. Legacy turns without that value show a current roster entry, or Unresolved with their station ID. Durations are between operator-entered worksheet marks, not verified radio-contact time.</p>
    </div>
  );
}

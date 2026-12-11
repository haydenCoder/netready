import type { Network } from "./net";

function cell(value: string): string {
  const neutralized = /^[ \t]*[=+\-@]/.test(value) ? "'" + value : value;
  return '"' + neutralized.replaceAll('"', '""') + '"';
}

export function activityCsv(net: Network): string {
  const rows = [...net.events].sort((a, b) =>
    a.at < b.at ? -1 : a.at > b.at ? 1 : 0,
  );
  const record = (row: string[]) => row.map(cell).join(",") + "\r\n";
  return (
    "\ufeff" +
    [
      "time_utc",
      "net_id",
      "net_name",
      "activity",
      "station_id",
      "turn_id",
      "detail",
    ].join(",") +
    "\r\n" +
    rows
      .map((event) =>
        record([
          event.at,
          net.id,
          net.title,
          event.kind,
          event.stationId || "",
          event.turnId || "",
          event.detail,
        ]),
      )
      .join("")
  );
}

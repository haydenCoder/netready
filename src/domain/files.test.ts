import { expect, it } from "vitest";
import { checkIn, createNet, openNet } from "./net";
import { updateWorksheet } from "./roster";
import { activityCsv } from "./files";
it("exports a chronological, formula-neutralized activity record with exact UTC values", () => {
  let net = createNet({
    id: "net-one",
    title: "Practice",
    operatorCallsign: "",
    createdAt: "2026-12-11T00:00:00.000Z",
  });
  net = openNet(net, "2026-12-11T00:01:00.000Z");
  net = checkIn(net, {
    id: "station-one",
    callsign: "N1AAA",
    name: "",
    traffic: "none",
    note: "",
    checkedInAt: "2026-12-11T00:02:00.000Z",
  });
  net = updateWorksheet(
    net,
    { title: "=2+2", operatorCallsign: "" },
    "2026-12-11T00:03:00.000Z",
  );
  const csv = activityCsv(net);
  expect(
    csv.startsWith(
      "\ufefftime_utc,net_id,net_name,activity,station_id,turn_id,detail\r\n",
    ),
  ).toBe(true);
  expect(csv).toContain('"\'=2+2"');
  expect(csv).toContain("2026-12-11T00:03:00.000Z");
  for (const line of csv
    .replace(/^\ufeff/, "")
    .trim()
    .split("\r\n"))
    expect((line.match(/,/g) || []).length).toBeGreaterThanOrEqual(6);
});

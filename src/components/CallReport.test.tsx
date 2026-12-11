import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CallReport } from "./CallReport";
import {
  beginCall,
  checkIn,
  completeCall,
  createNet,
  nextRound,
  openNet,
} from "../domain/net";
import { parseStoredNetworks, storageText } from "../domain/storage";

function netWithEmptyCurrentRound() {
  let net = createNet({
    id: "net-history",
    title: "Restored history",
    operatorCallsign: "N0NET",
    createdAt: "2026-12-12T00:00:00.000Z",
  });
  net = openNet(net, "2026-12-12T00:01:00.000Z");
  net = checkIn(net, {
    id: "station-history",
    callsign: "N1ABC",
    name: "",
    traffic: "none",
    note: "",
    checkedInAt: "2026-12-12T00:02:00.000Z",
  });
  net = beginCall(net, "station-history", "2026-12-12T00:03:00.000Z");
  net = completeCall(net, "2026-12-12T00:04:00.000Z");
  return nextRound(net, "2026-12-12T00:05:00.000Z");
}

function expectEmptyCurrentRound(onExport: ReturnType<typeof vi.fn>) {
  const selector = screen.getByLabelText("Call history round");
  expect(selector).toHaveValue("2");
  const currentOption = within(selector).getByRole("option", {
    name: "Round 2",
  }) as HTMLOptionElement;
  const allRoundsOption = within(selector).getByRole("option", {
    name: "All rounds",
  }) as HTMLOptionElement;
  expect(currentOption.selected).toBe(true);
  expect(allRoundsOption.selected).toBe(false);
  expect(
    screen.getByText(
      "No calls have been recorded in this round. Your check-ins remain in the roster.",
    ),
  ).toBeInTheDocument();
  expect(screen.getByText("0 selected")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Export this report" }),
  ).toBeDisabled();
  expect(onExport).not.toHaveBeenCalled();
}

describe("CallReport round selection", () => {
  it("keeps an empty restored current round selected without losing older history", async () => {
    const saved = netWithEmptyCurrentRound();
    const [restored] = parseStoredNetworks(storageText([saved]));
    expect(restored.round).toBe(2);
    expect(restored.turns).toHaveLength(1);

    const onExport = vi.fn();
    const firstRender = render(
      <CallReport network={restored} onExport={onExport} />,
    );
    expectEmptyCurrentRound(onExport);
    firstRender.unmount();

    render(<CallReport network={restored} onExport={onExport} />);
    expectEmptyCurrentRound(onExport);

    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText("Call history round"), "1");
    const table = screen.getByRole("table", {
      name: /Operator-entered call selections/,
    });
    expect(within(table).getByText("N1ABC")).toBeInTheDocument();
    expect(within(table).getByText("Marked complete")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Export this report" }),
    ).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Export this report" }));
    expect(onExport).toHaveBeenCalledExactlyOnceWith(1);
  });
});

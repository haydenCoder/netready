import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { parseBackup, STORE_KEY } from "./domain/storage";

async function stationAdded(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "New net" }));
  await user.type(screen.getByLabelText("Net name"), "Practice roster");
  await user.type(
    screen.getByLabelText("Controller callsign (optional)"),
    "N0NET",
  );
  await user.click(screen.getByRole("button", { name: "Create draft" }));
  await user.click(screen.getByRole("button", { name: "Open worksheet" }));
  await user.click(screen.getByRole("button", { name: "Add check-in" }));
  await user.type(screen.getByLabelText("Callsign or guest ID"), "N1ABC");
  await user.selectOptions(screen.getByLabelText("Traffic"), "routine");
  await user.click(screen.getByRole("button", { name: "Add to roster" }));
}

describe("Netready operator interface", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    Object.assign(URL, {
      createObjectURL: vi.fn().mockReturnValue("blob:netready-fixture"),
      revokeObjectURL: vi.fn(),
    });
  });

  it("creates and opens a worksheet, calls a station and completes a round without radio/audio automation", async () => {
    const user = userEvent.setup();
    render(<App />);
    await stationAdded(user);
    await user.click(screen.getByRole("button", { name: "Call N1ABC" }));
    expect(screen.getByText("Operator-selected caller")).toBeTruthy();
    await user.click(
      screen.getByRole("button", { name: "Mark call complete" }),
    );
    expect(screen.getByText(/Completed · round 1/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Begin next round" }));
    expect(screen.getByText("Round 2", { selector: ".numbers strong" })).toBeTruthy();
    const nets = parseBackup(localStorage.getItem(STORE_KEY) || "");
    expect(nets[0].round).toBe(2);
    expect(nets[0].turns).toHaveLength(1);
    expect(nets[0].currentCall).toBeNull();
  });

  it("copies a plain text cue and can return a caller without losing the first turn", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<App />);
    await stationAdded(user);
    await user.click(screen.getByRole("button", { name: "Call N1ABC" }));
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    await user.click(screen.getByRole("button", { name: "Copy cue text" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining("N1ABC, this is N0NET for Practice roster."),
      ),
    );
    await user.click(screen.getByRole("button", { name: "Return to queue" }));
    expect(screen.getByText("Returned to queue", { selector: ".person-state" })).toBeTruthy();
    const nets = parseBackup(localStorage.getItem(STORE_KEY) || "");
    expect(nets[0].turns[0].outcome).toBe("returned");
    expect(nets[0].turns[0].endedAt).toBeTruthy();
  });

  it("prevents a stale worksheet tab from replacing a newer saved roster", async () => {
    const user = userEvent.setup();
    render(<App />);
    await stationAdded(user);
    const latest = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    latest.nets[0].title = "Latest roster saved in the first tab";
    localStorage.setItem(STORE_KEY, JSON.stringify(latest));

    await user.click(screen.getByRole("button", { name: "Add check-in" }));
    await user.type(screen.getByLabelText("Callsign or guest ID"), "N2BBB");
    await user.click(screen.getByRole("button", { name: "Add to roster" }));

    expect(
      await screen.findByRole("heading", {
        name: "Another tab changed this roster",
      }),
    ).toBeInTheDocument();
    const retained = parseBackup(localStorage.getItem(STORE_KEY) || "");
    expect(retained[0].title).toBe("Latest roster saved in the first tab");
    expect(
      retained[0].participants.map((person) => person.callsign),
    ).not.toContain("N2BBB");
  });

  it("shows recovery for a storage event and downloads the stale tab's valid JSON copy", async () => {
    const user = userEvent.setup();
    render(<App />);
    await stationAdded(user);
    const older = localStorage.getItem(STORE_KEY) || "";
    const newer = JSON.parse(older);
    newer.nets[0].title = "Newer roster from the other tab";
    const newerText = JSON.stringify(newer);
    localStorage.setItem(STORE_KEY, newerText);
    const downloads: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      if (!(blob instanceof Blob)) throw new TypeError("Expected a Blob");
      downloads.push(blob);
      return "blob:netready-conflict";
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    fireEvent(
      window,
      new StorageEvent("storage", {
        key: STORE_KEY,
        oldValue: older,
        newValue: newerText,
        storageArea: localStorage,
      }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "Another tab changed this roster",
      }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Export this tab’s JSON copy" }),
    );
    expect(downloads).toHaveLength(1);
    const copy = parseBackup(await downloads[0].text());
    expect(copy[0].participants[0].callsign).toBe("N1ABC");
    expect(localStorage.getItem(STORE_KEY)).toBe(newerText);
  });

  it("does not overwrite unreadable local storage before a deliberate recovery acknowledgement", async () => {
    localStorage.setItem(STORE_KEY, "not valid json");
    const user = userEvent.setup();
    render(<App />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not read");
    expect(localStorage.getItem(STORE_KEY)).toBe("not valid json");
    await user.click(screen.getByRole("button", { name: "New net" }));
    expect(localStorage.getItem(STORE_KEY)).toBe("not valid json");
    await user.click(screen.getByRole("button", { name: "Allow replacement" }));
    expect(screen.getByRole("button", { name: "New net" })).toBeEnabled();
    expect(localStorage.getItem(STORE_KEY)).toBe("not valid json");
  });

  it("keeps open and finished call reports separate by round and exports real CSV payloads", async () => {
    const user = userEvent.setup();
    render(<App />);
    await stationAdded(user);
    await user.click(screen.getByRole("button", { name: "Call N1ABC" }));
    await user.click(screen.getByRole("button", { name: "Return to queue" }));
    await user.click(screen.getByRole("button", { name: "Add check-in" }));
    await user.type(screen.getByLabelText("Callsign or guest ID"), "N2BBB");
    await user.click(screen.getByRole("button", { name: "Add to roster" }));
    await user.click(screen.getByRole("button", { name: "Call N2BBB" }));
    await user.click(screen.getByRole("button", { name: "Mark call complete" }));
    await user.click(screen.getByRole("button", { name: "Begin next round" }));
    await user.click(screen.getByRole("button", { name: "Start the next round" }));
    await user.click(screen.getByRole("button", { name: "Call N1ABC" }));

    const table = screen.getByRole("table", { name: /Operator-entered call selections/ });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(within(table).getByText("Returned to queue")).toBeInTheDocument();
    expect(within(table).getByText("Marked complete")).toBeInTheDocument();
    expect(within(table).queryByText("In progress")).toBeNull();
    const saved = parseBackup(localStorage.getItem(STORE_KEY) || "");
    expect(saved[0].turns[2].callsign).toBe("N1ABC");

    const downloads: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      if (!(blob instanceof Blob)) throw new TypeError("Expected a CSV Blob");
      downloads.push(blob);
      return "blob:call-report-test";
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await user.click(screen.getByRole("button", { name: "Export this report" }));
    expect(downloads).toHaveLength(1);
    const firstRound = await downloads[0].text();
    expect(firstRound).toContain("N1ABC");
    expect(firstRound).toContain("N2BBB");
    expect(firstRound).not.toContain(saved[0].turns[2].id);
    expect(downloads[0].type).toBe("text/csv;charset=utf-8");

    await user.selectOptions(screen.getByLabelText("Call history round"), "2");
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getByText("In progress")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Export this report" }));
    expect(downloads).toHaveLength(2);
    const secondRound = await downloads[1].text();
    expect(secondRound).toContain("N1ABC");
    expect(secondRound).toContain("in-progress");
    expect(secondRound).not.toContain("N2BBB");
    const csvBytes = new Uint8Array(await downloads[1].arrayBuffer());
    expect(Array.from(csvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(csvBytes)).toContain('"recorded_duration_seconds"');
  });

  it("opens the check-in form with n and saves a new net with Ctrl+Enter", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.keyboard("n");
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "New net" }));
    await user.type(screen.getByLabelText("Net name"), "Keyboard net");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(
      screen.getByRole("button", { name: "Open worksheet" }),
    ).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Open worksheet" }));
    await user.keyboard("n");
    expect(
      screen.getByRole("dialog", { name: "Add check-in" }),
    ).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

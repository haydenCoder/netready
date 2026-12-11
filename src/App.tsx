import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  beginCall,
  checkIn,
  closeNet,
  completeCall,
  createNet,
  nextRound,
  openNet,
  returnToQueue,
  waitingStations,
  type Network,
  type Traffic,
} from "./domain/net";
import {
  cueFor,
  editParticipant,
  moveStation,
  removeStation,
  updateWorksheet,
} from "./domain/roster";
import { activityCsv } from "./domain/files";
import { callReportCsv } from "./domain/report";
import { CallReport } from "./components/CallReport";
import {
  MAX_BACKUP_BYTES,
  mergeNetworks,
  parseBackup,
  parseStoredNetworks,
  serializeBackup,
  storageText,
  STORE_KEY,
} from "./domain/storage";
import "./styles.css";

type Mode =
  | "new"
  | "checkin"
  | "edit"
  | "plan"
  | "files"
  | "help"
  | "delete"
  | "delete-station"
  | "round"
  | "recover"
  | null;
type Notice = { text: string; isError: boolean };
interface NewForm {
  title: string;
  operatorCallsign: string;
}
interface StationForm {
  callsign: string;
  name: string;
  traffic: Traffic;
  note: string;
  checkedInAt: string;
}
interface FilePreview {
  name: string;
  networks: Network[];
}

const STORE_LABEL = "netready-browser";
const now = () => new Date().toISOString();
const emptyNew: NewForm = { title: "", operatorCallsign: "" };
const prettyTime = (time: string) =>
  time.replace("T", " ").replace("Z", " UTC");
function utcEntry(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d{3})?$/.test(value))
    throw new TypeError("Enter the check-in date and time in UTC.");
  const date = new Date(value + "Z");
  if (!Number.isFinite(date.getTime()))
    throw new RangeError("Enter a real UTC date and time.");
  return date.toISOString();
}
function checkInForm(): StationForm {
  return {
    callsign: "",
    name: "",
    traffic: "none",
    note: "",
    checkedInAt: now().slice(0, 23),
  };
}
function message(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "The requested local action could not be completed.";
}
function filename(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "netready"
  );
}
function download(label: string, text: string, type: string) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = label;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const labelId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = document.activeElement as HTMLElement | null;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    const target = dialog.querySelector<HTMLElement>(
      'input:not([type="hidden"]):not([type="file"]), button, select, textarea',
    );
    target?.focus();
    return () => {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <dialog
      className="dialog"
      ref={ref}
      aria-labelledby={labelId}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const focusable = Array.from(
          ref.current?.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]',
          ) || [],
        );
        const first = focusable[0];
        const last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
    >
      <div className="dialog-head">
        <div>
          <p className="eyebrow">NETREADY / LOCAL</p>
          <h2 id={labelId}>{title}</h2>
        </div>
        <button
          className="icon-button"
          aria-label="Close dialog"
          type="button"
          onClick={close}
        >
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}

export default function App() {
  const [startup] = useState(() => {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(STORE_KEY);
      return {
        networks: parseStoredNetworks(raw),
        unreadable: false,
        raw,
        error: "",
      };
    } catch (error) {
      return {
        networks: [] as Network[],
        unreadable: true,
        raw,
        error: `Could not read the existing Netready data. Nothing was overwritten. ${message(error)}`,
      };
    }
  });
  const [networks, setNetworks] = useState<Network[]>(startup.networks);
  const [selectedId, setSelectedId] = useState<string | null>(
    startup.networks[0]?.id || null,
  );
  const [mode, setMode] = useState<Mode>(null);
  const [newForm, setNewForm] = useState<NewForm>(emptyNew);
  const [station, setStation] = useState<StationForm>(checkInForm);
  const [planForm, setPlanForm] = useState<NewForm>(emptyNew);
  const [editId, setEditId] = useState<string | null>(null);
  const [cueId, setCueId] = useState<string | null>(null);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(
    startup.unreadable ? { text: startup.error, isError: true } : null,
  );
  const [recoveryAcknowledged, setRecoveryAcknowledged] = useState(false);
  const [filePreview, setFilePreview] = useState<FilePreview | null>(null);
  const [fileError, setFileError] = useState("");
  const [storageConflict, setStorageConflict] = useState(false);
  const fileSequence = useRef(0);
  const lastStoredText = useRef(startup.raw);
  const formRef = useRef<HTMLFormElement>(null);
  const network = networks.find((item) => item.id === selectedId) || null;
  const queue = useMemo(
    () => (network ? waitingStations(network) : []),
    [network],
  );
  const orderedStations = useMemo(
    () =>
      network
        ? [...network.participants].sort((a, b) => a.sequence - b.sequence)
        : [],
    [network],
  );
  const editing =
    network?.participants.find((person) => person.id === editId) || null;
  const currentCaller = network?.currentCall
    ? network.participants.find(
        (person) => person.id === network.currentCall?.stationId,
      ) || null
    : null;
  const previewCaller =
    network?.participants.find(
      (person) => person.id === cueId && person.state === "waiting",
    ) ||
    queue[0] ||
    null;
  const caller = currentCaller || previewCaller;
  const finished =
    network?.participants.filter((person) => person.state === "done").length ||
    0;
  const titles: Record<Exclude<Mode, null>, string> = {
    new: "New net",
    checkin: "Add check-in",
    edit: "Edit station",
    plan: "Worksheet details",
    files: "Files & backup",
    help: "About Netready",
    delete: "Delete this net",
    "delete-station": "Remove a roster entry",
    round: "Begin another round",
    recover: "Preserve unreadable data",
  };

  function closeModal() {
    setMode(null);
    setFormError("");
    setFileError("");
    setFilePreview(null);
    fileSequence.current += 1;
  }
  function canUse(mode: Mode): boolean {
    if (startup.unreadable && !recoveryAcknowledged) {
      setMode("recover");
      return false;
    }
    setFormError("");
    setMode(mode);
    return true;
  }
  function persist(
    next: Network[],
    select: string | null = selectedId,
  ): boolean {
    try {
      if (localStorage.getItem(STORE_KEY) !== lastStoredText.current) {
        fileSequence.current += 1;
        setStorageConflict(true);
        return false;
      }
      const serialized = storageText(next);
      localStorage.setItem(STORE_KEY, serialized);
      lastStoredText.current = serialized;
      setNetworks(next);
      if (select && next.some((net) => net.id === select))
        setSelectedId(select);
      if (startup.unreadable)
        setNotice({
          text: "The new Netready worksheet was saved. Your previous unreadable text has not been shown in this app.",
          isError: false,
        });
      return true;
    } catch (error) {
      setNotice({
        text: `Could not save this change. Existing records were left alone. ${message(error)}`,
        isError: true,
      });
      return false;
    }
  }
  function withError(action: () => void) {
    try {
      action();
    } catch (error) {
      setFormError(message(error));
    }
  }
  function selectNetwork(id: string) {
    setSelectedId(id);
    setCueId(null);
    setFormError("");
    setNotice(null);
  }
  function create() {
    const created = createNet({
      title: newForm.title,
      operatorCallsign: newForm.operatorCallsign,
      createdAt: now(),
    });
    if (persist([...networks, created], created.id)) {
      setCueId(null);
      setMode(null);
      setNewForm(emptyNew);
    }
  }
  function modify(updated: Network): boolean {
    return persist(
      networks.map((item) => (item.id === updated.id ? updated : item)),
      updated.id,
    );
  }
  function begin(personId: string) {
    if (!network) return;
    withError(() => {
      if (modify(beginCall(network, personId, now()))) setCueId(personId);
    });
  }
  function saveStation() {
    if (!network) return;
    const next = checkIn(network, {
      ...station,
      checkedInAt: utcEntry(station.checkedInAt),
    });
    if (modify(next)) {
      setMode(null);
      setStation(checkInForm());
    }
  }
  function saveEdit() {
    if (!network || !editing) return;
    if (modify(editParticipant(network, editing.id, { ...station }, now())))
      setMode(null);
  }
  function savePlan() {
    if (!network) return;
    if (modify(updateWorksheet(network, planForm, now()))) setMode(null);
  }
  async function copyCue() {
    if (!network || !caller) return;
    const text = cueFor(network, caller.id);
    try {
      if (!navigator.clipboard)
        throw new Error(
          "Clipboard writing is not available here. Select the cue text and copy it yourself.",
        );
      await navigator.clipboard.writeText(text);
      setNotice({
        text: "Cue text copied. Nothing was spoken or transmitted.",
        isError: false,
      });
    } catch (error) {
      setNotice({ text: message(error), isError: true });
    }
  }
  function exportCallReport(round: number | null) {
    try {
      if (!network) throw new TypeError("Select a net before exporting its call report.");
      const scope = round === null ? "all-rounds" : `round-${round}`;
      download(
        `${filename(network.title)}-${scope}-calls.csv`,
        callReportCsv(network, round ?? undefined),
        "text/csv;charset=utf-8",
      );
      setNotice({ text: `Call report download started for ${round === null ? "all rounds" : `round ${round}`}. It contains operator-entered worksheet records, not verified radio contacts.`, isError: false });
    } catch (error) {
      setNotice({ text: `Could not export the call report. ${message(error)}`, isError: true });
    }
  }

  async function chooseBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const sequence = ++fileSequence.current;
    setFilePreview(null);
    setFileError("");
    try {
      if (file.size > MAX_BACKUP_BYTES)
        throw new RangeError(
          "This file is larger than 2,048,000 bytes. Choose a smaller backup.",
        );
      const bytes = await file.arrayBuffer();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      const parsed = parseBackup(text);
      if (
        parsed.some((candidate) =>
          networks.some(
            (existing) =>
              existing.id === candidate.id &&
              JSON.stringify(existing) !== JSON.stringify(candidate),
          ),
        )
      ) {
        throw new TypeError(
          "A network with the same identifier already exists with different content. Nothing was replaced.",
        );
      }
      if (sequence === fileSequence.current)
        setFilePreview({ name: file.name, networks: parsed });
    } catch (error) {
      if (sequence === fileSequence.current) setFileError(message(error));
    } finally {
      if (sequence === fileSequence.current) event.target.value = "";
    }
  }
  function importBackup() {
    if (!filePreview) return;
    withError(() => {
      const result = mergeNetworks(networks, filePreview.networks);
      const firstNew = filePreview.networks.find(
        (candidate) =>
          !networks.some((existing) => existing.id === candidate.id),
      );
      if (persist(result.networks, firstNew?.id || selectedId)) {
        setNotice({
          text: `Backup checked: ${result.added} added, ${result.skipped} exact duplicates skipped. Existing records were not overwritten.`,
          isError: false,
        });
        closeModal();
      }
    });
  }
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.storageArea !== localStorage) return;
      if (
        event.key === STORE_KEY &&
        event.newValue !== lastStoredText.current
      ) {
        fileSequence.current += 1;
        setStorageConflict(true);
      }
      if (event.key === null && lastStoredText.current !== null) {
        fileSequence.current += 1;
        setStorageConflict(true);
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && mode) {
        event.preventDefault();
        closeModal();
        return;
      }
      if (
        mode ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey
      )
        return;
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable="true"]'))
        return;
      if (event.key.toLowerCase() === "n") {
        event.preventDefault();
        if (network?.status === "open") {
          setStation(checkInForm());
          canUse("checkin");
        }
      }
    };
    document.addEventListener("keydown", keydown);
    return () => document.removeEventListener("keydown", keydown);
  }, [mode, network, recoveryAcknowledged, startup.unreadable]);
  useEffect(
    () => () => {
      fileSequence.current += 1;
    },
    [],
  );

  function shortcut(event: import("react").KeyboardEvent<HTMLFormElement>) {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  }
  function submit(event: FormEvent, action: () => void) {
    event.preventDefault();
    setFormError("");
    withError(action);
  }
  const stationFields = station && (
    <div className="form-grid">
      <label>
        Callsign or guest ID
        <input
          autoComplete="off"
          aria-label="Callsign or guest ID"
          maxLength={18}
          value={station.callsign}
          onChange={(event) =>
            setStation({ ...station, callsign: event.target.value })
          }
          placeholder="e.g. N1ABC"
        />
      </label>
      <label>
        Name / short identifier
        <input
          aria-label="Name / short identifier"
          maxLength={50}
          value={station.name}
          onChange={(event) =>
            setStation({ ...station, name: event.target.value })
          }
        />
      </label>
      <label>
        Traffic
        <select
          aria-label="Traffic"
          value={station.traffic}
          onChange={(event) =>
            setStation({ ...station, traffic: event.target.value as Traffic })
          }
        >
          <option value="none">None recorded</option>
          <option value="routine">Routine</option>
          <option value="priority">Priority, marked by operator</option>
        </select>
      </label>
      {mode === "checkin" && (
        <label>
          Check-in time (UTC)
          <input
            aria-label="Check-in time (UTC)"
            type="datetime-local"
            step={0.001}
            value={station.checkedInAt}
            onChange={(event) =>
              setStation({ ...station, checkedInAt: event.target.value })
            }
          />
        </label>
      )}
      <label className="wide">
        Short note
        <input
          aria-label="Short note"
          maxLength={140}
          value={station.note}
          onChange={(event) =>
            setStation({ ...station, note: event.target.value })
          }
          placeholder="What the operator actually recorded"
        />
      </label>
    </div>
  );

  if (storageConflict) {
    return (
      <div className="app">
        <header className="masthead">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
            <div>
              <h1>Netready</h1>
              <p>Net-control worksheet</p>
            </div>
          </div>
          <div className="header-actions">
            <span className="local-label">LOCAL · NO RADIO LINK</span>
          </div>
        </header>
        <main className="recovery-workspace">
          <section
            className="roster-panel"
            aria-label="Local storage conflict"
            role="alert"
          >
            <div className="empty-state">
              <p className="eyebrow">LOCAL STORAGE CONFLICT</p>
              <h2>Another tab changed this roster</h2>
              <p>
                Netready stopped this tab from overwriting the newer saved
                roster. Export this tab’s current worksheets as a JSON copy or
                reload the newer saved data before editing again. Unsubmitted
                form input is not included in the JSON copy; independently
                edited tabs are not merged automatically.
              </p>
              <div className="conflict-actions">
                <button
                  className="button light"
                  onClick={() =>
                    withError(() =>
                      download(
                        `${filename("netready-conflict-copy")}-${now().replace(/[:.]/g, "-")}.json`,
                        serializeBackup(networks),
                        "application/json;charset=utf-8",
                      ),
                    )
                  }
                >
                  Export this tab’s JSON copy
                </button>
                <button
                  className="button primary"
                  onClick={() => window.location.reload()}
                >
                  Reload saved roster
                </button>
              </div>
            </div>
          </section>
        </main>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="masthead">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <div>
            <h1>Netready</h1>
            <p>Net-control worksheet</p>
          </div>
        </div>
        <div className="header-actions">
          <span className="local-label">LOCAL · NO RADIO LINK</span>
          <button className="text-button" onClick={() => canUse("help")}>
            About & keys
          </button>
          <button className="text-button" onClick={() => canUse("files")}>
            Files & backup
          </button>
          <button className="button primary" onClick={() => canUse("new")}>
            New net
          </button>
        </div>
      </header>
      <div className="intro">
        <div>
          <p className="eyebrow">THE NEXT CALL, KEPT HANDY</p>
          <h2>A quiet place to run the roster.</h2>
        </div>
        <p>
          Check stations in, choose who to call and keep operator notes. No
          microphones, receivers or emergency dispatch.
        </p>
      </div>
      {notice && (
        <section
          className={`notice ${notice.isError ? "warning" : ""}`}
          role={notice.isError ? "alert" : "status"}
        >
          <p>{notice.text}</p>
          <button
            className="icon-button"
            aria-label="Dismiss message"
            onClick={() => setNotice(null)}
          >
            ×
          </button>
        </section>
      )}
      {startup.unreadable && !recoveryAcknowledged && (
        <section className="recovery-note">
          <strong>This local value needs your attention.</strong>
          <p>
            Netready did not erase or replace it. New records require an
            explicit recovery acknowledgement.
          </p>
          <button className="text-button" onClick={() => setMode("recover")}>
            Review recovery
          </button>
        </section>
      )}
      <main className="workspace">
        <aside className="nets-panel" aria-label="Saved worksheets">
          <div className="panel-heading">
            <h2>Saved nets</h2>
            <span>{networks.length}/24</span>
          </div>
          {networks.length === 0 ? (
            <div className="empty-list">
              <span className="empty-rule" aria-hidden="true">
                —
              </span>
              <p>No worksheets yet.</p>
              <button className="text-button" onClick={() => canUse("new")}>
                Start a new net
              </button>
            </div>
          ) : (
            <div className="net-list">
              {[...networks]
                .sort((a, b) => (b.createdAt < a.createdAt ? -1 : 1))
                .map((item) => (
                  <button
                    key={item.id}
                    className={`net-choice ${item.id === selectedId ? "chosen" : ""}`}
                    aria-pressed={item.id === selectedId}
                    onClick={() => selectNetwork(item.id)}
                  >
                    <span className="net-choice-title">{item.title}</span>
                    <span className="net-choice-meta">
                      <span
                        className={`status-dot ${item.status}`}
                        aria-hidden="true"
                      />
                      {item.status === "draft"
                        ? "Draft"
                        : item.status === "open"
                          ? "Local open"
                          : "Closed"}{" "}
                      · {item.participants.length} check-ins
                    </span>
                  </button>
                ))}
            </div>
          )}
          <div className="nets-foot">
            <p>Your roster stays in this browser.</p>
            <p>Back it up before moving or deleting data.</p>
          </div>
        </aside>
        <section className="roster-panel" aria-label="Net roster">
          {!network ? (
            <div className="empty-sheet">
              <p className="eyebrow">A DIFFERENT KIND OF LOG</p>
              <h2>Start with the net, not a score.</h2>
              <p>
                This worksheet follows a directed net’s speaking order. It isn’t
                a QSO database, a license checker or a receiver.
              </p>
              <button
                className="button primary large"
                onClick={() => canUse("new")}
              >
                Create a worksheet
              </button>
            </div>
          ) : (
            <>
              <div className="sheet-heading">
                <div>
                  <p className="eyebrow">
                    {network.status === "draft"
                      ? "SETUP"
                      : network.status === "open"
                        ? "WORKSHEET / OPEN"
                        : "WORKSHEET / CLOSED"}
                  </p>
                  <h2>{network.title}</h2>
                  <p>
                    {network.operatorCallsign
                      ? `Controller: ${network.operatorCallsign}`
                      : "No controller callsign entered"}{" "}
                    · operator-entered data
                  </p>
                </div>
                <button
                  className="text-button"
                  onClick={() => {
                    setPlanForm({
                      title: network.title,
                      operatorCallsign: network.operatorCallsign,
                    });
                    canUse("plan");
                  }}
                >
                  Edit details
                </button>
              </div>
              <div className="numbers">
                <div>
                  <strong>Round {network.round}</strong>
                  <span>local speaking round</span>
                </div>
                <div>
                  <strong>{network.participants.length}</strong>
                  <span>unique check-ins</span>
                </div>
                <div>
                  <strong>{queue.length}</strong>
                  <span>ready to call</span>
                </div>
                <div>
                  <strong>{finished}</strong>
                  <span>completed this round</span>
                </div>
              </div>
              {network.status === "draft" && (
                <div className="setup-card">
                  <h3>Roster setup is saved.</h3>
                  <p>
                    Open the worksheet when you’re ready to add stations. This
                    only changes the local status; it doesn’t start a radio net.
                  </p>
                  <button
                    className="button primary"
                    onClick={() =>
                      withError(() => modify(openNet(network, now())))
                    }
                  >
                    Open worksheet
                  </button>
                </div>
              )}
              {network.status === "closed" && (
                <div className="setup-card">
                  <h3>This is a closed record.</h3>
                  <p>
                    Roster changes are disabled, but you can correct worksheet
                    details, inspect activity and keep an offline backup.
                    There’s no automatic reopening or invented new session time.
                  </p>
                </div>
              )}
              <div className="roster-actions">
                <div>
                  <h3>Roster</h3>
                  <p>
                    {network.currentCall
                      ? "A caller is selected. Complete the call or return to the queue before choosing another."
                      : "Priority changes the suggested order. You still choose the caller."}
                  </p>
                </div>
                <button
                  className="button primary"
                  disabled={network.status !== "open"}
                  onClick={() => {
                    setStation(checkInForm());
                    canUse("checkin");
                  }}
                >
                  Add check-in
                </button>
              </div>
              {orderedStations.length === 0 ? (
                <div className="empty-roster">
                  <p>No stations in this roster.</p>
                  <span>
                    Add callsigns or guest identifiers as you record them.
                    Netready does not listen for stations.
                  </span>
                </div>
              ) : (
                <ol className="station-list">
                  {orderedStations.map((person, index) => {
                    const active = person.id === network.currentCall?.stationId;
                    return (
                      <li
                        className={`station-row ${active ? "current" : ""} ${person.state === "done" ? "finished" : ""}`}
                        key={person.id}
                      >
                        <span className="sequence">
                          {String(person.sequence).padStart(2, "0")}
                        </span>
                        <button
                          className="station-name"
                          onClick={() => setCueId(person.id)}
                        >
                          <strong>{person.callsign}</strong>
                          <span>{person.name || "No display name"}</span>
                        </button>
                        <div
                          className={`person-state ${person.state === "done" ? "done" : ""}`}
                        >
                          {active
                            ? "Selected to call"
                            : person.state === "done"
                              ? `Completed · round ${network.round}`
                              : person.lastOutcome === "returned"
                                ? "Returned to queue"
                                : "Waiting"}
                          {person.traffic === "priority" && (
                            <span className="priority">Priority traffic</span>
                          )}
                          <span>
                            Checked in {prettyTime(person.checkedInAt)}
                          </span>
                          {person.note && (
                            <span className="person-note">{person.note}</span>
                          )}
                        </div>
                        <div className="row-actions">
                          <button
                            className="button compact"
                            title={
                              network.currentCall
                                ? "Finish or return the current caller first."
                                : person.state === "done"
                                  ? "This station has completed the current round."
                                  : network.status !== "open"
                                    ? "Open the worksheet to choose a caller."
                                    : "Choose this caller in the local worksheet."
                            }
                            disabled={
                              network.status !== "open" ||
                              person.state === "done" ||
                              Boolean(network.currentCall)
                            }
                            onClick={() => begin(person.id)}
                          >
                            {active ? "Selected" : `Call ${person.callsign}`}
                          </button>
                          <select
                            aria-label={`${person.callsign} traffic`}
                            value={person.traffic}
                            disabled={network.status !== "open"}
                            onChange={(event) =>
                              withError(() =>
                                modify(
                                  editParticipant(
                                    network as Network,
                                    person.id,
                                    { traffic: event.target.value as Traffic },
                                    now(),
                                  ),
                                ),
                              )
                            }
                          >
                            <option value="none">No traffic</option>
                            <option value="routine">Routine</option>
                            <option value="priority">Priority</option>
                          </select>
                          <button
                            className="text-button"
                            disabled={network.status !== "open"}
                            onClick={() => {
                              setEditId(person.id);
                              setStation({
                                callsign: person.callsign,
                                name: person.name,
                                traffic: person.traffic,
                                note: person.note,
                                checkedInAt: person.checkedInAt,
                              });
                              canUse("edit");
                            }}
                          >
                            Edit
                          </button>
                          <button
                            className="icon-button"
                            aria-label={`Move ${person.callsign} up`}
                            title={`Move ${person.callsign} up in the local order`}
                            disabled={index === 0 || network.status !== "open"}
                            onClick={() =>
                              withError(() =>
                                modify(
                                  moveStation(
                                    network as Network,
                                    person.id,
                                    "up",
                                    now(),
                                  ),
                                ),
                              )
                            }
                          >
                            ↑
                          </button>
                          <button
                            className="icon-button"
                            aria-label={`Move ${person.callsign} down`}
                            title={`Move ${person.callsign} down in the local order`}
                            disabled={
                              index === orderedStations.length - 1 ||
                              network.status !== "open"
                            }
                            onClick={() =>
                              withError(() =>
                                modify(
                                  moveStation(
                                    network as Network,
                                    person.id,
                                    "down",
                                    now(),
                                  ),
                                ),
                              )
                            }
                          >
                            ↓
                          </button>
                          <button
                            className="icon-button"
                            aria-label={`Remove ${person.callsign}`}
                            title={`Remove ${person.callsign} from the roster; existing activity remains`}
                            disabled={network.status !== "open" || active}
                            onClick={() => {
                              setEditId(person.id);
                              canUse("delete-station");
                            }}
                          >
                            ×
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
              <div className="sheet-foot">
                <button
                  className="text-button"
                  disabled={network.status !== "open"}
                  onClick={() => canUse("files")}
                >
                  Backup this net
                </button>
                {network.status === "open" && (
                  <>
                    <button
                      className="button subtle"
                      disabled={Boolean(network.currentCall)}
                      onClick={() =>
                        queue.length &&
                        [...network.participants].some(
                          (person) => person.state === "done",
                        )
                          ? canUse("round")
                          : withError(() => modify(nextRound(network, now())))
                      }
                    >
                      Begin next round
                    </button>
                    <button
                      className="button subtle"
                      disabled={Boolean(network.currentCall)}
                      onClick={() =>
                        withError(() => modify(closeNet(network, now())))
                      }
                    >
                      Close worksheet
                    </button>
                  </>
                )}
                <button
                  className="text-button danger"
                  onClick={() => canUse("delete")}
                >
                  Delete net
                </button>
              </div>
            </>
          )}
        </section>
        <aside className="caller-panel" aria-label="Current caller and cue">
          <div className="caller-top">
            <p className="eyebrow">CALL CARD</p>
            <span className="penline">operator’s cue, not an audio player</span>
          </div>
          {caller && network ? (
            <>
              <p className="caller-state">
                {currentCaller
                  ? "Operator-selected caller"
                  : "Next suggested · preview only"}
              </p>
              <h2>{caller.callsign}</h2>
              <p className="caller-note">
                {currentCaller
                  ? "This station is selected in your local worksheet."
                  : stackLabel(caller, network)}
              </p>
              <label className="cue-label">
                Cue text
                <textarea
                  id="cue-text"
                  aria-label="Cue card text, read-only"
                  readOnly
                  rows={5}
                  value={cueFor(network, caller.id)}
                />
              </label>
              <p className="small-note">
                Read-only cue text to review and copy yourself. Copying does not
                speak, transmit or verify a callsign.
              </p>
              <button className="button light" onClick={copyCue}>
                Copy cue text
              </button>
              {currentCaller && (
                <div className="caller-actions">
                  <button
                    className="button light"
                    onClick={() =>
                      withError(() => modify(completeCall(network, now())))
                    }
                  >
                    Mark call complete
                  </button>
                  <button
                    className="text-button light"
                    onClick={() =>
                      withError(() => modify(returnToQueue(network, now())))
                    }
                  >
                    Return to queue
                  </button>
                </div>
              )}
              {!currentCaller && network.status === "open" && (
                <button
                  className="button light"
                  aria-label={`Call ${caller.callsign} from call card`}
                  disabled={Boolean(network.currentCall)}
                  onClick={() => begin(caller.id)}
                >
                  Call {caller.callsign}
                </button>
              )}
            </>
          ) : (
            <div className="no-caller">
              <h2>No caller selected.</h2>
              <p>
                Your next suggested station will appear here. The final choice
                remains the operator’s.
              </p>
            </div>
          )}
          <div className="roster-legend">
            <span className="legend-line" aria-hidden="true" />
            <p>
              Routine and priority traffic are operator-entered labels, not
              emergency detection or a dispatch decision.
            </p>
          </div>
        </aside>
        <section className="history-panel">
          <details open>
            <summary>
              Operator activity
              <span>
                {network
                  ? `${network.events.length} entries`
                  : "No net selected"}
              </span>
            </summary>
            {network ? (
              <ol className="history-list">
                {[...network.events]
                  .reverse()
                  .slice(0, 30)
                  .map((event) => (
                    <li key={event.id}>
                      <time>{prettyTime(event.at)}</time>
                      <span>{event.detail}</span>
                    </li>
                  ))}
              </ol>
            ) : (
              <p className="history-empty">
                Created nets and operator actions will appear here. They are not
                proof of on-air reception.
              </p>
            )}
            {network && network.events.length > 30 && (
              <p className="small-note">
                Showing the 30 most recently appended entries. The backup
                includes the full history.
              </p>
            )}
          </details>
          <details open className="call-report-details">
            <summary>
              Call history &amp; rounds
              <span>{network ? `${network.turns.length} ${network.turns.length === 1 ? "call" : "calls"}` : "No net selected"}</span>
            </summary>
            {network ? <CallReport key={network.id} network={network} onExport={exportCallReport} /> : (
              <p className="history-empty">Select a net to inspect operator-entered call records by round. No radio history is inferred.</p>
            )}
          </details>
        </section>
      </main>
      <footer>
        <span>Netready · local data · exact UTC timestamps</span>
        <span>
          Use one editing tab. No radio privileges or identity verification.
        </span>
        <a
          href="https://github.com/haydenCoder/netready"
          target="_blank"
          rel="noreferrer noopener"
        >
          Source on GitHub ↗
        </a>
      </footer>

      {mode && (
        <Modal title={titles[mode]} close={closeModal}>
          {formError && (
            <p className="form-error" role="alert">
              {formError}
            </p>
          )}
          {mode === "new" && (
            <form
              noValidate
              ref={formRef}
              onKeyDown={shortcut}
              onSubmit={(event) => submit(event, create)}
              className="stack"
            >
              <label>
                Net name
                <input
                  aria-label="Net name"
                  maxLength={50}
                  value={newForm.title}
                  onChange={(event) =>
                    setNewForm({ ...newForm, title: event.target.value })
                  }
                  placeholder="e.g. Tuesday check-in practice"
                />
              </label>
              <label>
                Controller callsign (optional)
                <input
                  aria-label="Controller callsign (optional)"
                  maxLength={18}
                  autoComplete="off"
                  value={newForm.operatorCallsign}
                  onChange={(event) =>
                    setNewForm({
                      ...newForm,
                      operatorCallsign: event.target.value,
                    })
                  }
                />
                <small>
                  Not a license check. Only enter a real callsign you’re
                  authorized to use.
                </small>
              </label>
              <p className="form-help">
                The draft is created now. Opening it later is a separate local
                action; no radio activity starts on either click.
              </p>
              <div className="dialog-actions">
                <button className="button primary" type="submit">
                  Create draft
                </button>
                <button
                  className="button subtle"
                  type="button"
                  onClick={closeModal}
                >
                  Cancel
                </button>
                <span>Ctrl / ⌘ + Enter saves</span>
              </div>
            </form>
          )}
          {(mode === "checkin" || mode === "edit") && (
            <form
              noValidate
              ref={formRef}
              onKeyDown={shortcut}
              onSubmit={(event) =>
                submit(event, mode === "edit" ? saveEdit : saveStation)
              }
              className="stack"
            >
              {stationFields}
              <p className="form-help">
                Times are UTC, not a guessed device timezone. IDs, sequence and
                original check-in times stay attached when you edit a station.
                Keep names and notes minimal; your own file exports may include
                them.
              </p>
              <div className="dialog-actions">
                <button className="button primary" type="submit">
                  {mode === "edit" ? "Save station changes" : "Add to roster"}
                </button>
                <button
                  className="button subtle"
                  type="button"
                  onClick={closeModal}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
          {mode === "plan" && network && (
            <form
              noValidate
              ref={formRef}
              onKeyDown={shortcut}
              onSubmit={(event) => submit(event, savePlan)}
              className="stack"
            >
              <label>
                Net name
                <input
                  aria-label="Net name"
                  maxLength={50}
                  value={planForm.title}
                  onChange={(event) =>
                    setPlanForm({ ...planForm, title: event.target.value })
                  }
                />
              </label>
              <label>
                Controller callsign (optional)
                <input
                  aria-label="Controller callsign (optional)"
                  maxLength={18}
                  value={planForm.operatorCallsign}
                  onChange={(event) =>
                    setPlanForm({
                      ...planForm,
                      operatorCallsign: event.target.value,
                    })
                  }
                />
              </label>
              <p className="form-help">
                This correction does not change the worksheet’s ID,
                created/opened/closed timestamps or its operator history.
              </p>
              <div className="dialog-actions">
                <button className="button primary">
                  Save worksheet details
                </button>
                <button
                  type="button"
                  className="button subtle"
                  onClick={closeModal}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
          {mode === "files" && (
            <div className="stack">
              <p>
                Export immutable v1 JSON backups with original
                network/station/turn IDs and UTC milliseconds. Restores only add
                new networks or skip exact duplicates; conflicts are rejected.
              </p>
              <div className="export-row">
                <button
                  className="button primary"
                  onClick={() =>
                    withError(() =>
                      download(
                        `${filename(STORE_LABEL)}-${now().replace(/[:.]/g, "-")}.json`,
                        serializeBackup(networks),
                        "application/json;charset=utf-8",
                      ),
                    )
                  }
                >
                  Export all JSON
                </button>
                <button
                  className="button subtle"
                  disabled={!network}
                  onClick={() =>
                    withError(() => {
                      if (network)
                        download(
                          `${filename(network.title)}-${now().replace(/[:.]/g, "-")}.json`,
                          serializeBackup([network]),
                          "application/json;charset=utf-8",
                        );
                    })
                  }
                >
                  Export current JSON
                </button>
                <button
                  className="button subtle"
                  disabled={!network}
                  onClick={() =>
                    withError(() => {
                      if (network)
                        download(
                          `${filename(network.title)}-activity.csv`,
                          activityCsv(network),
                          "text/csv;charset=utf-8",
                        );
                    })
                  }
                >
                  Export activity CSV
                </button>
              </div>
              <div className="file-divider">
                <h3>Restore a Netready backup</h3>
                <input
                  aria-label="Netready JSON backup"
                  type="file"
                  accept=".json,application/json"
                  onChange={chooseBackup}
                />
                {fileError && (
                  <p role="alert" className="form-error">
                    {fileError}
                  </p>
                )}
                {filePreview && (
                  <div className="preview">
                    <p>
                      <strong>{filePreview.name}</strong>
                    </p>
                    {(() => {
                      const changes = mergeNetworks(
                        networks,
                        filePreview.networks,
                      );
                      return (
                        <>
                          <p>
                            {filePreview.networks.length} validated networks in
                            this file.
                          </p>
                          <p>
                            Preview: {changes.added} new networks and{" "}
                            {changes.skipped} exact duplicates. Nothing has been
                            imported yet.
                          </p>
                          <button
                            className="button primary"
                            onClick={importBackup}
                          >
                            Import selected backup
                          </button>
                        </>
                      );
                    })()}
                  </div>
                )}
                {startup.raw && (
                  <button
                    className="text-button"
                    onClick={() =>
                      download(
                        "netready-unreadable-local-data.txt",
                        startup.raw as string,
                        "text/plain;charset=utf-8",
                      )
                    }
                  >
                    Download unreadable original text
                  </button>
                )}
              </div>
              <p className="form-help">
                JSON is the exact restorable format. Activity CSV is for
                spreadsheets; leading formula characters in text cells are
                neutralized. No backup is transmitted to a server or to CQ.
              </p>
            </div>
          )}
          {mode === "help" && (
            <div className="stack">
              <h3>What this is</h3>
              <p>
                An offline worksheet for directed amateur-radio nets. It tracks
                a roster and operator-entered choices, not QSO scoring or
                contact validation.
              </p>
              <h3>What it does not do</h3>
              <p>
                It requests no microphone, receiver or transmitter. It does not
                detect callers, validate a licence, automatically speak a cue or
                contact emergency services. Check your own authorization and
                local rules before transmitting.
              </p>
              <h3>Keyboard</h3>
              <dl className="key-list">
                <dt>
                  <kbd>N</kbd>
                </dt>
                <dd>Add a check-in when a net is open.</dd>
                <dt>
                  <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>Enter</kbd>
                </dt>
                <dd>Save a visible form.</dd>
                <dt>
                  <kbd>Escape</kbd>
                </dt>
                <dd>Close the dialog or cancel a confirmation.</dd>
                <dt>
                  <kbd>Tab</kbd>
                </dt>
                <dd>Move through controls; dialog focus stays inside.</dd>
              </dl>
              <h3>Time and privacy</h3>
              <p>
                Entered times are UTC. A restored backup retains original
                identifiers and UTC milliseconds; it does not invent a fresh
                session timestamp. Data stays in this browser, so use one
                editing tab and own backups. Exports include the names and notes
                you entered.
              </p>
              <button className="button primary" onClick={closeModal}>
                Back to roster
              </button>
            </div>
          )}
          {mode === "recover" && (
            <div className="stack">
              <p>
                Netready found a stored value it could not read. It has not been
                cleared. You can download the original text and repair it
                separately.
              </p>
              {startup.raw !== null && (
                <button
                  className="button subtle"
                  onClick={() =>
                    download(
                      "netready-unreadable-local-data.txt",
                      startup.raw as string,
                      "text/plain;charset=utf-8",
                    )
                  }
                >
                  Download unreadable original text
                </button>
              )}
              <p>
                Allowing replacement lets a later save overwrite this Netready
                value. It does not affect Gridline, Offset or other sites. No
                storage key is cleared before the acknowledgement.
              </p>
              <div className="dialog-actions">
                <button
                  className="button primary"
                  onClick={() => {
                    setRecoveryAcknowledged(true);
                    setNotice(null);
                    closeModal();
                  }}
                >
                  Allow replacement
                </button>
                <button className="button subtle" onClick={closeModal}>
                  Keep it read-only
                </button>
              </div>
            </div>
          )}
          {mode === "delete" && network && (
            <div className="stack">
              <p>
                Delete <strong>{network.title}</strong>, including its roster,
                turns and activity from this browser? Download a backup first if
                you want to restore it.
              </p>
              <div className="dialog-actions">
                <button
                  className="button danger-fill"
                  onClick={() =>
                    withError(() => {
                      if (
                        persist(
                          networks.filter((item) => item.id !== network.id),
                          networks.find((item) => item.id !== network.id)?.id ||
                            null,
                        )
                      ) {
                        setSelectedId(
                          networks.find((item) => item.id !== network.id)?.id ||
                            null,
                        );
                        setCueId(null);
                        closeModal();
                      }
                    })
                  }
                >
                  Delete net and its history
                </button>
                <button className="button subtle" onClick={closeModal}>
                  Cancel delete
                </button>
              </div>
            </div>
          )}
          {mode === "delete-station" && editing && network && (
            <div className="stack">
              <p>
                Remove {editing.callsign} from the current roster? Earlier call
                and activity entries are retained. Removing a net is the
                operation that erases that net’s whole history.
              </p>
              <div className="dialog-actions">
                <button
                  className="button danger-fill"
                  onClick={() =>
                    withError(() => {
                      if (modify(removeStation(network, editing.id, now()))) {
                        setCueId(null);
                        closeModal();
                      }
                    })
                  }
                >
                  Remove this roster entry
                </button>
                <button className="button subtle" onClick={closeModal}>
                  Cancel remove
                </button>
              </div>
            </div>
          )}
          {mode === "round" && network && (
            <div className="stack">
              <p>
                Start local round {network.round + 1}? There are still{" "}
                {queue.length} waiting stations. Stations completed in the
                earlier round return to waiting. Their previous turns and
                activity remain in history.
              </p>
              <div className="dialog-actions">
                <button
                  className="button primary"
                  onClick={() =>
                    withError(() => {
                      if (modify(nextRound(network, now()))) closeModal();
                    })
                  }
                >
                  Start the next round
                </button>
                <button className="button subtle" onClick={closeModal}>
                  Keep this round
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

function stackLabel(
  person: Network["participants"][number],
  network: Network,
): string {
  return `${person.traffic === "priority" ? "Operator marked priority traffic" : "Suggested by the waiting order"} · round ${network.round}. Choose explicitly; no call or transmission has started.`;
}

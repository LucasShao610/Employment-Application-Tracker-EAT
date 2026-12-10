/* EAT — Employment Application Tracker
 * A Kanban board for job applications. Everything is stored in the browser's
 * localStorage; use the ⋯ menu to export/import a JSON backup.
 *
 * HOW IT WORKS (big picture)
 * --------------------------
 * The app follows one simple loop:
 *
 *     user action  ->  change the `apps` array  ->  save()  ->  render()
 *
 *  - `apps` is the single source of truth: an array of plain objects, one per
 *    job application. The DOM is never treated as data; it is just a picture
 *    of `apps` that render() redraws from scratch whenever something changes.
 *  - save() writes `apps` to localStorage as JSON, so the board survives a
 *    page reload. load() reads it back when the page opens.
 *  - Event listeners are attached once to long-lived parent elements (the
 *    board, the dialog, the menu) rather than to every card. Because render()
 *    replaces all cards, per-card listeners would be lost on every redraw;
 *    "event delegation" (checking e.target.closest(...)) avoids that.
 *
 * The array order matters: within a column, cards are shown in the order they
 * appear in `apps`. Reordering by drag and drop is done by moving the object
 * to a different index in the array.
 *
 * Everything is wrapped in an IIFE, (() => { ... })(), so none of these
 * variables leak into the global scope.
 */
(() => {
  "use strict"; // opt in to stricter JS rules (e.g. typos in variable names throw instead of creating globals)

  // ---------- Configuration ----------

  // localStorage key. The ".v1" suffix leaves room to change the data format
  // later and migrate old data under a new key.
  const STORAGE_KEY = "eat.applications.v1";

  // The board's columns, left to right. `id` is what gets stored on each
  // application as its `status`; `color` points at a CSS variable in styles.css.
  // Adding a column here is enough for it to appear everywhere (board, dialog
  // dropdown, move buttons).
  const COLUMNS = [
    { id: "wishlist", title: "Wishlist", color: "var(--c-wishlist)" },
    { id: "applied", title: "Applied", color: "var(--c-applied)" },
    { id: "interview", title: "Interviewing", color: "var(--c-interview)" },
    { id: "offer", title: "Offer", color: "var(--c-offer)" },
    { id: "rejected", title: "Rejected / Closed", color: "var(--c-rejected)" },
  ];
  // Lookup table: "applied" -> { id: "applied", title: "Applied", ... }.
  // Created with Object.create(null) (an object with no prototype) so that
  // inherited keys like "constructor" or "__proto__" are NOT found in it.
  // Otherwise imported data with status "constructor" would look valid.
  const COLUMN_BY_ID = Object.assign(Object.create(null), Object.fromEntries(COLUMNS.map((c) => [c.id, c])));
  const PRIORITIES = ["low", "medium", "high"];
  const MAX_IMPORT_BYTES = 5 * 1024 * 1024; // refuse backup files over 5 MB
  const MAX_APPS = 5000; // refuse lists longer than this (a tiny file can hold millions of "{}" entries)

  // The per-application checklist shown in the edit dialog. Each application
  // stores { research: true, resume: false, ... } keyed by these ids, and the
  // card's progress bar is "how many are true" out of CHECKLIST.length.
  const CHECKLIST = [
    { id: "research", label: "Researched company" },
    { id: "resume", label: "Tailored résumé" },
    { id: "cover", label: "Cover letter" },
    { id: "submitted", label: "Application submitted" },
    { id: "followup", label: "Follow-up sent" },
    { id: "thankyou", label: "Thank-you note sent" },
  ];

  // ---------- State ----------
  // The whole app's data lives in these three variables.
  //
  // Each item in `apps` looks like this (see normalize() for the full list):
  //   {
  //     id: "3f2c…",               unique id (a UUID)
  //     company, role,             required text
  //     status: "applied",         which column it is in (a COLUMNS id)
  //     priority: "medium",        "low" | "medium" | "high"
  //     location, salary, url, contact, notes,
  //     appliedDate, followUpDate, deadline,   "YYYY-MM-DD" strings or ""
  //     tags: ["remote"],
  //     checklist: { research: true, resume: false, ... },
  //     history: [{ status: "wishlist", at: "2026-12-01T10:00:00.000Z" }, ...],
  //     createdAt, updatedAt       ISO timestamps
  //   }
  let apps = []; // filled by load() at the very bottom, once every helper below is defined
  let editingId = null; // id of the application open in the edit dialog (null = creating a new one)
  let editingStatus = null; // the status the dialog showed when it opened (to tell if the user changed it)
  // Deleted applications, so the toast's "Undo" can put them back. Each toast
  // replaces the previous one, so in practice only the latest deletion can be undone.
  const undoStack = [];

  // ---------- Persistence (localStorage) ----------

  /**
   * Read the saved applications. Never throws: returns the list, or null if
   * the saved data could not be read (the caller decides what to do then).
   */
  function load() {
    let raw = null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
      return raw ? normalizeAll(JSON.parse(raw)) : [];
    } catch (err) {
      // Keep the unreadable data aside so a later save() can't silently destroy it.
      // Only one copy is kept, so repeated failures can't fill up storage.
      console.error("Could not read saved applications", err);
      const backupKey = `${STORAGE_KEY}.unreadable`;
      try { if (raw && localStorage.getItem(backupKey) === null) localStorage.setItem(backupKey, raw); } catch { /* ignore */ }
      return null;
    }
  }

  /** Write `apps` to localStorage. Returns false (and tells the user) if the browser refuses. */
  function save() {
    try {
      // localStorage only stores strings, so the array is converted to JSON text.
      localStorage.setItem(STORAGE_KEY, JSON.stringify(apps));
      return true;
    } catch (err) {
      console.error("Could not save applications", err);
      toast("Could not save: browser storage is full or blocked. Export a backup.");
      return false;
    }
  }

  // ---------- Data validation ----------
  // Data can come from places we don't control: an old or hand-edited save, or
  // a backup file someone imports. Before any of it is used, it goes through
  // normalize(), which builds a brand-new object with exactly the expected
  // fields and types. That way the rest of the code can trust every
  // application (e.g. `tags` is always an array of strings) and a bad file
  // cannot crash the board.

  /** Turn any parsed JSON into a clean, de-duplicated list of applications. */
  function normalizeAll(data) {
    if (!Array.isArray(data)) throw new Error("Expected a JSON array of applications");
    if (data.length > MAX_APPS) throw new Error(`Too many applications (the limit is ${MAX_APPS})`);
    const seen = new Set(); // ids used so far, to catch duplicates
    const out = [];
    for (const item of data) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue; // skip null, numbers, strings, arrays
      const app = normalize(item);
      if (seen.has(app.id)) app.id = uid(); // two entries with the same id would be impossible to edit separately
      seen.add(app.id);
      out.push(app);
    }
    return out;
  }

  // Small "coerce or fall back" helpers used by normalize():
  //  str      -> trimmed text, cut to `max` characters; anything that isn't text or a number becomes ""
  //  isoDate  -> a real "YYYY-MM-DD" date (what <input type="date"> produces), otherwise "".
  //              The round trip rejects dates like 2026-02-31, which Date.parse would roll over to March 3.
  //  isoTime  -> a parseable timestamp, otherwise `fallback`
  //  isStatus -> true only for real column ids (hasOwn ignores inherited keys)
  const str = (v, max = 5000) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "");
  const isoDate = (v) => {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return "";
    const d = new Date(`${v}T00:00:00Z`);
    return !isNaN(d) && d.toISOString().slice(0, 10) === v ? v : "";
  };
  const isoTime = (v, fallback) => (typeof v === "string" && !isNaN(Date.parse(v)) ? v : fallback);
  const isStatus = (s) => typeof s === "string" && Object.hasOwn(COLUMN_BY_ID, s);

  /**
   * Build a clean application object from untrusted input `a`.
   * Unknown fields are dropped, wrong types are replaced with safe defaults,
   * and long text is cut down so one entry can't fill up storage.
   */
  function normalize(a) {
    const now = new Date().toISOString();
    const status = isStatus(a.status) ? a.status : "wishlist";
    // Keep only well-formed history entries ({ status, at }).
    const history = (Array.isArray(a.history) ? a.history : [])
      .filter((h) => h && typeof h === "object" && isStatus(h.status))
      .map((h) => ({ status: h.status, at: isoTime(h.at, now) }));
    // Rebuild the checklist from CHECKLIST so it has exactly those keys, each a real boolean.
    const checklist = {};
    for (const c of CHECKLIST) checklist[c.id] = !!(a.checklist && typeof a.checklist === "object" && a.checklist[c.id] === true);

    return {
      id: typeof a.id === "string" && a.id.trim() ? a.id.trim().slice(0, 100) : uid(),
      company: str(a.company, 200),
      role: str(a.role, 200),
      status,
      priority: PRIORITIES.includes(a.priority) ? a.priority : "medium",
      location: str(a.location, 200),
      salary: str(a.salary, 200),
      url: str(a.url, 2000),
      appliedDate: isoDate(a.appliedDate),
      followUpDate: isoDate(a.followUpDate),
      deadline: isoDate(a.deadline),
      contact: str(a.contact, 500),
      notes: typeof a.notes === "string" ? a.notes.slice(0, 20000) : "",
      tags: (Array.isArray(a.tags) ? a.tags : []).map((t) => str(t, 50)).filter(Boolean).slice(0, 30),
      checklist,
      history: history.length ? history : [{ status, at: now }], // every app has at least one timeline entry
      createdAt: isoTime(a.createdAt, now),
      updatedAt: isoTime(a.updatedAt, now),
    };
  }

  /** A unique id. crypto.randomUUID() is built into modern browsers; the fallback covers old ones. */
  function uid() {
    return (crypto.randomUUID && crypto.randomUUID()) ||
      Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  // ---------- Helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel); // shorthand for "find one element"

  /**
   * Escape text before putting it inside HTML.
   * The board is drawn by building HTML strings, so a company named
   * `<img src=x onerror=alert(1)>` would otherwise become a real <img> tag and
   * run code (an XSS attack). esc() turns < > & " ' into harmless entities
   * like &lt;, so the browser shows them as plain characters.
   * RULE: every piece of user data inserted into a template goes through esc().
   */
  function esc(str) {
    return String(str ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[c]);
  }

  // ---- Dates ----
  // Dates are stored as "YYYY-MM-DD" strings, the same format <input type="date">
  // uses. A nice property: these strings sort and compare correctly as plain
  // text ("2026-12-01" < "2026-12-09"), so no Date objects are needed to compare.
  // Careful: new Date().toISOString() gives the date in UTC, which can be
  // tomorrow or yesterday for the user. localISO() builds the date from local
  // getFullYear/getMonth/getDate instead.

  /** YYYY-MM-DD in the user's local time zone, `offsetDays` from today. */
  function localISO(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  const todayISO = () => localISO(0);

  /** "2026-12-09" -> "Dec 9" (adds the year only if it isn't this year). */
  function fmtDate(iso) {
    if (!iso) return "";
    // Appending "T00:00:00" makes the browser read a date-only string as LOCAL
    // midnight. Without it, "2026-12-09" is read as UTC and can display as Dec 8.
    const d = iso.length === 10 ? new Date(iso + "T00:00:00") : new Date(iso);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined });
  }

  /** Full timestamp -> "Dec 9, 3:45 PM" in the user's locale (used in the timeline). */
  function fmtDateTime(iso) {
    return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }

  /** Whole days from `isoDate` to today (negative if the date is in the future). */
  function daysSince(isoDate) {
    if (!isoDate) return null;
    // Subtracting two Dates gives milliseconds; 86,400,000 ms = 1 day.
    // Math.round absorbs the 23- or 25-hour days caused by daylight saving time.
    const ms = new Date(todayISO() + "T00:00:00") - new Date(isoDate + "T00:00:00");
    return Math.round(ms / 86400000);
  }

  /**
   * Return the URL only if it is a normal web link (http/https), else "".
   * This blocks links like "javascript:alert(1)", which would run code when clicked.
   */
  function safeUrl(url) {
    try {
      const u = new URL(url);
      return u.protocol === "http:" || u.protocol === "https:" ? u.href : "";
    } catch {
      return "";
    }
  }

  /** A follow-up is due if its date is today or earlier and the app is still waiting on a reply. */
  function isOverdue(a) {
    return !!a.followUpDate && a.followUpDate <= todayISO() &&
      (a.status === "applied" || a.status === "interview");
  }

  /**
   * Change an application's column. This is the ONE place status changes
   * happen, so every move (drag, buttons, keyboard, dialog) is recorded in the
   * timeline the same way.
   */
  function setStatus(app, status) {
    if (app.status === status) return; // no change, so no timeline entry
    app.status = status;
    app.history.push({ status, at: new Date().toISOString() });
    markApplied(app);
    app.updatedAt = new Date().toISOString();
  }

  /** Moving into "Applied" fills in today's date (if empty) and ticks "Application submitted". */
  function markApplied(app) {
    if (app.status !== "applied") return;
    if (!app.appliedDate) app.appliedDate = todayISO();
    app.checklist.submitted = true;
  }

  // ---------- Rendering ----------
  const board = $("#board");
  const searchEl = $("#search");
  const priorityEl = $("#priorityFilter");

  /** Does application `a` pass the search box and the priority dropdown? */
  function matchesFilters(a) {
    const q = searchEl.value.trim().toLowerCase();
    const p = priorityEl.value;
    if (p && a.priority !== p) return false;
    if (!q) return true;
    // Glue the searchable fields into one lowercase string and look for the query in it.
    return [a.company, a.role, a.location, a.contact, a.notes, a.tags.join(" ")]
      .join(" ").toLowerCase().includes(q);
  }

  /**
   * Redraw the whole board from `apps`.
   * Builds one big HTML string (a column per COLUMNS entry, a card per
   * application) and swaps it in with innerHTML. Redrawing everything is
   * simple and fast enough for hundreds of cards, and it guarantees the
   * screen always matches the data.
   */
  function render() {
    renderStats();
    const visible = apps.filter(matchesFilters);
    // Replacing innerHTML resets each column's scroll position, so remember
    // where each column was scrolled and restore it afterwards.
    const scroll = {};
    board.querySelectorAll(".column-body").forEach((b) => { scroll[b.dataset.dropzone] = b.scrollTop; });

    board.innerHTML = COLUMNS.map((col) => {
      const items = visible.filter((a) => a.status === col.id); // keeps `apps` order
      // data-status / data-dropzone / data-add are read back by the event handlers below.
      return `
        <section class="column" data-status="${col.id}" aria-label="${esc(col.title)}">
          <div class="column-head">
            <h2>${esc(col.title)}</h2>
            <span class="count">${items.length}</span>
          </div>
          <div class="column-body" data-dropzone="${col.id}">
            ${items.length ? items.map(cardHTML).join("") : `<div class="empty-col">${
              apps.length === 0 && col.id === "wishlist"
                ? "No applications yet.<br>Press <b>+ Add</b>, or load sample data from the ⋯ menu."
                : "Drop applications here"}</div>`}
          </div>
          <button class="add-in-col" data-add="${col.id}">+ Add</button>
        </section>`;
    }).join("");
    board.querySelectorAll(".column-body").forEach((b) => { b.scrollTop = scroll[b.dataset.dropzone] || 0; });

    // Styles are set through JavaScript (element.style) rather than style="..."
    // in the HTML, so the Content-Security-Policy can forbid inline styles.
    // `--col-color` is a CSS custom property: setting it on the column lets
    // styles.css color the top border, its cards and progress bars (cards inherit it).
    board.querySelectorAll(".column").forEach((c) => c.style.setProperty("--col-color", COLUMN_BY_ID[c.dataset.status].color));
    board.querySelectorAll(".progress-bar span").forEach((s) => { s.style.width = `${Number(s.dataset.pct)}%`; });
  }

  /** HTML for one card. Every user-provided value is passed through esc(). */
  function cardHTML(a) {
    const col = COLUMN_BY_ID[a.status];
    const idx = COLUMNS.indexOf(col); // column position, to disable ◀ in the first column and ▶ in the last
    const done = CHECKLIST.filter((c) => a.checklist[c.id]).length;
    const pct = Math.round((done / CHECKLIST.length) * 100);
    const meta = []; // the small icon + text details line; only filled-in fields are shown

    if (a.location) meta.push(`📍 ${esc(a.location)}`);
    if (a.salary) meta.push(`💰 ${esc(a.salary)}`);
    if (a.appliedDate) {
      const d = daysSince(a.appliedDate);
      meta.push(`📨 ${fmtDate(a.appliedDate)}${d > 0 ? ` (${d}d ago)` : ""}`);
    }
    // Deadlines only matter before you apply; highlight them when 3 days or fewer remain.
    if (a.deadline && a.status === "wishlist") {
      const d = -daysSince(a.deadline); // days left
      const cls = d <= 3 ? ' class="overdue"' : "";
      meta.push(`<span${cls}>⏳ Due ${fmtDate(a.deadline)}</span>`);
    }
    if (a.followUpDate && (a.status === "applied" || a.status === "interview")) {
      meta.push(isOverdue(a)
        ? `<span class="overdue">🔔 Follow up ${a.followUpDate === todayISO() ? "today" : "overdue"}</span>`
        : `🔔 ${fmtDate(a.followUpDate)}`);
    }
    const link = safeUrl(a.url);

    // draggable="true" enables the browser's built-in drag and drop.
    // tabindex="0" lets the card receive keyboard focus (Tab key), for the keyboard shortcuts.
    // data-id ties this element back to its object in `apps`.
    // `a.priority` is safe to insert unescaped because normalize() only allows low/medium/high.
    return `
      <article class="card" draggable="true" tabindex="0" data-id="${esc(a.id)}"
        aria-label="${esc(a.company)}, ${esc(a.role)}">
        <div class="card-top">
          <div class="company">${esc(a.company)}</div>
          <span class="prio ${a.priority}">${a.priority}</span>
        </div>
        <div class="role">${esc(a.role)}</div>
        ${meta.length ? `<div class="meta">${meta.map((m) => `<span>${m}</span>`).join("")}</div>` : ""}
        ${a.tags.length ? `<div class="tags">${a.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}
        <div class="progress" title="Checklist: ${done} of ${CHECKLIST.length}">
          <div class="progress-bar"><span data-pct="${pct}"></span></div>
          <span>${done}/${CHECKLIST.length}</span>
        </div>
        <div class="card-actions">
          <button class="icon-btn" data-move="-1" ${idx === 0 ? "disabled" : ""} aria-label="Move to ${idx > 0 ? esc(COLUMNS[idx - 1].title) : ""}" title="Move left">◀</button>
          ${link ? `<a class="icon-btn" href="${esc(link)}" target="_blank" rel="noopener noreferrer" title="Open job posting">🔗 Posting</a>` : "<span></span>"}
          <button class="icon-btn" data-move="1" ${idx === COLUMNS.length - 1 ? "disabled" : ""} aria-label="Move to ${idx < COLUMNS.length - 1 ? esc(COLUMNS[idx + 1].title) : ""}" title="Move right">▶</button>
        </div>
      </article>`;
  }

  /** Recalculate and draw the summary numbers above the board. */
  function renderStats() {
    const total = apps.length;
    const count = (s) => apps.filter((a) => a.status === s).length;
    // Anything that has left the Wishlist counts as "applied" (including Rejected).
    const submittedApps = apps.filter((a) => a.status !== "wishlist");
    const submitted = submittedApps.length;
    // Interview rate = applications that EVER reached an interview or offer
    // (checked via the timeline, so a later rejection still counts) divided by
    // applications sent. Both numbers use the same set, so it can't exceed 100%.
    const responded = submittedApps.filter((a) =>
      a.history.some((h) => h.status === "interview" || h.status === "offer")).length;
    const rate = submitted ? Math.round((responded / submitted) * 100) : 0;
    const overdue = apps.filter(isOverdue).length;
    // Last 7 days, today included, in local time.
    const weekStart = localISO(-6);
    const today = todayISO();
    const thisWeek = submittedApps.filter((a) =>
      a.appliedDate && a.appliedDate >= weekStart && a.appliedDate <= today).length;

    const stats = [
      { label: "Total tracked", value: total },
      { label: "Applied (all time)", value: submitted },
      { label: "Applied this week", value: thisWeek },
      { label: "Interviewing", value: count("interview") },
      { label: "Offers", value: count("offer") },
      { label: "Interview rate", value: `${rate}%` },
      { label: "Follow-ups due", value: overdue, alert: overdue > 0 },
    ];
    $("#stats").innerHTML = stats.map((s) => `
      <div class="stat${s.alert ? " alert" : ""}">
        <div class="value">${s.value}</div>
        <div class="label">${s.label}</div>
      </div>`).join("");
  }

  // ---------- Drag & drop ----------
  // Uses the browser's native HTML5 drag-and-drop events. The sequence is:
  //   dragstart  (on the card you pick up)   -> remember which card it is
  //   dragover   (fires repeatedly while you hover over a column)
  //              -> show a blue line (`marker`) where the card would land
  //   drop       (you let go over a column)  -> move the app in `apps`
  //   dragend    (always fires last, even if you drop somewhere invalid) -> clean up
  //
  // The marker is just a <div class="drop-marker"> that gets moved between
  // cards. On drop, whatever card sits right after the marker tells us where
  // to insert the dragged application.
  let dragId = null; // id of the card being dragged, or null when no drag is in progress
  const marker = document.createElement("div");
  marker.className = "drop-marker";

  board.addEventListener("dragstart", (e) => {
    // e.target can be a text node if the user drags selected text, which has no .closest().
    const card = e.target instanceof Element ? e.target.closest(".card") : null;
    if (!card) return;
    dragId = card.dataset.id;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragId); // Firefox won't start a drag without some data set
    // The browser takes its "ghost image" of the card right after this handler.
    // Waiting one frame before fading the card means the ghost stays fully visible.
    requestAnimationFrame(() => card.classList.add("dragging"));
  });

  /** Reset all drag state and visual highlights. */
  function endDrag() {
    dragId = null;
    marker.remove();
    board.querySelectorAll(".dragging, .drag-over").forEach((el) =>
      el.classList.remove("dragging", "drag-over"));
  }
  // dragend may fire on a card that render() already detached, so listen on document.
  document.addEventListener("dragend", endDrag);

  board.addEventListener("dragover", (e) => {
    if (!dragId) return; // ignore files or text dragged in from outside the board
    const column = e.target.closest(".column");
    if (!column) return;
    // By default, elements refuse drops. Calling preventDefault() here is how
    // you tell the browser "dropping here is allowed".
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    board.querySelectorAll(".drag-over").forEach((el) => el !== column && el.classList.remove("drag-over"));
    column.classList.add("drag-over");

    // Put the marker before the first card below the mouse, or at the end of the column.
    // (Inserting an element that is already in the DOM moves it, so there's only ever one marker.)
    const body = column.querySelector(".column-body");
    const after = cardAfter(body, e.clientY);
    if (after) body.insertBefore(marker, after);
    else body.appendChild(marker);
  });

  board.addEventListener("dragleave", (e) => {
    // dragleave also fires when moving between child elements INSIDE the column.
    // relatedTarget is where the pointer went; only un-highlight if it left the column.
    const column = e.target.closest(".column");
    if (column && !column.contains(e.relatedTarget)) {
      column.classList.remove("drag-over");
    }
  });

  board.addEventListener("drop", (e) => {
    const column = e.target.closest(".column");
    if (!column || !dragId) return;
    e.preventDefault(); // stop the browser from trying to open the dropped data as a link
    // The card right after the marker is the one we insert before (null = end of column).
    const next = marker.parentNode ? marker.nextElementSibling : null;
    const beforeId = next && next.classList.contains("card") ? next.dataset.id : null;
    const id = dragId;
    endDrag(); // clear state now: render() inside moveApp removes the dragged element
    moveApp(id, column.dataset.status, beforeId);
  });

  /**
   * Find the first card whose vertical middle is below the mouse (y).
   * The dragged card would be inserted before it. Returns null if the mouse is
   * below every card, meaning "end of column".
   */
  function cardAfter(container, y) {
    const cards = [...container.querySelectorAll(".card:not(.dragging)")];
    return cards.find((c) => {
      const r = c.getBoundingClientRect();
      return y < r.top + r.height / 2;
    }) || null;
  }

  /**
   * Set an app's status and reposition it in the array: before `beforeId` if given,
   * otherwise at the end of the target column. Returns the app, or null if not found.
   */
  function placeApp(id, status, beforeId = null) {
    const from = apps.findIndex((a) => a.id === id);
    if (from < 0) return null;
    // Dropped "before itself": keep its place by aiming at the card that follows it instead.
    if (beforeId === id) beforeId = apps[from + 1]?.status === status ? apps[from + 1].id : null;
    // Take the app out of the array first, so the indexes below are computed
    // without it (otherwise they'd be off by one when moving down the list).
    const [app] = apps.splice(from, 1);
    setStatus(app, status);

    let to = beforeId ? apps.findIndex((a) => a.id === beforeId) : -1;
    if (to < 0) {
      // No target card: put it right after the last app already in that column.
      const lastInCol = apps.map((a) => a.status).lastIndexOf(status);
      to = lastInCol < 0 ? apps.length : lastInCol + 1;
    }
    apps.splice(to, 0, app); // splice(index, 0, item) inserts without removing anything
    return app;
  }

  /** Move an app (drag, buttons, keyboard) and announce it. */
  function moveApp(id, status, beforeId = null) {
    const prevStatus = apps.find((a) => a.id === id)?.status;
    const app = placeApp(id, status, beforeId);
    if (!app) return;
    const saved = save();
    render();
    if (!saved) return; // keep save()'s "Could not save" message on screen
    if (prevStatus !== status) {
      toast(`Moved ${app.company} to ${COLUMN_BY_ID[status].title}`);
      if (status === "offer") celebrate();
    }
  }

  // ---------- Board clicks / keyboard ----------
  // One click listener on the whole board handles every card and button
  // (event delegation). closest(selector) walks up from the clicked element to
  // find which card or button the click was inside.
  board.addEventListener("click", (e) => {
    const moveBtn = e.target.closest("[data-move]");
    const addBtn = e.target.closest("[data-add]");
    const card = e.target.closest(".card");

    if (addBtn) return openEditor(null, addBtn.dataset.add);
    if (e.target.closest("a")) return; // let links open normally
    if (moveBtn && card) {
      const app = apps.find((a) => a.id === card.dataset.id);
      if (!app) return;
      // data-move is "-1" (◀) or "1" (▶): add it to the current column's position.
      const idx = COLUMNS.findIndex((c) => c.id === app.status) + Number(moveBtn.dataset.move);
      if (COLUMNS[idx]) moveApp(app.id, COLUMNS[idx].id);
      focusCard(app.id); // render() replaced the card, so focus its new copy
      return;
    }
    if (card) openEditor(card.dataset.id); // a click anywhere else on a card opens it for editing
  });

  // Keyboard shortcuts for a focused card: Enter/Space = edit,
  // Shift+←/→ = move between columns, Delete = delete.
  board.addEventListener("keydown", (e) => {
    const card = e.target.closest(".card");
    if (!card || e.target !== card) return; // only when the card itself has focus, not a button inside it
    const app = apps.find((a) => a.id === card.dataset.id);
    if (!app) return;
    const idx = COLUMNS.findIndex((c) => c.id === app.status);
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openEditor(app.id);
    } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && e.shiftKey) {
      e.preventDefault();
      const next = COLUMNS[idx + (e.key === "ArrowRight" ? 1 : -1)];
      if (next) { moveApp(app.id, next.id); focusCard(app.id); }
    } else if (e.key === "Delete") {
      // Remember a neighbouring card first, so keyboard focus has somewhere to go after the delete.
      const neighbor = card.nextElementSibling?.dataset.id || card.previousElementSibling?.dataset.id;
      deleteApp(app.id);
      if (neighbor) focusCard(neighbor);
    }
  });

  /** Give keyboard focus to the card with this id (CSS.escape makes any id safe inside a selector). */
  function focusCard(id) {
    const el = board.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
    if (el) el.focus();
    return !!el;
  }

  // ---------- Editor dialog ----------
  // One <dialog> in index.html is reused for both "New application" and
  // editing an existing one. openEditor() fills the form in; the submit
  // handler reads it back out into an application object.
  const dialog = $("#editor");
  const form = $("#editorForm");
  const statusSelect = $("#statusSelect");

  // Build the Status dropdown and the checklist checkboxes from the config
  // above, so they always match COLUMNS and CHECKLIST. This runs once at startup.
  statusSelect.innerHTML = COLUMNS.map((c) => `<option value="${c.id}">${esc(c.title)}</option>`).join("");
  $("#checklistItems").innerHTML = CHECKLIST.map((c) =>
    `<label><input type="checkbox" name="check_${c.id}" /> ${esc(c.label)}</label>`).join("");

  /**
   * Open the dialog. With an id it edits that application; with null it
   * creates a new one, starting in `defaultStatus` (the column whose "+ Add" was clicked).
   */
  function openEditor(id, defaultStatus = "wishlist") {
    editingId = id;
    const app = id ? apps.find((a) => a.id === id) : null;
    form.reset(); // clear whatever the previous use of the dialog left behind
    // reset() doesn't clear errors set with setCustomValidity, so clear those too.
    form.elements.company.setCustomValidity("");
    form.elements.role.setCustomValidity("");
    $("#editorTitle").textContent = app ? `${app.company} — ${app.role}` : "New application";
    $("#deleteBtn").hidden = !app;

    // `v` holds the values to show: the existing app, or defaults for a new one.
    // form.elements[name] finds an input by its name="..." attribute.
    const v = app || { status: defaultStatus, priority: "medium", tags: [], checklist: {} };
    for (const name of ["company", "role", "status", "priority", "location", "salary", "url",
      "appliedDate", "followUpDate", "deadline", "contact", "notes"]) {
      form.elements[name].value = v[name] || (name === "priority" ? "medium" : "");
    }
    editingStatus = v.status;
    form.elements.tags.value = (v.tags || []).join(", ");
    for (const c of CHECKLIST) form.elements[`check_${c.id}`].checked = !!v.checklist[c.id];

    const historyWrap = $("#historyWrap");
    historyWrap.hidden = !app;
    if (app) {
      $("#historyList").innerHTML = app.history.map((h) =>
        `<li>${esc(COLUMN_BY_ID[h.status]?.title || h.status)} — <time>${fmtDateTime(h.at)}</time></li>`).join("");
    }

    // showModal() opens the dialog on top of the page, dims the rest
    // (the ::backdrop in CSS), traps Tab inside it and closes on Escape.
    dialog.showModal();
    form.elements.company.focus();
  }

  // The HTML `required` attribute accepts "   " (just spaces), so flag
  // whitespace-only names as invalid too. setCustomValidity("") means "valid";
  // any other text marks the field invalid and becomes the browser's error message.
  for (const name of ["company", "role"]) {
    form.elements[name].addEventListener("input", (e) =>
      e.target.setCustomValidity(e.target.value.trim() ? "" : "Please fill in this field."));
  }

  // Save button (or Enter in a field).
  form.addEventListener("submit", (e) => {
    e.preventDefault(); // handle saving here instead of letting the browser submit/close the form
    const f = form.elements;
    const company = f.company.value.trim();
    const role = f.role.value.trim();
    f.company.setCustomValidity(company ? "" : "Please fill in this field.");
    f.role.setCustomValidity(role ? "" : "Please fill in this field.");
    if (!form.reportValidity()) return; // shows the browser's error bubble on the first bad field

    // Read every form field into a plain object.
    const fields = {
      company, role,
      priority: f.priority.value,
      location: f.location.value.trim(),
      salary: f.salary.value.trim(),
      url: f.url.value.trim(),
      appliedDate: f.appliedDate.value,
      followUpDate: f.followUpDate.value,
      deadline: f.deadline.value,
      contact: f.contact.value.trim(),
      notes: f.notes.value,
      tags: f.tags.value.split(",").map((t) => t.trim()).filter(Boolean), // "a, b,,c" -> ["a","b","c"]
      checklist: Object.fromEntries(CHECKLIST.map((c) => [c.id, f[`check_${c.id}`].checked])),
    };
    const status = isStatus(f.status.value) ? f.status.value : "wishlist";
    let savedId;

    if (editingId) {
      const app = apps.find((a) => a.id === editingId);
      if (!app) {
        // Deleted in another tab while the dialog was open.
        dialog.close();
        toast("That application no longer exists (it was deleted elsewhere)");
        return;
      }
      // Only move the card if the user picked a new status in this dialog. If another
      // tab moved it meanwhile and the select was left alone, keep the newer status.
      const statusChanged = status !== editingStatus && app.status !== status;
      // Run through normalize so typed values get the same limits as imported ones.
      Object.assign(app, normalize({ ...app, ...fields }), { updatedAt: new Date().toISOString() });
      if (statusChanged) {
        placeApp(app.id, status);
        if (status === "offer") celebrate();
      }
      savedId = app.id;
      toast(`Saved ${app.company}`);
    } else {
      // New application: normalize() gives it an id, timestamps and defaults.
      const app = normalize({ ...fields, status, history: [{ status, at: new Date().toISOString() }] });
      markApplied(app);
      apps.push(app);
      placeApp(app.id, status); // end of its column
      savedId = app.id;
      toast(`Added ${app.company}`);
    }
    // The standard loop: data changed -> save -> redraw.
    // (If save() fails, its "Could not save" message replaces the toast above.)
    save();
    dialog.close();
    render();
    focusCard(savedId);
  });

  // Close the dialog with ✕ / Cancel (marked data-close) or by clicking the dimmed area around it.
  // Clicks on the backdrop report the <dialog> itself as e.target.
  // Only close if the press ALSO started on the backdrop: selecting text in an
  // input and releasing the mouse outside the box must not discard edits.
  let pressedOnBackdrop = false;
  dialog.addEventListener("mousedown", (e) => { pressedOnBackdrop = e.target === dialog; });
  dialog.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]") || (e.target === dialog && pressedOnBackdrop)) dialog.close();
    pressedOnBackdrop = false;
  });

  $("#deleteBtn").addEventListener("click", () => {
    if (!editingId) return;
    deleteApp(editingId);
    dialog.close();
  });

  /**
   * Delete an application, keeping it on `undoStack` so the toast's Undo
   * button can restore it to its old position.
   */
  function deleteApp(id) {
    const idx = apps.findIndex((a) => a.id === id);
    if (idx < 0) return;
    const [app] = apps.splice(idx, 1);
    const entry = { app, idx };
    undoStack.push(entry);
    if (undoStack.length > 20) undoStack.shift(); // keep only the 20 most recent deletions
    const saved = save();
    render();
    if (!saved) return; // keep save()'s "Could not save" message on screen
    // The arrow function below is a closure: it still has access to `app` and
    // `entry` when Undo is clicked later, after deleteApp() has returned.
    toast(`Deleted ${app.company}`, "Undo", () => {
      const i = undoStack.indexOf(entry);
      if (i < 0) return; // already undone
      undoStack.splice(i, 1);
      if (apps.some((a) => a.id === app.id)) app.id = uid(); // re-added meanwhile (import/other tab)
      apps.splice(Math.min(entry.idx, apps.length), 0, app); // back where it was (or at the end if the list shrank)
      save();
      render();
      focusCard(app.id);
    });
  }

  // ---------- Toolbar ----------
  $("#addBtn").addEventListener("click", () => openEditor(null));
  // Filtering doesn't change any data, it only changes what render() shows,
  // so typing in the search box simply redraws.
  searchEl.addEventListener("input", render);
  priorityEl.addEventListener("change", render);

  // Page-wide shortcuts: "n" = new application, "/" = jump to search.
  // Ignored while typing in a field, while the dialog is open, and when
  // Ctrl/Cmd/Alt is held (so browser shortcuts like Ctrl+N still work).
  document.addEventListener("keydown", (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) ||
      document.activeElement?.isContentEditable;
    if (dialog.open || typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "n") { e.preventDefault(); openEditor(null); }
    if (e.key === "/") { e.preventDefault(); searchEl.focus(); }
  });

  // The ⋯ menu: the button toggles it; any click elsewhere on the page closes it.
  const menuBtn = $("#menuBtn");
  const menuList = $("#menuList");
  menuBtn.addEventListener("click", (e) => {
    e.stopPropagation(); // don't let this click reach the document listener below, which would close it again
    menuList.hidden = !menuList.hidden;
    menuBtn.setAttribute("aria-expanded", String(!menuList.hidden));
  });
  document.addEventListener("click", () => {
    menuList.hidden = true;
    menuBtn.setAttribute("aria-expanded", "false");
  });

  // Each menu item has data-action="..." in index.html; dispatch on that.
  menuList.addEventListener("click", (e) => {
    const action = e.target.closest("[data-action]")?.dataset.action;
    if (action === "export-json") download(`eat-backup-${todayISO()}.json`, JSON.stringify(apps, null, 2), "application/json");
    if (action === "export-csv") download(`eat-applications-${todayISO()}.csv`, toCSV(), "text/csv");
    if (action === "import-json") $("#importFile").click(); // opens the hidden file picker; see the "change" handler below
    if (action === "sample") loadSample();
    if (action === "clear" && apps.length && confirm(`Delete all ${apps.length} applications? Export a backup first if you want to keep them.`)) {
      apps = [];
      save();
      render();
      toast("All applications deleted");
    }
  });

  // Import a JSON backup chosen in the file picker.
  // `async` lets us `await file.text()`, which reads the file without freezing the page.
  // Steps: read -> parse -> normalizeAll (validate) -> ask merge or replace -> save -> render.
  $("#importFile").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = ""; // reset, so choosing the same file again still fires "change"
    if (!file) return;
    let incoming;
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error("File is larger than 5 MB");
      incoming = normalizeAll(JSON.parse(await file.text()));
    } catch (err) {
      alert(`Could not import that file: ${err.message}`);
      return;
    }
    if (!incoming.length) return alert("That file has no applications to import.");

    let mode = "merge";
    if (apps.length) {
      const answer = prompt(
        `Import ${incoming.length} applications.\n\nType "merge" to add them to your current ${apps.length}, ` +
        `or "replace" to delete your current ones first. Cancel to stop.`, "merge");
      if (answer === null) return;
      mode = answer.trim().toLowerCase();
      if (mode !== "merge" && mode !== "replace") return alert('Import cancelled: please type "merge" or "replace".');
    }

    const previous = apps; // kept so we can roll back if saving fails
    let added = incoming.length;
    if (mode === "replace") apps = incoming;
    else {
      // Merge: skip anything whose id is already on the board (e.g. importing the same backup twice).
      const ids = new Set(apps.map((a) => a.id));
      const fresh = incoming.filter((a) => !ids.has(a.id));
      added = fresh.length;
      apps = [...apps, ...fresh];
    }
    if (!save()) { apps = previous; return; } // storage full: undo the in-memory change too
    render();
    const skipped = incoming.length - added;
    toast(`Imported ${added} application${added === 1 ? "" : "s"}${skipped ? ` (${skipped} already on the board)` : ""}`);
  });

  /**
   * Make the browser download `content` as a file, with no server involved.
   * A Blob is an in-memory file; createObjectURL gives it a temporary
   * "blob:" URL. Clicking a hidden <a download> link pointing at that URL
   * saves it, then the URL is released to free the memory.
   */
  function download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** Convert `apps` to CSV text (one row per application) for Excel or Google Sheets. */
  function toCSV() {
    const cols = ["company", "role", "status", "priority", "location", "salary", "url",
      "appliedDate", "followUpDate", "deadline", "contact", "tags", "notes"];
    // Format one value as a CSV cell.
    const cell = (v) => {
      let s = Array.isArray(v) ? v.join("; ") : String(v ?? "");
      // Spreadsheets run a cell starting with = + - @ as a formula. Prefixing
      // an apostrophe forces it to be plain text ("CSV/formula injection" defence).
      if (/^[=+\-@\t\r\n]/.test(s)) s = "'" + s;
      // CSV rule: a cell containing a comma, quote or line break is wrapped in
      // quotes, and any quote inside it is doubled ("" means one literal ").
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    // Leading BOM so Excel reads the file as UTF-8 (en dashes, accents).
    return "﻿" + [cols.join(","), ...apps.map((a) =>
      cols.map((c) => cell(c === "status" ? COLUMN_BY_ID[a.status].title : a[c])).join(","))].join("\r\n");
  }

  /**
   * Add 7 made-up applications (one or more per column) so a new user can try
   * the board. Dates are relative to today (d(-9) = 9 days ago), so the sample
   * always shows a mix of recent, overdue and upcoming dates.
   */
  function loadSample() {
    const d = localISO;
    const sample = [
      { company: "Northwind Labs", role: "Frontend Engineer", status: "wishlist", priority: "high", location: "Remote", deadline: d(2), tags: ["react", "remote"], checklist: { research: true } },
      { company: "Blue Harbor Bank", role: "Software Engineer II", status: "wishlist", priority: "low", location: "Chicago, IL", tags: ["fintech"] },
      { company: "Acme Robotics", role: "Full-Stack Developer", status: "applied", priority: "medium", location: "Austin, TX", salary: "$115k–$135k", appliedDate: d(-9), followUpDate: d(-1), contact: "Jordan Lee (recruiter)", tags: ["referral"], checklist: { research: true, resume: true, cover: true, submitted: true } },
      { company: "Greenleaf Health", role: "Product Engineer", status: "applied", priority: "medium", location: "Hybrid · Denver", appliedDate: d(-3), followUpDate: d(7), checklist: { resume: true, submitted: true } },
      { company: "Orbit Analytics", role: "Data Engineer", status: "interview", priority: "high", location: "Remote", salary: "$140k", appliedDate: d(-20), followUpDate: d(2), notes: "Technical screen passed. Onsite loop scheduled — prep system design.", tags: ["data", "remote"], checklist: { research: true, resume: true, cover: true, submitted: true, followup: true } },
      { company: "Cobalt Studio", role: "UI Engineer", status: "offer", priority: "high", location: "Seattle, WA", salary: "$150k + equity", appliedDate: d(-35), notes: "Offer deadline in 1 week. Negotiate start date.", checklist: { research: true, resume: true, cover: true, submitted: true, followup: true, thankyou: true } },
      { company: "Pinecrest Media", role: "Web Developer", status: "rejected", priority: "low", appliedDate: d(-28), notes: "Position filled internally.", checklist: { resume: true, submitted: true } },
    ].map((s) => {
      // Fake a believable timeline for each sample, based on how far along it is.
      const history = [{ status: "wishlist", at: new Date(Date.now() - 40 * 86400000).toISOString() }];
      if (s.status !== "wishlist") history.push({ status: "applied", at: new Date(s.appliedDate + "T10:00:00").toISOString() });
      if (s.status === "interview" || s.status === "offer") history.push({ status: "interview", at: new Date(Date.now() - 10 * 86400000).toISOString() });
      if (s.status === "offer" || s.status === "rejected") history.push({ status: s.status, at: new Date(Date.now() - 2 * 86400000).toISOString() });
      return normalize({ ...s, history });
    });
    apps.push(...sample);
    const saved = save();
    render();
    if (saved) toast(`Added ${sample.length} sample applications`);
  }

  // ---------- Toast & confetti ----------
  let toastTimer;
  /**
   * Show a short message at the bottom of the screen that hides itself.
   * Optionally adds a button (e.g. "Undo") that runs `onAction` when clicked.
   * Only one toast shows at a time: a new one replaces the old one and restarts the timer.
   */
  function toast(message, actionLabel, onAction) {
    const el = $("#toast");
    el.innerHTML = `<span>${esc(message)}</span>${actionLabel ? `<button type="button">${esc(actionLabel)}</button>` : ""}`;
    el.hidden = false;
    if (actionLabel) el.querySelector("button").onclick = () => { onAction(); el.hidden = true; };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, actionLabel ? 6000 : 2500); // longer when there's a button to press
  }

  /**
   * Confetti when an application reaches "Offer" 🎉
   * Creates 80 small colored divs above the screen and animates each one
   * falling and spinning with the Web Animations API (element.animate),
   * then removes it when its animation finishes.
   */
  function celebrate() {
    // Respect the operating system's "reduce motion" accessibility setting.
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const colors = ["#3b5bdb", "#2b8a3e", "#e67700", "#ae3ec9", "#f03e3e"];
    for (let i = 0; i < 80; i++) {
      const p = document.createElement("div");
      const size = 6 + Math.random() * 6;
      Object.assign(p.style, {
        position: "fixed", left: `${Math.random() * 100}vw`, top: "-12px",
        width: `${size}px`, height: `${size * 0.6}px`, zIndex: 100, pointerEvents: "none",
        background: colors[i % colors.length], borderRadius: "2px",
      });
      document.body.appendChild(p);
      p.animate([
        { transform: "translateY(0) rotate(0)", opacity: 1 },
        { transform: `translateY(${80 + Math.random() * 30}vh) translateX(${(Math.random() - 0.5) * 200}px) rotate(${Math.random() * 720}deg)`, opacity: 0 },
      ], { duration: 1800 + Math.random() * 1200, easing: "cubic-bezier(.2,.6,.4,1)" }).onfinish = () => p.remove();
    }
  }

  // ---------- Sync across tabs ----------
  // The "storage" event fires in OTHER tabs of this site whenever one tab
  // writes to localStorage. Reloading `apps` keeps every open tab showing the same board.
  window.addEventListener("storage", (e) => {
    if (e.key !== STORAGE_KEY) return;
    const fresh = load();
    if (!fresh) return; // the other tab wrote something unreadable: keep showing what we have
    apps = fresh;
    if (dialog.open && editingId && !apps.some((a) => a.id === editingId)) {
      dialog.close();
      toast("This application was deleted in another tab");
    }
    render();
  });

  // ---------- Start ----------
  // Load saved data and draw the board for the first time. This sits at the
  // bottom because `const` helpers like str() above can't be used before the
  // line that defines them has run.
  apps = load() || []; // unreadable data was set aside by load(); start with an empty board
  render();
})();

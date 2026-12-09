/* EAT — Employment Application Tracker
 * A Kanban board for job applications. Everything is stored in the browser's
 * localStorage; use the ⋯ menu to export/import a JSON backup.
 */
(() => {
  "use strict";

  const STORAGE_KEY = "eat.applications.v1";

  const COLUMNS = [
    { id: "wishlist", title: "Wishlist", color: "var(--c-wishlist)" },
    { id: "applied", title: "Applied", color: "var(--c-applied)" },
    { id: "interview", title: "Interviewing", color: "var(--c-interview)" },
    { id: "offer", title: "Offer", color: "var(--c-offer)" },
    { id: "rejected", title: "Rejected / Closed", color: "var(--c-rejected)" },
  ];
  // Null-prototype so keys like "constructor" or "__proto__" are not mistaken for columns.
  const COLUMN_BY_ID = Object.assign(Object.create(null), Object.fromEntries(COLUMNS.map((c) => [c.id, c])));
  const PRIORITIES = ["low", "medium", "high"];
  const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

  const CHECKLIST = [
    { id: "research", label: "Researched company" },
    { id: "resume", label: "Tailored résumé" },
    { id: "cover", label: "Cover letter" },
    { id: "submitted", label: "Application submitted" },
    { id: "followup", label: "Follow-up sent" },
    { id: "thankyou", label: "Thank-you note sent" },
  ];

  // ---------- State ----------
  let apps = []; // loaded at the bottom, once every helper is defined
  let editingId = null;
  const undoStack = [];

  function load() {
    let raw = null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
      return raw ? normalizeAll(JSON.parse(raw)) : [];
    } catch (err) {
      // Keep the unreadable data aside so a later save() can't silently destroy it.
      console.error("Could not read saved applications", err);
      try { if (raw) localStorage.setItem(`${STORAGE_KEY}.unreadable-${Date.now()}`, raw); } catch { /* ignore */ }
      return [];
    }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(apps));
      return true;
    } catch (err) {
      console.error("Could not save applications", err);
      toast("Could not save: browser storage is full or blocked. Export a backup.");
      return false;
    }
  }

  /** Turn any parsed JSON into a clean, de-duplicated list of applications. */
  function normalizeAll(data) {
    if (!Array.isArray(data)) throw new Error("Expected a JSON array of applications");
    const seen = new Set();
    const out = [];
    for (const item of data) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const app = normalize(item);
      if (seen.has(app.id)) app.id = uid();
      seen.add(app.id);
      out.push(app);
    }
    return out;
  }

  const str = (v, max = 5000) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "");
  const isoDate = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)) ? v : "");
  const isoTime = (v, fallback) => (typeof v === "string" && !isNaN(Date.parse(v)) ? v : fallback);
  const isStatus = (s) => typeof s === "string" && Object.hasOwn(COLUMN_BY_ID, s);

  function normalize(a) {
    const now = new Date().toISOString();
    const status = isStatus(a.status) ? a.status : "wishlist";
    const history = (Array.isArray(a.history) ? a.history : [])
      .filter((h) => h && typeof h === "object" && isStatus(h.status))
      .map((h) => ({ status: h.status, at: isoTime(h.at, now) }));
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
      history: history.length ? history : [{ status, at: now }],
      createdAt: isoTime(a.createdAt, now),
      updatedAt: isoTime(a.updatedAt, now),
    };
  }

  function uid() {
    return (crypto.randomUUID && crypto.randomUUID()) ||
      Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  // ---------- Helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);

  function esc(str) {
    return String(str ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[c]);
  }

  /** YYYY-MM-DD in the user's local time zone, `offsetDays` from today. */
  function localISO(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  const todayISO = () => localISO(0);

  function fmtDate(iso) {
    if (!iso) return "";
    const d = iso.length === 10 ? new Date(iso + "T00:00:00") : new Date(iso);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined });
  }

  function fmtDateTime(iso) {
    return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }

  function daysSince(isoDate) {
    if (!isoDate) return null;
    const ms = new Date(todayISO() + "T00:00:00") - new Date(isoDate + "T00:00:00");
    return Math.round(ms / 86400000);
  }

  function safeUrl(url) {
    try {
      const u = new URL(url);
      return u.protocol === "http:" || u.protocol === "https:" ? u.href : "";
    } catch {
      return "";
    }
  }

  function isOverdue(a) {
    return !!a.followUpDate && a.followUpDate <= todayISO() &&
      (a.status === "applied" || a.status === "interview");
  }

  function setStatus(app, status) {
    if (app.status === status) return;
    app.status = status;
    app.history.push({ status, at: new Date().toISOString() });
    markApplied(app);
    app.updatedAt = new Date().toISOString();
  }

  function markApplied(app) {
    if (app.status !== "applied") return;
    if (!app.appliedDate) app.appliedDate = todayISO();
    app.checklist.submitted = true;
  }

  // ---------- Rendering ----------
  const board = $("#board");
  const searchEl = $("#search");
  const priorityEl = $("#priorityFilter");

  function matchesFilters(a) {
    const q = searchEl.value.trim().toLowerCase();
    const p = priorityEl.value;
    if (p && a.priority !== p) return false;
    if (!q) return true;
    return [a.company, a.role, a.location, a.contact, a.notes, a.tags.join(" ")]
      .join(" ").toLowerCase().includes(q);
  }

  function render() {
    renderStats();
    const visible = apps.filter(matchesFilters);
    const scroll = {};
    board.querySelectorAll(".column-body").forEach((b) => { scroll[b.dataset.dropzone] = b.scrollTop; });

    board.innerHTML = COLUMNS.map((col) => {
      const items = visible.filter((a) => a.status === col.id);
      return `
        <section class="column" data-status="${col.id}" style="--col-color:${col.color}" aria-label="${esc(col.title)}">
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
  }

  function cardHTML(a) {
    const col = COLUMN_BY_ID[a.status];
    const idx = COLUMNS.indexOf(col);
    const done = CHECKLIST.filter((c) => a.checklist[c.id]).length;
    const pct = Math.round((done / CHECKLIST.length) * 100);
    const meta = [];

    if (a.location) meta.push(`📍 ${esc(a.location)}`);
    if (a.salary) meta.push(`💰 ${esc(a.salary)}`);
    if (a.appliedDate) {
      const d = daysSince(a.appliedDate);
      meta.push(`📨 ${fmtDate(a.appliedDate)}${d > 0 ? ` (${d}d ago)` : ""}`);
    }
    if (a.deadline && a.status === "wishlist") {
      const d = -daysSince(a.deadline);
      const cls = d <= 3 ? ' class="overdue"' : "";
      meta.push(`<span${cls}>⏳ Due ${fmtDate(a.deadline)}</span>`);
    }
    if (a.followUpDate && (a.status === "applied" || a.status === "interview")) {
      meta.push(isOverdue(a)
        ? `<span class="overdue">🔔 Follow up ${a.followUpDate === todayISO() ? "today" : "overdue"}</span>`
        : `🔔 ${fmtDate(a.followUpDate)}`);
    }
    const link = safeUrl(a.url);

    return `
      <article class="card" draggable="true" tabindex="0" data-id="${esc(a.id)}"
        style="--col-color:${col.color}" aria-label="${esc(a.company)}, ${esc(a.role)}">
        <div class="card-top">
          <div class="company">${esc(a.company)}</div>
          <span class="prio ${a.priority}">${a.priority}</span>
        </div>
        <div class="role">${esc(a.role)}</div>
        ${meta.length ? `<div class="meta">${meta.map((m) => `<span>${m}</span>`).join("")}</div>` : ""}
        ${a.tags.length ? `<div class="tags">${a.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}
        <div class="progress" title="Checklist: ${done} of ${CHECKLIST.length}">
          <div class="progress-bar"><span style="width:${pct}%"></span></div>
          <span>${done}/${CHECKLIST.length}</span>
        </div>
        <div class="card-actions">
          <button class="icon-btn" data-move="-1" ${idx === 0 ? "disabled" : ""} aria-label="Move to ${idx > 0 ? esc(COLUMNS[idx - 1].title) : ""}" title="Move left">◀</button>
          ${link ? `<a class="icon-btn" href="${esc(link)}" target="_blank" rel="noopener noreferrer" title="Open job posting">🔗 Posting</a>` : "<span></span>"}
          <button class="icon-btn" data-move="1" ${idx === COLUMNS.length - 1 ? "disabled" : ""} aria-label="Move to ${idx < COLUMNS.length - 1 ? esc(COLUMNS[idx + 1].title) : ""}" title="Move right">▶</button>
        </div>
      </article>`;
  }

  function renderStats() {
    const total = apps.length;
    const count = (s) => apps.filter((a) => a.status === s).length;
    const submittedApps = apps.filter((a) => a.status !== "wishlist");
    const submitted = submittedApps.length;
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
  let dragId = null;
  const marker = document.createElement("div");
  marker.className = "drop-marker";

  board.addEventListener("dragstart", (e) => {
    const card = e.target instanceof Element ? e.target.closest(".card") : null;
    if (!card) return;
    dragId = card.dataset.id;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragId);
    requestAnimationFrame(() => card.classList.add("dragging"));
  });

  function endDrag() {
    dragId = null;
    marker.remove();
    board.querySelectorAll(".dragging, .drag-over").forEach((el) =>
      el.classList.remove("dragging", "drag-over"));
  }
  // dragend may fire on a card that render() already detached, so listen on document.
  document.addEventListener("dragend", endDrag);

  board.addEventListener("dragover", (e) => {
    if (!dragId) return;
    const column = e.target.closest(".column");
    if (!column) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    board.querySelectorAll(".drag-over").forEach((el) => el !== column && el.classList.remove("drag-over"));
    column.classList.add("drag-over");

    const body = column.querySelector(".column-body");
    const after = cardAfter(body, e.clientY);
    if (after) body.insertBefore(marker, after);
    else body.appendChild(marker);
  });

  board.addEventListener("dragleave", (e) => {
    const column = e.target.closest(".column");
    if (column && !column.contains(e.relatedTarget)) {
      column.classList.remove("drag-over");
    }
  });

  board.addEventListener("drop", (e) => {
    const column = e.target.closest(".column");
    if (!column || !dragId) return;
    e.preventDefault();
    const next = marker.parentNode ? marker.nextElementSibling : null;
    const beforeId = next && next.classList.contains("card") ? next.dataset.id : null;
    const id = dragId;
    endDrag();
    moveApp(id, column.dataset.status, beforeId);
  });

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
    const [app] = apps.splice(from, 1);
    setStatus(app, status);

    let to = beforeId ? apps.findIndex((a) => a.id === beforeId) : -1;
    if (to < 0) {
      const lastInCol = apps.map((a) => a.status).lastIndexOf(status);
      to = lastInCol < 0 ? apps.length : lastInCol + 1;
    }
    apps.splice(to, 0, app);
    return app;
  }

  /** Move an app (drag, buttons, keyboard) and announce it. */
  function moveApp(id, status, beforeId = null) {
    const prevStatus = apps.find((a) => a.id === id)?.status;
    const app = placeApp(id, status, beforeId);
    if (!app) return;
    save();
    render();
    if (prevStatus !== status) {
      toast(`Moved ${app.company} to ${COLUMN_BY_ID[status].title}`);
      if (status === "offer") celebrate();
    }
  }

  // ---------- Board clicks / keyboard ----------
  board.addEventListener("click", (e) => {
    const moveBtn = e.target.closest("[data-move]");
    const addBtn = e.target.closest("[data-add]");
    const card = e.target.closest(".card");

    if (addBtn) return openEditor(null, addBtn.dataset.add);
    if (e.target.closest("a")) return; // let links open normally
    if (moveBtn && card) {
      const app = apps.find((a) => a.id === card.dataset.id);
      if (!app) return;
      const idx = COLUMNS.findIndex((c) => c.id === app.status) + Number(moveBtn.dataset.move);
      if (COLUMNS[idx]) moveApp(app.id, COLUMNS[idx].id);
      focusCard(app.id);
      return;
    }
    if (card) openEditor(card.dataset.id);
  });

  board.addEventListener("keydown", (e) => {
    const card = e.target.closest(".card");
    if (!card || e.target !== card) return;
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
      const neighbor = card.nextElementSibling?.dataset.id || card.previousElementSibling?.dataset.id;
      deleteApp(app.id);
      if (neighbor) focusCard(neighbor);
    }
  });

  function focusCard(id) {
    const el = board.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
    if (el) el.focus();
    return !!el;
  }

  // ---------- Editor dialog ----------
  const dialog = $("#editor");
  const form = $("#editorForm");
  const statusSelect = $("#statusSelect");

  statusSelect.innerHTML = COLUMNS.map((c) => `<option value="${c.id}">${esc(c.title)}</option>`).join("");
  $("#checklistItems").innerHTML = CHECKLIST.map((c) =>
    `<label><input type="checkbox" name="check_${c.id}" /> ${esc(c.label)}</label>`).join("");

  function openEditor(id, defaultStatus = "wishlist") {
    editingId = id;
    const app = id ? apps.find((a) => a.id === id) : null;
    form.reset();
    $("#editorTitle").textContent = app ? `${app.company} — ${app.role}` : "New application";
    $("#deleteBtn").hidden = !app;

    const v = app || { status: defaultStatus, priority: "medium", tags: [], checklist: {} };
    for (const name of ["company", "role", "status", "priority", "location", "salary", "url",
      "appliedDate", "followUpDate", "deadline", "contact", "notes"]) {
      form.elements[name].value = v[name] || (name === "priority" ? "medium" : "");
    }
    form.elements.tags.value = (v.tags || []).join(", ");
    for (const c of CHECKLIST) form.elements[`check_${c.id}`].checked = !!v.checklist[c.id];

    const historyWrap = $("#historyWrap");
    historyWrap.hidden = !app;
    if (app) {
      $("#historyList").innerHTML = app.history.map((h) =>
        `<li>${esc(COLUMN_BY_ID[h.status]?.title || h.status)} — <time>${fmtDateTime(h.at)}</time></li>`).join("");
    }

    dialog.showModal();
    form.elements.company.focus();
  }

  // "   " passes `required`, so flag whitespace-only names as invalid too.
  for (const name of ["company", "role"]) {
    form.elements[name].addEventListener("input", (e) =>
      e.target.setCustomValidity(e.target.value.trim() ? "" : "Please fill in this field."));
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = form.elements;
    const company = f.company.value.trim();
    const role = f.role.value.trim();
    f.company.setCustomValidity(company ? "" : "Please fill in this field.");
    f.role.setCustomValidity(role ? "" : "Please fill in this field.");
    if (!form.reportValidity()) return;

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
      tags: f.tags.value.split(",").map((t) => t.trim()).filter(Boolean),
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
      const statusChanged = app.status !== status;
      // Run through normalize so typed values get the same limits as imported ones.
      Object.assign(app, normalize({ ...app, ...fields }), { updatedAt: new Date().toISOString() });
      if (statusChanged) {
        placeApp(app.id, status);
        if (status === "offer") celebrate();
      }
      savedId = app.id;
      toast(`Saved ${app.company}`);
    } else {
      const app = normalize({ ...fields, status, history: [{ status, at: new Date().toISOString() }] });
      markApplied(app);
      apps.push(app);
      placeApp(app.id, status); // end of its column
      savedId = app.id;
      toast(`Added ${app.company}`);
    }
    save();
    dialog.close();
    render();
    focusCard(savedId);
  });

  // Close on a backdrop click only if the press also started on the backdrop
  // (dragging a text selection out of an input must not discard edits).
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

  function deleteApp(id) {
    const idx = apps.findIndex((a) => a.id === id);
    if (idx < 0) return;
    const [app] = apps.splice(idx, 1);
    const entry = { app, idx };
    undoStack.push(entry);
    if (undoStack.length > 20) undoStack.shift();
    save();
    render();
    toast(`Deleted ${app.company}`, "Undo", () => {
      const i = undoStack.indexOf(entry);
      if (i < 0) return;
      undoStack.splice(i, 1);
      if (apps.some((a) => a.id === app.id)) app.id = uid(); // re-added meanwhile (import/other tab)
      apps.splice(Math.min(entry.idx, apps.length), 0, app);
      save();
      render();
      focusCard(app.id);
    });
  }

  // ---------- Toolbar ----------
  $("#addBtn").addEventListener("click", () => openEditor(null));
  searchEl.addEventListener("input", render);
  priorityEl.addEventListener("change", render);

  document.addEventListener("keydown", (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) ||
      document.activeElement?.isContentEditable;
    if (dialog.open || typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "n") { e.preventDefault(); openEditor(null); }
    if (e.key === "/") { e.preventDefault(); searchEl.focus(); }
  });

  const menuBtn = $("#menuBtn");
  const menuList = $("#menuList");
  menuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    menuList.hidden = !menuList.hidden;
    menuBtn.setAttribute("aria-expanded", String(!menuList.hidden));
  });
  document.addEventListener("click", () => {
    menuList.hidden = true;
    menuBtn.setAttribute("aria-expanded", "false");
  });

  menuList.addEventListener("click", (e) => {
    const action = e.target.closest("[data-action]")?.dataset.action;
    if (action === "export-json") download(`eat-backup-${todayISO()}.json`, JSON.stringify(apps, null, 2), "application/json");
    if (action === "export-csv") download(`eat-applications-${todayISO()}.csv`, toCSV(), "text/csv");
    if (action === "import-json") $("#importFile").click();
    if (action === "sample") loadSample();
    if (action === "clear" && apps.length && confirm(`Delete all ${apps.length} applications? Export a backup first if you want to keep them.`)) {
      apps = [];
      save();
      render();
      toast("All applications deleted");
    }
  });

  $("#importFile").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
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

    const previous = apps;
    let added = incoming.length;
    if (mode === "replace") apps = incoming;
    else {
      const ids = new Set(apps.map((a) => a.id));
      const fresh = incoming.filter((a) => !ids.has(a.id));
      added = fresh.length;
      apps = [...apps, ...fresh];
    }
    if (!save()) { apps = previous; return; }
    render();
    const skipped = incoming.length - added;
    toast(`Imported ${added} application${added === 1 ? "" : "s"}${skipped ? ` (${skipped} already on the board)` : ""}`);
  });

  function download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function toCSV() {
    const cols = ["company", "role", "status", "priority", "location", "salary", "url",
      "appliedDate", "followUpDate", "deadline", "contact", "tags", "notes"];
    const cell = (v) => {
      let s = Array.isArray(v) ? v.join("; ") : String(v ?? "");
      if (/^[=+\-@\t\r\n]/.test(s)) s = "'" + s; // avoid spreadsheet formula injection
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    // Leading BOM so Excel reads the file as UTF-8 (en dashes, accents).
    return "﻿" + [cols.join(","), ...apps.map((a) =>
      cols.map((c) => cell(c === "status" ? COLUMN_BY_ID[a.status].title : a[c])).join(","))].join("\r\n");
  }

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
      const history = [{ status: "wishlist", at: new Date(Date.now() - 40 * 86400000).toISOString() }];
      if (s.status !== "wishlist") history.push({ status: "applied", at: new Date(s.appliedDate + "T10:00:00").toISOString() });
      if (s.status === "interview" || s.status === "offer") history.push({ status: "interview", at: new Date(Date.now() - 10 * 86400000).toISOString() });
      if (s.status === "offer" || s.status === "rejected") history.push({ status: s.status, at: new Date(Date.now() - 2 * 86400000).toISOString() });
      return normalize({ ...s, history });
    });
    apps.push(...sample);
    save();
    render();
    toast(`Added ${sample.length} sample applications`);
  }

  // ---------- Toast & confetti ----------
  let toastTimer;
  function toast(message, actionLabel, onAction) {
    const el = $("#toast");
    el.innerHTML = `<span>${esc(message)}</span>${actionLabel ? `<button type="button">${esc(actionLabel)}</button>` : ""}`;
    el.hidden = false;
    if (actionLabel) el.querySelector("button").onclick = () => { onAction(); el.hidden = true; };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, actionLabel ? 6000 : 2500);
  }

  function celebrate() {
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

  // Sync across tabs
  window.addEventListener("storage", (e) => {
    if (e.key !== STORAGE_KEY) return;
    apps = load();
    if (dialog.open && editingId && !apps.some((a) => a.id === editingId)) {
      dialog.close();
      toast("This application was deleted in another tab");
    }
    render();
  });

  apps = load();
  render();
})();

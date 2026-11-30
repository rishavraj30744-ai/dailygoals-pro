(() => {
  "use strict";

  const THEMES = ["midnight", "daylight", "emerald", "royal"];
  const CATEGORIES = ["Work", "Study", "Health", "Personal", "Finance", "Other"];
  const PRIORITY_ORDER = { High: 0, Medium: 1, Low: 2 };
  const RING_CIRCUMFERENCE = 2 * Math.PI * 104;

  const state = {
    goals: [],
    history: {},
    settings: {
      theme: "midnight",
      user_name: "Achiever",
      sound_enabled: true,
      daily_target: 5,
    },
    stats: {},
    currentView: "dashboard",
    filterStatus: "All",
    filterCategory: "All",
    sortBy: "deadline",
    searchQuery: "",
    focus: {
      totalSeconds: 25 * 60,
      remainingSeconds: 25 * 60,
      running: false,
      timerId: null,
    },
  };

  // --- Utilities ---
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getStatus(goal) {
    if (goal.completed) return "completed";
    if (goal.incorrect) return "missed";
    return "active";
  }

  function formatCountdown(deadlineStr) {
    if (!deadlineStr) return { text: "No deadline", cls: "" };
    const dt = new Date(deadlineStr);
    if (Number.isNaN(dt.getTime())) return { text: "Invalid deadline", cls: "" };
    const diffSec = Math.floor((dt.getTime() - Date.now()) / 1000);
    if (diffSec <= 0) return { text: "Deadline passed", cls: "missed" };
    const days = Math.floor(diffSec / 86400);
    const hours = Math.floor((diffSec % 86400) / 3600);
    const mins = Math.floor((diffSec % 3600) / 60);
    let text;
    if (days > 0) text = `⏱ ${days}d ${hours}h left`;
    else if (hours > 0) text = `⏱ ${hours}h ${mins}m left`;
    else text = `⚠ ${Math.max(1, mins)}m left`;
    return { text, cls: diffSec <= 7200 ? "urgent" : "" };
  }

  function formatMMSS(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function playChime(type = "success") {
    if (!state.settings.sound_enabled) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const notes = type === "focus" ? [523.25, 659.25, 783.99, 1046.5] : [587.33, 880];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        const start = ctx.currentTime + idx * 0.09;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.3);
      });
    } catch (_) {
      // Ignore audio restrictions
    }
  }

  function showToast(message, variant = "info") {
    const container = document.getElementById("toastContainer");
    const el = document.createElement("div");
    el.className = `toast ${variant}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transform = "translateY(6px)";
      el.style.transition = "all 0.2s ease";
      setTimeout(() => el.remove(), 220);
    }, 3000);
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function applyServerState(payload) {
    if (!payload) return;
    state.goals = payload.goals || [];
    state.history = payload.history || {};
    state.settings = payload.settings || state.settings;
    state.stats = payload.stats || {};
    document.documentElement.setAttribute("data-theme", state.settings.theme || "midnight");
    renderAll();
  }

  async function loadInitialState() {
    try {
      const data = await api("/api/state");
      applyServerState(data);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  // --- Navigation & Header ---
  function switchView(viewName) {
    state.currentView = viewName;
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });
    document.querySelectorAll(".view").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `view-${viewName}`);
    });
    renderTopbar();
  }

  function renderTopbar() {
    const now = new Date();
    const hour = now.getHours();
    const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
    const dateStr = now.toLocaleDateString(undefined, {
      weekday: "long",
      month: "short",
      day: "numeric",
      year: "numeric",
    });

    const titles = {
      dashboard: [`${greeting}, ${state.settings.user_name || "Achiever"}`, `${dateStr} • Here is your daily execution snapshot`],
      goals: ["My Goals", "Organize priorities, subtasks, and deadlines"],
      habits: ["Daily Habits", "Track recurring habits across the last 7 days"],
      analytics: ["Performance Analytics", "Deep insights into consistency, focus, and categories"],
      focus: ["Focus Studio", "Distraction-free Pomodoro sprints linked to your goals"],
      settings: ["Settings & Backup", "Customize themes, daily targets, and data backups"],
    };
    const [h, sub] = titles[state.currentView] || titles.dashboard;
    document.getElementById("pageHeading").textContent = h;
    document.getElementById("pageSub").textContent = sub;
  }

  // --- Rendering ---
  function renderAll() {
    renderTopbar();
    renderSidebarStats();
    renderDashboard();
    renderGoalsGrid();
    renderHabitsMatrix();
    renderAnalytics();
    renderFocusStudio();
    renderSettingsView();
  }

  function renderSidebarStats() {
    const st = state.stats;
    document.getElementById("navActiveBadge").textContent = st.active ?? 0;
    document.getElementById("sidebarLevel").textContent = `Level ${st.level ?? 1}`;
    document.getElementById("sidebarStreak").textContent = `🔥 ${st.streak ?? 0}d`;
    const pct = Math.min(100, Math.round(((st.xp_in_level ?? 0) / (st.xp_next_level || 200)) * 100));
    document.getElementById("sidebarXpFill").style.width = `${pct}%`;
    document.getElementById("sidebarXpSub").textContent = `${st.xp_in_level ?? 0} / ${st.xp_next_level || 200} XP • ${st.xp ?? 0} total`;
  }

  function renderDashboard() {
    const st = state.stats;
    document.getElementById("kpiCompletionPct").textContent = `${st.completion_rate ?? 0}%`;
    document.getElementById("kpiCompletionMeta").textContent = `${st.completed ?? 0} of ${st.total ?? 0} goals done`;
    document.getElementById("kpiStreak").textContent = `${st.streak ?? 0} Day${st.streak === 1 ? "" : "s"}`;
    document.getElementById("kpiDailyHabitsMeta").textContent = `${st.daily_done ?? 0} / ${st.daily_total ?? 0} daily habits done`;
    document.getElementById("kpiActive").textContent = String(st.active ?? 0);
    document.getElementById("kpiMissedMeta").textContent = `${st.missed ?? 0} missed deadline${st.missed === 1 ? "" : "s"}`;
    document.getElementById("kpiFocusMins").textContent = `${st.today_focus_minutes ?? 0}m`;
    document.getElementById("kpiFocusSessions").textContent = `${st.today_focus_sessions ?? 0} session${st.today_focus_sessions === 1 ? "" : "s"} today`;

    // Priority Queue (active goals sorted by priority then deadline)
    const queue = [...state.goals]
      .filter((g) => !g.completed)
      .sort((a, b) => {
        if (a.incorrect !== b.incorrect) return a.incorrect ? 1 : -1;
        const pa = PRIORITY_ORDER[a.priority] ?? 1;
        const pb = PRIORITY_ORDER[b.priority] ?? 1;
        if (pa !== pb) return pa - pb;
        return (a.deadline || "").localeCompare(b.deadline || "");
      })
      .slice(0, 6);

    const listEl = document.getElementById("dashPriorityList");
    if (!queue.length) {
      listEl.innerHTML = `<div class="empty-state">All caught up! Add a new goal above or check your completed wins.</div>`;
    } else {
      listEl.innerHTML = queue
        .map((g) => {
          const isMissed = g.incorrect;
          const rem = isMissed ? { text: "Missed", cls: "missed" } : formatCountdown(g.deadline);
          return `
            <div class="compact-goal-item">
              <button class="check-circle ${isMissed ? "missed" : ""}" data-action="toggle" data-id="${escapeHtml(g.id)}" title="${isMissed ? "Mark complete" : "Complete goal"}">${isMissed ? "✕" : ""}</button>
              <span class="compact-goal-name">${escapeHtml(g.name)}</span>
              <span class="badge badge-${escapeHtml(g.priority)}">${escapeHtml(g.priority)}</span>
              <span class="deadline-txt ${rem.cls}">${escapeHtml(rem.text)}</span>
            </div>
          `;
        })
        .join("");
    }

    renderDonutSvg("dashDonutContainer", 168);
    renderWeeklyBarSvg("dashWeeklyChart", 190);
    populateFocusSelects();
  }

  function getFilteredGoals() {
    const q = state.searchQuery.trim().toLowerCase();
    const list = state.goals.filter((g) => {
      const st = getStatus(g);
      if (state.filterStatus === "Active" && st !== "active") return false;
      if (state.filterStatus === "Completed" && st !== "completed") return false;
      if (state.filterStatus === "Missed" && st !== "missed") return false;
      if (state.filterCategory !== "All" && g.category !== state.filterCategory) return false;
      if (q && !g.name.toLowerCase().includes(q) && !(g.notes || "").toLowerCase().includes(q)) return false;
      return true;
    });

    list.sort((a, b) => {
      if (state.sortBy === "priority") {
        return (PRIORITY_ORDER[a.priority] ?? 1) - (PRIORITY_ORDER[b.priority] ?? 1) || Number(a.completed) - Number(b.completed);
      }
      if (state.sortBy === "newest") {
        return (b.created_at || "").localeCompare(a.created_at || "");
      }
      if (state.sortBy === "name") {
        return a.name.localeCompare(b.name);
      }
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      if (a.incorrect !== b.incorrect) return a.incorrect ? 1 : -1;
      return (a.deadline || "9999").localeCompare(b.deadline || "9999");
    });
    return list;
  }

  function renderGoalsGrid() {
    const grid = document.getElementById("goalsGrid");
    const items = getFilteredGoals();
    if (!items.length) {
      const msg = state.goals.length
        ? "No goals match your current search or filter."
        : "No goals created yet. Click '+ New Goal' to plan your day!";
      grid.innerHTML = `<div class="panel empty-state" style="grid-column: 1 / -1;">${msg}</div>`;
      return;
    }

    grid.innerHTML = items
      .map((g) => {
        const st = getStatus(g);
        const checkClass = st === "completed" ? "done" : st === "missed" ? "missed" : "";
        const checkMark = st === "completed" ? "✓" : st === "missed" ? "✕" : "";

        let deadlineHtml = "";
        if (st === "completed") {
          const doneTime = g.completed_at
            ? new Date(g.completed_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
            : "";
          deadlineHtml = `<span class="deadline-txt done">✓ Completed ${doneTime}</span>`;
        } else if (st === "missed") {
          deadlineHtml = `<span class="deadline-txt missed">✕ Deadline missed</span>`;
        } else {
          const rem = formatCountdown(g.deadline);
          deadlineHtml = `<span class="deadline-txt ${rem.cls}" data-countdown-id="${escapeHtml(g.id)}">${escapeHtml(rem.text)}</span>`;
        }

        const subtasksHtml = (g.subtasks || []).length
          ? `<div class="subtask-list">
              ${g.subtasks
                .map(
                  (sub) => `
                  <label class="subtask-item ${sub.done ? "done" : ""}" data-action="subtask" data-id="${escapeHtml(g.id)}" data-subid="${escapeHtml(sub.id)}">
                    <input type="checkbox" ${sub.done ? "checked" : ""} />
                    <span>${escapeHtml(sub.title)}</span>
                  </label>`
                )
                .join("")}
            </div>`
          : "";

        return `
          <article class="goal-card status-${st} prio-${escapeHtml(g.priority)}">
            <div class="goal-card-top">
              <button class="check-circle ${checkClass}" data-action="toggle" data-id="${escapeHtml(g.id)}" title="Toggle completion">${checkMark}</button>
              <div class="goal-title-wrap">
                <div class="goal-title ${st === "completed" ? "done" : ""}">${escapeHtml(g.name)}</div>
                ${g.notes ? `<div class="goal-notes">${escapeHtml(g.notes)}</div>` : ""}
              </div>
              <div class="card-actions">
                ${st !== "active" ? `<button class="icon-btn" data-action="retry" data-id="${escapeHtml(g.id)}" title="Restart timer">↻</button>` : ""}
                <button class="icon-btn" data-action="edit" data-id="${escapeHtml(g.id)}" title="Edit goal">✎</button>
                <button class="icon-btn danger" data-action="delete" data-id="${escapeHtml(g.id)}" title="Delete goal">🗑</button>
              </div>
            </div>
            ${subtasksHtml}
            <div class="goal-meta-row">
              <div class="badge-group">
                <span class="badge badge-cat">${escapeHtml(g.category)}</span>
                <span class="badge badge-${escapeHtml(g.priority)}">${escapeHtml(g.priority)}</span>
                ${g.is_daily ? `<span class="badge badge-daily">🔁 Daily</span>` : ""}
                ${g.focus_minutes > 0 ? `<span class="badge badge-Low">⚡ ${g.focus_minutes}m</span>` : ""}
              </div>
              ${deadlineHtml}
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderHabitsMatrix() {
    const container = document.getElementById("habitsMatrixContainer");
    const habits = state.goals.filter((g) => g.is_daily);
    if (!habits.length) {
      container.innerHTML = `<div class="empty-state">No daily habits yet. Click "+ Add Daily Habit" to track daily routines!</div>`;
      return;
    }

    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      days.push({
        iso: d.toISOString().slice(0, 10),
        label: i === 0 ? "Today" : d.toLocaleDateString(undefined, { weekday: "short" }),
        isToday: i === 0,
      });
    }

    container.innerHTML = `
      <table class="habits-table">
        <thead>
          <tr>
            <th>Habit</th>
            <th>Category</th>
            ${days.map((d) => `<th>${d.label}</th>`).join("")}
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${habits
            .map((h) => {
              const cells = days
                .map((d) => {
                  const done = d.isToday ? h.completed : Boolean((h.habit_history || {})[d.iso]);
                  if (d.isToday) {
                    return `<td><button class="habit-cell-dot today-btn ${done ? "done" : ""}" data-action="toggle" data-id="${escapeHtml(h.id)}">${done ? "✓" : "○"}</button></td>`;
                  }
                  return `<td><span class="habit-cell-dot ${done ? "done" : ""}">${done ? "✓" : "·"}</span></td>`;
                })
                .join("");
              return `
                <tr>
                  <td><strong>${escapeHtml(h.name)}</strong></td>
                  <td><span class="badge badge-cat">${escapeHtml(h.category)}</span></td>
                  ${cells}
                  <td>
                    <button class="icon-btn" data-action="edit" data-id="${escapeHtml(h.id)}" title="Edit">✎</button>
                  </td>
                </tr>
              `;
            })
            .join("")}
        </tbody>
      </table>
    `;
  }

  // --- SVG Charts ---
  function renderDonutSvg(targetId, size = 190) {
    const el = document.getElementById(targetId);
    const total = state.goals.length;
    if (!total) {
      el.innerHTML = `<div class="empty-state">Add goals to see completion analytics.</div>`;
      return;
    }

    const completed = state.stats.completed || 0;
    const active = state.stats.active || 0;
    const missed = state.stats.missed || 0;
    const pct = Math.round((completed / total) * 100);

    const r = 60;
    const c = 2 * Math.PI * r;
    const segments = [
      { count: completed, color: "var(--success)", label: "Done" },
      { count: active, color: "var(--accent)", label: "Active" },
      { count: missed, color: "var(--danger)", label: "Missed" },
    ].filter((s) => s.count > 0);

    let offset = 0;
    const circles = segments
      .map((s) => {
        const len = (s.count / total) * c;
        const svg = `<circle cx="80" cy="80" r="${r}" fill="none" stroke="${s.color}" stroke-width="18" stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-offset}" transform="rotate(-90 80 80)" />`;
        offset += len;
        return svg;
      })
      .join("");

    el.innerHTML = `
      <div style="display:flex;align-items:center;gap:24px;flex-wrap:wrap;justify-content:center;">
        <svg width="${size}" height="${size}" viewBox="0 0 160 160">
          <circle cx="80" cy="80" r="${r}" fill="none" stroke="var(--surface-alt)" stroke-width="18"></circle>
          ${circles}
          <text x="80" y="77" text-anchor="middle" fill="var(--text)" font-size="24" font-weight="800">${pct}%</text>
          <text x="80" y="96" text-anchor="middle" fill="var(--text-muted)" font-size="11">Completed</text>
        </svg>
        <div style="display:flex;flex-direction:column;gap:8px;font-size:12.5px;">
          <div style="display:flex;align-items:center;gap:8px;"><span style="width:10px;height:10px;border-radius:3px;background:var(--success);"></span><span>Completed: <strong>${completed}</strong></span></div>
          <div style="display:flex;align-items:center;gap:8px;"><span style="width:10px;height:10px;border-radius:3px;background:var(--accent);"></span><span>Active: <strong>${active}</strong></span></div>
          <div style="display:flex;align-items:center;gap:8px;"><span style="width:10px;height:10px;border-radius:3px;background:var(--danger);"></span><span>Missed: <strong>${missed}</strong></span></div>
        </div>
      </div>
    `;
  }

  function renderWeeklyBarSvg(targetId, height = 200) {
    const el = document.getElementById(targetId);
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = d.toISOString().slice(0, 10);
      const entry = state.history[iso] || {};
      days.push({
        label: i === 0 ? "Today" : d.toLocaleDateString(undefined, { weekday: "short" }),
        completed: Number(entry.completed || 0),
        missed: Number(entry.missed || 0),
      });
    }

    const maxVal = Math.max(4, ...days.map((d) => d.completed + d.missed));
    const width = 680;
    const padL = 32;
    const padB = 28;
    const plotH = height - padB - 18;
    const step = (width - padL - 20) / days.length;

    const bars = days
      .map((d, idx) => {
        const x = padL + idx * step + step * 0.24;
        const barW = step * 0.52;
        const compH = (d.completed / maxVal) * plotH;
        const missH = (d.missed / maxVal) * plotH;
        const compY = 14 + plotH - compH;
        const missY = compY - missH;

        return `
          <g>
            ${d.completed > 0 ? `<rect x="${x}" y="${compY}" width="${barW}" height="${compH}" rx="5" fill="var(--success)" />` : ""}
            ${d.missed > 0 ? `<rect x="${x}" y="${missY}" width="${barW}" height="${missH}" rx="4" fill="var(--danger)" opacity="0.88" />` : ""}
            <text x="${x + barW / 2}" y="${height - 8}" text-anchor="middle" fill="var(--text-muted)" font-size="11">${d.label}</text>
            ${d.completed + d.missed > 0 ? `<text x="${x + barW / 2}" y="${Math.max(11, missY - 5)}" text-anchor="middle" fill="var(--text-dim)" font-size="10.5">${d.completed}</text>` : ""}
          </g>
        `;
      })
      .join("");

    el.innerHTML = `
      <svg viewBox="0 0 ${width} ${height}" style="width:100%;height:${height}px;display:block;">
        <line x1="${padL}" y1="${14 + plotH}" x2="${width - 14}" y2="${14 + plotH}" stroke="var(--border-strong)" />
        ${bars}
      </svg>
    `;
  }

  function renderCategoryBars(targetId) {
    const el = document.getElementById(targetId);
    const present = CATEGORIES.map((cat) => {
      const matching = state.goals.filter((g) => g.category === cat);
      return {
        cat,
        total: matching.length,
        done: matching.filter((g) => g.completed).length,
      };
    }).filter((x) => x.total > 0);

    if (!present.length) {
      el.innerHTML = `<div class="empty-state">No categorized goals yet.</div>`;
      return;
    }

    el.innerHTML = `
      <div style="width:100%;display:flex;flex-direction:column;gap:12px;">
        ${present
          .map((item) => {
            const pct = Math.round((item.done / item.total) * 100);
            return `
              <div>
                <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:5px;">
                  <strong>${escapeHtml(item.cat)}</strong>
                  <span style="color:var(--text-muted)">${item.done}/${item.total} (${pct}%)</span>
                </div>
                <div class="xp-bar-track" style="height:8px;">
                  <div class="xp-bar-fill" style="width:${pct}%"></div>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    `;
  }

  function renderAnalytics() {
    renderDonutSvg("analyticsDonut", 190);
    renderCategoryBars("analyticsCategory");
    renderWeeklyBarSvg("analyticsTrend", 230);
  }

  // --- Focus Studio ---
  function populateFocusSelects() {
    const active = state.goals.filter((g) => !g.completed && !g.incorrect);
    const opts = [`<option value="">General Deep Focus</option>`].concat(
      active.map((g) => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)}</option>`)
    );
    ["dashFocusGoalSelect", "studioFocusGoalSelect"].forEach((id) => {
      const sel = document.getElementById(id);
      const prev = sel.value;
      sel.innerHTML = opts.join("");
      if (prev && active.some((g) => g.id === prev)) sel.value = prev;
    });
  }

  function renderFocusStudio() {
    const st = state.stats;
    document.getElementById("focusTodayMins").textContent = `${st.today_focus_minutes ?? 0}m`;
    document.getElementById("focusTodaySessions").textContent = String(st.today_focus_sessions ?? 0);
    document.getElementById("focusAllTimeMins").textContent = `${st.total_focus_minutes ?? 0}m`;

    const ranked = [...state.goals]
      .filter((g) => (g.focus_minutes || 0) > 0)
      .sort((a, b) => b.focus_minutes - a.focus_minutes)
      .slice(0, 6);

    const lb = document.getElementById("focusGoalLeaderboard");
    lb.innerHTML = ranked.length
      ? ranked
          .map(
            (g) => `
          <div class="leader-row">
            <span>${escapeHtml(g.name)}</span>
            <strong>${g.focus_minutes}m</strong>
          </div>`
          )
          .join("")
      : `<div class="empty-state" style="padding:16px;">Complete a focus sprint linked to a goal to see stats here.</div>`;

    updateFocusClockDisplay();
  }

  function updateFocusClockDisplay() {
    const formatted = formatMMSS(state.focus.remainingSeconds);
    document.getElementById("dashFocusClock").textContent = formatted;
    document.getElementById("studioFocusClock").textContent = formatted;
    const ratio = state.focus.totalSeconds > 0 ? 1 - state.focus.remainingSeconds / state.focus.totalSeconds : 0;
    document.getElementById("focusRingCircle").style.strokeDashoffset = String(RING_CIRCUMFERENCE * ratio);
    document.getElementById("sidebarFocusDot").classList.toggle("hidden", !state.focus.running);

    document.getElementById("dashFocusStartBtn").textContent = state.focus.running ? "⏸ Pause" : "▶ Start";
    document.getElementById("studioFocusToggle").textContent = state.focus.running ? "⏸ Pause Focus" : "▶ Start Focus";
    document.getElementById("studioFocusStatus").textContent = state.focus.running ? "Deep Work in Progress" : "Ready to Focus";
  }

  function setFocusMinutes(mins) {
    pauseFocusTimer();
    state.focus.totalSeconds = mins * 60;
    state.focus.remainingSeconds = mins * 60;
    updateFocusClockDisplay();
  }

  function toggleFocusTimer() {
    if (state.focus.running) {
      pauseFocusTimer();
      return;
    }
    if (state.focus.remainingSeconds <= 0) {
      state.focus.remainingSeconds = state.focus.totalSeconds;
    }
    state.focus.running = true;
    updateFocusClockDisplay();
    state.focus.timerId = setInterval(() => {
      state.focus.remainingSeconds -= 1;
      updateFocusClockDisplay();
      if (state.focus.remainingSeconds <= 0) {
        completeFocusSession(Math.max(1, Math.round(state.focus.totalSeconds / 60)));
      }
    }, 1000);
  }

  function pauseFocusTimer() {
    state.focus.running = false;
    if (state.focus.timerId) {
      clearInterval(state.focus.timerId);
      state.focus.timerId = null;
    }
    updateFocusClockDisplay();
  }

  function resetFocusTimer() {
    pauseFocusTimer();
    state.focus.remainingSeconds = state.focus.totalSeconds;
    updateFocusClockDisplay();
  }

  async function completeFocusSession(minutes) {
    pauseFocusTimer();
    const goalId = document.getElementById("studioFocusGoalSelect").value || document.getElementById("dashFocusGoalSelect").value || null;
    playChime("focus");
    try {
      const data = await api("/api/focus/complete", {
        method: "POST",
        body: JSON.stringify({ minutes, goal_id: goalId }),
      });
      applyServerState(data.state);
      showToast(`Focus sprint logged (+${minutes}m)!`, "success");
    } catch (err) {
      showToast(err.message, "error");
    }
    state.focus.remainingSeconds = state.focus.totalSeconds;
    updateFocusClockDisplay();
  }

  // --- Settings View ---
  function renderSettingsView() {
    document.getElementById("settingUserName").value = state.settings.user_name || "Achiever";
    document.getElementById("settingDailyTarget").value = state.settings.daily_target || 5;
    document.getElementById("settingSoundEnabled").checked = Boolean(state.settings.sound_enabled);
    document.querySelectorAll(".theme-chip").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.theme === state.settings.theme);
    });
  }

  // --- Goal Modal (Create / Edit) ---
  function openGoalModal(goal = null, forceDaily = false) {
    const backdrop = document.getElementById("goalModalBackdrop");
    document.getElementById("modalGoalId").value = goal ? goal.id : "";
    document.getElementById("goalModalTitle").textContent = goal ? "Edit Goal" : "Create New Goal";
    document.getElementById("modalGoalName").value = goal ? goal.name : "";
    document.getElementById("modalGoalCategory").value = goal ? goal.category : "Work";
    document.getElementById("modalGoalPriority").value = goal ? goal.priority : "Medium";
    document.getElementById("modalHoursLabel").textContent = goal ? "Reset Hours (blank = keep)" : "Time Limit (Hours)";
    document.getElementById("modalGoalHours").value = goal ? "" : "24";
    document.getElementById("modalGoalHours").required = !goal;
    document.getElementById("modalGoalNotes").value = goal ? goal.notes || "" : "";
    document.getElementById("modalGoalSubtasks").value = goal
      ? (goal.subtasks || []).map((s) => s.title).join("\n")
      : "";
    document.getElementById("modalGoalDaily").checked = goal ? Boolean(goal.is_daily) : forceDaily;

    backdrop.classList.remove("hidden");
    setTimeout(() => document.getElementById("modalGoalName").focus(), 40);
  }

  function closeGoalModal() {
    document.getElementById("goalModalBackdrop").classList.add("hidden");
  }

  // --- Goal Mutations ---
  async function handleGoalAction(action, goalId, extra = {}) {
    const goal = state.goals.find((g) => g.id === goalId);
    if (!goal) return;
    try {
      if (action === "toggle") {
        const nextComp = !goal.completed;
        const data = await api(`/api/goals/${goalId}`, {
          method: "PATCH",
          body: JSON.stringify({ completed: nextComp }),
        });
        applyServerState(data.state);
        if (nextComp) {
          playChime("success");
          showToast(`Completed: ${goal.name}`, "success");
        }
      } else if (action === "retry") {
        const data = await api(`/api/goals/${goalId}`, {
          method: "PATCH",
          body: JSON.stringify({ retry: true }),
        });
        applyServerState(data.state);
        showToast(`Restarted timer for ${goal.name}`);
      } else if (action === "edit") {
        openGoalModal(goal);
      } else if (action === "delete") {
        if (!confirm(`Delete goal "${goal.name}"?`)) return;
        const data = await api(`/api/goals/${goalId}`, { method: "DELETE" });
        applyServerState(data.state);
        showToast(`Deleted: ${goal.name}`);
      } else if (action === "subtask") {
        const data = await api(`/api/goals/${goalId}`, {
          method: "PATCH",
          body: JSON.stringify({ toggle_subtask_id: extra.subId }),
        });
        applyServerState(data.state);
      }
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  // --- Command Palette ---
  function openCmdPalette() {
    const backdrop = document.getElementById("cmdBackdrop");
    const input = document.getElementById("cmdInput");
    backdrop.classList.remove("hidden");
    input.value = "";
    renderCmdList("");
    setTimeout(() => input.focus(), 30);
  }

  function closeCmdPalette() {
    document.getElementById("cmdBackdrop").classList.add("hidden");
  }

  function renderCmdList(query) {
    const q = query.trim();
    const commands = [
      { label: "➕ Create New Goal...", hint: "Open modal", run: () => openGoalModal() },
      { label: "🏠 Go to Dashboard", hint: "View", run: () => switchView("dashboard") },
      { label: "✅ Go to My Goals", hint: "View", run: () => switchView("goals") },
      { label: "🔁 Go to Daily Habits", hint: "View", run: () => switchView("habits") },
      { label: "📊 Go to Analytics", hint: "View", run: () => switchView("analytics") },
      { label: "⏱ Go to Focus Studio", hint: "View", run: () => switchView("focus") },
      { label: "🎨 Cycle Theme", hint: "Appearance", run: () => cycleTheme() },
      { label: "↻ Reset Daily Habits", hint: "Action", run: () => resetDailyHabits() },
    ];

    const filtered = q
      ? commands.filter((c) => c.label.toLowerCase().includes(q.toLowerCase()))
      : commands;

    if (q) {
      filtered.unshift({
        label: `⚡ Quick Add Goal: "${q}"`,
        hint: "Enter",
        run: () => createGoalPayload({ name: q, category: "Work", priority: "Medium", duration_hours: 24 }),
      });
    }

    const listEl = document.getElementById("cmdList");
    listEl.innerHTML = "";
    filtered.forEach((cmd) => {
      const btn = document.createElement("button");
      btn.className = "cmd-item";
      btn.innerHTML = `<span>${escapeHtml(cmd.label)}</span><span class="cmd-hint">${escapeHtml(cmd.hint)}</span>`;
      btn.onclick = () => {
        closeCmdPalette();
        cmd.run();
      };
      listEl.appendChild(btn);
    });
  }

  async function createGoalPayload(payload) {
    try {
      const data = await api("/api/goals", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      applyServerState(data.state);
      showToast(`Added "${payload.name}"`, "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function resetDailyHabits() {
    try {
      const data = await api("/api/goals/reset-daily", { method: "POST", body: "{}" });
      applyServerState(data.state);
      showToast(`Reset ${data.reset_count} daily habit(s)`, "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function cycleTheme() {
    const idx = THEMES.indexOf(state.settings.theme);
    const next = THEMES[(idx + 1) % THEMES.length];
    try {
      const data = await api("/api/settings", {
        method: "PATCH",
        body: JSON.stringify({ theme: next }),
      });
      applyServerState(data.state);
      showToast(`Theme: ${next}`);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  // --- Event Listeners ---
  function bindEvents() {
    document.getElementById("navMenu").addEventListener("click", (e) => {
      const btn = e.target.closest(".nav-item");
      if (btn) switchView(btn.dataset.view);
    });

    document.addEventListener("click", (e) => {
      const jump = e.target.closest("[data-jump]");
      if (jump) switchView(jump.dataset.jump);

      const actionEl = e.target.closest("[data-action]");
      if (actionEl) {
        if (actionEl.dataset.action === "subtask" && e.target.tagName !== "INPUT") return;
        handleGoalAction(actionEl.dataset.action, actionEl.dataset.id, { subId: actionEl.dataset.subid });
      }
    });

    document.getElementById("openNewGoalBtn").onclick = () => openGoalModal();
    document.getElementById("addHabitQuickBtn").onclick = () => openGoalModal(null, true);
    document.getElementById("resetDailyTopBtn").onclick = resetDailyHabits;
    document.getElementById("habitsResetBtn").onclick = resetDailyHabits;
    document.getElementById("themeQuickToggle").onclick = cycleTheme;

    // Dashboard Quick Capture
    const quickAdd = () => {
      const inp = document.getElementById("dashQuickInput");
      const name = inp.value.trim();
      if (!name) return;
      const priority = document.getElementById("dashQuickPrio").value;
      inp.value = "";
      createGoalPayload({ name, priority, category: "Work", duration_hours: 24 });
    };
    document.getElementById("dashQuickAddBtn").onclick = quickAdd;
    document.getElementById("dashQuickInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") quickAdd();
    });

    // Filters
    document.getElementById("goalStatusPills").addEventListener("click", (e) => {
      const pill = e.target.closest(".pill");
      if (!pill) return;
      state.filterStatus = pill.dataset.status;
      document.querySelectorAll("#goalStatusPills .pill").forEach((p) => p.classList.toggle("active", p === pill));
      renderGoalsGrid();
    });
    document.getElementById("goalSearchInput").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderGoalsGrid();
    });
    document.getElementById("goalCategoryFilter").addEventListener("change", (e) => {
      state.filterCategory = e.target.value;
      renderGoalsGrid();
    });
    document.getElementById("goalSortSelect").addEventListener("change", (e) => {
      state.sortBy = e.target.value;
      renderGoalsGrid();
    });
    document.getElementById("clearDoneBtn").onclick = async () => {
      try {
        const data = await api("/api/goals/clear-completed", { method: "POST", body: "{}" });
        applyServerState(data.state);
        showToast(`Cleared ${data.removed_count} completed goal(s)`);
      } catch (err) {
        showToast(err.message, "error");
      }
    };

    // Modal Submit
    document.getElementById("closeGoalModalBtn").onclick = closeGoalModal;
    document.getElementById("cancelGoalModalBtn").onclick = closeGoalModal;
    document.getElementById("goalModalBackdrop").addEventListener("click", (e) => {
      if (e.target.id === "goalModalBackdrop") closeGoalModal();
    });
    document.getElementById("goalModalForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = document.getElementById("modalGoalId").value;
      const name = document.getElementById("modalGoalName").value.trim();
      if (!name) return;
      const hoursRaw = document.getElementById("modalGoalHours").value.trim();
      const subtasks = document
        .getElementById("modalGoalSubtasks")
        .value.split("\n")
        .map((s) => s.trim())
        .filter(Boolean);

      const basePayload = {
        name,
        category: document.getElementById("modalGoalCategory").value,
        priority: document.getElementById("modalGoalPriority").value,
        notes: document.getElementById("modalGoalNotes").value.trim(),
        is_daily: document.getElementById("modalGoalDaily").checked,
      };

      try {
        if (id) {
          const existing = state.goals.find((g) => g.id === id);
          const mergedSubs = subtasks.map((title) => {
            const match = (existing?.subtasks || []).find((s) => s.title === title);
            return match || { title, done: false };
          });
          basePayload.subtasks = mergedSubs;
          if (hoursRaw) basePayload.new_hours = parseFloat(hoursRaw);
          const data = await api(`/api/goals/${id}`, {
            method: "PATCH",
            body: JSON.stringify(basePayload),
          });
          applyServerState(data.state);
          showToast(`Updated "${name}"`, "success");
        } else {
          basePayload.subtasks = subtasks;
          basePayload.duration_hours = hoursRaw ? parseFloat(hoursRaw) : 24;
          await createGoalPayload(basePayload);
        }
        closeGoalModal();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    // Focus Controls
    document.querySelectorAll(".focus-mode-tabs .pill").forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll(".focus-mode-tabs .pill").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        setFocusMinutes(Number(btn.dataset.mins));
      };
    });
    document.getElementById("dashFocusStartBtn").onclick = toggleFocusTimer;
    document.getElementById("studioFocusToggle").onclick = toggleFocusTimer;
    document.getElementById("studioFocusReset").onclick = resetFocusTimer;
    document.getElementById("studioFocusLogEarly").onclick = () => {
      const elapsed = Math.max(1, Math.round((state.focus.totalSeconds - state.focus.remainingSeconds) / 60) || 1);
      completeFocusSession(elapsed);
    };

    // Settings
    document.querySelectorAll(".theme-chip").forEach((chip) => {
      chip.onclick = async () => {
        try {
          const data = await api("/api/settings", {
            method: "PATCH",
            body: JSON.stringify({ theme: chip.dataset.theme }),
          });
          applyServerState(data.state);
        } catch (err) {
          showToast(err.message, "error");
        }
      };
    });
    document.getElementById("saveSettingsBtn").onclick = async () => {
      try {
        const data = await api("/api/settings", {
          method: "PATCH",
          body: JSON.stringify({
            user_name: document.getElementById("settingUserName").value.trim() || "Achiever",
            daily_target: Number(document.getElementById("settingDailyTarget").value) || 5,
            sound_enabled: document.getElementById("settingSoundEnabled").checked,
          }),
        });
        applyServerState(data.state);
        showToast("Preferences saved!", "success");
      } catch (err) {
        showToast(err.message, "error");
      }
    };
    document.getElementById("importJsonInput").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const data = await api("/api/import/json", {
          method: "POST",
          body: JSON.stringify({ ...parsed, mode: "merge" }),
        });
        applyServerState(data.state);
        showToast(`Imported ${data.imported_count} goal(s)!`, "success");
      } catch (err) {
        showToast(`Import failed: ${err.message}`, "error");
      }
      e.target.value = "";
    });

    // Command Palette
    document.getElementById("openCmdBtn").onclick = openCmdPalette;
    document.getElementById("cmdBackdrop").addEventListener("click", (e) => {
      if (e.target.id === "cmdBackdrop") closeCmdPalette();
    });
    document.getElementById("cmdInput").addEventListener("input", (e) => renderCmdList(e.target.value));
    document.getElementById("cmdInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const first = document.querySelector("#cmdList .cmd-item");
        if (first) first.click();
      }
    });

    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openCmdPalette();
      } else if (e.key === "Escape") {
        closeCmdPalette();
        closeGoalModal();
      }
    });
  }

  // --- Timers & Desktop Window Lifecycle ---
  function startBackgroundSync() {
    setInterval(() => {
      fetch("/api/heartbeat", { method: "POST" }).catch(() => {});
      document.querySelectorAll("[data-countdown-id]").forEach((el) => {
        const goal = state.goals.find((g) => g.id === el.dataset.countdownId);
        if (!goal || goal.completed || goal.incorrect) return;
        const rem = formatCountdown(goal.deadline);
        el.textContent = rem.text;
        el.className = `deadline-txt ${rem.cls}`;
      });
    }, 3000);

    // Reconcile server deadlines every 30s
    setInterval(loadInitialState, 30000);

    window.addEventListener("beforeunload", () => {
      navigator.sendBeacon("/api/shutdown", "");
    });
  }

  // --- Boot ---
  bindEvents();
  loadInitialState();
  startBackgroundSync();
})();

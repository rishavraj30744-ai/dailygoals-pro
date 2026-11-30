(() => {
  "use strict";

  const STORAGE_KEY = "dailygoals_pro_mobile_v1";
  const CATEGORIES = ["Study", "Exam Prep", "Assignment", "Coding", "Health", "Personal"];
  const THEMES = ["midnight", "daylight", "emerald"];
  const PRIO_ORDER = { High: 0, Medium: 1, Low: 2 };
  const RING_CIRC = 2 * Math.PI * 94;

  let deferredPrompt = null;
  let state = loadState();
  const focus = { total: 25 * 60, remaining: 25 * 60, running: false, timer: null };
  let uiFilter = { status: "All", category: "All", search: "" };

  function uid() {
    return Math.random().toString(36).slice(2, 10);
  }

  function todayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  function defaultStarterGoals() {
    const inHours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();
    return [
      {
        id: uid(),
        name: "Complete Today's Study Target (2 Chapters)",
        category: "Study",
        priority: "High",
        notes: "Focus on core concepts and practice problems",
        is_daily: false,
        duration_hours: 12,
        completed: false,
        incorrect: false,
        deadline: inHours(12),
        created_at: new Date().toISOString(),
        completed_at: null,
        focus_minutes: 0,
        subtasks: [
          { id: uid(), title: "Read summary & formulas", done: false },
          { id: uid(), title: "Solve 15 practice questions", done: false },
        ],
        habit_history: {},
      },
      {
        id: uid(),
        name: "Morning Revision & Flashcards",
        category: "Exam Prep",
        priority: "Medium",
        notes: "Daily active recall habit",
        is_daily: true,
        duration_hours: 24,
        completed: false,
        incorrect: false,
        deadline: inHours(24),
        created_at: new Date().toISOString(),
        completed_at: null,
        focus_minutes: 0,
        subtasks: [],
        habit_history: {},
      },
    ];
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.goals)) {
          return {
            goals: parsed.goals,
            history: parsed.history || {},
            settings: {
              theme: "midnight",
              user_name: "Student",
              ...(parsed.settings || {}),
            },
          };
        }
      }
    } catch (_) {}
    const initial = {
      goals: defaultStarterGoals(),
      history: {},
      settings: { theme: "midnight", user_name: "Student" },
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(initial));
    return initial;
  }

  function saveState() {
    reconcileDeadlines();
    syncTodayHistory();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function reconcileDeadlines() {
    const now = Date.now();
    for (const g of state.goals) {
      if (!g.completed && !g.incorrect && g.deadline) {
        const ts = new Date(g.deadline).getTime();
        if (!Number.isNaN(ts) && now > ts) g.incorrect = true;
      }
    }
  }

  function syncTodayHistory() {
    const t = todayIso();
    const prev = state.history[t] || {};
    const completed = state.goals.filter((g) => g.completed).length;
    const missed = state.goals.filter((g) => g.incorrect).length;
    state.history[t] = {
      completed,
      missed,
      focus_minutes: Number(prev.focus_minutes || 0),
    };
  }

  function calcStats() {
    const total = state.goals.length;
    const completed = state.goals.filter((g) => g.completed).length;
    const missed = state.goals.filter((g) => g.incorrect).length;
    const active = total - completed - missed;
    const habits = state.goals.filter((g) => g.is_daily);
    const habitsDone = habits.filter((g) => g.completed).length;

    let streak = 0;
    const d = new Date();
    if ((state.history[todayIso()]?.completed || 0) > 0) streak += 1;
    while (true) {
      d.setDate(d.getDate() - 1);
      const iso = d.toISOString().slice(0, 10);
      if ((state.history[iso]?.completed || 0) > 0) streak += 1;
      else break;
    }

    const totalComp = Object.values(state.history).reduce((a, b) => a + Number(b.completed || 0), 0);
    const totalFocus = Object.values(state.history).reduce((a, b) => a + Number(b.focus_minutes || 0), 0);
    const xp = totalComp * 25 + totalFocus * 2 + streak * 15;
    const level = Math.max(1, Math.floor(xp / 200) + 1);
    const pct = total ? Math.round((completed / total) * 100) : 0;

    return { total, completed, missed, active, habitsTotal: habits.length, habitsDone, streak, xp, level, pct, todayFocus: state.history[todayIso()]?.focus_minutes || 0 };
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function countdownLabel(deadlineStr) {
    if (!deadlineStr) return { text: "", cls: "" };
    const diff = Math.floor((new Date(deadlineStr).getTime() - Date.now()) / 1000);
    if (diff <= 0) return { text: "Missed", cls: "text-danger" };
    const h = Math.floor(diff / 3600);
    const m = Math.floor((diff % 3600) / 60);
    return {
      text: h > 0 ? `⏱ ${h}h ${m}m` : `⚠ ${Math.max(1, m)}m`,
      cls: diff <= 7200 ? "text-danger" : "m-muted",
    };
  }

  function toast(msg) {
    const wrap = document.getElementById("mToastWrap");
    const el = document.createElement("div");
    el.className = "m-toast";
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }

  function chime() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      [587.33, 880].forEach((freq, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.value = freq;
        const t = ctx.currentTime + i * 0.09;
        g.gain.setValueAtTime(0.001, t);
        g.gain.exponentialRampToValueAtTime(0.1, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(t);
        o.stop(t + 0.28);
      });
    } catch (_) {}
  }

  // --- Rendering ---
  function renderAll() {
    document.documentElement.setAttribute("data-theme", state.settings.theme || "midnight");
    const stats = calcStats();

    document.getElementById("mDateLabel").textContent = new Date().toLocaleDateString(undefined, {
      weekday: "short", month: "short", day: "numeric",
    });
    document.getElementById("mStreakPill").textContent = `🔥 ${stats.streak}d`;
    document.getElementById("mGreeting").textContent = `Hi, ${state.settings.user_name || "Student"}!`;
    document.getElementById("mHeroSummary").textContent = `${stats.completed} of ${stats.total} goals completed today`;
    document.getElementById("mLevelBadge").textContent = `Lv ${stats.level} • ${stats.xp} XP`;
    document.getElementById("mFocusBadge").textContent = `⚡ ${stats.todayFocus}m Focus`;

    document.getElementById("mKpiActive").textContent = stats.active;
    document.getElementById("mKpiDone").textContent = stats.completed;
    document.getElementById("mKpiMissed").textContent = stats.missed;
    document.getElementById("mKpiHabits").textContent = `${stats.habitsDone}/${stats.habitsTotal}`;

    // Hero Ring
    const r = 30;
    const c = 2 * Math.PI * r;
    const len = (stats.pct / 100) * c;
    document.getElementById("mHomeRing").innerHTML = `
      <svg width="78" height="78" viewBox="0 0 78 78">
        <circle cx="39" cy="39" r="${r}" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="7"/>
        <circle cx="39" cy="39" r="${r}" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round"
          stroke-dasharray="${len} ${c - len}" transform="rotate(-90 39 39)"/>
        <text x="39" y="44" text-anchor="middle" fill="#fff" font-size="16" font-weight="800">${stats.pct}%</text>
      </svg>
    `;

    renderPriorityQueue();
    renderGoalsList();
    renderHabitsList();
    renderStatsTab();
    populateFocusSelect();
    updateFocusDisplay();
  }

  function goalCardHtml(g) {
    const st = g.completed ? "done" : g.incorrect ? "missed" : "active";
    const prioCls = st === "active" && g.priority === "High" ? "high" : "";
    const cd = st === "active" ? countdownLabel(g.deadline) : st === "done" ? { text: "✓ Done", cls: "text-success" } : { text: "✕ Missed", cls: "text-danger" };

    const subs = (g.subtasks || []).length
      ? `<div class="m-subtasks">
          ${g.subtasks.map((s) => `
            <label class="m-subtask-row ${s.done ? "done" : ""}" data-act="sub" data-id="${esc(g.id)}" data-sub="${esc(s.id)}">
              <input type="checkbox" ${s.done ? "checked" : ""} />
              <span>${esc(s.title)}</span>
            </label>`).join("")}
        </div>`
      : "";

    return `
      <div class="m-goal-card ${st} ${prioCls}">
        <div class="m-goal-top">
          <button class="m-chk ${st}" data-act="toggle" data-id="${esc(g.id)}">${st === "done" ? "✓" : st === "missed" ? "✕" : ""}</button>
          <div style="flex:1;min-width:0;">
            <div class="m-goal-name ${st === "done" ? "done" : ""}">${esc(g.name)}</div>
            ${g.notes ? `<div class="m-muted" style="margin-top:2px;">${esc(g.notes)}</div>` : ""}
          </div>
          <div style="display:flex;gap:4px;">
            ${st !== "active" ? `<button class="m-icon-btn" style="width:28px;height:28px;font-size:12px;" data-act="retry" data-id="${esc(g.id)}">↻</button>` : ""}
            <button class="m-icon-btn" style="width:28px;height:28px;font-size:12px;" data-act="edit" data-id="${esc(g.id)}">✎</button>
            <button class="m-icon-btn" style="width:28px;height:28px;font-size:12px;color:var(--danger);" data-act="del" data-id="${esc(g.id)}">🗑</button>
          </div>
        </div>
        ${subs}
        <div class="m-goal-meta">
          <div class="m-badges">
            <span class="m-badge">${esc(g.category)}</span>
            <span class="m-badge ${esc(g.priority)}">${esc(g.priority)}</span>
            ${g.is_daily ? `<span class="m-badge daily">🔁 Daily</span>` : ""}
          </div>
          <span style="font-size:11.5px;font-weight:700;" class="${cd.cls}">${esc(cd.text)}</span>
        </div>
      </div>
    `;
  }

  function renderPriorityQueue() {
    const items = [...state.goals]
      .filter((g) => !g.completed)
      .sort((a, b) => (PRIO_ORDER[a.priority] ?? 1) - (PRIO_ORDER[b.priority] ?? 1))
      .slice(0, 4);
    const el = document.getElementById("mPriorityList");
    el.innerHTML = items.length
      ? items.map(goalCardHtml).join("")
      : `<div class="m-empty">All caught up! Tap + to add a study or daily goal.</div>`;
  }

  function renderGoalsList() {
    const q = uiFilter.search.trim().toLowerCase();
    const items = state.goals.filter((g) => {
      const st = g.completed ? "Completed" : g.incorrect ? "Missed" : "Active";
      if (uiFilter.status !== "All" && st !== uiFilter.status) return false;
      if (uiFilter.category !== "All" && g.category !== uiFilter.category) return false;
      if (q && !g.name.toLowerCase().includes(q) && !(g.notes || "").toLowerCase().includes(q)) return false;
      return true;
    });
    items.sort((a, b) => Number(a.completed) - Number(b.completed) || (PRIO_ORDER[a.priority] ?? 1) - (PRIO_ORDER[b.priority] ?? 1));
    const el = document.getElementById("mGoalsList");
    el.innerHTML = items.length ? items.map(goalCardHtml).join("") : `<div class="m-empty">No goals match this filter.</div>`;
  }

  function renderHabitsList() {
    const habits = state.goals.filter((g) => g.is_daily);
    const el = document.getElementById("mHabitsList");
    el.innerHTML = habits.length
      ? habits.map(goalCardHtml).join("")
      : `<div class="m-empty">No daily habits yet. Tap + and check "Daily Habit".</div>`;
  }

  function renderStatsTab() {
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = d.toISOString().slice(0, 10);
      days.push({
        label: i === 0 ? "Today" : d.toLocaleDateString(undefined, { weekday: "short" }),
        done: Number(state.history[iso]?.completed || 0),
      });
    }
    const maxV = Math.max(4, ...days.map((x) => x.done));
    const w = 320, h = 130, step = w / days.length;
    document.getElementById("mWeeklyChart").innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:130px;">
        ${days.map((d, i) => {
          const bh = (d.done / maxV) * 85;
          const x = i * step + step * 0.25;
          const bw = step * 0.5;
          const y = 98 - bh;
          return `
            <rect x="${x}" y="${y}" width="${bw}" height="${Math.max(3, bh)}" rx="4" fill="var(--success)"/>
            <text x="${x + bw / 2}" y="118" text-anchor="middle" fill="var(--text-muted)" font-size="10">${d.label}</text>
            ${d.done > 0 ? `<text x="${x + bw / 2}" y="${y - 4}" text-anchor="middle" fill="var(--text)" font-size="10" font-weight="700">${d.done}</text>` : ""}
          `;
        }).join("")}
      </svg>
    `;

    const cats = CATEGORIES.map((c) => {
      const list = state.goals.filter((g) => g.category === c);
      return { c, total: list.length, done: list.filter((g) => g.completed).length };
    }).filter((x) => x.total > 0);
    document.getElementById("mCategoryChart").innerHTML = cats.length
      ? cats.map((x) => {
          const p = Math.round((x.done / x.total) * 100);
          return `
            <div style="margin-bottom:9px;">
              <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;">
                <strong>${esc(x.c)}</strong><span class="m-muted">${x.done}/${x.total} (${p}%)</span>
              </div>
              <div style="height:7px;background:var(--bg);border-radius:99px;overflow:hidden;">
                <div style="height:100%;width:${p}%;background:var(--accent);"></div>
              </div>
            </div>
          `;
        }).join("")
      : `<div class="m-empty">Add goals to see category stats.</div>`;

    document.getElementById("mUserNameInput").value = state.settings.user_name || "Student";
    document.querySelectorAll(".m-theme-chip").forEach((b) => b.classList.toggle("active", b.dataset.theme === state.settings.theme));
  }

  // --- Focus Timer ---
  function populateFocusSelect() {
    const active = state.goals.filter((g) => !g.completed && !g.incorrect);
    const sel = document.getElementById("mFocusGoalSelect");
    const prev = sel.value;
    sel.innerHTML = `<option value="">General Study Session</option>` + active.map((g) => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join("");
    if (prev) sel.value = prev;
  }

  function updateFocusDisplay() {
    const m = Math.floor(focus.remaining / 60);
    const s = focus.remaining % 60;
    document.getElementById("mFocusClock").textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    const ratio = focus.total > 0 ? 1 - focus.remaining / focus.total : 0;
    document.getElementById("mFocusRing").style.strokeDashoffset = String(RING_CIRC * ratio);
    document.getElementById("mFocusStatus").textContent = focus.running ? "Focusing..." : "Ready";
    document.getElementById("mFocusToggleBtn").textContent = focus.running ? "⏸ Pause" : "▶ Start";
  }

  function toggleFocus() {
    if (focus.running) {
      clearInterval(focus.timer);
      focus.running = false;
      updateFocusDisplay();
      return;
    }
    focus.running = true;
    updateFocusDisplay();
    focus.timer = setInterval(() => {
      focus.remaining -= 1;
      updateFocusDisplay();
      if (focus.remaining <= 0) {
        clearInterval(focus.timer);
        focus.running = false;
        const mins = Math.max(1, Math.round(focus.total / 60));
        const t = todayIso();
        state.history[t] = state.history[t] || { completed: 0, missed: 0, focus_minutes: 0 };
        state.history[t].focus_minutes += mins;
        const gid = document.getElementById("mFocusGoalSelect").value;
        const g = state.goals.find((x) => x.id === gid);
        if (g) g.focus_minutes = (g.focus_minutes || 0) + mins;
        saveState();
        chime();
        toast(`Focus complete (+${mins}m)!`);
        focus.remaining = focus.total;
        renderAll();
      }
    }, 1000);
  }

  // --- Sheet Modal ---
  function openSheet(goal = null) {
    document.getElementById("mGoalId").value = goal ? goal.id : "";
    document.getElementById("mModalTitle").textContent = goal ? "Edit Goal" : "New Goal";
    document.getElementById("mGoalName").value = goal ? goal.name : "";
    document.getElementById("mGoalCategory").value = goal ? goal.category : "Study";
    document.getElementById("mGoalPriority").value = goal ? goal.priority : "Medium";
    document.getElementById("mHoursLabel").textContent = goal ? "Reset Hours (optional)" : "Deadline (Hours)";
    document.getElementById("mGoalHours").value = goal ? "" : "24";
    document.getElementById("mGoalHours").required = !goal;
    document.getElementById("mGoalDaily").checked = goal ? Boolean(goal.is_daily) : false;
    document.getElementById("mGoalNotes").value = goal ? goal.notes || "" : "";
    document.getElementById("mGoalSubtasks").value = goal ? (goal.subtasks || []).map((s) => s.title).join("\n") : "";
    document.getElementById("mSheetBackdrop").classList.remove("hidden");
  }

  function closeSheet() {
    document.getElementById("mSheetBackdrop").classList.add("hidden");
  }

  function switchTab(tab) {
    document.querySelectorAll(".m-nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".m-tab").forEach((s) => s.classList.toggle("active", s.id === `tab-${tab}`));
  }

  // --- Events ---
  function bindEvents() {
    document.getElementById("mBottomNav").addEventListener("click", (e) => {
      const btn = e.target.closest(".m-nav-btn");
      if (btn) switchTab(btn.dataset.tab);
    });

    document.addEventListener("click", (e) => {
      const goto = e.target.closest("[data-goto]");
      if (goto) switchTab(goto.dataset.goto);

      const act = e.target.closest("[data-act]");
      if (!act) return;
      const id = act.dataset.id;
      const g = state.goals.find((x) => x.id === id);
      if (!g) return;

      if (act.dataset.act === "sub") {
        if (e.target.tagName !== "INPUT") return;
        const sub = (g.subtasks || []).find((s) => s.id === act.dataset.sub);
        if (sub) sub.done = !sub.done;
      } else if (act.dataset.act === "toggle") {
        g.completed = !g.completed;
        g.incorrect = false;
        g.completed_at = g.completed ? new Date().toISOString() : null;
        if (g.completed) {
          chime();
          toast(`Completed: ${g.name}`);
        }
      } else if (act.dataset.act === "retry") {
        g.completed = false;
        g.incorrect = false;
        g.deadline = new Date(Date.now() + (g.duration_hours || 24) * 3600 * 1000).toISOString();
        toast("Timer restarted!");
      } else if (act.dataset.act === "edit") {
        openSheet(g);
        return;
      } else if (act.dataset.act === "del") {
        if (!confirm(`Delete "${g.name}"?`)) return;
        state.goals = state.goals.filter((x) => x.id !== id);
        toast("Goal deleted");
      }
      saveState();
      renderAll();
    });

    // Quick Add
    const addQuick = () => {
      const inp = document.getElementById("mQuickInput");
      const name = inp.value.trim();
      if (!name) return;
      inp.value = "";
      state.goals.unshift({
        id: uid(),
        name,
        category: "Study",
        priority: "Medium",
        notes: "",
        is_daily: false,
        duration_hours: 24,
        completed: false,
        incorrect: false,
        deadline: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        created_at: new Date().toISOString(),
        completed_at: null,
        focus_minutes: 0,
        subtasks: [],
        habit_history: {},
      });
      saveState();
      renderAll();
      toast("Goal added!");
    };
    document.getElementById("mQuickAddBtn").onclick = addQuick;
    document.getElementById("mQuickInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") addQuick();
    });

    // Filters
    document.getElementById("mStatusPills").addEventListener("click", (e) => {
      const p = e.target.closest(".m-pill");
      if (!p) return;
      uiFilter.status = p.dataset.status;
      document.querySelectorAll("#mStatusPills .m-pill").forEach((x) => x.classList.toggle("active", x === p));
      renderGoalsList();
    });
    document.getElementById("mSearchInput").addEventListener("input", (e) => {
      uiFilter.search = e.target.value;
      renderGoalsList();
    });
    document.getElementById("mCatFilter").addEventListener("change", (e) => {
      uiFilter.category = e.target.value;
      renderGoalsList();
    });

    // Habits reset
    document.getElementById("mResetDailyBtn").onclick = () => {
      let c = 0;
      for (const g of state.goals) {
        if (g.is_daily) {
          g.completed = false;
          g.incorrect = false;
          g.deadline = new Date(Date.now() + (g.duration_hours || 24) * 3600 * 1000).toISOString();
          c++;
        }
      }
      saveState();
      renderAll();
      toast(`Reset ${c} daily habit(s)`);
    };

    // Focus presets
    document.getElementById("mFocusPresets").addEventListener("click", (e) => {
      const p = e.target.closest(".m-pill");
      if (!p) return;
      document.querySelectorAll("#mFocusPresets .m-pill").forEach((x) => x.classList.remove("active"));
      p.classList.add("active");
      clearInterval(focus.timer);
      focus.running = false;
      focus.total = Number(p.dataset.mins) * 60;
      focus.remaining = focus.total;
      updateFocusDisplay();
    });
    document.getElementById("mFocusToggleBtn").onclick = toggleFocus;
    document.getElementById("mFocusResetBtn").onclick = () => {
      clearInterval(focus.timer);
      focus.running = false;
      focus.remaining = focus.total;
      updateFocusDisplay();
    };

    // Sheet
    document.getElementById("mFabBtn").onclick = () => openSheet();
    document.getElementById("mCloseSheetBtn").onclick = closeSheet;
    document.getElementById("mSheetBackdrop").addEventListener("click", (e) => {
      if (e.target.id === "mSheetBackdrop") closeSheet();
    });
    document.getElementById("mGoalForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const id = document.getElementById("mGoalId").value;
      const name = document.getElementById("mGoalName").value.trim();
      if (!name) return;
      const hrsVal = document.getElementById("mGoalHours").value.trim();
      const subs = document.getElementById("mGoalSubtasks").value.split("\n").map((s) => s.trim()).filter(Boolean);

      if (id) {
        const g = state.goals.find((x) => x.id === id);
        if (g) {
          g.name = name;
          g.category = document.getElementById("mGoalCategory").value;
          g.priority = document.getElementById("mGoalPriority").value;
          g.is_daily = document.getElementById("mGoalDaily").checked;
          g.notes = document.getElementById("mGoalNotes").value.trim();
          g.subtasks = subs.map((t) => (g.subtasks || []).find((s) => s.title === t) || { id: uid(), title: t, done: false });
          if (hrsVal) {
            g.duration_hours = parseFloat(hrsVal) || 24;
            g.deadline = new Date(Date.now() + g.duration_hours * 3600 * 1000).toISOString();
            g.incorrect = false;
          }
        }
        toast("Goal updated!");
      } else {
        const hrs = parseFloat(hrsVal) || 24;
        state.goals.unshift({
          id: uid(),
          name,
          category: document.getElementById("mGoalCategory").value,
          priority: document.getElementById("mGoalPriority").value,
          notes: document.getElementById("mGoalNotes").value.trim(),
          is_daily: document.getElementById("mGoalDaily").checked,
          duration_hours: hrs,
          completed: false,
          incorrect: false,
          deadline: new Date(Date.now() + hrs * 3600 * 1000).toISOString(),
          created_at: new Date().toISOString(),
          completed_at: null,
          focus_minutes: 0,
          subtasks: subs.map((t) => ({ id: uid(), title: t, done: false })),
          habit_history: {},
        });
        toast("Goal added!");
      }
      saveState();
      closeSheet();
      renderAll();
    });

    // Theme & Profile
    document.getElementById("mThemeBtn").onclick = () => {
      const i = THEMES.indexOf(state.settings.theme);
      state.settings.theme = THEMES[(i + 1) % THEMES.length];
      saveState();
      renderAll();
    };
    document.getElementById("mThemeChoices").addEventListener("click", (e) => {
      const chip = e.target.closest(".m-theme-chip");
      if (!chip) return;
      state.settings.theme = chip.dataset.theme;
      saveState();
      renderAll();
    });
    document.getElementById("mSaveProfileBtn").onclick = () => {
      state.settings.user_name = document.getElementById("mUserNameInput").value.trim() || "Student";
      saveState();
      renderAll();
      toast("Profile saved!");
    };

    // Backup & Share
    document.getElementById("mExportJsonBtn").onclick = () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `dailygoals_mobile_${todayIso()}.json`;
      a.click();
    };
    document.getElementById("mImportJsonInput").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        if (Array.isArray(parsed.goals)) {
          state.goals = parsed.goals;
          state.history = parsed.history || state.history;
          saveState();
          renderAll();
          toast("Backup restored!");
        }
      } catch (_) {
        toast("Invalid JSON file");
      }
      e.target.value = "";
    });

    document.getElementById("mShareAppBtn").onclick = async () => {
      const url = window.location.href;
      if (navigator.share) {
        try {
          await navigator.share({ title: "DailyGoals Pro", text: "Track your daily study goals & focus habits!", url });
          return;
        } catch (_) {}
      }
      try {
        await navigator.clipboard.writeText(url);
        toast("App link copied! Share it with students.");
      } catch (_) {
        toast("Host the mobile/ folder to get a shareable link.");
      }
    };

    // PWA Install Prompt
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredPrompt = e;
      document.getElementById("installPwaBtn").classList.remove("hidden");
    });
    document.getElementById("installPwaBtn").onclick = async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      await deferredPrompt.userChoice;
      deferredPrompt = null;
      document.getElementById("installPwaBtn").classList.add("hidden");
    };
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  saveState();
  bindEvents();
  renderAll();
  setInterval(() => {
    reconcileDeadlines();
    renderAll();
  }, 30000);
})();

(() => {
  "use strict";

  const GE_DEPT_CODE = "13";
  const VALID_PERIODS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14];
  const PERIOD_TIMES = {
    1: "08:10-09:00",
    2: "09:10-10:00",
    3: "10:10-11:00",
    4: "11:10-12:00",
    5: "13:00-13:50",
    6: "14:00-14:50",
    7: "15:00-15:50",
    8: "16:00-16:50",
    9: "16:50-17:40",
    11: "18:20-19:05",
    12: "19:05-19:50",
    13: "20:00-20:45",
    14: "20:45-21:30",
  };
  const DAY_NAMES = {
    1: "週一",
    2: "週二",
    3: "週三",
    4: "週四",
    5: "週五",
    6: "週六",
    7: "週日",
  };
  const GRADE_LABELS = {
    1: "一年級",
    2: "二年級",
    3: "三年級",
    4: "四年級",
    5: "五年級",
    6: "六年級",
    7: "七年級",
  };
  const STORAGE_PREFIX = "stust_pages_v1_";
  const PAGE_SIZE = 20;

  const state = {
    indexData: null,
    activeSemes: null,
    catalog: null,
    courseMap: new Map(),
    enrolledIds: [],
    simIds: [],
    classSearchQuery: "",
    selectedClass: "",
    prefillSelfOpt: false,
    prefillAdvisor: true,
    prefillWinter: false,
    showWeekend: false,
    skipWinter: true,
    keyword: "",
    filterDept: "",
    filterType: "",
    filterCategory: "",
    selectedDays: [],
    dayPeriodsMap: {},
    onlyNoConflict: false,
    exclCurrent: true,
    exclWinter: true,
    hideAdvisor: true,
    exclNoSlots: false,
    page: 1,
  };

  let toastTimer = null;

  // ============================================================================
  // 工具函式
  // ============================================================================

  function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("show");
    }, 2400);
  }

  function setStatusBarHtml(htmlStr) {
    const desktopBar = document.getElementById("statusBar");
    const mobileBar = document.getElementById("mobileStatusBar");
    if (desktopBar) desktopBar.innerHTML = htmlStr;
    if (mobileBar) mobileBar.innerHTML = htmlStr;
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function isSafeHttpUrl(url) {
    if (!url || typeof url !== "string") return false;
    return url.startsWith("https://") || url.startsWith("http://");
  }

  function normalizeText(text) {
    if (!text) return "";
    let s = String(text).normalize("NFC");
    s = s.replace(/\u3000|\u00a0/g, " ");
    s = s.replace(/(?<!\d)[‧．・·]|[‧．・·](?!\d)/g, "・");
    return s.replace(/\s+/g, " ").trim();
  }

  function normalizeSearchKey(text) {
    let s = normalizeText(text);
    s = s.replace(/（/g, "(").replace(/）/g, ")");
    return s.replace(/\s+/g, "").toLowerCase();
  }

  function formatCredits(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return "0";
    return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(2)));
  }

  function formatGradeLabel(grade) {
    if (grade === null || grade === undefined) return "通識 / 不分年級";
    return GRADE_LABELS[grade] || `${grade}年級`;
  }

  function gradeBadgeClass(grade) {
    if (grade === 1) return "grade-badge grade-1";
    if (grade === 2) return "grade-badge grade-2";
    if (grade === 3) return "grade-badge grade-3";
    if (grade === 4) return "grade-badge grade-4";
    return "grade-badge grade-ge";
  }

  function courseBadges(c) {
    const badges = [];
    if (c.isWinter) badges.push("寒");
    if (c.isAdvisor) badges.push("導師");
    if (c.isAiMirror) badges.push("AI鏡像");
    if (!c.slots || c.slots.length === 0) badges.push("無節次");
    return badges;
  }

  // ============================================================================
  // localStorage 狀態保存（依學期保存）
  // ============================================================================

  function saveUserState(semes) {
    if (!semes) return;
    try {
      const payload = {
        enrolledIds: state.enrolledIds,
        simIds: state.simIds,
        selectedClass: state.selectedClass,
        prefillSelfOpt: state.prefillSelfOpt,
        prefillAdvisor: state.prefillAdvisor,
        prefillWinter: state.prefillWinter,
        showWeekend: state.showWeekend,
        skipWinter: state.skipWinter,
      };
      localStorage.setItem(STORAGE_PREFIX + semes, JSON.stringify(payload));
      localStorage.setItem(STORAGE_PREFIX + "last_semes", semes);
    } catch {
      // 忽略無痕模式配額限制
    }
  }

  function loadUserState(semes) {
    try {
      const raw = localStorage.getItem(STORAGE_PREFIX + semes);
      if (!raw) return false;
      const saved = JSON.parse(raw);
      state.enrolledIds = Array.isArray(saved.enrolledIds) ? saved.enrolledIds : [];
      state.simIds = Array.isArray(saved.simIds) ? saved.simIds : [];
      state.selectedClass = saved.selectedClass || "";
      state.prefillSelfOpt = Boolean(saved.prefillSelfOpt);
      state.prefillAdvisor = saved.prefillAdvisor !== undefined ? Boolean(saved.prefillAdvisor) : true;
      state.prefillWinter = Boolean(saved.prefillWinter);
      state.showWeekend = Boolean(saved.showWeekend);
      state.skipWinter = saved.skipWinter !== undefined ? Boolean(saved.skipWinter) : true;
      return true;
    } catch {
      return false;
    }
  }

  // ============================================================================
  // 必修預填與衝堂運算
  // ============================================================================

  function getCreditLimitRule(selectedClass) {
    const cls = normalizeText(selectedClass || "");
    if (!cls) {
      return { max: 25, label: "日間部" };
    }
    if (cls.includes("五專")) {
      const m = cls.match(/([一二三四五])(?:[甲乙丙丁戊己庚辛A-Za-z]|班|$)/);
      const gradeMap = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5 };
      const g = m ? gradeMap[m[1]] : null;
      if (g === 4 || g === 5) {
        return { max: 28, label: "五專高年級" };
      }
      return { max: 32, label: "五專低年級" };
    }
    if (cls.includes("在職")) {
      return { max: 19, label: "在職專班" };
    }
    if (cls.startsWith("夜") || cls.includes("進修") || cls.includes("夜間")) {
      return { max: 21, label: "進修部" };
    }
    if (cls.includes("碩") || cls.includes("博")) {
      return null;
    }
    return { max: 25, label: "日間部" };
  }

  function computePrefillIds(courses, selectedClass, includeSelfOpt, includeAdvisor, includeWinter) {
    if (!selectedClass) return [];
    const res = [];
    for (const c of courses) {
      if (c.deptCode === GE_DEPT_CODE) continue;
      if (c.className !== selectedClass) continue;
      if (!c.type || !c.type.includes("必修")) continue;
      if (c.type.includes("自選") && !includeSelfOpt) continue;
      if (c.isAdvisor && !includeAdvisor) continue;
      if (c.isWinter && !includeWinter) continue;
      res.push(c.id);
    }
    return res;
  }

  function applyClassPrefill() {
    if (!state.catalog) return;
    const newEnrolled = computePrefillIds(
      state.catalog.courses,
      state.selectedClass,
      state.prefillSelfOpt,
      state.prefillAdvisor,
      state.prefillWinter
    );
    state.enrolledIds = newEnrolled;
    const enrSet = new Set(newEnrolled);
    state.simIds = state.simIds.filter((id) => !enrSet.has(id));
    saveUserState(state.activeSemes);
  }

  function analyzeSchedule() {
    const enrolledCourses = state.enrolledIds.map((id) => state.courseMap.get(id)).filter(Boolean);
    const simCourses = state.simIds.map((id) => state.courseMap.get(id)).filter(Boolean);
    const slotMap = new Map();

    for (const c of enrolledCourses) {
      if (state.skipWinter && c.isWinter) continue;
      for (const sl of c.slots || []) {
        const key = `${sl.day}-${sl.period}`;
        if (!slotMap.has(key)) slotMap.set(key, []);
        slotMap.get(key).push({ source: "enrolled", course: c });
      }
    }

    for (const c of simCourses) {
      if (state.skipWinter && c.isWinter) continue;
      for (const sl of c.slots || []) {
        const key = `${sl.day}-${sl.period}`;
        if (!slotMap.has(key)) slotMap.set(key, []);
        slotMap.get(key).push({ source: "sim", course: c });
      }
    }

    const conflicts = [];
    let hasWeekend = false;
    for (const [key, entries] of slotMap.entries()) {
      const [dStr, pStr] = key.split("-");
      const day = Number(dStr);
      const period = Number(pStr);
      if (day === 6 || day === 7) hasWeekend = true;
      if (entries.length > 1) {
        conflicts.push({ day, period, entries });
      }
    }
    conflicts.sort((a, b) => a.day - b.day || a.period - b.period);

    return {
      enrolledCourses,
      simCourses,
      slotMap,
      occupiedKeys: new Set(slotMap.keys()),
      conflicts,
      hasWeekend,
    };
  }

  function hasConflictWithOccupied(c, occupiedKeys) {
    if (state.skipWinter && c.isWinter) return false;
    for (const sl of c.slots || []) {
      if (occupiedKeys.has(`${sl.day}-${sl.period}`)) return true;
    }
    return false;
  }

  function matchDayPeriodFilter(c) {
    if (state.selectedDays.length === 0) return true;
    const slots = c.slots || [];
    for (const d of state.selectedDays) {
      const targetPeriods = state.dayPeriodsMap[d] || [];
      if (targetPeriods.length === 0) {
        if (slots.some((sl) => sl.day === d)) return true;
      } else {
        const pSet = new Set(targetPeriods);
        if (slots.some((sl) => sl.day === d && pSet.has(sl.period))) return true;
      }
    }
    return false;
  }

  function sortCoursesByGrade(list) {
    return list.slice().sort((a, b) => {
      const ga = a.grade !== null && a.grade !== undefined ? a.grade : 99;
      const gb = b.grade !== null && b.grade !== undefined ? b.grade : 99;
      if (ga !== gb) return ga - gb;
      if (a.deptCode !== b.deptCode) return String(a.deptCode).localeCompare(String(b.deptCode));
      if (a.className !== b.className) return String(a.className).localeCompare(String(b.className), "zh-Hant");
      return String(a.id).localeCompare(String(b.id));
    });
  }

  function findMatchingClass(query) {
    if (!state.catalog) return null;
    const q = normalizeSearchKey(query);
    if (!q || q.length < 2) return null;

    const classSet = new Set();
    for (const c of state.catalog.courses) {
      if (c.deptCode === GE_DEPT_CODE || !c.className) continue;
      classSet.add(c.className);
    }
    const classes = Array.from(classSet);
    const exact = classes.find((cls) => normalizeSearchKey(cls) === q);
    if (exact) return exact;

    const matches = classes.filter((cls) => normalizeSearchKey(cls).includes(q));
    if (matches.length === 1) return matches[0];
    return null;
  }

  function selectClassAutomatically(matchedClass) {
    if (!matchedClass || matchedClass === state.selectedClass) return false;
    state.selectedClass = matchedClass;
    applyClassPrefill();
    state.onlyNoConflict = state.enrolledIds.length > 0 || state.simIds.length > 0;
    const chk = document.getElementById("chkOnlyNoConflict");
    if (chk) chk.checked = state.onlyNoConflict;
    renderSidebarControls();
    renderAll();
    showToast(`已自動選擇班級：${matchedClass}`);
    return true;
  }

  function scrollToTableTop() {
    const target =
      document.querySelector("#searchTableContainer tbody tr") ||
      document.getElementById("searchTableContainer");
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function renderPaginationControls(container, total, totalPages, startIdx) {
    if (!container) return;
    if (total === 0) {
      container.innerHTML = "";
      return;
    }
    container.innerHTML = `
      <span>第 ${state.page} / ${totalPages} 頁（顯示 ${startIdx + 1}–${Math.min(startIdx + PAGE_SIZE, total)} 筆）</span>
      <div style="display:flex;gap:6px;">
        <button class="btn btn-secondary btn-sm" type="button" data-page-dir="prev" ${state.page <= 1 ? "disabled" : ""}>上一頁</button>
        <button class="btn btn-secondary btn-sm" type="button" data-page-dir="next" ${state.page >= totalPages ? "disabled" : ""}>下一頁</button>
      </div>
    `;
    const prevBtn = container.querySelector('[data-page-dir="prev"]');
    const nextBtn = container.querySelector('[data-page-dir="next"]');
    if (prevBtn) {
      prevBtn.addEventListener("click", () => {
        if (state.page > 1) {
          state.page -= 1;
          renderSearchResults();
          scrollToTableTop();
        }
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener("click", () => {
        if (state.page < totalPages) {
          state.page += 1;
          renderSearchResults();
          scrollToTableTop();
        }
      });
    }
  }

  // ============================================================================
  // 畫面渲染
  // ============================================================================

  function renderSidebarControls() {
    const courses = state.catalog.courses;
    const facets = state.catalog.facets;

    document.getElementById("catalogMeta").innerHTML = `
      <div>學期：<strong>${escapeHtml(state.catalog.semesterLabel)}</strong></div>
      <div>總課程數：<strong>${courses.length.toLocaleString()}</strong> 門</div>
      <div>資料更新：${escapeHtml(state.catalog.fetchedAt)}</div>
    `;

    const q = normalizeSearchKey(state.classSearchQuery);
    const classSet = new Set();
    for (const c of courses) {
      if (c.deptCode === GE_DEPT_CODE || !c.className) continue;
      if (q && !normalizeSearchKey(c.className).includes(q)) continue;
      classSet.add(c.className);
    }
    const classes = Array.from(classSet).sort((a, b) => a.localeCompare(b, "zh-Hant"));
    const classSel = document.getElementById("selectClass");
    classSel.innerHTML =
      '<option value="">（請選擇班級）</option>' +
      classes.map((cls) => `<option value="${escapeHtml(cls)}">${escapeHtml(cls)}</option>`).join("");
    if (state.selectedClass && classSet.has(state.selectedClass)) {
      classSel.value = state.selectedClass;
    } else if (state.selectedClass && !q) {
      state.selectedClass = "";
      classSel.value = "";
    }

    const hasSelfOpt = facets.types.some((t) => t.includes("自選"));
    document.getElementById("wrapPrefillSelfOpt").style.display = hasSelfOpt ? "inline-flex" : "none";
    document.getElementById("chkPrefillSelfOpt").checked = state.prefillSelfOpt;
    document.getElementById("chkPrefillAdvisor").checked = state.prefillAdvisor;
    document.getElementById("chkPrefillWinter").checked = state.prefillWinter;
    document.getElementById("btnResetClass").disabled = !state.selectedClass;

    const fDept = document.getElementById("filterDept");
    fDept.innerHTML =
      '<option value="">全部開課單位</option>' +
      facets.departments
        .map(([code, name]) => `<option value="${escapeHtml(code)}">[${escapeHtml(code)}] ${escapeHtml(name)}</option>`)
        .join("");
    fDept.value = state.filterDept;

    const fType = document.getElementById("filterType");
    fType.innerHTML =
      '<option value="">全部修別</option>' +
      facets.types.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join("");
    fType.value = state.filterType;

    const fCat = document.getElementById("filterCategory");
    fCat.innerHTML =
      '<option value="">全部通識領域</option>' +
      facets.categories.map((cat) => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`).join("");
    fCat.value = state.filterCategory;
  }

  function renderDayPeriodUI() {
    const dayBox = document.getElementById("dayCheckboxes");
    dayBox.innerHTML = [1, 2, 3, 4, 5, 6, 7]
      .map((d) => {
        const checked = state.selectedDays.includes(d) ? "checked" : "";
        return `<label class="day-chip"><input type="checkbox" data-day="${d}" ${checked} /><span>${DAY_NAMES[d]}</span></label>`;
      })
      .join("");

    dayBox.querySelectorAll("input[type=checkbox]").forEach((inp) => {
      inp.addEventListener("change", (e) => {
        const d = Number(e.target.dataset.day);
        if (e.target.checked) {
          if (!state.selectedDays.includes(d)) state.selectedDays.push(d);
          state.selectedDays.sort((a, b) => a - b);
        } else {
          state.selectedDays = state.selectedDays.filter((x) => x !== d);
        }
        state.page = 1;
        renderDayPeriodUI();
        renderSearchResults();
      });
    });

    const perDayBox = document.getElementById("perDayPeriodsContainer");
    if (state.selectedDays.length === 0) {
      perDayBox.innerHTML = "";
      return;
    }

    perDayBox.innerHTML = state.selectedDays
      .map((d) => {
        const selectedP = new Set(state.dayPeriodsMap[d] || []);
        const chips = VALID_PERIODS.map((p) => {
          const chk = selectedP.has(p) ? "checked" : "";
          return `<label class="period-chip" title="${PERIOD_TIMES[p]}"><input type="checkbox" data-day="${d}" data-period="${p}" ${chk} /><span>第${p}節</span></label>`;
        }).join("");
        return `
          <div class="day-period-row">
            <div class="day-period-header">
              <span>${DAY_NAMES[d]} 節次（未選代表該日不限節次）</span>
              <button type="button" class="btn-link" data-clear-day="${d}">清除${DAY_NAMES[d]}節次</button>
            </div>
            <div class="period-chip-grid">${chips}</div>
          </div>
        `;
      })
      .join("");

    perDayBox.querySelectorAll("input[type=checkbox]").forEach((inp) => {
      inp.addEventListener("change", (e) => {
        const d = Number(e.target.dataset.day);
        const p = Number(e.target.dataset.period);
        const cur = new Set(state.dayPeriodsMap[d] || []);
        if (e.target.checked) cur.add(p);
        else cur.delete(p);
        state.dayPeriodsMap[d] = Array.from(cur).sort((a, b) => a - b);
        state.page = 1;
        renderSearchResults();
      });
    });

    perDayBox.querySelectorAll("button[data-clear-day]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const d = Number(e.target.dataset.clearDay);
        state.dayPeriodsMap[d] = [];
        state.page = 1;
        renderDayPeriodUI();
        renderSearchResults();
      });
    });
  }


  // ============================================================================
  // 畢業門檻與學分檢核（預設電機控晶 128 學分規則，支援自訂與 localStorage 保存）
  // ============================================================================

  const GRAD_STORAGE_KEY = "stust_grad_v1";

  const DEFAULT_GRAD_RULES = {
    totalTarget: 128,
    geTarget: 25,
    geBasicTarget: 18,
    geCatTarget: 7,
    capArts: 4,
    capSocial: 2,
    capPractice: 7,
    majorReqTarget: 66,
    majorOptTarget: 37,
    capOutDept: 15,
    minOutDeptCount: 2,
    hasCrossProgram: false,
    homeDeptCode: "",
  };

  const DEFAULT_PRIOR_CREDITS = {
    geBasic: 0,
    geArts: 0,
    geSocial: 0,
    gePractice: 0,
    geAnchor: 0,
    majorReq: 0,
    inDeptOpt: 0,
    outDeptOpt: 0,
    outDeptCount: 0,
  };

  let gradRules = { ...DEFAULT_GRAD_RULES };
  let priorCredits = { ...DEFAULT_PRIOR_CREDITS };

  function loadGradConfig() {
    try {
      const raw = localStorage.getItem(GRAD_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.rules) {
        gradRules = { ...DEFAULT_GRAD_RULES, ...parsed.rules };
      }
      if (parsed && parsed.prior) {
        priorCredits = { ...DEFAULT_PRIOR_CREDITS, ...parsed.prior };
      }
    } catch {
      // ignore
    }
  }

  function saveGradConfig() {
    try {
      localStorage.setItem(
        GRAD_STORAGE_KEY,
        JSON.stringify({ rules: gradRules, prior: priorCredits })
      );
    } catch {
      // ignore
    }
  }

  function inferHomeDeptCode() {
    if (gradRules.homeDeptCode) return gradRules.homeDeptCode;
    if (state.selectedClass && state.catalog) {
      for (const c of state.catalog.courses) {
        if (c.deptCode !== GE_DEPT_CODE && c.className === state.selectedClass && c.deptCode) {
          return c.deptCode;
        }
      }
    }
    return "";
  }

  function evaluateGraduation(info) {
    const homeDept = inferHomeDeptCode();
    const sem = {
      geBasic: 0,
      geArts: 0,
      geSocial: 0,
      gePractice: 0,
      geAnchor: 0,
      majorReq: 0,
      inDeptOpt: 0,
      outDeptOpt: 0,
      outDeptCount: 0,
    };
    const microCourses = [];
    const groups = {
      geBasic: [],
      geCat: [],
      majorReq: [],
      inDeptOpt: [],
      outDeptOpt: [],
    };

    const allSelected = [...info.enrolledCourses, ...info.simCourses];
    for (const c of allSelected) {
      const cr = Number(c.credits || 0);
      const cname = c.name || "";
      const cat = c.category || "";
      const deptName = c.department || "";
      const ctype = c.type || "";

      if (cname.includes("◎")) {
        microCourses.push(c);
      }

      if (c.deptCode === GE_DEPT_CODE) {
        if (cat.includes("人文藝術")) {
          sem.geArts += cr;
          groups.geCat.push(c);
        } else if (cat.includes("社會科學")) {
          sem.geSocial += cr;
          groups.geCat.push(c);
        } else if (cat.includes("綜合實踐")) {
          sem.gePractice += cr;
          groups.geCat.push(c);
        } else if (cname.includes("大學定錨")) {
          sem.geAnchor += cr;
          groups.geCat.push(c);
        } else {
          sem.geBasic += cr;
          groups.geBasic.push(c);
        }
        continue;
      }

      if (ctype.includes("必修")) {
        const isCommonCenter =
          ["共同科", "雙語中心", "體育中心", "華語中心"].some((k) => deptName.includes(k)) ||
          ["01", "14", "15"].includes(c.deptCode);
        if (isCommonCenter && c.className !== state.selectedClass && (!homeDept || c.deptCode !== homeDept)) {
          sem.geBasic += cr;
          groups.geBasic.push(c);
        } else {
          sem.majorReq += cr;
          groups.majorReq.push(c);
        }
      } else {
        if (homeDept && c.deptCode !== homeDept) {
          sem.outDeptOpt += cr;
          sem.outDeptCount += 1;
          groups.outDeptOpt.push(c);
        } else {
          sem.inDeptOpt += cr;
          groups.inDeptOpt.push(c);
        }
      }
    }

    const r = gradRules;
    const p = priorCredits;

    const rawArts = Number(p.geArts || 0) + sem.geArts;
    const rawSocial = Number(p.geSocial || 0) + sem.geSocial;
    const rawPractice = Number(p.gePractice || 0) + sem.gePractice;
    const rawAnchor = Number(p.geAnchor || 0) + sem.geAnchor;

    const countedArts = Math.min(rawArts, r.capArts);
    const countedSocial = Math.min(rawSocial, r.capSocial);
    const countedPractice = Math.min(rawPractice, r.capPractice);
    const countedAnchor = Math.min(rawAnchor, 1);

    const geBasicTotal = Number(p.geBasic || 0) + sem.geBasic;
    const geCatRawCounted = countedArts + countedSocial + countedPractice + countedAnchor;
    const geBasicRecognized = Math.min(geBasicTotal, r.geBasicTarget);
    const geCatRecognized = Math.min(geCatRawCounted, r.geCatTarget);
    const geTotalRecognized = Math.min(geBasicRecognized + geCatRecognized, r.geTarget);

    const majorReqTotal = Number(p.majorReq || 0) + sem.majorReq;
    const majorReqRecognized = Math.min(majorReqTotal, r.majorReqTarget);

    const rawInDeptOpt = Number(p.inDeptOpt || 0) + sem.inDeptOpt;
    const rawOutDeptOpt = Number(p.outDeptOpt || 0) + sem.outDeptOpt;
    const countedOutDeptOpt = Math.min(rawOutDeptOpt, r.capOutDept);
    const majorOptTotal = rawInDeptOpt + countedOutDeptOpt;

    // 專業必修若超修，不影響專業選修；總有效學分以各項可採計學分加總
    const totalRecognized = geTotalRecognized + majorReqTotal + majorOptTotal;

    const totalOutDeptCount = Number(p.outDeptCount || 0) + sem.outDeptCount;
    const crossMet = Boolean(r.hasCrossProgram) || totalOutDeptCount >= r.minOutDeptCount;

    const alerts = [];
    if (rawArts > r.capArts) {
      alerts.push(`人文藝術領域累計 ${formatCredits(rawArts)} 學分，超過上限，僅採計 ${r.capArts} 學分。`);
    }
    if (rawSocial > r.capSocial) {
      alerts.push(`社會科學領域累計 ${formatCredits(rawSocial)} 學分，超過上限，僅採計 ${r.capSocial} 學分。`);
    }
    if (rawPractice > r.capPractice) {
      alerts.push(`綜合實踐領域累計 ${formatCredits(rawPractice)} 學分，超過上限，僅採計 ${r.capPractice} 學分。`);
    }
    if (rawOutDeptOpt > r.capOutDept) {
      alerts.push(`外系選修累計 ${formatCredits(rawOutDeptOpt)} 學分，超過承認上限，僅採計 ${r.capOutDept} 學分。`);
    }
    if (!homeDept) {
      alerts.push("尚未選擇班級或設定「所屬本系」，目前選修課暫皆歸類為本系專業選修；建議選擇班級或於下方指定本系以準確區分外系選修。");
    }

    return {
      homeDept,
      sem,
      microCourses,
      groups,
      geBasicTotal,
      rawArts,
      rawSocial,
      rawPractice,
      rawAnchor,
      countedArts,
      countedSocial,
      countedPractice,
      countedAnchor,
      geCatRawCounted,
      geTotalRecognized,
      majorReqTotal,
      majorReqRecognized,
      rawInDeptOpt,
      rawOutDeptOpt,
      countedOutDeptOpt,
      majorOptTotal,
      totalRecognized,
      totalOutDeptCount,
      crossMet,
      alerts,
    };
  }

  function syncGradInputsFromState() {
    const mapRules = [
      ["gradTotalTarget", "totalTarget"],
      ["gradGeTarget", "geTarget"],
      ["gradGeBasicTarget", "geBasicTarget"],
      ["gradGeCatTarget", "geCatTarget"],
      ["gradCapArts", "capArts"],
      ["gradCapSocial", "capSocial"],
      ["gradCapPractice", "capPractice"],
      ["gradMajorReqTarget", "majorReqTarget"],
      ["gradMajorOptTarget", "majorOptTarget"],
      ["gradCapOutDept", "capOutDept"],
      ["gradMinOutDeptCount", "minOutDeptCount"],
    ];
    for (const [elId, key] of mapRules) {
      const el = document.getElementById(elId);
      if (el) el.value = gradRules[key];
    }
    const chkCross = document.getElementById("gradHasCrossProgram");
    if (chkCross) chkCross.checked = Boolean(gradRules.hasCrossProgram);

    const homeSel = document.getElementById("gradHomeDept");
    if (homeSel && state.catalog) {
      const nonGe = state.catalog.facets.departments.filter(([code]) => code !== GE_DEPT_CODE);
      const inferred = inferHomeDeptCode();
      const inferredLabel = inferred
        ? (nonGe.find(([c]) => c === inferred)?.[1] || inferred)
        : "尚未選擇班級";
      homeSel.innerHTML =
        `<option value="">自動依所選班級（${escapeHtml(inferredLabel)}）</option>` +
        nonGe
          .map(([code, name]) => `<option value="${escapeHtml(code)}">[${escapeHtml(code)}] ${escapeHtml(name)}</option>`)
          .join("");
      homeSel.value = gradRules.homeDeptCode || "";
    }

    const mapPrior = [
      ["priorGeBasic", "geBasic"],
      ["priorGeArts", "geArts"],
      ["priorGeSocial", "geSocial"],
      ["priorGePractice", "gePractice"],
      ["priorGeAnchor", "geAnchor"],
      ["priorMajorReq", "majorReq"],
      ["priorInDeptOpt", "inDeptOpt"],
      ["priorOutDeptOpt", "outDeptOpt"],
      ["priorOutDeptCount", "outDeptCount"],
    ];
    for (const [elId, key] of mapPrior) {
      const el = document.getElementById(elId);
      if (el) el.value = priorCredits[key];
    }
  }

  function renderGradTile(title, current, target, subText, unit = "學分") {
    const pct = target > 0 ? Math.min(100, Math.round((current / target) * 100)) : 100;
    const isDone = current >= target;
    const diff = Math.max(0, target - current);
    const statusText = isDone ? "✓ 已完成" : `尚缺 ${formatCredits(diff)} ${unit}`;
    return `
      <div class="grad-tile ${isDone ? "done" : ""}">
        <div class="grad-tile-top">
          <span>${escapeHtml(title)}</span>
          <span class="grad-status-tag ${isDone ? "done" : "pending"}">${statusText}</span>
        </div>
        <div class="grad-tile-num">${formatCredits(current)} / ${formatCredits(target)} ${unit}</div>
        <div class="grad-bar-track"><div class="grad-bar-fill" style="width:${pct}%;"></div></div>
        <div class="grad-tile-sub">${subText}</div>
      </div>
    `;
  }

  function renderGraduationSection(info) {
    const section = document.getElementById("gradSection");
    if (!section || !state.catalog) return;

    const g = evaluateGraduation(info);
    const r = gradRules;

    const totalDone = g.totalRecognized >= r.totalTarget;
    const geDone = g.geTotalRecognized >= r.geTarget;
    const majorReqDone = g.majorReqTotal >= r.majorReqTarget;
    const majorOptDone = g.majorOptTotal >= r.majorOptTarget;
    const allMet = totalDone && geDone && majorReqDone && majorOptDone && g.crossMet;

    const overallBadge = document.getElementById("gradOverallBadge");
    if (allMet) {
      overallBadge.className = "pill pill-green";
      overallBadge.textContent = "✓ 已達設定畢業門檻";
    } else {
      const lackTotal = Math.max(0, r.totalTarget - g.totalRecognized);
      overallBadge.className = "pill pill-blue";
      overallBadge.textContent = `總計 ${formatCredits(g.totalRecognized)} / ${r.totalTarget} 學分（尚缺 ${formatCredits(lackTotal)}）`;
    }

    const doneItems = [];
    const pendingItems = [];
    if (geDone) doneItems.push("通識必修");
    else pendingItems.push(`通識必修尚缺 ${formatCredits(r.geTarget - g.geTotalRecognized)} 學分`);

    if (majorReqDone) doneItems.push("專業必修");
    else pendingItems.push(`專業必修尚缺 ${formatCredits(r.majorReqTarget - g.majorReqTotal)} 學分`);

    if (majorOptDone) doneItems.push("專業選修");
    else pendingItems.push(`專業選修尚缺 ${formatCredits(r.majorOptTarget - g.majorOptTotal)} 學分`);

    if (g.crossMet) doneItems.push("跨領域／外系門檻");
    else pendingItems.push(`跨領域門檻（尚缺 ${Math.max(0, r.minOutDeptCount - g.totalOutDeptCount)} 門外系課或完成學分學程）`);

    const summaryEl = document.getElementById("gradSummaryBanner");
    summaryEl.innerHTML =
      `<div><strong>已完成項目：</strong>${doneItems.length ? doneItems.join("、") : "尚無"}</div>` +
      `<div><strong>尚未完成：</strong>${pendingItems.length ? pendingItems.join("；") : "全部達標！"}</div>`;

    const semGeTotal = g.sem.geBasic + g.sem.geArts + g.sem.geSocial + g.sem.gePractice + g.sem.geAnchor;
    const semOptTotal = g.sem.inDeptOpt + g.sem.outDeptOpt;

    const tilesHtml = [
      renderGradTile(
        "總畢業學分（有效採計）",
        g.totalRecognized,
        r.totalTarget,
        `本學期課表貢獻 ${formatCredits(semGeTotal + g.sem.majorReq + semOptTotal)} 學分`
      ),
      renderGradTile(
        "通識必修",
        g.geTotalRecognized,
        r.geTarget,
        `基礎 ${formatCredits(g.geBasicTotal)}/${r.geBasicTarget} · 分類 ${formatCredits(g.geCatRawCounted)}/${r.geCatTarget}<br/>人文 ${formatCredits(g.countedArts)}/${r.capArts} · 社科 ${formatCredits(g.countedSocial)}/${r.capSocial} · 實踐 ${formatCredits(g.countedPractice)}/${r.capPractice}${g.countedAnchor > 0 ? ` · 定錨 ${formatCredits(g.countedAnchor)}/1` : ""}`
      ),
      renderGradTile(
        "專業必修",
        g.majorReqTotal,
        r.majorReqTarget,
        `本學期課表貢獻 ${formatCredits(g.sem.majorReq)} 學分`
      ),
      renderGradTile(
        "專業選修（含外系）",
        g.majorOptTotal,
        r.majorOptTarget,
        `本系 ${formatCredits(g.rawInDeptOpt)} 學分 ＋ 外系採計 ${formatCredits(g.countedOutDeptOpt)}/${r.capOutDept} 學分`
      ),
      (() => {
        const isDone = g.crossMet;
        const pct = r.hasCrossProgram
          ? 100
          : r.minOutDeptCount > 0
          ? Math.min(100, Math.round((g.totalOutDeptCount / r.minOutDeptCount) * 100))
          : 100;
        const statusTxt = isDone ? "✓ 已達成" : `尚缺 ${Math.max(0, r.minOutDeptCount - g.totalOutDeptCount)} 門`;
        const mainTxt = r.hasCrossProgram
          ? "已完成跨領域學分學程"
          : `外系選修 ${g.totalOutDeptCount} / ${r.minOutDeptCount} 門`;
        const microTxt = g.microCourses.length > 0
          ? `本學期含「◎」數位科技微學程：${g.microCourses.length} 門（${g.microCourses.map((c) => escapeHtml(c.name)).join("、")}）`
          : "本學期課表尚無「◎」數位科技微學程科目";
        return `
          <div class="grad-tile ${isDone ? "done" : ""}">
            <div class="grad-tile-top">
              <span>跨領域 &amp; ◎微學程</span>
              <span class="grad-status-tag ${isDone ? "done" : "pending"}">${statusTxt}</span>
            </div>
            <div class="grad-tile-num">${mainTxt}</div>
            <div class="grad-bar-track"><div class="grad-bar-fill" style="width:${pct}%;"></div></div>
            <div class="grad-tile-sub">${microTxt}</div>
          </div>
        `;
      })(),
    ].join("");
    document.getElementById("gradProgressGrid").innerHTML = tilesHtml;

    const alertsEl = document.getElementById("gradAlertsContainer");
    if (g.alerts.length === 0) {
      alertsEl.innerHTML = "";
    } else {
      alertsEl.innerHTML = g.alerts
        .map((msg) => `<div class="grad-alert-item">⚠️ ${escapeHtml(msg)}</div>`)
        .join("");
    }

    const fmtList = (arr) =>
      arr.length === 0
        ? "無"
        : arr.map((c) => `${escapeHtml(c.name)}(${formatCredits(c.credits)})`).join("、");
    document.getElementById("gradBreakdownBox").innerHTML = `
      <div><strong>本學期課表自動歸類明細</strong>（已選＋模擬共 ${info.enrolledCourses.length + info.simCourses.length} 門）：</div>
      <div>• <strong>基礎通識</strong>（${formatCredits(g.sem.geBasic)} 學分）：${fmtList(g.groups.geBasic)}</div>
      <div>• <strong>分類通識</strong>（人文 ${formatCredits(g.sem.geArts)} / 社科 ${formatCredits(g.sem.geSocial)} / 實踐 ${formatCredits(g.sem.gePractice)} / 定錨 ${formatCredits(g.sem.geAnchor)}）：${fmtList(g.groups.geCat)}</div>
      <div>• <strong>專業必修</strong>（${formatCredits(g.sem.majorReq)} 學分）：${fmtList(g.groups.majorReq)}</div>
      <div>• <strong>本系選修</strong>（${formatCredits(g.sem.inDeptOpt)} 學分）：${fmtList(g.groups.inDeptOpt)}</div>
      <div>• <strong>外系選修</strong>（${formatCredits(g.sem.outDeptOpt)} 學分，${g.sem.outDeptCount} 門）：${fmtList(g.groups.outDeptOpt)}</div>
    `;
  }

  function bindGradEvents() {
    const ruleInputMap = [
      ["gradTotalTarget", "totalTarget"],
      ["gradGeTarget", "geTarget"],
      ["gradGeBasicTarget", "geBasicTarget"],
      ["gradGeCatTarget", "geCatTarget"],
      ["gradCapArts", "capArts"],
      ["gradCapSocial", "capSocial"],
      ["gradCapPractice", "capPractice"],
      ["gradMajorReqTarget", "majorReqTarget"],
      ["gradMajorOptTarget", "majorOptTarget"],
      ["gradCapOutDept", "capOutDept"],
      ["gradMinOutDeptCount", "minOutDeptCount"],
    ];
    for (const [elId, key] of ruleInputMap) {
      const el = document.getElementById(elId);
      if (el) {
        el.addEventListener("input", (e) => {
          const v = Number(e.target.value);
          gradRules[key] = Number.isFinite(v) && v >= 0 ? v : 0;
          saveGradConfig();
          renderGraduationSection(analyzeSchedule());
        });
      }
    }

    const chkCross = document.getElementById("gradHasCrossProgram");
    if (chkCross) {
      chkCross.addEventListener("change", (e) => {
        gradRules.hasCrossProgram = e.target.checked;
        saveGradConfig();
        renderGraduationSection(analyzeSchedule());
      });
    }

    const homeSel = document.getElementById("gradHomeDept");
    if (homeSel) {
      homeSel.addEventListener("change", (e) => {
        gradRules.homeDeptCode = e.target.value;
        saveGradConfig();
        renderGraduationSection(analyzeSchedule());
      });
    }

    const priorInputMap = [
      ["priorGeBasic", "geBasic"],
      ["priorGeArts", "geArts"],
      ["priorGeSocial", "geSocial"],
      ["priorGePractice", "gePractice"],
      ["priorGeAnchor", "geAnchor"],
      ["priorMajorReq", "majorReq"],
      ["priorInDeptOpt", "inDeptOpt"],
      ["priorOutDeptOpt", "outDeptOpt"],
      ["priorOutDeptCount", "outDeptCount"],
    ];
    for (const [elId, key] of priorInputMap) {
      const el = document.getElementById(elId);
      if (el) {
        el.addEventListener("input", (e) => {
          const v = Number(e.target.value);
          priorCredits[key] = Number.isFinite(v) && v >= 0 ? v : 0;
          saveGradConfig();
          renderGraduationSection(analyzeSchedule());
        });
      }
    }

    const btnReset = document.getElementById("btnResetGradDefault");
    if (btnReset) {
      btnReset.addEventListener("click", () => {
        gradRules = { ...DEFAULT_GRAD_RULES };
        saveGradConfig();
        syncGradInputsFromState();
        renderGraduationSection(analyzeSchedule());
        showToast("已套用電機控晶 128 學分畢業門檻預設");
      });
    }

    const btnClearPrior = document.getElementById("btnClearPriorCredits");
    if (btnClearPrior) {
      btnClearPrior.addEventListener("click", () => {
        priorCredits = { ...DEFAULT_PRIOR_CREDITS };
        saveGradConfig();
        syncGradInputsFromState();
        renderGraduationSection(analyzeSchedule());
        showToast("已歸零先前已修學分");
      });
    }
  }

  function renderAll() {
    if (!state.catalog) return;
    const info = analyzeSchedule();
    const enrCredits = info.enrolledCourses.reduce((acc, c) => acc + Number(c.credits || 0), 0);
    const simCredits = info.simCourses.reduce((acc, c) => acc + Number(c.credits || 0), 0);

    document.getElementById("enrolledSummary").textContent =
      `目前已選：${info.enrolledCourses.length} 門 / ${formatCredits(enrCredits)} 學分`;

    const btnClearSim = document.getElementById("btnClearSim");
    const simContainer = document.getElementById("simListContainer");
    if (info.simCourses.length === 0) {
      btnClearSim.style.display = "none";
      simContainer.innerHTML =
        '<div class="empty-sim-hint">尚未加入模擬課程，可在右側課表點選空堂或於下方清單點擊「+ 模擬」。</div>';
    } else {
      btnClearSim.style.display = "inline-block";
      simContainer.innerHTML = info.simCourses
        .map(
          (sc) => `
          <div class="sim-item">
            <div>
              <div class="sim-item-title">${escapeHtml(sc.name)}</div>
              <div class="sim-item-meta">${escapeHtml(sc.id)} · ${formatCredits(sc.credits)} 學分 · ${escapeHtml(sc.timeDisplay)}</div>
            </div>
            <button type="button" class="btn btn-danger-outline" data-rm-sim="${escapeHtml(sc.id)}" title="移除此模擬課">✕</button>
          </div>`
        )
        .join("");

      simContainer.querySelectorAll("button[data-rm-sim]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          const id = e.currentTarget.dataset.rmSim;
          const target = state.courseMap.get(id);
          state.simIds = state.simIds.filter((x) => x !== id);
          saveUserState(state.activeSemes);
          renderAll();
          if (target) showToast(`已移除模擬：${target.name}`);
        });
      });
    }

    const totalCredits = enrCredits + simCredits;
    const creditRule = getCreditLimitRule(state.selectedClass);
    const overCreditPill =
      creditRule && totalCredits > creditRule.max
        ? `<span class="pill pill-amber" title="依南臺科技大學學生選課要點第四點，${escapeHtml(creditRule.label)}每學期不得多於 ${creditRule.max} 學分">⚠️ 超修警告：${formatCredits(totalCredits)} / 上限 ${creditRule.max} 學分（${escapeHtml(creditRule.label)}）</span>`
        : "";
    const conflictClass = info.conflicts.length > 0 ? "pill-red" : "pill-green";
    const conflictText = info.conflicts.length > 0 ? `⚠️ 衝堂 ${info.conflicts.length} 節` : "✓ 無衝堂";
    const statusHtml = `
      <span class="pill pill-neutral">${escapeHtml(state.catalog.semesterLabel)}</span>
      <span class="pill pill-blue">已選 ${info.enrolledCourses.length} 門 / ${formatCredits(enrCredits)} 學分</span>
      <span class="pill pill-green">模擬 +${info.simCourses.length} 門 / +${formatCredits(simCredits)} 學分</span>
      <span class="pill pill-neutral">佔用 ${info.occupiedKeys.size} 節</span>
      <span class="pill ${conflictClass}">${conflictText}</span>
      ${overCreditPill}
    `;
    setStatusBarHtml(statusHtml);

    const banner = document.getElementById("conflictBanner");
    if (info.conflicts.length > 0) {
      const lines = info.conflicts.slice(0, 5).map((cf) => {
        const names = cf.entries.map((e) => escapeHtml(e.course.name)).join(" / ");
        return `<li>${DAY_NAMES[cf.day]} 第 ${cf.period} 節：${names}</li>`;
      });
      const extra = info.conflicts.length > 5 ? `<li>...另有 ${info.conflicts.length - 5} 處衝堂</li>` : "";
      banner.style.display = "block";
      banner.innerHTML = `<strong>偵測到 ${info.conflicts.length} 個衝堂節次！</strong><ul style="margin:6px 0 0 18px;padding:0;">${lines.join("")}${extra}</ul>`;
    } else {
      banner.style.display = "none";
      banner.innerHTML = "";
    }

    document.getElementById("chkShowWeekend").checked = state.showWeekend;
    document.getElementById("chkSkipWinter").checked = state.skipWinter;
    document.getElementById("weekendNotice").style.display =
      info.hasWeekend && !state.showWeekend ? "block" : "none";

    const days = state.showWeekend ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5];
    let ttHtml = '<table class="stust-tt"><thead><tr><th class="p-col">節次 / 時間</th>';
    for (const d of days) ttHtml += `<th>${DAY_NAMES[d]}</th>`;
    ttHtml += "</tr></thead><tbody>";

    for (const p of VALID_PERIODS) {
      ttHtml += `<tr><td class="p-col">第 ${p} 節<span class="p-time">${PERIOD_TIMES[p]}</span></td>`;
      for (const d of days) {
        const entries = info.slotMap.get(`${d}-${p}`) || [];
        if (entries.length === 0) {
          ttHtml += `<td class="stust-cell-empty" data-empty-day="${d}" data-empty-period="${p}" title="點擊篩選 ${DAY_NAMES[d]} 第 ${p} 節課程"></td>`;
          continue;
        }
        const isConflict = entries.length > 1;
        ttHtml += `<td${isConflict ? ' class="stust-cell-conflict"' : ""}>`;
        for (const item of entries) {
          const c = item.course;
          const cls = isConflict
            ? "stust-card stust-conflict"
            : item.source === "enrolled"
            ? "stust-card stust-enrolled"
            : "stust-card stust-sim";
          const tag = isConflict ? "衝堂" : item.source === "enrolled" ? "已選" : "模擬";
          ttHtml += `
            <div class="${cls}">
              <div class="stust-cname">[${tag}] ${escapeHtml(c.name)}</div>
              <div class="stust-cmeta">${escapeHtml(c.teacher || "未標示")} · ${escapeHtml(c.id)} · ${escapeHtml(c.type)} (${formatCredits(c.credits)}學分)</div>
            </div>
          `;
        }
        ttHtml += "</td>";
      }
      ttHtml += "</tr>";
    }
    ttHtml += "</tbody></table>";
    const ttContainer = document.getElementById("timetableContainer");
    ttContainer.innerHTML = ttHtml;

    ttContainer.querySelectorAll("td.stust-cell-empty").forEach((cell) => {
      cell.addEventListener("click", (e) => {
        const d = Number(e.currentTarget.dataset.emptyDay);
        const p = Number(e.currentTarget.dataset.emptyPeriod);
        if (!state.selectedDays.includes(d)) {
          state.selectedDays.push(d);
          state.selectedDays.sort((a, b) => a - b);
        }
        const curP = new Set(state.dayPeriodsMap[d] || []);
        curP.add(p);
        state.dayPeriodsMap[d] = Array.from(curP).sort((a, b) => a - b);
        state.page = 1;
        renderDayPeriodUI();
        renderSearchResults();
        showToast(`已鎖定空堂：${DAY_NAMES[d]} 第 ${p} 節`);
        const searchSec = document.getElementById("searchSection");
        if (searchSec) searchSec.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });

    renderSearchResults(info.occupiedKeys);
    renderBottomDetails(info);
  }

  function renderSearchResults(occupiedKeysArg) {
    if (!state.catalog) return;
    const occupiedKeys = occupiedKeysArg || analyzeSchedule().occupiedKeys;
    const enrSet = new Set(state.enrolledIds);
    const simSet = new Set(state.simIds);
    const kwKey = normalizeSearchKey(state.keyword);

    const filtered = [];
    for (const c of state.catalog.courses) {
      if (kwKey && (!c.searchKey || !c.searchKey.includes(kwKey))) continue;
      if (state.filterDept && c.deptCode !== state.filterDept) continue;
      if (state.filterType && c.type !== state.filterType) continue;
      if (state.filterCategory && c.category !== state.filterCategory) continue;
      if (!matchDayPeriodFilter(c)) continue;
      if (state.exclCurrent && (enrSet.has(c.id) || simSet.has(c.id))) continue;
      if (state.exclWinter && c.isWinter) continue;
      if (state.hideAdvisor && c.isAdvisor) continue;
      if (state.exclNoSlots && (!c.slots || c.slots.length === 0)) continue;
      if (state.onlyNoConflict && hasConflictWithOccupied(c, occupiedKeys)) continue;
      filtered.push(c);
    }

    const sorted = sortCoursesByGrade(filtered);
    const total = sorted.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (state.page > totalPages) state.page = totalPages;

    const startIdx = (state.page - 1) * PAGE_SIZE;
    const pageItems = sorted.slice(startIdx, startIdx + PAGE_SIZE);

    document.getElementById("resultCountBar").innerHTML =
      `符合條件共 <strong>${total.toLocaleString()}</strong> 門課程`;

    const tableWrap = document.getElementById("searchTableContainer");
    const pageBarTop = document.getElementById("paginationBarTop");
    const pageBar = document.getElementById("paginationBar");

    if (total === 0) {
      tableWrap.innerHTML =
        '<div class="empty-result-box">查無符合條件的課程，請放寬篩選條件或調整關鍵字。</div>';
      if (pageBarTop) pageBarTop.innerHTML = "";
      if (pageBar) pageBar.innerHTML = "";
      return;
    }

    const rowsHtml = pageItems
      .map((c) => {
        const alreadyIn = enrSet.has(c.id) || simSet.has(c.id);
        const nameHtml = isSafeHttpUrl(c.detailUrl)
          ? `<a class="course-link" href="${escapeHtml(c.detailUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.name)}</a>`
          : `<strong>${escapeHtml(c.name)}</strong>`;
        const typeCls = c.type && c.type.includes("必修") ? "type-badge type-req" : "type-badge type-opt";
        const btnHtml = alreadyIn
          ? '<span class="already-in-text">已加入</span>'
          : `<button type="button" class="btn btn-primary btn-sm" data-add-sim="${escapeHtml(c.id)}">+ 模擬</button>`;

        return `
          <tr>
            <td class="col-grade" data-label="年級"><span class="${gradeBadgeClass(c.grade)}">${escapeHtml(formatGradeLabel(c.grade))}</span></td>
            <td class="col-id" data-label="課號"><span class="code-pill">${escapeHtml(c.id)}</span></td>
            <td class="col-name" data-label="課程">${nameHtml}</td>
            <td class="col-credits" data-label="學分">${formatCredits(c.credits)}</td>
            <td class="col-type" data-label="修別"><span class="${typeCls}">${escapeHtml(c.type)}</span></td>
            <td class="col-cat" data-label="通識領域">${escapeHtml(c.category || "—")}</td>
            <td class="col-dept" data-label="開課單位">${escapeHtml(c.department)}</td>
            <td class="col-class" data-label="班級">${escapeHtml(c.className)}</td>
            <td class="col-teacher" data-label="教師">${escapeHtml(c.teacher || "—")}</td>
            <td class="col-time" data-label="時間">${escapeHtml(c.timeDisplay)}</td>
            <td class="col-action" data-label="操作">${btnHtml}</td>
          </tr>
        `;
      })
      .join("");

    tableWrap.innerHTML = `
      <table class="res-table">
        <thead>
          <tr>
            <th>年級</th>
            <th>課號</th>
            <th>課程名稱</th>
            <th>學分</th>
            <th>修別</th>
            <th>通識領域</th>
            <th>開課單位</th>
            <th>班級</th>
            <th>教師</th>
            <th>時間</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;

    tableWrap.querySelectorAll("button[data-add-sim]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const cid = e.currentTarget.dataset.addSim;
        if (!state.simIds.includes(cid) && !state.enrolledIds.includes(cid)) {
          state.simIds.push(cid);
          saveUserState(state.activeSemes);
          renderAll();
          const target = state.courseMap.get(cid);
          if (target) showToast(`已加入模擬：${target.name}`);
        }
      });
    });

    renderPaginationControls(pageBarTop, total, totalPages, startIdx);
    renderPaginationControls(pageBar, total, totalPages, startIdx);
  }

  function renderBottomDetails(info) {
    const totalCount = info.enrolledCourses.length + info.simCourses.length;
    document.getElementById("summaryEnrolled").textContent = `已填入／已選課程明細（${totalCount} 門）`;
    const listEl = document.getElementById("enrolledDetailList");

    if (totalCount === 0) {
      listEl.innerHTML = '<div class="hint-text">目前尚未選入任何課程，請從左側欄選擇班級或上方加入模擬課程。</div>';
    } else {
      const renderRow = (c, source) => {
        const badges = courseBadges(c)
          .map((b) => `<span class="tag-badge">${escapeHtml(b)}</span>`)
          .join("");
        const titleHtml = isSafeHttpUrl(c.detailUrl)
          ? `<a class="course-link" href="${escapeHtml(c.detailUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.name)}</a>`
          : `<strong>${escapeHtml(c.name)}</strong>`;
        const srcTag = source === "sim" ? '<span class="tag-badge tag-sim">模擬</span>' : "";
        return `
          <div class="detail-row">
            <div>${srcTag} ${titleHtml} ${badges}<div class="sim-item-meta">${escapeHtml(c.id)}</div></div>
            <div>${escapeHtml(c.teacher || "—")}</div>
            <div>${escapeHtml(c.timeDisplay)}</div>
            <div>${escapeHtml(c.type)} · ${formatCredits(c.credits)} 學分</div>
            <div><button type="button" class="btn btn-danger-outline" data-rm-src="${source}" data-rm-id="${escapeHtml(c.id)}">移除</button></div>
          </div>
        `;
      };

      listEl.innerHTML =
        info.enrolledCourses.map((c) => renderRow(c, "enrolled")).join("") +
        info.simCourses.map((c) => renderRow(c, "sim")).join("");

      listEl.querySelectorAll("button[data-rm-id]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          const src = e.currentTarget.dataset.rmSrc;
          const cid = e.currentTarget.dataset.rmId;
          if (src === "enrolled") {
            state.enrolledIds = state.enrolledIds.filter((x) => x !== cid);
          } else {
            state.simIds = state.simIds.filter((x) => x !== cid);
          }
          saveUserState(state.activeSemes);
          renderAll();
        });
      });
    }

    const otherSection = document.getElementById("detailsOtherClass");
    const otherListEl = document.getElementById("otherClassList");
    if (!state.selectedClass) {
      otherSection.style.display = "none";
      return;
    }

    otherSection.style.display = "block";
    const enrSet = new Set(state.enrolledIds);
    const simSet = new Set(state.simIds);
    const others = state.catalog.courses
      .filter(
        (c) =>
          c.deptCode !== GE_DEPT_CODE &&
          c.className === state.selectedClass &&
          !enrSet.has(c.id) &&
          !simSet.has(c.id)
      )
      .sort((a, b) => {
        const ra = a.type && a.type.includes("必修") ? 0 : 1;
        const rb = b.type && b.type.includes("必修") ? 0 : 1;
        return ra - rb || String(a.id).localeCompare(String(b.id));
      });

    document.getElementById("summaryOtherClass").textContent =
      `同班級其他未加入課程（${state.selectedClass}，共 ${others.length} 門）`;

    if (others.length === 0) {
      otherListEl.innerHTML = '<div class="hint-text">該班級所有課程皆已加入課表。</div>';
    } else {
      otherListEl.innerHTML = others
        .map((c) => {
          const isConf = hasConflictWithOccupied(c, info.occupiedKeys);
          const confTxt = isConf ? "⚠️ 衝堂" : "✅ 不衝堂";
          return `
            <div class="detail-row">
              <div><strong>${escapeHtml(c.name)}</strong> <span class="code-pill">${escapeHtml(c.id)}</span><div class="sim-item-meta">${confTxt}</div></div>
              <div>${escapeHtml(c.teacher || "—")}</div>
              <div>${escapeHtml(c.timeDisplay)}</div>
              <div>${escapeHtml(c.type)} · ${formatCredits(c.credits)} 學分</div>
              <div><button type="button" class="btn btn-primary btn-sm" data-add-enrolled="${escapeHtml(c.id)}">加入</button></div>
            </div>
          `;
        })
        .join("");

      otherListEl.querySelectorAll("button[data-add-enrolled]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          const cid = e.currentTarget.dataset.addEnrolled;
          if (!state.enrolledIds.includes(cid)) {
            state.enrolledIds.push(cid);
            saveUserState(state.activeSemes);
            renderAll();
          }
        });
      });
    }
  }

  // ============================================================================
  // 資料載入與事件綁定
  // ============================================================================

  async function loadSemesterCatalog(semesId) {
    const resp = await fetch(`./data/${encodeURIComponent(semesId)}.json`, { cache: "no-store" });
    if (!resp.ok) {
      throw new Error(`無法讀取學期總表 ./data/${semesId}.json (HTTP ${resp.status})`);
    }
    const catalog = await resp.json();
    state.activeSemes = semesId;
    state.catalog = catalog;
    state.courseMap = new Map(catalog.courses.map((c) => [c.id, c]));

    const hasSaved = loadUserState(semesId);
    if (!hasSaved) {
      state.enrolledIds = [];
      state.simIds = [];
      state.selectedClass = "";
      state.prefillSelfOpt = false;
      state.prefillAdvisor = true;
      state.prefillWinter = false;
    } else {
      state.enrolledIds = state.enrolledIds.filter((id) => state.courseMap.has(id));
      state.simIds = state.simIds.filter((id) => state.courseMap.has(id));
    }

    state.onlyNoConflict = state.enrolledIds.length > 0 || state.simIds.length > 0;
    document.getElementById("chkOnlyNoConflict").checked = state.onlyNoConflict;

    renderSidebarControls();
    renderDayPeriodUI();
    renderAll();
  }

  async function bootstrap() {
    initThemeController();
    bindEvents();

    try {
      const idxResp = await fetch("./data/index.json", { cache: "no-store" });
      if (!idxResp.ok) {
        throw new Error(`尚未找到課程索引檔 ./data/index.json (HTTP ${idxResp.status})`);
      }
      const indexData = await idxResp.json();
      state.indexData = indexData;

      const semesSel = document.getElementById("selectSemester");
      semesSel.innerHTML = indexData.semesters
        .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.label)}（${s.count} 門）</option>`)
        .join("");

      let initialSemes = indexData.defaultSemester;
      try {
        const last = localStorage.getItem(STORAGE_PREFIX + "last_semes");
        if (last && indexData.semesters.some((s) => s.id === last)) {
          initialSemes = last;
        }
      } catch {
        // ignore
      }
      semesSel.value = initialSemes;
      await loadSemesterCatalog(initialSemes);
    } catch (err) {
      const errBanner = document.getElementById("loadErrorBanner");
      errBanner.style.display = "block";
      errBanner.innerHTML = `
        <strong>尚無課程總表資料</strong>：${escapeHtml(err.message)}<br />
        請確認已在 GitHub 倉庫啟用 GitHub Actions 執行爬蟲工作流，或先於本機執行 <code>python scraper/scrape.py</code> 產生 <code>docs/data/</code> 資料。
      `;
      setStatusBarHtml('<span class="pill pill-red">尚未載入資料</span>');
    }
  }

  const THEME_STORAGE_KEY = "stust_theme_v1";
  const themeMediaQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  function getThemePreference() {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "light" || saved === "dark" || saved === "system") return saved;
    } catch {
      // ignore
    }
    return "system";
  }

  function applyTheme(pref) {
    const validPref = pref === "light" || pref === "dark" ? pref : "system";
    const isDark = validPref === "dark" || (validPref === "system" && Boolean(themeMediaQuery && themeMediaQuery.matches));
    const resolved = isDark ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", resolved);
    document.documentElement.style.colorScheme = resolved;

    try {
      localStorage.setItem(THEME_STORAGE_KEY, validPref);
    } catch {
      // ignore
    }

    document.querySelectorAll(".theme-btn[data-theme-pref]").forEach((btn) => {
      const active = btn.dataset.themePref === validPref;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  function initThemeController() {
    applyTheme(getThemePreference());

    document.querySelectorAll(".theme-btn[data-theme-pref]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const pref = e.currentTarget.dataset.themePref;
        applyTheme(pref);
        const label = pref === "dark" ? "深色模式" : pref === "light" ? "淺色模式" : "跟隨系統設定";
        showToast(`已切換為${label}`);
      });
    });

    if (themeMediaQuery) {
      const onSystemThemeChange = () => {
        if (getThemePreference() === "system") {
          applyTheme("system");
        }
      };
      if (typeof themeMediaQuery.addEventListener === "function") {
        themeMediaQuery.addEventListener("change", onSystemThemeChange);
      } else if (typeof themeMediaQuery.addListener === "function") {
        themeMediaQuery.addListener(onSystemThemeChange);
      }
    }
  }

  function bindEvents() {
    document.getElementById("btnToggleSidebar").addEventListener("click", () => {
      document.getElementById("sidebar").classList.toggle("open");
    });

    document.getElementById("selectSemester").addEventListener("change", async (e) => {
      await loadSemesterCatalog(e.target.value);
    });

    document.getElementById("inputClassSearch").addEventListener("input", (e) => {
      state.classSearchQuery = e.target.value;
      const matched = findMatchingClass(state.classSearchQuery);
      if (matched && matched !== state.selectedClass) {
        selectClassAutomatically(matched);
      } else {
        renderSidebarControls();
      }
    });

    document.getElementById("selectClass").addEventListener("change", (e) => {
      state.selectedClass = e.target.value;
      applyClassPrefill();
      state.onlyNoConflict = state.enrolledIds.length > 0 || state.simIds.length > 0;
      document.getElementById("chkOnlyNoConflict").checked = state.onlyNoConflict;
      renderSidebarControls();
      renderAll();
      if (state.selectedClass) showToast(`已預填班級必修：${state.selectedClass}`);
    });

    ["chkPrefillSelfOpt", "chkPrefillAdvisor", "chkPrefillWinter"].forEach((id) => {
      document.getElementById(id).addEventListener("change", () => {
        state.prefillSelfOpt = document.getElementById("chkPrefillSelfOpt").checked;
        state.prefillAdvisor = document.getElementById("chkPrefillAdvisor").checked;
        state.prefillWinter = document.getElementById("chkPrefillWinter").checked;
        applyClassPrefill();
        renderAll();
      });
    });

    document.getElementById("btnResetClass").addEventListener("click", () => {
      applyClassPrefill();
      renderAll();
      showToast("已重設為本班必修課表");
    });

    document.getElementById("btnClearSim").addEventListener("click", () => {
      state.simIds = [];
      saveUserState(state.activeSemes);
      renderAll();
      showToast("已清空全部模擬課程");
    });

    document.getElementById("chkShowWeekend").addEventListener("change", (e) => {
      state.showWeekend = e.target.checked;
      saveUserState(state.activeSemes);
      renderAll();
    });

    document.getElementById("chkSkipWinter").addEventListener("change", (e) => {
      state.skipWinter = e.target.checked;
      saveUserState(state.activeSemes);
      renderAll();
    });

    document.getElementById("inputKeyword").addEventListener("input", (e) => {
      state.keyword = e.target.value;
      state.page = 1;
      const matched = findMatchingClass(state.keyword);
      if (matched && matched !== state.selectedClass) {
        selectClassAutomatically(matched);
      } else {
        renderSearchResults();
      }
    });

    document.getElementById("filterDept").addEventListener("change", (e) => {
      state.filterDept = e.target.value;
      state.page = 1;
      renderSearchResults();
    });

    document.getElementById("filterType").addEventListener("change", (e) => {
      state.filterType = e.target.value;
      state.page = 1;
      renderSearchResults();
    });

    document.getElementById("filterCategory").addEventListener("change", (e) => {
      state.filterCategory = e.target.value;
      state.page = 1;
      renderSearchResults();
    });

    [
      ["chkOnlyNoConflict", "onlyNoConflict"],
      ["chkExclCurrent", "exclCurrent"],
      ["chkExclWinter", "exclWinter"],
      ["chkHideAdvisor", "hideAdvisor"],
      ["chkExclNoSlots", "exclNoSlots"],
    ].forEach(([elId, key]) => {
      document.getElementById(elId).addEventListener("change", (e) => {
        state[key] = e.target.checked;
        state.page = 1;
        renderSearchResults();
      });
    });

    document.getElementById("btnClearFilters").addEventListener("click", () => {
      state.keyword = "";
      state.filterDept = "";
      state.filterType = "";
      state.filterCategory = "";
      state.selectedDays = [];
      state.dayPeriodsMap = {};
      state.page = 1;
      document.getElementById("inputKeyword").value = "";
      document.getElementById("filterDept").value = "";
      document.getElementById("filterType").value = "";
      document.getElementById("filterCategory").value = "";
      renderDayPeriodUI();
      renderSearchResults();
      showToast("已重設所有搜尋篩選條件");
    });
  }

  document.addEventListener("DOMContentLoaded", bootstrap);
})();

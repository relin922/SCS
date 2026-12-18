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
  const GRAD_STORAGE_KEY = "stust_grad_config_v1";
  const THEME_STORAGE_KEY = "stust_theme_v1";
  const PAGE_SIZE = 20;

  const zhCollator = new Intl.Collator("zh-Hant");

  const state = {
    indexData: null,
    activeSemes: null,
    catalog: null,
    catalogCache: Object.create(null),
    courseMap: new Map(),
    enrolledIds: [],
    simIds: [],
    courseStatuses: {},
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
    scheduleInfo: null,
    lastFilteredCourses: [],
    lastTotalPages: 1,
  };

  let toastTimer = null;
  let catalogLoadToken = 0;
  let lastFocusedBeforeModal = null;

  // ============================================================================
  // 工具函式
  // ============================================================================

  const $ = (id) => document.getElementById(id);

  function debounce(fn, delay = 150) {
    let timer = null;
    return (...args) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fn(...args);
      }, delay);
    };
  }

  function showToast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("show");
    }, 2400);
  }

  function isLatestSemester(semesId = state.activeSemes) {
    if (!state.indexData || !semesId) return false;
    if (state.indexData.defaultSemester) return semesId === state.indexData.defaultSemester;
    if (Array.isArray(state.indexData.semesters) && state.indexData.semesters.length > 0) {
      return semesId === state.indexData.semesters[0].id;
    }
    return false;
  }

  function setStatusBarHtml(htmlStr) {
    const desktopBar = $("statusBar");
    const mobileBar = $("mobileStatusBar");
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

  function sanitizeNonNegativeNumber(val, fallback = 0) {
    const num = Number(val);
    return Number.isFinite(num) && num >= 0 ? num : fallback;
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

  function normalizeClassBase(cls) {
    return normalizeText(cls || "").replace(/等合開$/g, "").trim();
  }

  function prepareCatalog(rawCatalog) {
    const courses = Array.isArray(rawCatalog.courses) ? rawCatalog.courses : [];
    const courseMap = new Map();
    const classSet = new Set();

    for (const c of courses) {
      if (!c.searchKey) {
        c.searchKey = normalizeSearchKey(
          [c.id, c.name, c.teacher, c.className, c.department, c.category].filter(Boolean).join(" ")
        );
      }
      courseMap.set(c.id, c);
      if (c.deptCode !== GE_DEPT_CODE && c.className) {
        const baseCls = normalizeClassBase(c.className);
        if (baseCls) classSet.add(baseCls);
      }
    }

    const sortedCourses = courses.slice().sort((a, b) => {
      const ga = a.grade !== null && a.grade !== undefined ? a.grade : 99;
      const gb = b.grade !== null && b.grade !== undefined ? b.grade : 99;
      if (ga !== gb) return ga - gb;
      const deptCmp = String(a.deptCode || "").localeCompare(String(b.deptCode || ""));
      if (deptCmp !== 0) return deptCmp;
      const clsCmp = zhCollator.compare(String(a.className || ""), String(b.className || ""));
      if (clsCmp !== 0) return clsCmp;
      return String(a.id || "").localeCompare(String(b.id || ""));
    });

    const sortedClasses = Array.from(classSet)
      .sort((a, b) => zhCollator.compare(a, b))
      .map((name) => ({ name, key: normalizeSearchKey(name) }));

    return {
      ...rawCatalog,
      courses,
      sortedCourses,
      courseMap,
      sortedClasses,
      classNameSet: classSet,
    };
  }

  // ============================================================================
  // localStorage 狀態保存（依學期保存）
  // ============================================================================

  function getCourseStatus(courseId, statusesMap = state.courseStatuses) {
    const val = statusesMap && statusesMap[courseId];
    if (val === "failed" || val === "pending" || val === "passed") return val;
    return "passed";
  }

  function renderStatusSelectHtml(courseId, status, extraClass = "tt-status-select", semesId = "") {
    const semAttr = semesId ? ` data-status-semes="${escapeHtml(semesId)}"` : "";
    return `
      <select class="${extraClass} status-${status}" data-course-status-id="${escapeHtml(courseId)}"${semAttr} title="設定修課狀態" aria-label="設定修課狀態">
        <option value="passed"${status === "passed" ? " selected" : ""}>及格/通過</option>
        <option value="failed"${status === "failed" ? " selected" : ""}>不及格/未通過</option>
        <option value="pending"${status === "pending" ? " selected" : ""}>尚未取得</option>
      </select>
    `;
  }

  function saveUserState(semes) {
    if (!semes) return;
    try {
      const payload = {
        enrolledIds: state.enrolledIds,
        simIds: state.simIds,
        courseStatuses: state.courseStatuses,
        selectedClass: state.selectedClass,
        prefillSelfOpt: state.prefillSelfOpt,
        prefillAdvisor: state.prefillAdvisor,
        prefillWinter: state.prefillWinter,
        showWeekend: state.showWeekend,
        skipWinter: state.skipWinter,
      };
      localStorage.setItem(STORAGE_PREFIX + semes, JSON.stringify(payload));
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
      state.courseStatuses =
        saved.courseStatuses && typeof saved.courseStatuses === "object"
          ? { ...saved.courseStatuses }
          : {};
      state.selectedClass = typeof saved.selectedClass === "string" ? saved.selectedClass : "";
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
    if (!cls) return { max: 25, label: "日間部" };
    if (cls.includes("五專")) {
      const m = cls.match(/([一二三四五])(?:[甲乙丙丁戊己庚辛A-Za-z]|班|$)/);
      const gradeMap = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5 };
      const g = m ? gradeMap[m[1]] : null;
      if (g === 4 || g === 5) return { max: 28, label: "五專高年級" };
      return { max: 32, label: "五專低年級" };
    }
    if (cls.includes("在職")) return { max: 19, label: "在職專班" };
    if (cls.startsWith("夜") || cls.includes("進修") || cls.includes("夜間")) {
      return { max: 21, label: "進修部" };
    }
    if (cls.includes("碩") || cls.includes("博")) return null;
    return { max: 25, label: "日間部" };
  }

  function isRequiredType(typeStr) {
    return Boolean(typeStr && (typeStr.includes("必修") || typeStr.includes("管制")));
  }

  function isCourseForClass(c, selectedClass) {
    if (!c || !selectedClass) return false;
    const rawCls = normalizeText(c.className || "");
    const targetCls = normalizeClassBase(selectedClass);
    if (!rawCls || !targetCls) return false;
    return rawCls === targetCls || normalizeClassBase(rawCls) === targetCls;
  }

  function computePrefillIds(courses, selectedClass, includeSelfOpt, includeAdvisor, includeWinter) {
    if (!selectedClass) return [];
    const res = [];
    for (const c of courses) {
      if (!isCourseForClass(c, selectedClass)) continue;
      if (!isRequiredType(c.type)) continue;
      if (c.type && c.type.includes("自選") && !includeSelfOpt) continue;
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

    const addCourseSlots = (courseList, source) => {
      for (const c of courseList) {
        if (state.skipWinter && c.isWinter) continue;
        for (const sl of c.slots || []) {
          const key = `${sl.day}-${sl.period}`;
          let arr = slotMap.get(key);
          if (!arr) {
            arr = [];
            slotMap.set(key, arr);
          }
          arr.push({ source, course: c });
        }
      }
    };

    addCourseSlots(enrolledCourses, "enrolled");
    addCourseSlots(simCourses, "sim");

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

  function buildDayPeriodFilterMap() {
    if (state.selectedDays.length === 0) return null;
    const map = new Map();
    for (const d of state.selectedDays) {
      const periods = state.dayPeriodsMap[d] || [];
      map.set(d, periods.length > 0 ? new Set(periods) : null);
    }
    return map;
  }

  function matchDayPeriodFilter(c, filterMap) {
    if (!filterMap) return true;
    const slots = c.slots || [];
    for (const sl of slots) {
      if (!filterMap.has(sl.day)) continue;
      const pSet = filterMap.get(sl.day);
      if (!pSet || pSet.has(sl.period)) return true;
    }
    return false;
  }

  function findMatchingClass(query, allowPartialUnique = true) {
    if (!state.catalog) return null;
    const q = normalizeSearchKey(query);
    if (!q || q.length < 2) return null;

    const classes = state.catalog.sortedClasses || [];
    const exact = classes.find((item) => item.key === q);
    if (exact) return exact.name;

    if (!allowPartialUnique) return null;
    let uniqueMatch = null;
    for (const item of classes) {
      if (item.key.includes(q)) {
        if (uniqueMatch !== null) return null;
        uniqueMatch = item.name;
      }
    }
    return uniqueMatch;
  }

  function selectClassAutomatically(matchedClass) {
    if (!matchedClass || matchedClass === state.selectedClass) return false;
    state.selectedClass = matchedClass;
    applyClassPrefill();
    state.onlyNoConflict = state.enrolledIds.length > 0 || state.simIds.length > 0;
    const chk = $("chkOnlyNoConflict");
    if (chk) chk.checked = state.onlyNoConflict;
    renderSidebarControls();
    renderAll();
    showToast(`已自動選擇班級：${matchedClass}`);
    return true;
  }

  function scrollToTableTop() {
    const target =
      document.querySelector("#searchTableContainer tbody tr") ||
      $("searchTableContainer");
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function renderPaginationBarHtml(container, total, totalPages, startIdx) {
    if (!container) return;
    if (total === 0) {
      container.innerHTML = "";
      return;
    }
    container.innerHTML = `
      <span>第 ${state.page} / ${totalPages} 頁（顯示 ${startIdx + 1}–${Math.min(startIdx + PAGE_SIZE, total)} 筆）</span>
      <div class="pagination-actions">
        <button class="btn btn-secondary btn-sm" type="button" data-page-dir="prev" ${state.page <= 1 ? "disabled" : ""}>上一頁</button>
        <button class="btn btn-secondary btn-sm" type="button" data-page-dir="next" ${state.page >= totalPages ? "disabled" : ""}>下一頁</button>
      </div>
    `;
  }

  // ============================================================================
  // 畫面渲染
  // ============================================================================

  function renderSidebarControls() {
    if (!state.catalog) return;
    const courses = state.catalog.courses;
    const facets = state.catalog.facets;

    const metaEl = $("catalogMeta");
    if (metaEl) {
      metaEl.innerHTML = `
        <div>學期：<strong>${escapeHtml(state.catalog.semesterLabel)}</strong></div>
        <div>總課程數：<strong>${courses.length.toLocaleString()}</strong> 門</div>
        <div>資料更新：${escapeHtml(state.catalog.fetchedAt)}</div>
      `;
    }

    const q = normalizeSearchKey(state.classSearchQuery);
    const filteredClasses = q
      ? state.catalog.sortedClasses.filter((item) => item.key.includes(q))
      : state.catalog.sortedClasses;

    const classSel = $("selectClass");
    if (classSel) {
      classSel.innerHTML =
        '<option value="">（請選擇班級）</option>' +
        filteredClasses
          .map((item) => `<option value="${escapeHtml(item.name)}">${escapeHtml(item.name)}</option>`)
          .join("");
      if (state.selectedClass && filteredClasses.some((item) => item.name === state.selectedClass)) {
        classSel.value = state.selectedClass;
      } else if (state.selectedClass && !q && !state.catalog.classNameSet.has(state.selectedClass)) {
        state.selectedClass = "";
        classSel.value = "";
      } else {
        classSel.value = "";
      }
    }

    const hasSelfOpt = facets.types.some((t) => t.includes("自選"));
    const wrapSelfOpt = $("wrapPrefillSelfOpt");
    if (wrapSelfOpt) wrapSelfOpt.style.display = hasSelfOpt ? "inline-flex" : "none";
    const chkSelfOpt = $("chkPrefillSelfOpt");
    if (chkSelfOpt) chkSelfOpt.checked = state.prefillSelfOpt;
    const chkAdv = $("chkPrefillAdvisor");
    if (chkAdv) chkAdv.checked = state.prefillAdvisor;
    const chkWin = $("chkPrefillWinter");
    if (chkWin) chkWin.checked = state.prefillWinter;
    const btnReset = $("btnResetClass");
    if (btnReset) btnReset.disabled = !state.selectedClass;

    const fDept = $("filterDept");
    if (fDept) {
      fDept.innerHTML =
        '<option value="">全部開課單位</option>' +
        facets.departments
          .map(([code, name]) => `<option value="${escapeHtml(code)}">[${escapeHtml(code)}] ${escapeHtml(name)}</option>`)
          .join("");
      fDept.value = state.filterDept;
    }

    const fType = $("filterType");
    if (fType) {
      fType.innerHTML =
        '<option value="">全部修別</option>' +
        facets.types.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join("");
      fType.value = state.filterType;
    }

    const fCat = $("filterCategory");
    if (fCat) {
      fCat.innerHTML =
        '<option value="">全部通識領域</option>' +
        facets.categories.map((cat) => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`).join("");
      fCat.value = state.filterCategory;
    }
  }

  function renderDayPeriodUI() {
    const dayBox = $("dayCheckboxes");
    if (dayBox) {
      dayBox.innerHTML = [1, 2, 3, 4, 5, 6, 7]
        .map((d) => {
          const isChk = state.selectedDays.includes(d);
          return `<label class="day-chip${isChk ? " is-checked" : ""}"><input type="checkbox" data-day="${d}" ${isChk ? "checked" : ""} /><span>${DAY_NAMES[d]}</span></label>`;
        })
        .join("");
    }

    const perDayBox = $("perDayPeriodsContainer");
    if (!perDayBox) return;
    if (state.selectedDays.length === 0) {
      perDayBox.innerHTML = "";
      syncTimetableEmptySelections();
      return;
    }

    perDayBox.innerHTML = state.selectedDays
      .map((d) => {
        const selectedP = new Set(state.dayPeriodsMap[d] || []);
        const chips = VALID_PERIODS.map((p) => {
          const isChk = selectedP.has(p);
          return `<label class="period-chip${isChk ? " is-checked" : ""}" title="${PERIOD_TIMES[p]}"><input type="checkbox" data-day="${d}" data-period="${p}" ${isChk ? "checked" : ""} /><span>第${p}節</span></label>`;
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

    syncTimetableEmptySelections();
  }

  function isSlotSelectedForSearch(day, period) {
    if (!state.selectedDays.includes(day)) return false;
    const pList = state.dayPeriodsMap[day] || [];
    return pList.includes(period);
  }

  function syncTimetableEmptySelections() {
    const ttContainer = $("timetableContainer");
    if (!ttContainer) return;
    ttContainer.querySelectorAll("td.stust-cell-empty").forEach((cell) => {
      const d = Number(cell.dataset.emptyDay);
      const p = Number(cell.dataset.emptyPeriod);
      const selected = isSlotSelectedForSearch(d, p);
      cell.classList.toggle("stust-cell-selected", selected);
      cell.setAttribute("aria-pressed", selected ? "true" : "false");
      cell.title = selected
        ? `已選取 ${DAY_NAMES[d]} 第 ${p} 節（點擊取消）`
        : `點擊選取 ${DAY_NAMES[d]} 第 ${p} 節作為找課篩選`;
    });
  }

  function toggleTimetableEmptySlot(day, period) {
    const curP = new Set(state.dayPeriodsMap[day] || []);
    let nowSelected = false;
    if (state.selectedDays.includes(day) && curP.has(period)) {
      curP.delete(period);
      state.dayPeriodsMap[day] = Array.from(curP).sort((a, b) => a - b);
      if (state.dayPeriodsMap[day].length === 0) {
        state.selectedDays = state.selectedDays.filter((x) => x !== day);
      }
      nowSelected = false;
    } else {
      if (!state.selectedDays.includes(day)) {
        state.selectedDays.push(day);
        state.selectedDays.sort((a, b) => a - b);
      }
      curP.add(period);
      state.dayPeriodsMap[day] = Array.from(curP).sort((a, b) => a - b);
      nowSelected = true;
    }
    state.page = 1;
    renderDayPeriodUI();
    renderSearchResults();
    showToast(`${nowSelected ? "已選取空堂" : "已取消空堂"}：${DAY_NAMES[day]} 第 ${period} 節`);
  }

  // ============================================================================
  // 畢業門檻與學分檢核（Topbar Modal + 跨學期課表自動帶入）
  // ============================================================================

  const DEFAULT_GRAD_RULES = {
    includedSemesters: null,
    homeDeptCode: "",
    totalTarget: 128,
    geTarget: 25,
    geBasicTarget: 18,
    geCatTarget: 7,
    capArts: 4,
    capSocial: 2,
    capPractice: 7,
    capAnchor: 1,
    majorReqTarget: 66,
    majorOptTarget: 37,
    capOutDept: 15,
    minOutDeptCount: 2,
    hasCrossProgram: false,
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
      if (parsed && parsed.rules && typeof parsed.rules === "object") {
        const nextRules = { ...DEFAULT_GRAD_RULES };
        for (const [key, defVal] of Object.entries(DEFAULT_GRAD_RULES)) {
          const val = parsed.rules[key];
          if (val === undefined) continue;
          if (key === "includedSemesters") {
            nextRules[key] = Array.isArray(val) ? val.filter((x) => typeof x === "string") : null;
          } else if (typeof defVal === "number") {
            nextRules[key] = sanitizeNonNegativeNumber(val, defVal);
          } else if (typeof defVal === "boolean") {
            nextRules[key] = Boolean(val);
          } else {
            nextRules[key] = typeof val === "string" ? val : defVal;
          }
        }
        gradRules = nextRules;
      }
      if (parsed && parsed.prior && typeof parsed.prior === "object") {
        const nextPrior = { ...DEFAULT_PRIOR_CREDITS };
        for (const [key, defVal] of Object.entries(DEFAULT_PRIOR_CREDITS)) {
          if (parsed.prior[key] !== undefined) {
            nextPrior[key] = sanitizeNonNegativeNumber(parsed.prior[key], defVal);
          }
        }
        priorCredits = nextPrior;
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

  function getSavedSemestersList() {
    const semIds = [];
    const seen = new Set();
    if (state.indexData && Array.isArray(state.indexData.semesters)) {
      for (const s of state.indexData.semesters) {
        if (!seen.has(s.id)) {
          seen.add(s.id);
          semIds.push({ id: s.id, label: s.label || s.id });
        }
      }
    }
    if (state.activeSemes && !seen.has(state.activeSemes)) {
      seen.add(state.activeSemes);
      semIds.unshift({
        id: state.activeSemes,
        label: (state.catalog && state.catalog.semesterLabel) || state.activeSemes,
      });
    }
    return semIds;
  }

  function readSavedSemesRaw(semId) {
    if (semId === state.activeSemes) {
      return {
        enrolledIds: state.enrolledIds,
        simIds: state.simIds,
        courseStatuses: state.courseStatuses,
        selectedClass: state.selectedClass,
      };
    }
    try {
      const raw = localStorage.getItem(STORAGE_PREFIX + semId);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return {
        enrolledIds: Array.isArray(parsed.enrolledIds) ? parsed.enrolledIds : [],
        simIds: Array.isArray(parsed.simIds) ? parsed.simIds : [],
        courseStatuses:
          parsed.courseStatuses && typeof parsed.courseStatuses === "object"
            ? parsed.courseStatuses
            : {},
        selectedClass: parsed.selectedClass || "",
      };
    } catch {
      return null;
    }
  }

  function getFilledSemestersList() {
    const semList = getSavedSemestersList();
    const res = [];
    for (const sem of semList) {
      const saved = readSavedSemesRaw(sem.id);
      if (!saved) continue;
      const count = new Set([...saved.enrolledIds, ...saved.simIds]).size;
      if (count > 0) {
        res.push({
          id: sem.id,
          label: sem.label,
          count,
          isLatest: isLatestSemester(sem.id),
        });
      }
    }
    return res;
  }

  function getEffectiveIncludedSemesters() {
    if (Array.isArray(gradRules.includedSemesters)) {
      return new Set(gradRules.includedSemesters);
    }
    return new Set(
      getFilledSemestersList()
        .filter((s) => !s.isLatest)
        .map((s) => s.id)
    );
  }

  async function ensureSavedCatalogsLoaded() {
    const semList = getSavedSemestersList();
    const toFetch = [];
    for (const sem of semList) {
      const saved = readSavedSemesRaw(sem.id);
      if (!saved) continue;
      const hasCourses = saved.enrolledIds.length > 0 || saved.simIds.length > 0;
      if (hasCourses && !state.catalogCache[sem.id]) {
        toFetch.push(sem.id);
      }
    }
    if (toFetch.length === 0) return;
    await Promise.all(
      toFetch.map(async (sid) => {
        try {
          const resp = await fetch(`./data/${encodeURIComponent(sid)}.json`, { cache: "no-store" });
          if (resp.ok) {
            state.catalogCache[sid] = prepareCatalog(await resp.json());
          }
        } catch {
          // 忽略單一學期讀取失敗
        }
      })
    );
  }

  function isNonAcademicDeptName(deptName) {
    const d = normalizeText(deptName || "");
    if (!d) return false;
    if (d.includes("系") || d.includes("研究所") || d.includes("碩士") || d.includes("博士")) {
      return false;
    }
    return (
      d.includes("中心") ||
      d.includes("體育") ||
      d.includes("軍訓") ||
      d.includes("通識") ||
      d.includes("共同") ||
      d.includes("語文") ||
      d.includes("雙語") ||
      d.includes("全人") ||
      d.includes("博雅") ||
      d.includes("學務") ||
      d.includes("教務") ||
      d.includes("學程")
    );
  }

  function inferHomeDeptCode() {
    if (gradRules.homeDeptCode) return gradRules.homeDeptCode;
    const tryClass = (cls, cat) => {
      if (!cls || !cat) return "";
      let fallbackDept = "";
      for (const c of cat.courses) {
        if (c.deptCode === GE_DEPT_CODE || !c.deptCode) continue;
        if (!isCourseForClass(c, cls)) continue;
        if (!isNonAcademicDeptName(c.department)) return c.deptCode;
        if (!fallbackDept) fallbackDept = c.deptCode;
      }
      return fallbackDept;
    };
    const fromActive = tryClass(state.selectedClass, state.catalog);
    if (fromActive) return fromActive;
    for (const sem of getSavedSemestersList()) {
      const saved = readSavedSemesRaw(sem.id);
      const cat = state.catalogCache[sem.id];
      if (saved && saved.selectedClass && cat) {
        const found = tryClass(saved.selectedClass, cat);
        if (found) return found;
      }
    }
    return "";
  }

  function classifyCourseForGrad(c, homeDept, semSelectedClass = "") {
    const credits = Number(c.credits || 0);
    const nameNorm = normalizeText(c.name || "");
    const typeStr = c.type || "";
    const isMicro = nameNorm.includes("◎");
    const isGe = c.deptCode === GE_DEPT_CODE;
    const isNonAcademic = isNonAcademicDeptName(c.department);
    const isForOwnClass = Boolean(semSelectedClass && isCourseForClass(c, semSelectedClass));

    if (isGe) {
      const cat = c.category || "";
      if (nameNorm.includes("大學定錨")) {
        return { bucket: "geAnchor", bucketLabel: "分類通識・大學定錨", credits, isMicro, countsOutDept: false };
      }
      if (cat.includes("人文藝術")) {
        return { bucket: "geArts", bucketLabel: "分類通識・人文藝術", credits, isMicro, countsOutDept: false };
      }
      if (cat.includes("社會科學")) {
        return { bucket: "geSocial", bucketLabel: "分類通識・社會科學", credits, isMicro, countsOutDept: false };
      }
      if (cat.includes("綜合實踐")) {
        return { bucket: "gePractice", bucketLabel: "分類通識・綜合實踐", credits, isMicro, countsOutDept: false };
      }
      return { bucket: "geBasic", bucketLabel: "基礎通識", credits, isMicro, countsOutDept: false };
    }

    if (isRequiredType(typeStr)) {
      if (nameNorm.includes("大學定錨")) {
        return { bucket: "geAnchor", bucketLabel: "分類通識・大學定錨", credits, isMicro, countsOutDept: false };
      }
      if (!homeDept || c.deptCode === homeDept || isForOwnClass || isNonAcademic) {
        const label = isForOwnClass && homeDept && c.deptCode !== homeDept ? "本班支援/管制必修" : "專業必修";
        return { bucket: "majorReq", bucketLabel: label, credits, isMicro, countsOutDept: false };
      }
      return { bucket: "outDeptOpt", bucketLabel: "外系課程（計入外系選修）", credits, isMicro, countsOutDept: false };
    }

    if (!homeDept || c.deptCode === homeDept) {
      return { bucket: "inDeptOpt", bucketLabel: "本系選修", credits, isMicro, countsOutDept: false };
    }
    if (isNonAcademic) {
      return { bucket: "inDeptOpt", bucketLabel: "共同/中心選修（不計外系門檻）", credits, isMicro, countsOutDept: false };
    }
    return { bucket: "outDeptOpt", bucketLabel: "外系選修", credits, isMicro, countsOutDept: true };
  }

  function evaluateGraduation() {
    const homeDept = inferHomeDeptCode();
    const semList = getSavedSemestersList();

    const makeEmptyBucket = () => ({
      geBasic: 0,
      geArts: 0,
      geSocial: 0,
      gePractice: 0,
      geAnchor: 0,
      majorReq: 0,
      inDeptOpt: 0,
      outDeptOpt: 0,
      outDeptCount: 0,
    });

    const passedSum = makeEmptyBucket();
    const pendingSum = makeEmptyBucket();
    const microCourses = [];
    const outDeptCourseNames = [];
    const semesterRecords = [];
    let failedCount = 0;

    const includedSet = getEffectiveIncludedSemesters();
    for (const sem of semList) {
      const saved = readSavedSemesRaw(sem.id);
      if (!saved) continue;
      const cat = sem.id === state.activeSemes ? state.catalog : state.catalogCache[sem.id];
      if (!cat) continue;

      const isIncluded = includedSet.has(sem.id);
      const cMap = cat.courseMap || new Map(cat.courses.map((c) => [c.id, c]));
      const simSet = new Set(saved.simIds);
      const seen = new Set();
      const semCourses = [];

      for (const cid of [...saved.enrolledIds, ...saved.simIds]) {
        if (seen.has(cid)) continue;
        seen.add(cid);
        const c = cMap.get(cid);
        if (!c) continue;
        const status = getCourseStatus(cid, saved.courseStatuses);
        const clsInfo = classifyCourseForGrad(c, homeDept, saved.selectedClass);

        semCourses.push({
          course: c,
          source: simSet.has(cid) ? "sim" : "enrolled",
          status,
          bucketLabel: clsInfo.bucketLabel,
          credits: clsInfo.credits,
          isMicro: clsInfo.isMicro,
        });

        if (!isIncluded) continue;

        if (status === "failed") {
          failedCount += 1;
          continue;
        }

        const targetSum = status === "pending" ? pendingSum : passedSum;
        targetSum[clsInfo.bucket] += clsInfo.credits;
        if (clsInfo.countsOutDept && clsInfo.credits > 0) {
          targetSum.outDeptCount += 1;
          if (status !== "pending") {
            outDeptCourseNames.push(c.name);
          }
        }
        if (clsInfo.isMicro) {
          microCourses.push({ ...c, semLabel: sem.label, status });
        }
      }

      if (semCourses.length > 0) {
        semesterRecords.push({
          semId: sem.id,
          semLabel: sem.label,
          isLatest: isLatestSemester(sem.id),
          included: isIncluded,
          courses: semCourses,
        });
      }
    }

    const computeTotals = (sumObj) => {
      const rawGeBasic = Number(priorCredits.geBasic || 0) + sumObj.geBasic;
      const rawGeArts = Number(priorCredits.geArts || 0) + sumObj.geArts;
      const rawGeSocial = Number(priorCredits.geSocial || 0) + sumObj.geSocial;
      const rawGePractice = Number(priorCredits.gePractice || 0) + sumObj.gePractice;
      const rawGeAnchor = Number(priorCredits.geAnchor || 0) + sumObj.geAnchor;

      const effGeArts = Math.min(rawGeArts, gradRules.capArts);
      const effGeSocial = Math.min(rawGeSocial, gradRules.capSocial);
      const effGePractice = Math.min(rawGePractice, gradRules.capPractice);
      const effGeAnchor = Math.min(rawGeAnchor, gradRules.capAnchor);

      const effGeCat = effGeArts + effGeSocial + effGePractice + effGeAnchor;
      const effGeTotal =
        Math.min(rawGeBasic, gradRules.geBasicTarget) + Math.min(effGeCat, gradRules.geCatTarget);

      const rawMajorReq = Number(priorCredits.majorReq || 0) + sumObj.majorReq;
      const rawInDeptOpt = Number(priorCredits.inDeptOpt || 0) + sumObj.inDeptOpt;
      const rawOutDeptOpt = Number(priorCredits.outDeptOpt || 0) + sumObj.outDeptOpt;
      const effOutDeptOpt = Math.min(rawOutDeptOpt, gradRules.capOutDept);
      const effMajorOpt = rawInDeptOpt + effOutDeptOpt;
      const totalOutDeptCount = Number(priorCredits.outDeptCount || 0) + sumObj.outDeptCount;

      const grandTotal = effGeTotal + rawMajorReq + effMajorOpt;
      return {
        rawGeBasic,
        rawGeArts,
        rawGeSocial,
        rawGePractice,
        rawGeAnchor,
        effGeArts,
        effGeSocial,
        effGePractice,
        effGeAnchor,
        effGeCat,
        effGeTotal,
        rawMajorReq,
        rawInDeptOpt,
        rawOutDeptOpt,
        effOutDeptOpt,
        effMajorOpt,
        totalOutDeptCount,
        grandTotal,
      };
    };

    const passedTotals = computeTotals(passedSum);
    const combinedSum = makeEmptyBucket();
    for (const k of Object.keys(combinedSum)) {
      combinedSum[k] = passedSum[k] + pendingSum[k];
    }
    const projectedTotals = computeTotals(combinedSum);

    const crossOk =
      Boolean(gradRules.hasCrossProgram) ||
      passedTotals.totalOutDeptCount >= gradRules.minOutDeptCount;
    const projectedCrossOk =
      Boolean(gradRules.hasCrossProgram) ||
      projectedTotals.totalOutDeptCount >= gradRules.minOutDeptCount;

    const alerts = [];
    if (passedTotals.rawGeBasic > gradRules.geBasicTarget) {
      alerts.push(
        `基礎通識已修 ${formatCredits(passedTotals.rawGeBasic)} 學分，超過基礎通識上限，僅採計 ${gradRules.geBasicTarget} 學分。`
      );
    }
    if (passedTotals.rawGeArts > gradRules.capArts) {
      alerts.push(
        `人文藝術領域已修 ${formatCredits(passedTotals.rawGeArts)} 學分，超過上限，僅採計 ${gradRules.capArts} 學分。`
      );
    }
    if (passedTotals.rawGeSocial > gradRules.capSocial) {
      alerts.push(
        `社會科學領域已修 ${formatCredits(passedTotals.rawGeSocial)} 學分，超過上限，僅採計 ${gradRules.capSocial} 學分。`
      );
    }
    if (passedTotals.rawGePractice > gradRules.capPractice) {
      alerts.push(
        `綜合實踐領域已修 ${formatCredits(passedTotals.rawGePractice)} 學分，超過上限，僅採計 ${gradRules.capPractice} 學分。`
      );
    }
    if (passedTotals.rawGeAnchor > gradRules.capAnchor) {
      alerts.push(
        `大學定錨已修 ${formatCredits(passedTotals.rawGeAnchor)} 學分，分類通識至多採計 ${gradRules.capAnchor} 學分。`
      );
    }
    if (passedTotals.effGeCat > gradRules.geCatTarget) {
      alerts.push(
        `分類通識合計 ${formatCredits(passedTotals.effGeCat)} 學分，超過分類通識採計上限 ${gradRules.geCatTarget} 學分。`
      );
    }
    if (passedTotals.rawOutDeptOpt > gradRules.capOutDept) {
      alerts.push(
        `外系選修已修 ${formatCredits(passedTotals.rawOutDeptOpt)} 學分，超過上限，至多承認 ${gradRules.capOutDept} 學分。`
      );
    }

    const totalPendingCredits =
      pendingSum.geBasic +
      pendingSum.geArts +
      pendingSum.geSocial +
      pendingSum.gePractice +
      pendingSum.geAnchor +
      pendingSum.majorReq +
      pendingSum.inDeptOpt +
      pendingSum.outDeptOpt;

    return {
      homeDept,
      passedTotals,
      projectedTotals,
      totalPendingCredits,
      failedCount,
      crossOk,
      projectedCrossOk,
      microCourses,
      outDeptCourseNames,
      semesterRecords,
      alerts,
    };
  }

  function syncGradInputsFromState() {
    const setVal = (id, val) => {
      const el = $(id);
      if (el && document.activeElement !== el) {
        el.value = String(val ?? 0);
      }
    };
    const homeSel = $("gradHomeDept");
    if (homeSel && state.catalog) {
      const nonGe = state.catalog.facets.departments.filter(([code]) => code !== GE_DEPT_CODE);
      const inferred = inferHomeDeptCode();
      const inferredName = (nonGe.find(([c]) => c === inferred) || [])[1] || "";
      homeSel.innerHTML =
        `<option value="">自動推斷${inferred ? `（目前：${escapeHtml(inferredName || inferred)}）` : ""}</option>` +
        nonGe
          .map(([code, name]) => `<option value="${escapeHtml(code)}">[${escapeHtml(code)}] ${escapeHtml(name)}</option>`)
          .join("");
      homeSel.value = gradRules.homeDeptCode || "";
    }

    setVal("gradTotalTarget", gradRules.totalTarget);
    setVal("gradGeTarget", gradRules.geTarget);
    setVal("gradGeBasicTarget", gradRules.geBasicTarget);
    setVal("gradGeCatTarget", gradRules.geCatTarget);
    setVal("gradCapArts", gradRules.capArts);
    setVal("gradCapSocial", gradRules.capSocial);
    setVal("gradCapPractice", gradRules.capPractice);
    setVal("gradMajorReqTarget", gradRules.majorReqTarget);
    setVal("gradMajorOptTarget", gradRules.majorOptTarget);
    setVal("gradCapOutDept", gradRules.capOutDept);
    setVal("gradMinOutDeptCount", gradRules.minOutDeptCount);
    const chkCross = $("gradHasCrossProgram");
    if (chkCross) chkCross.checked = Boolean(gradRules.hasCrossProgram);

    setVal("priorGeBasic", priorCredits.geBasic);
    setVal("priorGeArts", priorCredits.geArts);
    setVal("priorGeSocial", priorCredits.geSocial);
    setVal("priorGePractice", priorCredits.gePractice);
    setVal("priorGeAnchor", priorCredits.geAnchor);
    setVal("priorMajorReq", priorCredits.majorReq);
    setVal("priorInDeptOpt", priorCredits.inDeptOpt);
    setVal("priorOutDeptOpt", priorCredits.outDeptOpt);
    setVal("priorOutDeptCount", priorCredits.outDeptCount);
  }

  function renderGradTile(title, current, target, subText, unit = "學分") {
    const done = current >= target;
    const pct = target > 0 ? Math.min(100, Math.round((current / target) * 100)) : 100;
    const remain = Math.max(0, target - current);
    const badge = done
      ? '<span class="grad-status-done">✓ 已完成</span>'
      : `<span class="grad-status-todo">尚缺 ${formatCredits(remain)} ${unit}</span>`;
    return `
      <div class="grad-tile ${done ? "is-done" : ""}">
        <div class="grad-tile-top">
          <span class="grad-tile-title">${escapeHtml(title)}</span>
          ${badge}
        </div>
        <div class="grad-tile-num">
          <strong>${formatCredits(current)}</strong>
          <span>/ ${formatCredits(target)} ${unit}</span>
        </div>
        <div class="grad-bar"><div class="grad-bar-fill" style="width:${pct}%"></div></div>
        <div class="grad-tile-sub">${subText}</div>
      </div>
    `;
  }

  function renderGraduationModal(shouldSyncInputs = false) {
    if (!state.catalog) return;
    if (shouldSyncInputs) syncGradInputsFromState();

    const res = evaluateGraduation();
    const p = res.passedTotals;
    const proj = res.projectedTotals;

    const allDone =
      p.grandTotal >= gradRules.totalTarget &&
      p.effGeTotal >= gradRules.geTarget &&
      p.rawMajorReq >= gradRules.majorReqTarget &&
      p.effMajorOpt >= gradRules.majorOptTarget &&
      res.crossOk;

    const badgeEl = $("gradOverallBadge");
    if (badgeEl) {
      if (allDone) {
        badgeEl.className = "pill pill-green";
        badgeEl.textContent = "✓ 已達畢業門檻";
      } else {
        badgeEl.className = "pill pill-amber";
        badgeEl.textContent = `已取得 ${formatCredits(p.grandTotal)} / ${gradRules.totalTarget} 學分`;
      }
    }

    const doneItems = [];
    const todoItems = [];
    if (p.effGeTotal >= gradRules.geTarget) doneItems.push("通識必修");
    else todoItems.push(`通識必修尚缺 ${formatCredits(gradRules.geTarget - p.effGeTotal)} 學分`);

    if (p.rawMajorReq >= gradRules.majorReqTarget) doneItems.push("專業必修");
    else todoItems.push(`專業必修尚缺 ${formatCredits(gradRules.majorReqTarget - p.rawMajorReq)} 學分`);

    if (p.effMajorOpt >= gradRules.majorOptTarget) doneItems.push("專業選修");
    else todoItems.push(`專業選修尚缺 ${formatCredits(gradRules.majorOptTarget - p.effMajorOpt)} 學分`);

    if (res.crossOk) doneItems.push(`跨領域／外系 ${gradRules.minOutDeptCount} 門`);
    else {
      todoItems.push(
        `跨領域或外系選修（尚缺 ${Math.max(0, gradRules.minOutDeptCount - p.totalOutDeptCount)} 門）`
      );
    }

    const projHint =
      res.totalPendingCredits > 0
        ? `｜另有 <strong>${formatCredits(res.totalPendingCredits)}</strong> 學分「尚未取得」（若全數及格總學分將達 <strong>${formatCredits(proj.grandTotal)}</strong> 學分）`
        : "";
    const failedHint =
      res.failedCount > 0 ? `｜已排除 ${res.failedCount} 門不及格/未通過課程` : "";

    const summaryBanner = $("gradSummaryBanner");
    if (summaryBanner) {
      summaryBanner.innerHTML = `
        <div><strong>已完成項目：</strong>${doneItems.length ? doneItems.join("、") : "尚無"}</div>
        <div><strong>尚未完成：</strong>${todoItems.length ? todoItems.join("；") : "全部達標！"}</div>
        <div style="margin-top:4px;font-size:12px;opacity:0.9;">
          跨學期累計已取得（及格/通過）：<strong>${formatCredits(p.grandTotal)}</strong> 學分${projHint}${failedHint}
        </div>
      `;
    }

    const crossCardHtml = `
      <div class="grad-tile ${res.crossOk ? "is-done" : ""}">
        <div class="grad-tile-top">
          <span class="grad-tile-title">跨領域 & ◎ 微學程</span>
          ${
            res.crossOk
              ? '<span class="grad-status-done">✓ 已達成</span>'
              : `<span class="grad-status-todo">尚缺 ${Math.max(0, gradRules.minOutDeptCount - p.totalOutDeptCount)} 門外系課</span>`
          }
        </div>
        <div class="grad-tile-num">
          <strong>${gradRules.hasCrossProgram ? "已修畢學程" : `${p.totalOutDeptCount} 門`}</strong>
          <span>${gradRules.hasCrossProgram ? "" : `/ 至少 ${gradRules.minOutDeptCount} 門外系選修`}</span>
        </div>
        <div class="grad-tile-sub">${
          res.outDeptCourseNames.length > 0
            ? `計入外系選修：${res.outDeptCourseNames.map((n) => escapeHtml(n)).join("、")}｜`
            : ""
        }含 ◎ 數位科技微學程：${res.microCourses.length} 門</div>
      </div>
    `;

    const gridEl = $("gradProgressGrid");
    if (gridEl) {
      gridEl.innerHTML =
        renderGradTile(
          "總畢業學分",
          p.grandTotal,
          gradRules.totalTarget,
          `含通識＋專業必選修${res.totalPendingCredits > 0 ? `（含尚未取得：${formatCredits(proj.grandTotal)}）` : ""}`
        ) +
        renderGradTile(
          "通識必修",
          p.effGeTotal,
          gradRules.geTarget,
          `基礎 ${formatCredits(p.rawGeBasic)}/${gradRules.geBasicTarget} · 分類 ${formatCredits(p.effGeCat)}/${gradRules.geCatTarget}`
        ) +
        renderGradTile(
          "專業必修",
          p.rawMajorReq,
          gradRules.majorReqTarget,
          `本系必修（${res.homeDept ? `代碼 ${escapeHtml(res.homeDept)}` : "未指定本系，依選修/必修字樣"}）`
        ) +
        renderGradTile(
          "專業選修",
          p.effMajorOpt,
          gradRules.majorOptTarget,
          `本系 ${formatCredits(p.rawInDeptOpt)} ＋ 外系採計 ${formatCredits(p.effOutDeptOpt)}/${gradRules.capOutDept}`
        ) +
        crossCardHtml;
    }

    const alertsBox = $("gradAlertsContainer");
    if (alertsBox) {
      if (res.alerts.length > 0) {
        alertsBox.innerHTML = res.alerts
          .map((msg) => `<div class="grad-alert-item">⚠️ ${escapeHtml(msg)}</div>`)
          .join("");
        alertsBox.style.display = "flex";
      } else {
        alertsBox.innerHTML = "";
        alertsBox.style.display = "none";
      }
    }

    const breakdownBox = $("gradBreakdownBox");
    if (!breakdownBox) return;

    const openSemIds = new Set();
    breakdownBox.querySelectorAll("details[data-sem-card][open]").forEach((det) => {
      openSemIds.add(det.dataset.semCard);
    });

    if (res.semesterRecords.length === 0) {
      breakdownBox.innerHTML =
        '<div class="hint-text">目前尚無已填寫的學期課表，請先於主畫面選擇班級或加入課程。</div>';
      return;
    }

    breakdownBox.innerHTML = res.semesterRecords
      .map((rec) => {
        const rows = rec.courses
          .map((item) => {
            const c = item.course;
            const microTag = item.isMicro ? ' <span class="tag-badge">◎微學程</span>' : "";
            const simTag = item.source === "sim" ? ' <span class="tag-badge tag-sim">模擬</span>' : "";
            return `
              <div class="grad-course-row">
                <div><strong>${escapeHtml(c.name)}</strong>${simTag}${microTag} <span class="code-pill">${escapeHtml(c.id)}</span></div>
                <div>${escapeHtml(item.bucketLabel)}</div>
                <div>${formatCredits(item.credits)} 學分</div>
                <div>${renderStatusSelectHtml(c.id, item.status, "detail-status-select", rec.semId)}</div>
              </div>
            `;
          })
          .join("");
        const latestTag = rec.isLatest ? ' <span class="grad-sem-badge">最新</span>' : "";
        const openAttr = openSemIds.has(rec.semId) ? " open" : "";
        return `
          <details class="grad-sem-card grad-sem-accordion${rec.included ? "" : " is-excluded"}" data-sem-card="${escapeHtml(rec.semId)}"${openAttr}>
            <summary class="grad-sem-header">
              <div class="grad-sem-header-left">
                <span class="grad-sem-arrow" aria-hidden="true">▸</span>
                <span class="grad-sem-title">${escapeHtml(rec.semLabel)}（共 ${rec.courses.length} 門）</span>
                ${latestTag}
              </div>
              <label class="grad-sem-check-label" title="勾選後將此學期課表代入畢業門檻檢核">
                <input type="checkbox" class="grad-sem-chk" data-grad-sem-id="${escapeHtml(rec.semId)}" ${rec.included ? "checked" : ""} />
                <span>${rec.included ? "已代入檢核" : "代入檢核"}</span>
              </label>
            </summary>
            <div class="grad-sem-courses">
              ${rows}
            </div>
          </details>
        `;
      })
      .join("");

    breakdownBox.querySelectorAll(".grad-sem-check-label").forEach((lbl) => {
      lbl.addEventListener("click", (e) => e.stopPropagation());
    });
  }

  function updateCourseStatusForSemester(semId, courseId, nextStatus) {
    if (!semId || !courseId) return;
    if (semId === state.activeSemes) {
      state.courseStatuses[courseId] = nextStatus;
      saveUserState(state.activeSemes);
      renderScheduleViews(false);
    } else {
      const saved = readSavedSemesRaw(semId);
      if (saved) {
        saved.courseStatuses[courseId] = nextStatus;
        try {
          const raw = localStorage.getItem(STORAGE_PREFIX + semId);
          const fullObj = raw ? JSON.parse(raw) : {};
          fullObj.courseStatuses = saved.courseStatuses;
          localStorage.setItem(STORAGE_PREFIX + semId, JSON.stringify(fullObj));
        } catch {
          // ignore
        }
      }
      renderGraduationModal(false);
    }
    const labelMap = { passed: "及格/通過", failed: "不及格/未通過", pending: "尚未取得" };
    showToast(`已更新修課狀態為「${labelMap[nextStatus] || nextStatus}」`);
  }

  async function openGradModal() {
    const modal = $("gradModal");
    if (!modal) return;
    lastFocusedBeforeModal = document.activeElement;
    modal.style.display = "flex";
    document.body.style.overflow = "hidden";

    const badgeEl = $("gradOverallBadge");
    if (badgeEl) {
      badgeEl.className = "pill pill-neutral";
      badgeEl.textContent = "讀取跨學期資料中...";
    }

    await ensureSavedCatalogsLoaded();
    if (modal.style.display === "flex") {
      renderGraduationModal(true);
      const closeBtn = $("btnCloseGradModal");
      if (closeBtn) closeBtn.focus();
    }
  }

  function closeGradModal() {
    const modal = $("gradModal");
    if (!modal) return;
    modal.style.display = "none";
    document.body.style.overflow = "";
    if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === "function") {
      lastFocusedBeforeModal.focus();
    }
    lastFocusedBeforeModal = null;
  }

  function bindGradEvents() {
    const modal = $("gradModal");
    ["btnOpenGradModal", "btnOpenGradModalMobile"].forEach((id) => {
      const btn = $(id);
      if (btn) btn.addEventListener("click", openGradModal);
    });

    const closeBtn = $("btnCloseGradModal");
    if (closeBtn) closeBtn.addEventListener("click", closeGradModal);
    if (modal) {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) closeGradModal();
      });
    }
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && modal && modal.style.display === "flex") {
        closeGradModal();
      }
    });

    const bindNumericInputs = (bindings, targetObj) => {
      for (const [elId, key] of bindings) {
        const el = $(elId);
        if (!el) continue;
        el.addEventListener("input", (e) => {
          const val = parseFloat(e.target.value);
          targetObj[key] = Number.isFinite(val) && val >= 0 ? val : 0;
          saveGradConfig();
          renderGraduationModal(false);
        });
        el.addEventListener("blur", (e) => {
          e.target.value = String(targetObj[key]);
        });
      }
    };

    bindNumericInputs(
      [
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
      ],
      gradRules
    );

    bindNumericInputs(
      [
        ["priorGeBasic", "geBasic"],
        ["priorGeArts", "geArts"],
        ["priorGeSocial", "geSocial"],
        ["priorGePractice", "gePractice"],
        ["priorGeAnchor", "geAnchor"],
        ["priorMajorReq", "majorReq"],
        ["priorInDeptOpt", "inDeptOpt"],
        ["priorOutDeptOpt", "outDeptOpt"],
        ["priorOutDeptCount", "outDeptCount"],
      ],
      priorCredits
    );

    const homeSel = $("gradHomeDept");
    if (homeSel) {
      homeSel.addEventListener("change", (e) => {
        gradRules.homeDeptCode = e.target.value;
        saveGradConfig();
        renderGraduationModal(false);
      });
    }

    const chkCross = $("gradHasCrossProgram");
    if (chkCross) {
      chkCross.addEventListener("change", (e) => {
        gradRules.hasCrossProgram = e.target.checked;
        saveGradConfig();
        renderGraduationModal(false);
      });
    }

    const btnClearPrior = $("btnClearPriorCredits");
    if (btnClearPrior) {
      btnClearPrior.addEventListener("click", () => {
        priorCredits = { ...DEFAULT_PRIOR_CREDITS };
        saveGradConfig();
        renderGraduationModal(true);
        showToast("已清空舊學期補充學分");
      });
    }

    const breakdownBox = $("gradBreakdownBox");
    if (breakdownBox) {
      breakdownBox.addEventListener("change", (e) => {
        const semChk = e.target.closest("input[data-grad-sem-id]");
        if (semChk) {
          const sid = semChk.dataset.gradSemId;
          const nextSet = getEffectiveIncludedSemesters();
          if (semChk.checked) nextSet.add(sid);
          else nextSet.delete(sid);
          gradRules.includedSemesters = Array.from(nextSet);
          saveGradConfig();
          renderGraduationModal(false);
          return;
        }
        const statusSel = e.target.closest("select[data-course-status-id]");
        if (statusSel) {
          updateCourseStatusForSemester(
            statusSel.dataset.statusSemes,
            statusSel.dataset.courseStatusId,
            statusSel.value
          );
        }
      });
    }
  }

  // ============================================================================
  // 主畫面渲染（週課表、搜尋列表、折疊明細）
  // ============================================================================

  function renderScheduleViews(includeSearch = true) {
    if (!state.catalog) return;
    const info = analyzeSchedule();
    state.scheduleInfo = info;

    const enrCredits = info.enrolledCourses.reduce((acc, c) => acc + Number(c.credits || 0), 0);
    const simCredits = info.simCourses.reduce((acc, c) => acc + Number(c.credits || 0), 0);

    const enrolledSummary = $("enrolledSummary");
    if (enrolledSummary) {
      enrolledSummary.textContent = `目前已選：${info.enrolledCourses.length} 門 / ${formatCredits(enrCredits)} 學分`;
    }

    const btnClearSim = $("btnClearSim");
    const simContainer = $("simListContainer");
    if (simContainer && btnClearSim) {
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
              <button type="button" class="btn btn-danger-outline sim-rm-btn" data-rm-sim="${escapeHtml(sc.id)}" title="移除此模擬課" aria-label="移除此模擬課">✕</button>
            </div>`
          )
          .join("");
      }
    }

    const totalCredits = enrCredits + simCredits;
    const creditRule = getCreditLimitRule(state.selectedClass);
    const overCreditPill =
      creditRule && totalCredits > creditRule.max
        ? `<span class="pill pill-amber" title="依南臺科技大學學生選課要點第四點，${escapeHtml(creditRule.label)}每學期不得多於 ${creditRule.max} 學分">⚠️ 超修警告：${formatCredits(totalCredits)} / 上限 ${creditRule.max} 學分（${escapeHtml(creditRule.label)}）</span>`
        : "";
    const conflictClass = info.conflicts.length > 0 ? "pill-red" : "pill-green";
    const conflictText = info.conflicts.length > 0 ? `⚠️ 衝堂 ${info.conflicts.length} 節` : "✓ 無衝堂";

    setStatusBarHtml(`
      <span class="pill pill-neutral">${escapeHtml(state.catalog.semesterLabel)}</span>
      <span class="pill pill-blue">已選 ${info.enrolledCourses.length} 門 / ${formatCredits(enrCredits)} 學分</span>
      <span class="pill pill-green">模擬 +${info.simCourses.length} 門 / +${formatCredits(simCredits)} 學分</span>
      <span class="pill pill-neutral">佔用 ${info.occupiedKeys.size} 節</span>
      <span class="pill ${conflictClass}">${conflictText}</span>
      ${overCreditPill}
    `);

    const banner = $("conflictBanner");
    if (banner) {
      if (info.conflicts.length > 0) {
        const lines = info.conflicts.slice(0, 5).map((cf) => {
          const names = cf.entries.map((e) => escapeHtml(e.course.name)).join(" / ");
          return `<li>${DAY_NAMES[cf.day]} 第 ${cf.period} 節：${names}</li>`;
        });
        const extra =
          info.conflicts.length > 5 ? `<li>...另有 ${info.conflicts.length - 5} 處衝堂</li>` : "";
        banner.style.display = "block";
        banner.innerHTML = `<strong>偵測到 ${info.conflicts.length} 個衝堂節次！</strong><ul style="margin:6px 0 0 18px;padding:0;">${lines.join("")}${extra}</ul>`;
      } else {
        banner.style.display = "none";
        banner.innerHTML = "";
      }
    }

    const chkShowWeekend = $("chkShowWeekend");
    if (chkShowWeekend) chkShowWeekend.checked = state.showWeekend;
    const chkSkipWinter = $("chkSkipWinter");
    if (chkSkipWinter) chkSkipWinter.checked = state.skipWinter;
    const weekendNotice = $("weekendNotice");
    if (weekendNotice) {
      weekendNotice.style.display = info.hasWeekend && !state.showWeekend ? "block" : "none";
    }

    const days = state.showWeekend ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5];
    const showStatusCtl = !isLatestSemester(state.activeSemes);

    let ttHtml = '<table class="stust-tt"><thead><tr><th class="p-col">節次 / 時間</th>';
    for (const d of days) ttHtml += `<th>${DAY_NAMES[d]}</th>`;
    ttHtml += "</tr></thead><tbody>";

    for (const p of VALID_PERIODS) {
      ttHtml += `<tr><td class="p-col">第 ${p} 節<span class="p-time">${PERIOD_TIMES[p]}</span></td>`;
      for (const d of days) {
        const entries = info.slotMap.get(`${d}-${p}`) || [];
        if (entries.length === 0) {
          const isSel = isSlotSelectedForSearch(d, p);
          const selCls = isSel ? " stust-cell-selected" : "";
          const selTitle = isSel
            ? `已選取 ${DAY_NAMES[d]} 第 ${p} 節（點擊取消）`
            : `點擊選取 ${DAY_NAMES[d]} 第 ${p} 節作為找課篩選`;
          ttHtml += `<td class="stust-cell-empty${selCls}" data-empty-day="${d}" data-empty-period="${p}" role="button" tabindex="0" aria-pressed="${isSel ? "true" : "false"}" title="${selTitle}"></td>`;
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
          const cStatus = showStatusCtl ? getCourseStatus(c.id) : "passed";
          const statusCls = showStatusCtl
            ? cStatus === "failed"
              ? " stust-status-failed"
              : cStatus === "pending"
              ? " stust-status-pending"
              : ""
            : "";
          const statusHtml = showStatusCtl
            ? `<div class="tt-status-wrap">${renderStatusSelectHtml(c.id, cStatus, "tt-status-select", state.activeSemes)}</div>`
            : "";
          ttHtml += `
            <div class="${cls}${statusCls}">
              <div class="stust-cname">[${tag}] ${escapeHtml(c.name)}</div>
              <div class="stust-cmeta">${escapeHtml(c.teacher || "未標示")} · ${escapeHtml(c.id)} · ${escapeHtml(c.type)} (${formatCredits(c.credits)}學分)</div>
              ${statusHtml}
            </div>
          `;
        }
        ttHtml += "</td>";
      }
      ttHtml += "</tr>";
    }
    ttHtml += "</tbody></table>";

    const ttContainer = $("timetableContainer");
    if (ttContainer) ttContainer.innerHTML = ttHtml;

    if (includeSearch) {
      renderSearchResults(info.occupiedKeys);
    }
    renderBottomDetails(info);

    const gradModal = $("gradModal");
    if (gradModal && gradModal.style.display === "flex") {
      renderGraduationModal(false);
    }
  }

  function renderAll() {
    renderScheduleViews(true);
  }

  function renderSearchPage() {
    const sorted = state.lastFilteredCourses;
    const total = sorted.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    state.lastTotalPages = totalPages;
    if (state.page > totalPages) state.page = totalPages;
    if (state.page < 1) state.page = 1;

    const startIdx = (state.page - 1) * PAGE_SIZE;
    const pageItems = sorted.slice(startIdx, startIdx + PAGE_SIZE);

    const countBar = $("resultCountBar");
    if (countBar) {
      countBar.innerHTML = `符合條件共 <strong>${total.toLocaleString()}</strong> 門課程`;
    }

    const tableWrap = $("searchTableContainer");
    const pageBarTop = $("paginationBarTop");
    const pageBar = $("paginationBar");

    if (total === 0) {
      if (tableWrap) {
        tableWrap.innerHTML =
          '<div class="empty-result-box">查無符合條件的課程，請放寬篩選條件或調整關鍵字。</div>';
      }
      if (pageBarTop) pageBarTop.innerHTML = "";
      if (pageBar) pageBar.innerHTML = "";
      return;
    }

    const enrSet = new Set(state.enrolledIds);
    const simSet = new Set(state.simIds);

    const rowsHtml = pageItems
      .map((c) => {
        const alreadyIn = enrSet.has(c.id) || simSet.has(c.id);
        const nameHtml = isSafeHttpUrl(c.detailUrl)
          ? `<a class="course-link" href="${escapeHtml(c.detailUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.name)}</a>`
          : `<strong>${escapeHtml(c.name)}</strong>`;
        const typeCls = isRequiredType(c.type) ? "type-badge type-req" : "type-badge type-opt";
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

    if (tableWrap) {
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
    }

    renderPaginationBarHtml(pageBarTop, total, totalPages, startIdx);
    renderPaginationBarHtml(pageBar, total, totalPages, startIdx);
  }

  function renderSearchResults(occupiedKeysArg) {
    if (!state.catalog) return;
    const occupiedKeys =
      occupiedKeysArg || (state.scheduleInfo ? state.scheduleInfo.occupiedKeys : analyzeSchedule().occupiedKeys);
    const enrSet = new Set(state.enrolledIds);
    const simSet = new Set(state.simIds);
    const kwKey = normalizeSearchKey(state.keyword);
    const dayFilterMap = buildDayPeriodFilterMap();

    const filtered = [];
    for (const c of state.catalog.sortedCourses) {
      if (kwKey && (!c.searchKey || !c.searchKey.includes(kwKey))) continue;
      if (state.filterDept && c.deptCode !== state.filterDept) continue;
      if (state.filterType && c.type !== state.filterType) continue;
      if (state.filterCategory && c.category !== state.filterCategory) continue;
      if (dayFilterMap && !matchDayPeriodFilter(c, dayFilterMap)) continue;
      if (state.exclCurrent && (enrSet.has(c.id) || simSet.has(c.id))) continue;
      if (state.exclWinter && c.isWinter) continue;
      if (state.hideAdvisor && c.isAdvisor) continue;
      if (state.exclNoSlots && (!c.slots || c.slots.length === 0)) continue;
      if (state.onlyNoConflict && hasConflictWithOccupied(c, occupiedKeys)) continue;
      filtered.push(c);
    }

    state.lastFilteredCourses = filtered;
    renderSearchPage();
  }

  function renderBottomDetails(info) {
    const totalCount = info.enrolledCourses.length + info.simCourses.length;
    const summaryEnrolled = $("summaryEnrolled");
    if (summaryEnrolled) {
      summaryEnrolled.textContent = `已填入／已選課程明細（${totalCount} 門）`;
    }

    const listEl = $("enrolledDetailList");
    const showStatusCtl = !isLatestSemester(state.activeSemes);
    if (listEl) {
      if (totalCount === 0) {
        listEl.innerHTML =
          '<div class="hint-text">目前尚未選入任何課程，請從左側欄選擇班級或上方加入模擬課程。</div>';
      } else {
        const renderRow = (c, source) => {
          const badges = courseBadges(c)
            .map((b) => `<span class="tag-badge">${escapeHtml(b)}</span>`)
            .join("");
          const titleHtml = isSafeHttpUrl(c.detailUrl)
            ? `<a class="course-link" href="${escapeHtml(c.detailUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.name)}</a>`
            : `<strong>${escapeHtml(c.name)}</strong>`;
          const srcTag = source === "sim" ? '<span class="tag-badge tag-sim">模擬</span>' : "";
          const cStatus = showStatusCtl ? getCourseStatus(c.id) : "passed";
          const statusSelHtml = showStatusCtl
            ? renderStatusSelectHtml(c.id, cStatus, "detail-status-select", state.activeSemes)
            : "";
          return `
            <div class="detail-row">
              <div>${srcTag} ${titleHtml} ${badges}<div class="sim-item-meta">${escapeHtml(c.id)}</div></div>
              <div>${escapeHtml(c.teacher || "—")}</div>
              <div>${escapeHtml(c.timeDisplay)}</div>
              <div>${escapeHtml(c.type)} · ${formatCredits(c.credits)} 學分</div>
              <div class="detail-actions">
                ${statusSelHtml}
                <button type="button" class="btn btn-danger-outline btn-sm" data-rm-src="${source}" data-rm-id="${escapeHtml(c.id)}">移除</button>
              </div>
            </div>
          `;
        };

        listEl.innerHTML =
          info.enrolledCourses.map((c) => renderRow(c, "enrolled")).join("") +
          info.simCourses.map((c) => renderRow(c, "sim")).join("");
      }
    }

    const otherSection = $("detailsOtherClass");
    const otherListEl = $("otherClassList");
    if (!otherSection || !otherListEl) return;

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
          isCourseForClass(c, state.selectedClass) &&
          !enrSet.has(c.id) &&
          !simSet.has(c.id)
      )
      .sort((a, b) => {
        const ra = isRequiredType(a.type) ? 0 : 1;
        const rb = isRequiredType(b.type) ? 0 : 1;
        return ra - rb || String(a.id).localeCompare(String(b.id));
      });

    const summaryOther = $("summaryOtherClass");
    if (summaryOther) {
      summaryOther.textContent = `同班級其他未加入課程（${state.selectedClass}，共 ${others.length} 門）`;
    }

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
              <div class="detail-actions"><button type="button" class="btn btn-primary btn-sm" data-add-enrolled="${escapeHtml(c.id)}">加入</button></div>
            </div>
          `;
        })
        .join("");
    }
  }

  // ============================================================================
  // 資料載入與主題控制
  // ============================================================================

  async function loadSemesterCatalog(semesId) {
    if (!semesId) {
      throw new Error("索引檔中沒有可用的學期資料");
    }
    const token = ++catalogLoadToken;
    let catalog = state.catalogCache[semesId];
    if (!catalog) {
      const resp = await fetch(`./data/${encodeURIComponent(semesId)}.json`, { cache: "no-store" });
      if (!resp.ok) {
        throw new Error(`無法讀取學期總表 ./data/${semesId}.json (HTTP ${resp.status})`);
      }
      const rawJson = await resp.json();
      catalog = prepareCatalog(rawJson);
      state.catalogCache[semesId] = catalog;
    }
    if (token !== catalogLoadToken) return;

    state.activeSemes = semesId;
    state.catalog = catalog;
    state.courseMap = catalog.courseMap;

    state.page = 1;
    state.classSearchQuery = "";
    const clsSearchInput = $("inputClassSearch");
    if (clsSearchInput) clsSearchInput.value = "";

    const validDepts = new Set(catalog.facets.departments.map(([code]) => code));
    if (state.filterDept && !validDepts.has(state.filterDept)) state.filterDept = "";
    if (state.filterType && !catalog.facets.types.includes(state.filterType)) state.filterType = "";
    if (state.filterCategory && !catalog.facets.categories.includes(state.filterCategory)) {
      state.filterCategory = "";
    }

    const hasSaved = loadUserState(semesId);
    if (!hasSaved) {
      state.enrolledIds = [];
      state.simIds = [];
      state.courseStatuses = {};
      state.selectedClass = "";
      state.prefillSelfOpt = false;
      state.prefillAdvisor = true;
      state.prefillWinter = false;
    } else {
      const validEnrolled = Array.from(new Set(state.enrolledIds)).filter((id) => state.courseMap.has(id));
      const enrSet = new Set(validEnrolled);
      const validSim = Array.from(new Set(state.simIds)).filter(
        (id) => state.courseMap.has(id) && !enrSet.has(id)
      );
      state.enrolledIds = validEnrolled;
      state.simIds = validSim;
    }

    state.onlyNoConflict = state.enrolledIds.length > 0 || state.simIds.length > 0;
    const chkNoConflict = $("chkOnlyNoConflict");
    if (chkNoConflict) chkNoConflict.checked = state.onlyNoConflict;

    const errBanner = $("loadErrorBanner");
    if (errBanner) errBanner.style.display = "none";

    renderSidebarControls();
    renderDayPeriodUI();
    renderAll();
  }

  async function bootstrap() {
    initThemeController();
    loadGradConfig();
    bindEvents();
    bindGradEvents();

    try {
      const idxResp = await fetch("./data/index.json", { cache: "no-store" });
      if (!idxResp.ok) {
        throw new Error(`尚未找到課程索引檔 ./data/index.json (HTTP ${idxResp.status})`);
      }
      const indexData = await idxResp.json();
      state.indexData = indexData;

      const semesters = Array.isArray(indexData.semesters) ? indexData.semesters : [];
      const semesSel = $("selectSemester");
      if (semesSel) {
        semesSel.innerHTML = semesters
          .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.label)}（${s.count} 門）</option>`)
          .join("");
      }

      const initialSemes =
        indexData.defaultSemester || (semesters[0] ? semesters[0].id : "");
      if (semesSel) semesSel.value = initialSemes;
      await loadSemesterCatalog(initialSemes);
    } catch (err) {
      const errBanner = $("loadErrorBanner");
      if (errBanner) {
        errBanner.style.display = "block";
        errBanner.innerHTML = `
          <strong>尚無課程總表資料</strong>：${escapeHtml(err.message)}<br />
          請確認已在 GitHub 倉庫啟用 GitHub Actions 執行爬蟲工作流，或先於本機執行 <code>python scraper/scrape.py</code> 產生 <code>docs/data/</code> 資料。
        `;
      }
      setStatusBarHtml('<span class="pill pill-red">尚未載入資料</span>');
    }
  }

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
    const isDark =
      validPref === "dark" ||
      (validPref === "system" && Boolean(themeMediaQuery && themeMediaQuery.matches));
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
        if (getThemePreference() === "system") applyTheme("system");
      };
      if (typeof themeMediaQuery.addEventListener === "function") {
        themeMediaQuery.addEventListener("change", onSystemThemeChange);
      } else if (typeof themeMediaQuery.addListener === "function") {
        themeMediaQuery.addListener(onSystemThemeChange);
      }
    }
  }

  // ============================================================================
  // 全域事件綁定（事件委派 + IME 防抖）
  // ============================================================================

  function bindEvents() {
    const btnSidebar = $("btnToggleSidebar");
    const sidebar = $("sidebar");
    if (btnSidebar && sidebar) {
      btnSidebar.addEventListener("click", () => {
        const isOpen = sidebar.classList.toggle("open");
        btnSidebar.setAttribute("aria-expanded", isOpen ? "true" : "false");
      });
    }

    const semSel = $("selectSemester");
    if (semSel) {
      semSel.addEventListener("change", async (e) => {
        const nextSemes = e.target.value;
        try {
          await loadSemesterCatalog(nextSemes);
        } catch (err) {
          if (state.activeSemes) semSel.value = state.activeSemes;
          showToast(`切換學期失敗：${err.message}`);
        }
      });
    }

    const inputClassSearch = $("inputClassSearch");
    if (inputClassSearch) {
      let clsComposing = false;
      let prevClassQueryLen = 0;

      const handleClassSearch = () => {
        const val = inputClassSearch.value;
        const isGrowing = val.length >= prevClassQueryLen;
        prevClassQueryLen = val.length;
        state.classSearchQuery = val;

        const matched = findMatchingClass(val, isGrowing);
        if (matched && matched !== state.selectedClass) {
          selectClassAutomatically(matched);
        } else {
          renderSidebarControls();
        }
      };
      const debouncedClassSearch = debounce(handleClassSearch, 120);

      inputClassSearch.addEventListener("compositionstart", () => {
        clsComposing = true;
      });
      inputClassSearch.addEventListener("compositionend", () => {
        clsComposing = false;
        handleClassSearch();
      });
      inputClassSearch.addEventListener("input", () => {
        if (!clsComposing) debouncedClassSearch();
      });
    }

    const selectClass = $("selectClass");
    if (selectClass) {
      selectClass.addEventListener("change", (e) => {
        state.selectedClass = e.target.value;
        applyClassPrefill();
        state.onlyNoConflict = state.enrolledIds.length > 0 || state.simIds.length > 0;
        const chk = $("chkOnlyNoConflict");
        if (chk) chk.checked = state.onlyNoConflict;
        renderSidebarControls();
        renderAll();
        if (state.selectedClass) showToast(`已預填班級必修：${state.selectedClass}`);
      });
    }

    ["chkPrefillSelfOpt", "chkPrefillAdvisor", "chkPrefillWinter"].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener("change", () => {
        state.prefillSelfOpt = Boolean($("chkPrefillSelfOpt")?.checked);
        state.prefillAdvisor = Boolean($("chkPrefillAdvisor")?.checked);
        state.prefillWinter = Boolean($("chkPrefillWinter")?.checked);
        applyClassPrefill();
        renderAll();
      });
    });

    $("btnResetClass")?.addEventListener("click", () => {
      applyClassPrefill();
      renderAll();
      showToast("已重設為本班必修課表");
    });

    $("btnClearSim")?.addEventListener("click", () => {
      state.simIds = [];
      saveUserState(state.activeSemes);
      renderAll();
      showToast("已清空全部模擬課程");
    });

    $("simListContainer")?.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-rm-sim]");
      if (!btn) return;
      const id = btn.dataset.rmSim;
      const target = state.courseMap.get(id);
      state.simIds = state.simIds.filter((x) => x !== id);
      saveUserState(state.activeSemes);
      renderAll();
      if (target) showToast(`已移除模擬：${target.name}`);
    });

    $("chkShowWeekend")?.addEventListener("change", (e) => {
      state.showWeekend = e.target.checked;
      saveUserState(state.activeSemes);
      renderScheduleViews(false);
    });

    $("chkSkipWinter")?.addEventListener("change", (e) => {
      state.skipWinter = e.target.checked;
      saveUserState(state.activeSemes);
      renderAll();
    });

    const ttContainer = $("timetableContainer");
    if (ttContainer) {
      ttContainer.addEventListener("click", (e) => {
        const cell = e.target.closest("td.stust-cell-empty");
        if (!cell) return;
        toggleTimetableEmptySlot(Number(cell.dataset.emptyDay), Number(cell.dataset.emptyPeriod));
      });
      ttContainer.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        const cell = e.target.closest("td.stust-cell-empty");
        if (!cell) return;
        e.preventDefault();
        toggleTimetableEmptySlot(Number(cell.dataset.emptyDay), Number(cell.dataset.emptyPeriod));
      });
      ttContainer.addEventListener("change", (e) => {
        const sel = e.target.closest("select[data-course-status-id]");
        if (!sel) return;
        updateCourseStatusForSemester(state.activeSemes, sel.dataset.courseStatusId, sel.value);
      });
    }

    const inputKeyword = $("inputKeyword");
    if (inputKeyword) {
      let kwComposing = false;
      const applyKeyword = () => {
        state.keyword = inputKeyword.value;
        state.page = 1;
        renderSearchResults();
      };
      const debouncedKeyword = debounce(applyKeyword, 150);

      inputKeyword.addEventListener("compositionstart", () => {
        kwComposing = true;
      });
      inputKeyword.addEventListener("compositionend", () => {
        kwComposing = false;
        applyKeyword();
      });
      inputKeyword.addEventListener("input", () => {
        if (!kwComposing) debouncedKeyword();
      });
    }

    $("dayCheckboxes")?.addEventListener("change", (e) => {
      const inp = e.target.closest("input[data-day]");
      if (!inp) return;
      const d = Number(inp.dataset.day);
      if (inp.checked) {
        if (!state.selectedDays.includes(d)) state.selectedDays.push(d);
        state.selectedDays.sort((a, b) => a - b);
      } else {
        state.selectedDays = state.selectedDays.filter((x) => x !== d);
      }
      state.page = 1;
      renderDayPeriodUI();
      renderSearchResults();
    });

    const perDayBox = $("perDayPeriodsContainer");
    if (perDayBox) {
      perDayBox.addEventListener("change", (e) => {
        const inp = e.target.closest("input[data-day][data-period]");
        if (!inp) return;
        const d = Number(inp.dataset.day);
        const p = Number(inp.dataset.period);
        const cur = new Set(state.dayPeriodsMap[d] || []);
        if (inp.checked) cur.add(p);
        else cur.delete(p);
        const lbl = inp.closest(".period-chip");
        if (lbl) lbl.classList.toggle("is-checked", inp.checked);
        state.dayPeriodsMap[d] = Array.from(cur).sort((a, b) => a - b);
        state.page = 1;
        syncTimetableEmptySelections();
        renderSearchResults();
      });
      perDayBox.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-clear-day]");
        if (!btn) return;
        const d = Number(btn.dataset.clearDay);
        state.dayPeriodsMap[d] = [];
        state.page = 1;
        renderDayPeriodUI();
        renderSearchResults();
      });
    }

    [
      ["filterDept", "filterDept"],
      ["filterType", "filterType"],
      ["filterCategory", "filterCategory"],
    ].forEach(([elId, key]) => {
      $(elId)?.addEventListener("change", (e) => {
        state[key] = e.target.value;
        state.page = 1;
        renderSearchResults();
      });
    });

    [
      ["chkOnlyNoConflict", "onlyNoConflict"],
      ["chkExclCurrent", "exclCurrent"],
      ["chkExclWinter", "exclWinter"],
      ["chkHideAdvisor", "hideAdvisor"],
      ["chkExclNoSlots", "exclNoSlots"],
    ].forEach(([elId, key]) => {
      $(elId)?.addEventListener("change", (e) => {
        state[key] = e.target.checked;
        state.page = 1;
        renderSearchResults();
      });
    });

    $("btnClearFilters")?.addEventListener("click", () => {
      state.keyword = "";
      state.filterDept = "";
      state.filterType = "";
      state.filterCategory = "";
      state.selectedDays = [];
      state.dayPeriodsMap = {};
      state.onlyNoConflict = state.enrolledIds.length > 0 || state.simIds.length > 0;
      state.exclCurrent = true;
      state.exclWinter = true;
      state.hideAdvisor = true;
      state.exclNoSlots = false;
      state.page = 1;

      const setElVal = (id, v) => {
        const el = $(id);
        if (el) el.value = v;
      };
      const setElChk = (id, v) => {
        const el = $(id);
        if (el) el.checked = v;
      };
      setElVal("inputKeyword", "");
      setElVal("filterDept", "");
      setElVal("filterType", "");
      setElVal("filterCategory", "");
      setElChk("chkOnlyNoConflict", state.onlyNoConflict);
      setElChk("chkExclCurrent", state.exclCurrent);
      setElChk("chkExclWinter", state.exclWinter);
      setElChk("chkHideAdvisor", state.hideAdvisor);
      setElChk("chkExclNoSlots", state.exclNoSlots);

      renderDayPeriodUI();
      renderSearchResults();
      showToast("已重設所有搜尋篩選條件");
    });

    $("searchTableContainer")?.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-add-sim]");
      if (!btn) return;
      const cid = btn.dataset.addSim;
      if (!state.simIds.includes(cid) && !state.enrolledIds.includes(cid)) {
        state.simIds.push(cid);
        saveUserState(state.activeSemes);
        renderAll();
        const target = state.courseMap.get(cid);
        if (target) showToast(`已加入模擬：${target.name}`);
      }
    });

    const handlePaginationClick = (e) => {
      const btn = e.target.closest("button[data-page-dir]");
      if (!btn || btn.disabled) return;
      const dir = btn.dataset.pageDir;
      if (dir === "prev" && state.page > 1) {
        state.page -= 1;
        renderSearchPage();
        scrollToTableTop();
      } else if (dir === "next" && state.page < state.lastTotalPages) {
        state.page += 1;
        renderSearchPage();
        scrollToTableTop();
      }
    };
    $("paginationBarTop")?.addEventListener("click", handlePaginationClick);
    $("paginationBar")?.addEventListener("click", handlePaginationClick);

    const enrolledList = $("enrolledDetailList");
    if (enrolledList) {
      enrolledList.addEventListener("change", (e) => {
        const sel = e.target.closest("select[data-course-status-id]");
        if (!sel) return;
        updateCourseStatusForSemester(state.activeSemes, sel.dataset.courseStatusId, sel.value);
      });
      enrolledList.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-rm-id]");
        if (!btn) return;
        const src = btn.dataset.rmSrc;
        const cid = btn.dataset.rmId;
        const target = state.courseMap.get(cid);
        if (src === "enrolled") {
          state.enrolledIds = state.enrolledIds.filter((x) => x !== cid);
        } else {
          state.simIds = state.simIds.filter((x) => x !== cid);
        }
        saveUserState(state.activeSemes);
        renderAll();
        if (target) showToast(`已移除課程：${target.name}`);
      });
    }

    $("otherClassList")?.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-add-enrolled]");
      if (!btn) return;
      const cid = btn.dataset.addEnrolled;
      if (!state.enrolledIds.includes(cid)) {
        state.enrolledIds.push(cid);
        state.simIds = state.simIds.filter((x) => x !== cid);
        saveUserState(state.activeSemes);
        renderAll();
        const target = state.courseMap.get(cid);
        if (target) showToast(`已加入課表：${target.name}`);
      }
    });
  }

  document.addEventListener("DOMContentLoaded", bootstrap);
})();
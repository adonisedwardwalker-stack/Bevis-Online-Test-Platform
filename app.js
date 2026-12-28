// ==========================================================================
// English Quiz Studio — Firebase v10+ Modular SDK 主程式 (健檢優化最新版 Part 1)
// ==========================================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getDatabase,
  ref,
  get,
  set,
  push,
  update,
  remove,
  onValue,
  off,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

// --------------------------------------------------------------------------
// 1. Firebase 初始化
// --------------------------------------------------------------------------
const firebaseConfig = {
  apiKey: "AIzaSyAKsMUVhPGaDw7TDMgOpLLcqtbB5ek4yQ8",
  authDomain: "bevis--online-test-platform.firebaseapp.com",
  databaseURL: "https://bevis--online-test-platform-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "bevis--online-test-platform",
  storageBucket: "bevis--online-test-platform.firebasestorage.app",
  messagingSenderId: "348503169771",
  appId: "1:348503169771:web:16ce728a032134b6683cae",
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);
const provider = new GoogleAuthProvider();

const TEACHER_DOMAIN = "@mail.sljh.ylc.edu.tw";

// --------------------------------------------------------------------------
// 2. 全域狀態
// --------------------------------------------------------------------------
const state = {
  user: null,
  role: null, // 'teacher' | 'student'
  profile: null,

  // 資料庫即時快取
  classes: {},
  students: {},
  exams: {},
  submissions: {},
  pendingGrades: {},

  // 介面暫存
  currentTakingExam: null, // { id, title, desc, isRetry, questions }
  editorQuestions: [],
  currentDetailSub: null,
  statsMode: "class",
  currentReviewExamId: null,
  activeListeners: [],
  knownPendingGradeIds: new Set(),
  initialGradeSyncDone: false,
};

// --------------------------------------------------------------------------
// 3. 工具函式
// --------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);

function showLoading(show, text = "正在準備學習空間...") {
  const el = $("loading-overlay");
  $("loading-text").textContent = text;
  el.classList.toggle("hidden", !show);
}

function showToast(message, type = "info") {
  const container = $("toast-container");
  const div = document.createElement("div");
  div.className = `toast toast-${type}`;
  div.textContent = message;
  container.appendChild(div);
  setTimeout(() => {
    div.style.opacity = "0";
    div.style.transition = "opacity 0.25s ease";
    setTimeout(() => div.remove(), 260);
  }, 3200);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function round1(num) {
  return Math.round((Number(num) || 0) * 10) / 10;
}

function formatDateTime(ts) {
  if (!ts) return "-";
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function openModal(id) {
  $(id)?.classList.remove("hidden");
}

function closeModal(id) {
  $(id)?.classList.add("hidden");
}

function showOnlyView(viewId) {
  document.querySelectorAll(".view-section").forEach((sec) => {
    sec.classList.add("hidden");
  });
  $(viewId)?.classList.remove("hidden");
}

function clearRealtimeListeners() {
  state.activeListeners.forEach(({ dbRef, cb }) => {
    off(dbRef, "value", cb);
  });
  state.activeListeners = [];
}

function bindListener(path, callback) {
  const dbRef = ref(db, path);
  const cb = (snap) => callback(snap.val() || {});
  onValue(dbRef, cb);
  state.activeListeners.push({ dbRef, cb });
}

function normalizeAnswer(str) {
  return String(str ?? "").trim().replace(/\s+/g, " ");
}

function isTeacherEmail(email) {
  return String(email ?? "").toLowerCase().endsWith(TEACHER_DOMAIN);
}

// --------------------------------------------------------------------------
// 4. 頁面初始化與事件綁定
// --------------------------------------------------------------------------
function bindGlobalEvents() {
  // Modal 關閉
  document.querySelectorAll("[data-close-modal]").forEach((el) => {
    el.addEventListener("click", () => closeModal(el.dataset.closeModal));
  });

  // Google 登入與登出
  $("btn-google-login").addEventListener("click", handleGoogleLogin);
  $("btn-logout").addEventListener("click", handleLogout);

  // 學生註冊
  $("form-student-register").addEventListener("submit", handleStudentRegister);
  $("btn-recheck-approval").addEventListener("click", () => routeAuthenticatedUser(state.user));
  $("btn-pending-edit").addEventListener("click", () => {
    $("stu-reg-email").value = state.user.email;
    $("stu-reg-name").value = state.profile?.name || "";
    $("stu-reg-class").value = state.profile?.className || "";
    $("stu-reg-seat").value = state.profile?.seatNumber || "";
    showOnlyView("view-student-register");
  });

  // 教師註冊
  $("form-teacher-register").addEventListener("submit", handleTeacherRegister);

  // 學生端分頁切換
  document.querySelectorAll("[data-stu-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-stu-tab]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const target = btn.dataset.stuTab;
      $("stu-tab-exams").classList.toggle("active", target === "exams");
      $("stu-tab-exams").classList.toggle("hidden", target !== "exams");
      $("stu-tab-history").classList.toggle("active", target === "history");
      $("stu-tab-history").classList.toggle("hidden", target !== "history");
    });
  });

  // 學生端作答與紀錄
  $("btn-exit-taking").addEventListener("click", () => {
    if (confirm("確定要離開作答嗎？尚未送出的答案將不會保留。")) {
      state.currentTakingExam = null;
      showOnlyView("view-student-dashboard");
    }
  });
  $("form-take-exam").addEventListener("submit", handleStudentSubmitExam);
  $("stu-history-check-all").addEventListener("change", (e) => {
    document.querySelectorAll(".stu-history-checkbox").forEach((cb) => {
      cb.checked = e.target.checked;
    });
    updateStudentHistoryToolbar();
  });
  $("btn-stu-view-detail").addEventListener("click", handleOpenSelectedDetail);
  $("btn-stu-wrong-retry").addEventListener("click", handleStartWrongRetry);
  $("btn-export-pdf").addEventListener("click", handleExportPdf);

  // 教師端分頁切換
  document.querySelectorAll("[data-tea-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-tea-tab]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const target = btn.dataset.teaTab;
      ["students", "stats", "exams", "grading"].forEach((t) => {
        $(`tea-tab-${t}`).classList.toggle("active", target === t);
        $(`tea-tab-${t}`).classList.toggle("hidden", target !== t);
      });
    });
  });

  // 教師頂部待批改鈴鐺
  $("teacher-live-badge").addEventListener("click", () => {
    const pendingList = getPendingGradesArray().filter((g) => g.status === "pending");
    if (pendingList.length > 0) {
      openLiveGradingModal(pendingList[0]);
    } else {
      showToast("目前沒有待批改的填充題。", "success");
    }
  });

  // 班級與學生維護
  $("form-add-class").addEventListener("submit", handleTeacherAddClass);
  $("filter-student-class").addEventListener("change", renderTeacherApprovedStudents);
  $("form-edit-student").addEventListener("submit", handleTeacherUpdateStudent);

  // 成績統計切換
  document.querySelectorAll("[data-stats-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-stats-mode]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.statsMode = btn.dataset.statsMode;
      $("stats-class-controls").classList.toggle("hidden", state.statsMode !== "class");
      $("stats-student-controls").classList.toggle("hidden", state.statsMode !== "student");
      renderTeacherStats();
    });
  });
  $("stats-select-class").addEventListener("change", renderTeacherStats);
  $("stats-select-student").addEventListener("change", renderTeacherStats);

  // 出題與考卷管理
  $("btn-download-excel-template").addEventListener("click", downloadExcelTemplate);
  $("btn-modal-download-template").addEventListener("click", downloadExcelTemplate);
  $("btn-open-exam-modal").addEventListener("click", () => openExamEditorModal(null));
  $("btn-add-mcq").addEventListener("click", () => addEditorQuestion("mcq"));
  $("btn-add-fill").addEventListener("click", () => addEditorQuestion("fill"));
  $("input-import-excel").addEventListener("change", handleImportExcel);
  $("form-exam-editor").addEventListener("submit", handleSaveExam);
  $("review-class-filter").addEventListener("change", renderExamReviewModal);
  $("btn-export-review-pdf").addEventListener("click", handleExportReviewPdf);

  // 批改清單篩選
  $("filter-grading-status").addEventListener("change", renderTeacherGradingList);
}

// --------------------------------------------------------------------------
// 5. 登入與自動分流
// --------------------------------------------------------------------------
async function handleGoogleLogin() {
  try {
    showLoading(true, "正在開啟 Google 登入視窗...");
    await signInWithPopup(auth, provider);
  } catch (err) {
    console.error(err);
    showToast(`登入失敗：${err.message}`, "error");
    showLoading(false);
  }
}

async function handleLogout() {
  clearRealtimeListeners();
  await signOut(auth);
  state.user = null;
  state.role = null;
  state.profile = null;
  state.initialGradeSyncDone = false;
  state.knownPendingGradeIds.clear();
  $("app-header").classList.add("hidden");
  showOnlyView("view-login");
  showToast("已安全登出。", "info");
}

function updateHeaderUI() {
  const user = state.user;
  if (!user) {
    $("app-header").classList.add("hidden");
    return;
  }
  $("app-header").classList.remove("hidden");
  $("user-display-email").textContent = user.email;
  $("user-display-name").textContent = state.profile?.name || user.displayName || "使用者";
  $("header-role-label").textContent = state.role === "teacher" ? "教師端後台" : "學生端學習空間";

  if (user.photoURL) {
    $("user-avatar").src = user.photoURL;
    $("user-avatar").classList.remove("hidden");
  } else {
    $("user-avatar").classList.add("hidden");
  }

  $("teacher-live-badge").classList.toggle("hidden", state.role !== "teacher");
}

async function loadClassDatalist() {
  try {
    const snap = await get(ref(db, "classes"));
    const classesObj = snap.val() || {};
    state.classes = classesObj;
    const datalist = $("existing-classes-datalist");
    datalist.innerHTML = Object.values(classesObj)
      .map((c) => `<option value="${escapeHtml(c.name)}"></option>`)
      .join("");
  } catch (e) {
    console.warn("讀取班級清單失敗", e);
  }
}

function watchStudentPendingApproval(uid) {
  bindListener(`students/${uid}`, (val) => {
    if (!val || Object.keys(val).length === 0) return;
    state.profile = val;
    updateHeaderUI();
    if (val.status === "approved") {
      clearRealtimeListeners();
      showToast("老師已核准你的帳號，歡迎進入！", "success");
      initStudentWorkspace();
    } else {
      renderPendingScreen(val);
    }
  });
}

async function routeAuthenticatedUser(user) {
  showLoading(true, "正在確認身分與權限...");
  clearRealtimeListeners();
  state.user = user;
  await loadClassDatalist();

  try {
    if (isTeacherEmail(user.email)) {
      state.role = "teacher";
      const snap = await get(ref(db, `teachers/${user.uid}`));
      if (!snap.exists()) {
        state.profile = null;
        updateHeaderUI();
        $("tea-reg-email").value = user.email;
        $("tea-reg-name").value = user.displayName || "";
        showOnlyView("view-teacher-register");
      } else {
        state.profile = snap.val();
        updateHeaderUI();
        initTeacherWorkspace();
      }
    } else {
      state.role = "student";
      const snap = await get(ref(db, `students/${user.uid}`));
      if (!snap.exists()) {
        state.profile = null;
        updateHeaderUI();
        $("stu-reg-email").value = user.email;
        $("stu-reg-name").value = user.displayName || "";
        showOnlyView("view-student-register");
      } else {
        state.profile = snap.val();
        updateHeaderUI();
        if (state.profile.status === "approved") {
          initStudentWorkspace();
        } else {
          renderPendingScreen(state.profile);
          showOnlyView("view-student-pending");
          watchStudentPendingApproval(user.uid);
        }
      }
    }
  } catch (err) {
    console.error(err);
    showToast(`讀取資料發生錯誤：${err.message}`, "error");
  } finally {
    showLoading(false);
  }
}

function renderPendingScreen(profile) {
  $("pending-name").textContent = profile.name || "-";
  $("pending-class").textContent = profile.className || "-";
  $("pending-seat").textContent = profile.seatNumber || "-";

  const badge = $("pending-badge");
  const desc = $("pending-status-desc");
  const editBtn = $("btn-pending-edit");

  if (profile.status === "rejected") {
    badge.className = "tag tag-danger";
    badge.textContent = "已退回";
    desc.textContent = "老師已退回這筆註冊申請，請檢查姓名、班級與座號是否正確後重新送出。";
    editBtn.classList.remove("hidden");
  } else {
    badge.className = "tag tag-warning";
    badge.textContent = "審核中";
    desc.textContent = "你的註冊申請已送出，請靜候任課老師在後台點擊「核准」。核准後系統會自動為你切換進入！";
    editBtn.classList.add("hidden");
  }
}

// --------------------------------------------------------------------------
// 6. 初次註冊邏輯
// --------------------------------------------------------------------------
async function handleStudentRegister(e) {
  e.preventDefault();
  const name = $("stu-reg-name").value.trim();
  const className = $("stu-reg-class").value.trim();
  const seatNumber = $("stu-reg-seat").value.trim();
  if (!name || !className || !seatNumber) return;

  showLoading(true, "正在送出註冊申請...");
  try {
    const profile = {
      uid: state.user.uid,
      email: state.user.email,
      name,
      className,
      seatNumber,
      status: "pending",
      createdAt: Date.now(),
    };
    await set(ref(db, `students/${state.user.uid}`), profile);
    state.profile = profile;
    updateHeaderUI();
    renderPendingScreen(profile);
    showOnlyView("view-student-pending");
    watchStudentPendingApproval(state.user.uid);
    showToast("註冊申請已送出，請等待老師核准！", "success");
  } catch (err) {
    showToast(`註冊失敗：${err.message}`, "error");
  } finally {
    showLoading(false);
  }
}

async function handleTeacherRegister(e) {
  e.preventDefault();
  const name = $("tea-reg-name").value.trim();
  const school = $("tea-reg-school").value.trim();
  const classesRaw = $("tea-reg-classes").value.trim();
  if (!name || !school || !classesRaw) return;

  const classNames = [
    ...new Set(
      classesRaw
        .split(/[,，、\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ];

  if (classNames.length === 0) {
    showToast("請至少輸入一個任教班級！", "warning");
    return;
  }

  showLoading(true, "正在建立教師檔案與班級清單...");
  try {
    const teacherProfile = {
      uid: state.user.uid,
      email: state.user.email,
      name,
      school,
      initialClasses: classNames,
      createdAt: Date.now(),
    };
    await set(ref(db, `teachers/${state.user.uid}`), teacherProfile);

    const updates = {};
    for (const cName of classNames) {
      const safeKey = encodeURIComponent(cName).replace(/\./g, "_");
      updates[`classes/${safeKey}`] = {
        id: safeKey,
        name: cName,
        createdAt: Date.now(),
        createdBy: state.user.uid,
      };
    }
    await update(ref(db), updates);

    state.profile = teacherProfile;
    updateHeaderUI();
    initTeacherWorkspace();
    showToast("教師註冊完成，已自動建立任教班級！", "success");
  } catch (err) {
    showToast(`建立失敗：${err.message}`, "error");
  } finally {
    showLoading(false);
  }
}

// --------------------------------------------------------------------------
// 7. 學生端主介面
// --------------------------------------------------------------------------
function initStudentWorkspace() {
  showOnlyView("view-student-dashboard");
  renderStudentProfileBanner();

  bindListener(`students/${state.user.uid}`, (val) => {
    if (!val || val.status !== "approved") {
      state.profile = val || state.profile;
      renderPendingScreen(state.profile);
      showOnlyView("view-student-pending");
      return;
    }
    state.profile = val;
    renderStudentProfileBanner();
    updateHeaderUI();
  });

  bindListener("exams", (val) => {
    state.exams = val;
    renderStudentOpenExams();
  });

  bindListener("submissions", (val) => {
    state.submissions = val;
    renderStudentProfileBanner();
    renderStudentOpenExams();
    renderStudentHistory();
  });
}

function getStudentSubmissions() {
  return Object.values(state.submissions)
    .filter((s) => s.studentUid === state.user.uid)
    .sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
}

function renderStudentProfileBanner() {
  const p = state.profile;
  if (!p) return;
  $("stu-profile-name").textContent = p.name;
  $("stu-profile-class").textContent = p.className;
  $("stu-profile-seat").textContent = p.seatNumber;
  $("stu-profile-email").textContent = p.email;

  const subs = getStudentSubmissions();
  $("stu-stat-count").textContent = subs.length;
  if (subs.length === 0) {
    $("stu-stat-avg").textContent = "0";
    $("stu-stat-high").textContent = "0";
  } else {
    const scores = subs.map((s) => Number(s.score) || 0);
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    $("stu-stat-avg").textContent = avg.toFixed(1);
    $("stu-stat-high").textContent = Math.max(...scores).toFixed(1).replace(/\.0$/, "");
  }
}

function renderStudentOpenExams() {
  const container = $("student-open-exams-list");
  const myClass = state.profile?.className;
  const mySubs = getStudentSubmissions();

  const openExams = Object.values(state.exams)
    .filter((ex) => {
      if (ex.status !== "open") return false;
      const targets = Array.isArray(ex.targetClasses) ? ex.targetClasses : Object.values(ex.targetClasses || {});
      return targets.includes(myClass);
    })
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  if (openExams.length === 0) {
    container.innerHTML = `<div class="content-card muted-text">目前沒有派發給「${escapeHtml(myClass)}」班且開放中的考試。</div>`;
    return;
  }

  container.innerHTML = openExams
    .map((ex) => {
      const qs = Array.isArray(ex.questions) ? ex.questions : Object.values(ex.questions || {});
      const totalPts = qs.reduce((sum, q) => sum + (Number(q.points) || 0), 0);
      const doneSub = mySubs.find((s) => s.examId === ex.id && !s.isRetry);

      return `
        <div class="exam-card">
          <div>
            <div class="exam-card-top">
              <h4>${escapeHtml(ex.title)}</h4>
              ${
                doneSub
                  ? `<span class="tag tag-info">已完成 (${doneSub.score}分)</span>`
                  : `<span class="tag tag-success">開放中</span>`
              }
            </div>
            <p class="muted-text">${escapeHtml(ex.description || "請點擊下方按鈕開始作答。")}</p>
            <div class="exam-meta-tags">
              <span class="tag tag-info">${qs.length} 題</span>
              <span class="tag tag-accent">總分 ${totalPts} 分</span>
            </div>
          </div>
          <div class="exam-card-actions">
            ${
              doneSub
                ? `<button class="btn btn-outline btn-block" onclick="window.__viewSubDetail('${doneSub.id}')">
                     <i class="fa-regular fa-file-lines"></i> 檢視作答詳情
                   </button>`
                : `<button class="btn btn-primary btn-block" onclick="window.__startExam('${ex.id}')">
                     <i class="fa-solid fa-pen"></i> 進入作答
                   </button>`
            }
          </div>
        </div>
      `;
    })
    .join("");
}

window.__startExam = (examId) => {
  const ex = state.exams[examId];
  if (!ex) return;
  const alreadyDone = getStudentSubmissions().find((s) => s.examId === examId && !s.isRetry);
  if (alreadyDone) {
    showToast("這份考卷你已完成作答，請至「歷次考試紀錄」查看詳情。", "warning");
    return;
  }
  const qs = Array.isArray(ex.questions) ? ex.questions : Object.values(ex.questions || {});
  startTakingExam({
    id: ex.id,
    title: ex.title,
    description: ex.description || "",
    isRetry: false,
    questions: qs,
  });
};

function startTakingExam(examObj) {
  state.currentTakingExam = examObj;
  $("taking-exam-type").textContent = examObj.isRetry ? "WRONG ANSWER RETRY" : "QUIZ IN PROGRESS";
  $("taking-exam-title").textContent = examObj.title;
  $("taking-exam-desc").textContent = examObj.description || "";
  $("taking-question-count").textContent = `${examObj.questions.length} 題`;
  const totalPts = examObj.questions.reduce((s, q) => s + (Number(q.points) || 0), 0);
  $("taking-total-points").textContent = `總分 ${totalPts} 分`;

  const container = $("taking-questions-container");
  container.innerHTML = examObj.questions
    .map((q, idx) => {
      const qTypeLabel = q.type === "mcq" ? "選擇題" : "填充題";
      if (q.type === "mcq") {
        const opts = q.options || { A: "", B: "", C: "", D: "" };
        return `
          <div class="question-card">
            <div class="question-head">
              <span class="tag tag-info">第 ${idx + 1} 題 · ${qTypeLabel}</span>
              <span class="muted-text">${q.points} 分</span>
            </div>
            <div class="question-prompt">${escapeHtml(q.prompt)}</div>
            <div class="mcq-options">
              ${["A", "B", "C", "D"]
                .filter((k) => opts[k] !== undefined && String(opts[k]).trim() !== "")
                .map(
                  (k) => `
                    <label class="mcq-option-label">
                      <input type="radio" name="q_${idx}" value="${k}" required />
                      <span><strong>${k}.</strong> ${escapeHtml(opts[k])}</span>
                    </label>
                  `
                )
                .join("")}
            </div>
          </div>
        `;
      } else {
        return `
          <div class="question-card">
            <div class="question-head">
              <span class="tag tag-accent">第 ${idx + 1} 題 · ${qTypeLabel}</span>
              <span class="muted-text">${q.points} 分</span>
            </div>
            <div class="question-prompt">${escapeHtml(q.prompt)}</div>
            <input type="text" name="q_${idx}" placeholder="請輸入英文答案..." autocomplete="off" />
          </div>
        `;
      }
    })
    .join("");

  showOnlyView("view-student-taking");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function handleStudentSubmitExam(e) {
  e.preventDefault();
  const exam = state.currentTakingExam;
  if (!exam) return;

  // 防重複送出
  if (!exam.isRetry) {
    const alreadyDone = getStudentSubmissions().find((s) => s.examId === exam.id && !s.isRetry);
    if (alreadyDone) {
      showToast("你已經提交過這份考卷，無法重複交卷。", "warning");
      state.currentTakingExam = null;
      showOnlyView("view-student-dashboard");
      return;
    }
  }

  showLoading(true, "正在批改與提交考卷...");
  try {
    const formData = new FormData(e.target);
    let score = 0;
    let totalPoints = 0;
    let pendingCount = 0;
    const answers = [];
    const newPendingEntries = [];

    const subRef = push(ref(db, "submissions"));
    const subId = subRef.key;

    exam.questions.forEach((q, idx) => {
      const pts = Number(q.points) || 0;
      totalPoints += pts;
      const studentAns = normalizeAnswer(formData.get(`q_${idx}`) || "");
      const correctAns = normalizeAnswer(q.answer);

      let earned = 0;
      let isCorrect = false;
      let reviewStatus = "graded";

      if (q.type === "mcq") {
        if (studentAns.toUpperCase() === correctAns.toUpperCase()) {
          earned = pts;
          isCorrect = true;
        }
      } else {
        if (studentAns === correctAns) {
          earned = pts;
          isCorrect = true;
        } else {
          reviewStatus = "pending";
          pendingCount++;
          newPendingEntries.push({
            submissionId: subId,
            examId: exam.id,
            examTitle: exam.title,
            studentUid: state.user.uid,
            studentName: state.profile.name,
            className: state.profile.className,
            seatNumber: state.profile.seatNumber,
            questionIndex: idx,
            prompt: q.prompt,
            correctAnswer: correctAns,
            studentAnswer: studentAns || "(未作答)",
            maxPoints: pts,
            awardedPoints: 0,
            status: "pending",
            createdAt: Date.now(),
          });
        }
      }

      score += earned;
      answers.push({
        type: q.type,
        prompt: q.prompt,
        options: q.options || null,
        correctAnswer: correctAns,
        studentAnswer: studentAns,
        points: pts,
        earnedPoints: earned,
        isCorrect,
        reviewStatus,
      });
    });

    const submissionData = {
      id: subId,
      examId: exam.id,
      examTitle: exam.title,
      isRetry: !!exam.isRetry,
      studentUid: state.user.uid,
      studentName: state.profile.name,
      className: state.profile.className,
      seatNumber: state.profile.seatNumber,
      score: round1(score),
      totalPoints,
      pendingCount,
      answers,
      submittedAt: Date.now(),
    };

    const updates = {};
    updates[`submissions/${subId}`] = submissionData;
    newPendingEntries.forEach((entry) => {
      const pgKey = push(ref(db, "pendingGrades")).key;
      updates[`pendingGrades/${pgKey}`] = { ...entry, id: pgKey };
    });

    await update(ref(db), updates);

    state.currentTakingExam = null;
    showOnlyView("view-student-dashboard");
    showToast(
      pendingCount > 0
        ? `交卷成功！目前得分 ${round1(score)}/${totalPoints}（有 ${pendingCount} 題填充題待老師覆核）`
        : `交卷成功！得分 ${round1(score)}/${totalPoints} 分`,
      "success"
    );
  } catch (err) {
    console.error(err);
    showToast(`交卷失敗：${err.message}`, "error");
  } finally {
    showLoading(false);
  }
}

function renderStudentHistory() {
  const tbody = $("student-history-tbody");
  const subs = getStudentSubmissions();
  $("stu-history-check-all").checked = false;

  if (subs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="muted-text" style="text-align:center;padding:24px;">目前尚無考試紀錄</td></tr>`;
    updateStudentHistoryToolbar();
    return;
  }

  tbody.innerHTML = subs
    .map((s) => {
      const statusBadge =
        (s.pendingCount || 0) > 0
          ? `<span class="tag tag-warning">待覆核 (${s.pendingCount})</span>`
          : `<span class="tag tag-success">已完成</span>`;
      const typeBadge = s.isRetry
        ? `<span class="tag tag-accent">錯題重測</span>`
        : `<span class="tag tag-info">隨堂考</span>`;

      return `
        <tr>
          <td><input type="checkbox" class="stu-history-checkbox" value="${s.id}" /></td>
          <td><strong>${escapeHtml(s.examTitle)}</strong></td>
          <td>${typeBadge}</td>
          <td>${formatDateTime(s.submittedAt)}</td>
          <td><strong>${Number(s.score).toFixed(1).replace(/\.0$/, "")}</strong> / ${s.totalPoints}</td>
          <td>${statusBadge}</td>
          <td>
            <button class="btn btn-outline btn-sm" onclick="window.__viewSubDetail('${s.id}')">
              詳情 / PDF
            </button>
          </td>
        </tr>
      `;
    })
    .join("");

  document.querySelectorAll(".stu-history-checkbox").forEach((cb) => {
    cb.addEventListener("change", updateStudentHistoryToolbar);
  });
  updateStudentHistoryToolbar();
}

function updateStudentHistoryToolbar() {
  const checked = [...document.querySelectorAll(".stu-history-checkbox:checked")].map((c) => c.value);
  $("btn-stu-view-detail").disabled = checked.length !== 1;
  $("btn-stu-wrong-retry").disabled = checked.length < 1;
}

function handleOpenSelectedDetail() {
  const checked = [...document.querySelectorAll(".stu-history-checkbox:checked")].map((c) => c.value);
  if (checked.length === 1) {
    window.__viewSubDetail(checked[0]);
  }
}

window.__viewSubDetail = (subId) => {
  const sub = state.submissions[subId];
  if (!sub) return;
  state.currentDetailSub = sub;

  const ansList = Array.isArray(sub.answers) ? sub.answers : Object.values(sub.answers || {});
  const area = $("pdf-export-area");

  area.innerHTML = `
    <div class="pdf-sheet-header">
      <h2 style="margin:0 0 6px;font-family:var(--font-serif);">${escapeHtml(sub.examTitle)}</h2>
      <p style="margin:0;color:#555;font-size:0.9rem;">
        班級：${escapeHtml(sub.className)} ｜ 座號：${escapeHtml(sub.seatNumber)} ｜ 姓名：${escapeHtml(sub.studentName)}
      </p>
      <p style="margin:4px 0 0;color:#3e6b5c;font-weight:700;">
        得分：${Number(sub.score).toFixed(1).replace(/\.0$/, "")} / ${sub.totalPoints} 分 ｜ 作答時間：${formatDateTime(sub.submittedAt)}
      </p>
    </div>
    ${ansList
      .map((a, idx) => {
        const badge = a.reviewStatus === "pending"
          ? `<span style="color:#b87b24;font-weight:600;">[待老師覆核]</span>`
          : a.isCorrect
            ? `<span style="color:#3c7a57;font-weight:600;">[答對 +${a.earnedPoints}]</span>`
            : `<span style="color:#b44c43;font-weight:600;">[錯誤 ${a.earnedPoints}/${a.points}]</span>`;
        return `
          <div class="pdf-item">
            <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
              <strong>第 ${idx + 1} 題（${a.type === "mcq" ? "選擇題" : "填充題"}）</strong>
              ${badge}
            </div>
            <div style="margin-bottom:6px;">${escapeHtml(a.prompt)}</div>
            <div style="font-size:0.9rem;">
              <span>你的答案：<strong>${escapeHtml(a.studentAnswer || "(未作答)")}</strong></span>
              <span style="margin-left:16px;color:#3e6b5c;">正確答案：<strong>${escapeHtml(a.correctAnswer)}</strong></span>
            </div>
          </div>
        `;
      })
      .join("")}
  `;

  openModal("modal-submission-detail");
};

function handleExportPdf() {
  const sub = state.currentDetailSub;
  if (!sub) return;
  const element = $("pdf-export-area");
  window.scrollTo(0, 0);
  const opt = {
    margin: 10,
    filename: `${sub.className}_${sub.seatNumber}_${sub.studentName}_${sub.examTitle}.pdf`,
    image: { type: "jpeg", quality: 0.98 },
    html2canvas: { scale: 2 },
    jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
  };
  showToast("正在產生 PDF 檔案...", "info");
  html2pdf().set(opt).from(element).save();
}

function handleStartWrongRetry() {
  const checkedIds = [...document.querySelectorAll(".stu-history-checkbox:checked")].map((c) => c.value);
  if (checkedIds.length === 0) return;

  const wrongQuestions = [];
  const seenPrompts = new Set();

  checkedIds.forEach((id) => {
    const sub = state.submissions[id];
    if (!sub) return;
    const ansList = Array.isArray(sub.answers) ? sub.answers : Object.values(sub.answers || {});
    ansList.forEach((a) => {
      if (!a.isCorrect && !seenPrompts.has(a.prompt)) {
        seenPrompts.add(a.prompt);
        wrongQuestions.push({
          type: a.type,
          prompt: a.prompt,
          options: a.options || null,
          answer: a.correctAnswer,
          points: a.points || 10,
        });
      }
    });
  });

  if (wrongQuestions.length === 0) {
    showToast("太棒了！你勾選的考試中沒有任何錯題。", "success");
    return;
  }

  startTakingExam({
    id: `retry_${Date.now()}`,
    title: `錯題重測卷（共 ${wrongQuestions.length} 題）`,
    description: `由你勾選的 ${checkedIds.length} 次考試自動彙整所有錯題。`,
    isRetry: true,
    questions: wrongQuestions,
  });
}
// --------------------------------------------------------------------------
// 8. 教師端主介面與即時監聽 (健檢優化最新版 Part 2)
// --------------------------------------------------------------------------
function initTeacherWorkspace() {
  showOnlyView("view-teacher-dashboard");
  $("tea-welcome-name").textContent = `${state.profile.name}，歡迎回來`;
  $("tea-welcome-school").textContent = state.profile.school;

  bindListener("classes", (val) => {
    state.classes = val;
    renderTeacherClasses();
    refreshClassSelectors();
    updateTeacherQuickStats();
  });

  bindListener("students", (val) => {
    state.students = val;
    renderTeacherPendingStudents();
    renderTeacherApprovedStudents();
    refreshStudentSelector();
    updateTeacherQuickStats();
  });

  bindListener("exams", (val) => {
    state.exams = val;
    renderTeacherExams();
    updateTeacherQuickStats();
  });

  bindListener("submissions", (val) => {
    state.submissions = val;
    renderTeacherStats();
  });

  bindListener("pendingGrades", (val) => {
    state.pendingGrades = val;
    const pendingItems = getPendingGradesArray().filter((g) => g.status === "pending");

    if (state.initialGradeSyncDone) {
      const brandNew = pendingItems.find((g) => !state.knownPendingGradeIds.has(g.id));
      if (brandNew) {
        showToast(`收到新填充題待批改：${brandNew.className} ${brandNew.studentName}`, "warning");
        openLiveGradingModal(brandNew);
      }
    }
    state.knownPendingGradeIds = new Set(pendingItems.map((g) => g.id));
    state.initialGradeSyncDone = true;

    renderTeacherGradingList();
    updateTeacherQuickStats();
  });
}

function getPendingGradesArray() {
  return Object.values(state.pendingGrades).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

function updateTeacherQuickStats() {
  const stuList = Object.values(state.students);
  const pendingStuCount = stuList.filter((s) => s.status === "pending").length;
  const classCount = Object.keys(state.classes).length;
  const examCount = Object.keys(state.exams).length;
  const pendingGradeCount = getPendingGradesArray().filter((g) => g.status === "pending").length;
  $("tea-stat-pending-stu").textContent = pendingStuCount;
  $("tea-stat-classes").textContent = classCount;
  $("tea-stat-exams").textContent = examCount;
  $("tea-stat-pending-grades").textContent = pendingGradeCount;
  $("live-pending-count").textContent = pendingGradeCount;
  const tabBadge = $("tab-grading-badge");
  tabBadge.textContent = pendingGradeCount;
  tabBadge.classList.toggle("hidden", pendingGradeCount === 0);
}

// ---------- 班級管理 ----------
function renderTeacherClasses() {
  const container = $("teacher-classes-list");
  const list = Object.values(state.classes).sort((a, b) => a.name.localeCompare(b.name));
  if (list.length === 0) {
    container.innerHTML = `<span class="muted-text">尚未建立任何班級。</span>`;
    return;
  }
  container.innerHTML = list
    .map(
      (c) => `
        <span class="class-chip">
          ${escapeHtml(c.name)}
          <button type="button" title="刪除班級" data-delete-class-id="${escapeHtml(c.id)}" data-delete-class-name="${escapeHtml(c.name)}">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </span>
      `
    )
    .join("");

  container.querySelectorAll("[data-delete-class-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      window.__deleteClass(btn.dataset.deleteClassId, btn.dataset.deleteClassName);
    });
  });
}

async function handleTeacherAddClass(e) {
  e.preventDefault();
  const name = $("input-new-class").value.trim();
  if (!name) return;
  const safeKey = encodeURIComponent(name).replace(/\./g, "_");
  try {
    await set(ref(db, `classes/${safeKey}`), {
      id: safeKey,
      name,
      createdAt: Date.now(),
      createdBy: state.user.uid,
    });
    $("input-new-class").value = "";
    showToast(`已新增班級「${name}」`, "success");
  } catch (err) {
    showToast(`新增失敗：${err.message}`, "error");
  }
}

window.__deleteClass = async (id, name) => {
  if (!confirm(`確定要刪除班級「${name}」嗎？（不影響既有學生與成績紀錄）`)) return;
  await remove(ref(db, `classes/${id}`));
  showToast(`已刪除班級「${name}」`, "info");
};

function refreshClassSelectors() {
  const list = Object.values(state.classes).sort((a, b) => a.name.localeCompare(b.name));
  const optsHtml = list.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join("");
  $("filter-student-class").innerHTML = `<option value="ALL">全部班級</option>${optsHtml}`;
  $("stats-select-class").innerHTML = `<option value="ALL">全部班級</option>${optsHtml}`;
  $("existing-classes-datalist").innerHTML = optsHtml;
}

function refreshStudentSelector() {
  const approved = Object.values(state.students)
    .filter((s) => s.status === "approved")
    .sort((a, b) => a.className.localeCompare(b.className) || Number(a.seatNumber) - Number(b.seatNumber));
  $("stats-select-student").innerHTML = approved
    .map((s) => `<option value="${s.uid}">${escapeHtml(s.className)} - ${escapeHtml(s.seatNumber)}號 ${escapeHtml(s.name)}</option>`)
    .join("");
}

// ---------- 帳號審核與學生維護 ----------
function renderTeacherPendingStudents() {
  const container = $("teacher-pending-students");
  const pending = Object.values(state.students).filter((s) => s.status === "pending");
  $("pending-stu-label").textContent = `${pending.length} 位待審核`;
  if (pending.length === 0) {
    container.innerHTML = `<div class="muted-text">目前沒有待審核的學生申請。</div>`;
    return;
  }
  container.innerHTML = pending
    .map(
      (s) => `
        <div class="pending-item">
          <div>
            <strong>${escapeHtml(s.name)}</strong>
            <span class="tag tag-info">${escapeHtml(s.className)} 班 ${escapeHtml(s.seatNumber)} 號</span>
            <div class="muted-text" style="font-size:0.8rem;">${escapeHtml(s.email)}</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-success btn-sm" onclick="window.__reviewStudent('${s.uid}', 'approved')">核准</button>
            <button class="btn btn-danger btn-sm" onclick="window.__reviewStudent('${s.uid}', 'rejected')">退回</button>
          </div>
        </div>
      `
    )
    .join("");
}

window.__reviewStudent = async (uid, status) => {
  try {
    await update(ref(db, `students/${uid}`), { status, reviewedAt: Date.now() });
    showToast(status === "approved" ? "已核准該學生帳號！" : "已退回該申請。", "success");
  } catch (err) {
    showToast(`操作失敗：${err.message}`, "error");
  }
};

function renderTeacherApprovedStudents() {
  const tbody = $("teacher-approved-students-tbody");
  const filterClass = $("filter-student-class").value;
  let list = Object.values(state.students).filter((s) => s.status === "approved");
  if (filterClass && filterClass !== "ALL") {
    list = list.filter((s) => s.className === filterClass);
  }
  list.sort((a, b) => a.className.localeCompare(b.className) || Number(a.seatNumber) - Number(b.seatNumber));
  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="muted-text" style="text-align:center;">尚無符合條件的學生資料</td></tr>`;
    return;
  }
  tbody.innerHTML = list
    .map(
      (s) => `
        <tr>
          <td>${escapeHtml(s.className)}</td>
          <td>${escapeHtml(s.seatNumber)}</td>
          <td><strong>${escapeHtml(s.name)}</strong></td>
          <td>${escapeHtml(s.email)}</td>
          <td>
            <button class="btn btn-outline btn-sm" onclick="window.__openEditStudent('${s.uid}')">
              <i class="fa-regular fa-pen-to-square"></i> 修改
            </button>
          </td>
        </tr>
      `
    )
    .join("");
}

window.__openEditStudent = (uid) => {
  const s = state.students[uid];
  if (!s) return;
  $("edit-stu-uid").value = uid;
  $("edit-stu-name").value = s.name;
  $("edit-stu-class").value = s.className;
  $("edit-stu-seat").value = s.seatNumber;
  openModal("modal-edit-student");
};

async function handleTeacherUpdateStudent(e) {
  e.preventDefault();
  const uid = $("edit-stu-uid").value;
  const name = $("edit-stu-name").value.trim();
  const className = $("edit-stu-class").value.trim();
  const seatNumber = $("edit-stu-seat").value.trim();
  try {
    await update(ref(db, `students/${uid}`), { name, className, seatNumber });
    closeModal("modal-edit-student");
    showToast("學生資料已更新！", "success");
  } catch (err) {
    showToast(`更新失敗：${err.message}`, "error");
  }
}

// ---------- 成績統計總覽 ----------
function renderTeacherStats() {
  const kpiArea = $("stats-summary-area");
  const thead = $("stats-table-head");
  const tbody = $("stats-table-body");
  const allSubs = Object.values(state.submissions);
  if (state.statsMode === "class") {
    const selectedClass = $("stats-select-class").value;
    const filtered = selectedClass && selectedClass !== "ALL"
      ? allSubs.filter((s) => s.className === selectedClass)
      : allSubs;
    const scores = filtered.map((s) => Number(s.score) || 0);
    const avg = scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : "0";
    const max = scores.length ? Math.max(...scores) : 0;
    kpiArea.innerHTML = `
      <div class="stat-pill"><span class="stat-label">作答總人次</span><span class="stat-value">${filtered.length}</span></div>
      <div class="stat-pill"><span class="stat-label">平均得分</span><span class="stat-value">${avg}</span></div>
      <div class="stat-pill"><span class="stat-label">最高得分</span><span class="stat-value">${max}</span></div>
    `;
    thead.innerHTML = `<tr><th>考卷名稱</th><th>作答人次</th><th>平均分</th><th>最高分</th><th>最低分</th></tr>`;
    const grouped = {};
    filtered.forEach((s) => {
      if (!grouped[s.examTitle]) grouped[s.examTitle] = [];
      grouped[s.examTitle].push(Number(s.score) || 0);
    });
    const rows = Object.entries(grouped);
    tbody.innerHTML = rows.length
      ? rows
          .map(([title, arr]) => {
            const a = (arr.reduce((x, y) => x + y, 0) / arr.length).toFixed(1);
            return `<tr><td><strong>${escapeHtml(title)}</strong></td><td>${arr.length}</td><td>${a}</td><td>${Math.max(...arr)}</td><td>${Math.min(...arr)}</td></tr>`;
          })
          .join("")
      : `<tr><td colspan="5" class="muted-text" style="text-align:center;">尚無作答紀錄</td></tr>`;
  } else {
    const stuUid = $("stats-select-student").value;
    const filtered = allSubs
      .filter((s) => s.studentUid === stuUid)
      .sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
    const scores = filtered.map((s) => Number(s.score) || 0);
    const avg = scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : "0";
    const max = scores.length ? Math.max(...scores) : 0;
    kpiArea.innerHTML = `
      <div class="stat-pill"><span class="stat-label">已完成測驗</span><span class="stat-value">${filtered.length}</span></div>
      <div class="stat-pill"><span class="stat-label">個人平均</span><span class="stat-value">${avg}</span></div>
      <div class="stat-pill"><span class="stat-label">個人最高</span><span class="stat-value">${max}</span></div>
    `;
    thead.innerHTML = `<tr><th>考卷名稱</th><th>類型</th><th>作答時間</th><th>得分 / 總分</th><th>操作</th></tr>`;
    tbody.innerHTML = filtered.length
      ? filtered
          .map(
            (s) => `
              <tr>
                <td><strong>${escapeHtml(s.examTitle)}</strong></td>
                <td>${s.isRetry ? "錯題重測" : "隨堂考"}</td>
                <td>${formatDateTime(s.submittedAt)}</td>
                <td><strong>${s.score}</strong> / ${s.totalPoints}</td>
                <td><button class="btn btn-outline btn-sm" onclick="window.__viewSubDetail('${s.id}')">檢視考卷</button></td>
              </tr>
            `
          )
          .join("")
      : `<tr><td colspan="5" class="muted-text" style="text-align:center;">該生尚無作答紀錄</td></tr>`;
  }
}

// ---------- 出題與考卷管理 ----------
function renderTeacherExams() {
  const container = $("teacher-exams-list");
  const list = Object.values(state.exams).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (list.length === 0) {
    container.innerHTML = `<div class="content-card muted-text">尚未建立任何考卷，請點擊右上角「建立新考卷」。</div>`;
    return;
  }
  container.innerHTML = list
    .map((ex) => {
      const qs = Array.isArray(ex.questions) ? ex.questions : Object.values(ex.questions || {});
      const targets = Array.isArray(ex.targetClasses) ? ex.targetClasses : Object.values(ex.targetClasses || {});
      const isOpen = ex.status === "open";
      return `
        <div class="exam-card">
          <div>
            <div class="exam-card-top">
              <h4>${escapeHtml(ex.title)}</h4>
              <span class="tag ${isOpen ? "tag-success" : "tag-warning"}">${isOpen ? "開放作答" : "已關閉"}</span>
            </div>
            <p class="muted-text">${escapeHtml(ex.description || "無說明")}</p>
            <div class="exam-meta-tags">
              <span class="tag tag-info">${qs.length} 題</span>
              <span class="tag tag-accent">班級：${escapeHtml(targets.join(", ") || "未指定")}</span>
            </div>
          </div>
          <div class="exam-card-actions">
            <button class="btn btn-sm ${isOpen ? "btn-warning" : "btn-success"}" onclick="window.__toggleExamStatus('${ex.id}', '${isOpen ? "closed" : "open"}')">
              ${isOpen ? "關閉考試" : "開放作答"}
            </button>
            <button class="btn btn-primary btn-sm" onclick="window.__openExamReview('${ex.id}')">
              <i class="fa-solid fa-magnifying-glass-chart"></i> 檢討模式
            </button>
            <button class="btn btn-outline btn-sm" onclick="window.__editExam('${ex.id}')">編輯</button>
            <button class="btn btn-danger btn-sm" onclick="window.__deleteExam('${ex.id}')">刪除</button>
          </div>
        </div>
      `;
    })
    .join("");
}

window.__toggleExamStatus = async (examId, newStatus) => {
  await update(ref(db, `exams/${examId}`), { status: newStatus });
  showToast(newStatus === "open" ? "已切換為「開放作答」" : "已切換為「關閉考試」", "success");
};

window.__editExam = (examId) => {
  openExamEditorModal(state.exams[examId]);
};

window.__deleteExam = async (examId) => {
  if (!confirm("確定要刪除這份考卷嗎？")) return;
  await remove(ref(db, `exams/${examId}`));
  showToast("已刪除考卷。", "info");
};

function openExamEditorModal(exam) {
  $("edit-exam-id").value = exam?.id || "";
  $("exam-editor-title").textContent = exam ? "編輯考卷" : "建立新考卷";
  $("exam-title").value = exam?.title || "";
  $("exam-desc").value = exam?.description || "";
  $("exam-status").value = exam?.status || "open";
  const selectedTargets = exam
    ? (Array.isArray(exam.targetClasses) ? exam.targetClasses : Object.values(exam.targetClasses || {}))
    : [];
  const classList = Object.values(state.classes).sort((a, b) => a.name.localeCompare(b.name));
  $("exam-target-classes-checkboxes").innerHTML = classList.length
    ? classList
        .map(
          (c) => `
            <label class="checkbox-pill">
              <input type="checkbox" class="exam-target-cb" value="${escapeHtml(c.name)}" ${selectedTargets.includes(c.name) ? "checked" : ""} />
              ${escapeHtml(c.name)}
            </label>
          `
        )
        .join("")
    : `<span class="muted-text">請先至「人員與班級管理」建立班級。</span>`;
  state.editorQuestions = exam
    ? JSON.parse(JSON.stringify(Array.isArray(exam.questions) ? exam.questions : Object.values(exam.questions || {})))
    : [];
  renderEditorQuestions();
  openModal("modal-exam-editor");
}

function addEditorQuestion(type) {
  state.editorQuestions.push({
    type,
    prompt: "",
    options: type === "mcq" ? { A: "", B: "", C: "", D: "" } : null,
    answer: type === "mcq" ? "A" : "",
    points: 10,
  });
  renderEditorQuestions();
}

function renderEditorQuestions() {
  const container = $("editor-questions-list");
  $("editor-question-count").textContent = state.editorQuestions.length;
  const totalPts = state.editorQuestions.reduce((s, q) => s + (Number(q.points) || 0), 0);
  $("editor-total-points").textContent = totalPts;
  if (state.editorQuestions.length === 0) {
    container.innerHTML = `<div class="muted-text">尚未加入任何題目，請點擊上方新增或上傳 Excel 批次匯入。</div>`;
    return;
  }
  container.innerHTML = state.editorQuestions
    .map(
      (q, idx) => `
        <div class="editor-q-card">
          <div class="editor-q-top">
            <span class="tag ${q.type === "mcq" ? "tag-info" : "tag-accent"}">第 ${idx + 1} 題 · ${q.type === "mcq" ? "選擇題" : "填充題"}</span>
            <div style="display:flex;align-items:center;gap:8px;">
              <label style="font-size:0.82rem;">配分</label>
              <input type="number" min="1" value="${q.points}" style="width:72px;" onchange="window.__updateEditorQ(${idx}, 'points', this.value)" />
              <button type="button" class="btn btn-danger btn-sm" onclick="window.__removeEditorQ(${idx})">移除</button>
            </div>
          </div>
          <input type="text" placeholder="請輸入題目敘述..." value="${escapeHtml(q.prompt)}" onchange="window.__updateEditorQ(${idx}, 'prompt', this.value)" />
          ${
            q.type === "mcq"
              ? `
                <div class="mcq-grid-2">
                  ${["A", "B", "C", "D"]
                    .map(
                      (k) => `<input type="text" placeholder="選項 ${k}" value="${escapeHtml(q.options?.[k] || "")}" onchange="window.__updateEditorOpt(${idx}, '${k}', this.value)" />`
                    )
                    .join("")}
                </div>
                <div style="margin-top:10px;display:flex;align-items:center;gap:8px;">
                  <label>正確答案：</label>
                  <select style="width:100px;" onchange="window.__updateEditorQ(${idx}, 'answer', this.value)">
                    ${["A", "B", "C", "D"].map((k) => `<option value="${k}" ${q.answer === k ? "selected" : ""}>${k}</option>`).join("")}
                  </select>
                </div>
              `
              : `
                <div style="margin-top:10px;">
                  <input type="text" placeholder="請輸入標準答案（英文拼字）" value="${escapeHtml(q.answer)}" onchange="window.__updateEditorQ(${idx}, 'answer', this.value)" />
                </div>
              `
          }
        </div>
      `
    )
    .join("");
}

window.__updateEditorQ = (idx, field, val) => {
  state.editorQuestions[idx][field] = field === "points" ? Number(val) || 0 : val;
  if (field === "points") {
    const totalPts = state.editorQuestions.reduce((s, q) => s + (Number(q.points) || 0), 0);
    $("editor-total-points").textContent = totalPts;
  }
};
window.__updateEditorOpt = (idx, key, val) => {
  if (!state.editorQuestions[idx].options) state.editorQuestions[idx].options = {};
  state.editorQuestions[idx].options[key] = val;
};
window.__removeEditorQ = (idx) => {
  state.editorQuestions.splice(idx, 1);
  renderEditorQuestions();
};

async function handleSaveExam(e) {
  e.preventDefault();
  const id = $("edit-exam-id").value || push(ref(db, "exams")).key;
  const title = $("exam-title").value.trim();
  const description = $("exam-desc").value.trim();
  const status = $("exam-status").value;
  const targetClasses = [...document.querySelectorAll(".exam-target-cb:checked")].map((cb) => cb.value);
  if (state.editorQuestions.length === 0) {
    showToast("請至少新增一題題目！", "warning");
    return;
  }
  showLoading(true, "正在儲存考卷...");
  try {
    await set(ref(db, `exams/${id}`), {
      id,
      title,
      description,
      status,
      targetClasses,
      questions: state.editorQuestions,
      createdAt: state.exams[id]?.createdAt || Date.now(),
      updatedAt: Date.now(),
      createdBy: state.user.uid,
    });
    closeModal("modal-exam-editor");
    showToast("考卷已儲存！", "success");
  } catch (err) {
    showToast(`儲存失敗：${err.message}`, "error");
  } finally {
    showLoading(false);
  }
}

// ---------- 教師端檢討模式 ----------
window.__openExamReview = (examId) => {
  const exam = state.exams[examId];
  if (!exam) return;
  state.currentReviewExamId = examId;
  const classFilter = $("review-class-filter");
  const targets = Array.isArray(exam.targetClasses)
    ? exam.targetClasses
    : Object.values(exam.targetClasses || {});
  const classOptions = [...new Set([...targets, ...Object.values(state.classes).map((c) => c.name)])];
  classFilter.innerHTML =
    `<option value="ALL">全部班級</option>` +
    classOptions.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
  classFilter.value = "ALL";
  renderExamReviewModal();
  openModal("modal-exam-review");
};

function renderExamReviewModal() {
  const exam = state.exams[state.currentReviewExamId];
  const area = $("review-pdf-area");
  if (!exam || !area) return;
  const selectedClass = $("review-class-filter").value;
  const questions = Array.isArray(exam.questions)
    ? exam.questions
    : Object.values(exam.questions || {});
  const totalPoints = questions.reduce((s, q) => s + (Number(q.points) || 0), 0);
  const subs = Object.values(state.submissions).filter((s) => {
    if (s.examId !== exam.id || s.isRetry) return false;
    if (selectedClass && selectedClass !== "ALL" && s.className !== selectedClass) return false;
    return true;
  });
  const subCount = subs.length;
  const scores = subs.map((s) => Number(s.score) || 0);
  const avgScore = subCount ? (scores.reduce((a, b) => a + b, 0) / subCount).toFixed(1) : "0";
  const maxScore = subCount ? Math.max(...scores) : 0;
  const minScore = subCount ? Math.min(...scores) : 0;
  $("review-modal-title").textContent = `檢討模式 · ${exam.title}`;
  const questionsHtml = questions
    .map((q, qIdx) => {
      let answeredCount = 0;
      let correctCount = 0;
      let pendingReviewCount = 0;
      const optionCounts = { A: 0, B: 0, C: 0, D: 0 };
      const fillCounts = new Map();
      subs.forEach((sub) => {
        const ansList = Array.isArray(sub.answers)
          ? sub.answers
          : Object.values(sub.answers || {});
        const a = ansList[qIdx];
        if (!a) return;
        answeredCount++;
        if (a.reviewStatus === "pending") pendingReviewCount++;
        if (a.isCorrect) correctCount++;
        if (q.type === "mcq") {
          const picked = String(a.studentAnswer || "").trim().toUpperCase();
          if (picked in optionCounts) optionCounts[picked]++;
        } else {
          const text = String(a.studentAnswer || "(未作答)").trim() || "(未作答)";
          fillCounts.set(text, (fillCounts.get(text) || 0) + 1);
        }
      });
      const correctRate = answeredCount
        ? Math.round((correctCount / answeredCount) * 100)
        : 0;
      let breakdownHtml = "";
      if (q.type === "mcq") {
        const opts = q.options || {};
        const correctKey = String(q.answer || "").trim().toUpperCase();
        breakdownHtml = ["A", "B", "C", "D"]
          .filter((k) => opts[k] !== undefined && String(opts[k]).trim() !== "")
          .map((k) => {
            const count = optionCounts[k] || 0;
            const pct = answeredCount ? Math.round((count / answeredCount) * 100) : 0;
            const isCorrect = k === correctKey;
            return `
              <div class="review-option-row">
                <div class="review-option-meta ${isCorrect ? "is-correct" : ""}">
                  <span>
                    <strong>${k}.</strong> ${escapeHtml(opts[k])}
                    ${isCorrect ? " ✓ 正解" : ""}
                  </span>
                  <span>${count} 人（${pct}%）</span>
                </div>
                <div class="review-bar-track">
                  <div class="review-bar-fill ${isCorrect ? "is-correct" : ""}" style="width:${pct}%"></div>
                </div>
              </div>
            `;
          })
          .join("");
      } else {
        const sortedFill = [...fillCounts.entries()].sort((a, b) => b[1] - a[1]);
        const correctNorm = normalizeAnswer(q.answer).toLowerCase();
        breakdownHtml = `
          <div style="font-size:0.9rem;color:#3e6b5c;font-weight:700;">
            標準答案：${escapeHtml(q.answer)}
            ${pendingReviewCount > 0 ? `<span style="color:#b87b24;margin-left:10px;">（尚有 ${pendingReviewCount} 份待覆核）</span>` : ""}
          </div>
          <div class="review-fill-chips">
            ${
              sortedFill.length
                ? sortedFill
                    .map(([text, cnt]) => {
                      const pct = answeredCount ? Math.round((cnt / answeredCount) * 100) : 0;
                      const matchAns = normalizeAnswer(text).toLowerCase() === correctNorm;
                      return `<span class="review-fill-chip ${matchAns ? "is-correct" : ""}">${escapeHtml(text)} · ${cnt} 人 (${pct}%)</span>`;
                    })
                    .join("")
                : `<span class="muted-text">尚無作答資料</span>`
            }
          </div>
        `;
      }
      return `
        <div class="review-q-card">
          <div class="review-q-head">
            <div>
              <span class="tag ${q.type === "mcq" ? "tag-info" : "tag-accent"}">
                第 ${qIdx + 1} 題 · ${q.type === "mcq" ? "選擇題" : "填充題"}
              </span>
              <span class="muted-text" style="margin-left:6px;">${q.points} 分</span>
            </div>
            <span class="review-rate-pill">答對率 ${correctRate}%（${correctCount}/${answeredCount}）</span>
          </div>
          <div class="question-prompt" style="margin-bottom:10px;">${escapeHtml(q.prompt)}</div>
          ${breakdownHtml}
        </div>
      `;
    })
    .join("");
  area.innerHTML = `
    <div class="pdf-sheet-header">
      <h2 style="margin:0 0 6px;font-family:var(--font-serif);">${escapeHtml(exam.title)} — 課堂檢討卷</h2>
      <p style="margin:0;color:#555;font-size:0.9rem;">
        篩選範圍：${selectedClass === "ALL" ? "全部班級" : `${escapeHtml(selectedClass)} 班`} ｜
        題數：${questions.length} 題 ｜ 滿分：${totalPoints} 分
      </p>
    </div>
    <div class="review-summary-grid">
      <div class="review-kpi"><span>作答人數</span><strong>${subCount}</strong></div>
      <div class="review-kpi"><span>平均得分</span><strong>${avgScore}</strong></div>
      <div class="review-kpi"><span>最高得分</span><strong>${maxScore}</strong></div>
      <div class="review-kpi"><span>最低得分</span><strong>${minScore}</strong></div>
    </div>
    ${questionsHtml || `<p class="muted-text">此考卷尚無題目。</p>`}
  `;
}

function handleExportReviewPdf() {
  const exam = state.exams[state.currentReviewExamId];
  const element = $("review-pdf-area");
  if (!exam || !element) return;
  window.scrollTo(0, 0);
  const cls = $("review-class-filter").value;
  const opt = {
    margin: 10,
    filename: `${exam.title}_檢討卷_${cls}.pdf`,
    image: { type: "jpeg", quality: 0.98 },
    html2canvas: { scale: 2 },
    jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
  };
  showToast("正在產生檢討卷 PDF...", "info");
  html2pdf().set(opt).from(element).save();
}

// ---------- Excel 範本下載與批次匯入 ----------
function downloadExcelTemplate() {
  const sampleRows = [
    {
      題型: "mcq",
      題目: "She _____ to school by bus every morning.",
      選項A: "go",
      選項B: "goes",
      選項C: "going",
      選項D: "went",
      答案: "B",
      配分: 10,
    },
    {
      題型: "fill",
      題目: "Please open your _____ (書本) to page 10.",
      選項A: "",
      選項B: "",
      選項C: "",
      選項D: "",
      答案: "book",
      配分: 10,
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sampleRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "題庫範本");
  XLSX.writeFile(wb, "英語隨堂考題庫範本.xlsx");
  showToast("已下載 Excel 範本檔案！", "success");
}

function handleImportExcel(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (evt) => {
    try {
      const data = new Uint8Array(evt.target.result);
      const wb = XLSX.read(data, { type: "array" });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(sheet);
      let importedCount = 0;
      rows.forEach((row) => {
        const prompt = String(row["題目"] || "").trim();
        if (!prompt) return;
        const typeRaw = String(row["題型"] || "mcq").trim().toLowerCase();
        const type = typeRaw === "fill" || typeRaw.includes("填") ? "fill" : "mcq";
        const answer = String(row["答案"] || "").trim();
        const points = Number(row["配分"]) || 10;
        state.editorQuestions.push({
          type,
          prompt,
          options:
            type === "mcq"
              ? {
                  A: String(row["選項A"] ?? "").trim(),
                  B: String(row["選項B"] ?? "").trim(),
                  C: String(row["選項C"] ?? "").trim(),
                  D: String(row["選項D"] ?? "").trim(),
                }
              : null,
          answer,
          points,
        });
        importedCount++;
      });
      renderEditorQuestions();
      showToast(`成功從 Excel 匯入 ${importedCount} 題！`, "success");
    } catch (err) {
      showToast(`Excel 解析失敗：${err.message}`, "error");
    } finally {
      e.target.value = "";
    }
  };
  reader.readAsArrayBuffer(file);
}

// ---------- 填充題即時彈出與事後批改 ----------
function openLiveGradingModal(item) {
  const halfPts = round1(item.maxPoints / 2);
  $("live-grading-body").innerHTML = `
    <p>
      <strong>${escapeHtml(item.className)} 班 ${escapeHtml(item.seatNumber)} 號 ${escapeHtml(item.studentName)}</strong>
      剛提交「<strong>${escapeHtml(item.examTitle)}</strong>」
    </p>
    <p class="question-prompt">${escapeHtml(item.prompt)}</p>
    <div class="grading-answer-compare">
      <div><span class="muted-text">系統正解</span><br /><strong>${escapeHtml(item.correctAnswer)}</strong></div>
      <div><span class="muted-text">學生作答</span><br /><strong style="color:var(--accent-secondary);">${escapeHtml(item.studentAnswer)}</strong></div>
      <div><span class="muted-text">滿分</span><br /><strong>${item.maxPoints} 分</strong></div>
    </div>
    <div class="grading-actions">
      <button class="btn btn-success btn-sm" onclick="window.__resolveGrade('${item.id}', ${item.maxPoints}, true)">給滿分 (${item.maxPoints})</button>
      <button class="btn btn-warning btn-sm" onclick="window.__resolveGrade('${item.id}', ${halfPts}, false)">給一半分 (${halfPts})</button>
      <button class="btn btn-danger btn-sm" onclick="window.__resolveGrade('${item.id}', 0, false)">維持錯誤 (0)</button>
    </div>
  `;
  openModal("modal-live-grading");
}

function renderTeacherGradingList() {
  const container = $("teacher-grading-list");
  const filter = $("filter-grading-status").value;
  let items = getPendingGradesArray();
  if (filter === "pending") {
    items = items.filter((g) => g.status === "pending");
  }
  if (items.length === 0) {
    container.innerHTML = `<div class="content-card muted-text">目前沒有符合條件的填充題批改紀錄。</div>`;
    return;
  }
  container.innerHTML = items
    .map((item) => {
      const halfPts = round1(item.maxPoints / 2);
      return `
        <div class="grading-card ${item.status === "resolved" ? "resolved" : ""}">
          <div class="card-head-inline">
            <div>
              <strong>${escapeHtml(item.className)} 班 ${escapeHtml(item.seatNumber)} 號 ${escapeHtml(item.studentName)}</strong>
              <span class="muted-text">· ${escapeHtml(item.examTitle)}</span>
            </div>
            <span class="tag ${item.status === "resolved" ? "tag-success" : "tag-warning"}">
              ${item.status === "resolved" ? `已覆核（${item.awardedPoints} 分）` : "待批改"}
            </span>
          </div>
          <div style="margin-top:6px;">${escapeHtml(item.prompt)}</div>
          <div class="grading-answer-compare">
            <div><span class="muted-text">標準答案</span><br /><strong>${escapeHtml(item.correctAnswer)}</strong></div>
            <div><span class="muted-text">學生作答</span><br /><strong>${escapeHtml(item.studentAnswer)}</strong></div>
            <div><span class="muted-text">配分</span><br /><strong>${item.maxPoints} 分</strong></div>
          </div>
          <div class="grading-actions">
            <button class="btn btn-success btn-sm" onclick="window.__resolveGrade('${item.id}', ${item.maxPoints}, true)">給滿分 (${item.maxPoints})</button>
            <button class="btn btn-warning btn-sm" onclick="window.__resolveGrade('${item.id}', ${halfPts}, false)">部分給分 (${halfPts})</button>
            <button class="btn btn-danger btn-sm" onclick="window.__resolveGrade('${item.id}', 0, false)">維持錯誤 (0)</button>
          </div>
        </div>
      `;
    })
    .join("");
}

window.__resolveGrade = async (pgId, awardedPoints, isCorrect) => {
  const item = state.pendingGrades[pgId];
  if (!item) return;
  try {
    const subRef = ref(db, `submissions/${item.submissionId}`);
    const subSnap = await get(subRef);
    if (subSnap.exists()) {
      const sub = subSnap.val();
      const answers = Array.isArray(sub.answers) ? sub.answers : Object.values(sub.answers || {});
      if (answers[item.questionIndex]) {
        answers[item.questionIndex].earnedPoints = Number(awardedPoints);
        answers[item.questionIndex].isCorrect = !!isCorrect;
        answers[item.questionIndex].reviewStatus = "graded";
      }
      const newScore = round1(answers.reduce((sum, a) => sum + (Number(a.earnedPoints) || 0), 0));
      const newPendingCount = answers.filter((a) => a.reviewStatus === "pending").length;
      await update(subRef, {
        answers,
        score: newScore,
        pendingCount: newPendingCount,
      });
    }
    await update(ref(db, `pendingGrades/${pgId}`), {
      status: "resolved",
      awardedPoints: Number(awardedPoints),
      resolvedAt: Date.now(),
    });
    closeModal("modal-live-grading");
    showToast(`覆核完成，已給予 ${awardedPoints} 分並同步更新學生成績！`, "success");
  } catch (err) {
    showToast(`批改失敗：${err.message}`, "error");
  }
};

// --------------------------------------------------------------------------
// 9. 啟動應用程式
// --------------------------------------------------------------------------
bindGlobalEvents();
onAuthStateChanged(auth, (user) => {
  if (user) {
    routeAuthenticatedUser(user);
  } else {
    state.user = null;
    state.role = null;
    state.profile = null;
    $("app-header").classList.add("hidden");
    showOnlyView("view-login");
    showLoading(false);
  }
});
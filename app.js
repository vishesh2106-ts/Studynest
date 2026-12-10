import { getFirebase } from "./firebase-client.js";
import { AmbientAudio } from "./audio.js";
import { rtcIceServers } from "./firebase-config.js";

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = "studynest.state.v1";
const TRACKER_LEASE_KEY = "studynest.tracker.lease.v1";
const TRACKER_TAB_ID = (globalThis.crypto?.randomUUID?.() || `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`);
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };
const escapeHTML = (value) => String(value).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const uidLocal = () => `local-${Math.random().toString(36).slice(2, 10)}`;

let fb = null;
let authUser = null;
let roomId = null;
let roomInviteUrl = "";
let roomUnsubs = [];
let roomPresenceRef = null;
let partnerUid = null;
let partnerInfo = null;
let partnerCameraHidden = false;
let currentTaskTab = "personal";
let isRegisterMode = false;
let youtubePlayer = null;
let youtubeApiPromise = null;
let playerReady = false;
let currentVideo = null;
let pendingStartAt = 0;
let queue = [];
let tracker = { active: false, source: "", startedAt: 0, accumulated: 0, total: 0, day: todayKey(), manualOverride: false };
let trackerTick = null;
let pomodoro = { focus: 25, rest: 5, mode: "focus", remaining: 25 * 60, endAt: 0, running: false };
let pomodoroTick = null;
let localStream = null;
let peerConnection = null;
let rtcUnsubs = [];
let rtcSessionId = null;
let localTypingTimer = null;
let localState = loadLocalState();

function loadLocalState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    return {
      displayName: raw.displayName || "Study partner",
      personalTasks: Array.isArray(raw.personalTasks) ? raw.personalTasks : [],
      queue: Array.isArray(raw.queue) ? raw.queue : [],
      meetLinks: Array.isArray(raw.meetLinks) ? raw.meetLinks : [],
      theme: raw.theme || "black",
      lastVideo: raw.lastVideo || null,
      dailyStudy: raw.dailyStudy || { date: todayKey(), seconds: 0 }
    };
  } catch {
    return { displayName: "Study partner", personalTasks: [], queue: [], meetLinks: [], theme: "black", dailyStudy: { date: todayKey(), seconds: 0 } };
  }
}
function saveLocalState() { localStorage.setItem(STORAGE_KEY, JSON.stringify(localState)); }
function displayName() { return authUser?.displayName || authUser?.email?.split("@")[0] || localState.displayName || "Study partner"; }
function toast(message) {
  const item = document.createElement("div"); item.className = "toast"; item.textContent = message;
  $("toastStack").append(item); setTimeout(() => item.remove(), 3200);
}
function notifyPopup({ title, message, actions = [] }) {
  const card = document.createElement("div"); card.className = "notification-card";
  const heading = document.createElement("strong"); heading.textContent = title;
  const body = document.createElement("p"); body.textContent = message;
  const actionRow = document.createElement("div"); actionRow.className = "notification-actions";
  card.append(heading, body);
  for (const action of actions) {
    const button = document.createElement("button"); button.textContent = action.label;
    if (action.primary) button.classList.add("accept");
    button.addEventListener("click", async () => { await action.run?.(); card.remove(); });
    actionRow.append(button);
  }
  card.append(actionRow); $("notificationStack").prepend(card);
  if (!actions.length) setTimeout(() => card.remove(), 6000);
  if (document.hidden && "Notification" in window && Notification.permission === "granted") {
    try { new Notification(title, { body: message, icon: "assets/icon.svg" }); } catch {}
  }
}
function refreshIcons() { window.lucide?.createIcons?.({ attrs: { "stroke-width": 1.8 } }); }
function showModal(title, bodyHTML, eyebrow = "STUDYNEST") {
  $("modalTitle").textContent = title; $("modalEyebrow").textContent = eyebrow; $("modalBody").innerHTML = bodyHTML; $("modalBackdrop").hidden = false; refreshIcons();
}
function closeModal() { $("modalBackdrop").hidden = true; }
function safeMeetUrl(raw) {
  try { const u = new URL(raw); return u.protocol === "https:" && (u.hostname === "meet.google.com" || u.hostname.endsWith(".meet.google.com")) ? u.href : null; } catch { return null; }
}

// Firebase setup is optional for local study tools. Shared features require a Firebase project.
async function initialiseFirebase() {
  try {
    fb = await getFirebase();
    if (!fb) {
      $("connectionLabel").textContent = "Local study space";
      $("connectionDot").classList.remove("online");
      return;
    }
    const { onAuthStateChanged } = fb.authSdk;
    onAuthStateChanged(fb.auth, async (user) => {
      authUser = user;
      if (user) {
        const profileRef = fb.dbSdk.ref(fb.db, `users/${user.uid}/profile`);
        const profileSnap = await fb.dbSdk.get(profileRef).catch(() => null);
        if (!user.displayName && profileSnap?.exists() && profileSnap.val()?.displayName) {
          // Keep a stable display name from the profile when the provider has none.
          authUser = { ...user, displayName: profileSnap.val().displayName };
        }
        if (!profileSnap?.exists()) {
          await fb.dbSdk.set(profileRef, { displayName: displayName(), updatedAt: fb.dbSdk.serverTimestamp() }).catch(() => {});
        }
        $("connectionLabel").textContent = "Connected account";
        $("connectionDot").classList.add("online");
        toast(`Signed in as ${displayName()}`);
        const inviteId = new URLSearchParams(location.search).get("room");
        const savedRoom = localStorage.getItem("studynest.room");
        if (inviteId && !roomId) await joinRoom(inviteId, true);
        else if (savedRoom && !roomId) await restoreRoom(savedRoom);
      } else {
        authUser = null;
        $("connectionLabel").textContent = "Local study space";
        $("connectionDot").classList.remove("online");
        const inviteId = new URLSearchParams(location.search).get("room");
        if (inviteId) setTimeout(() => { if (!authUser && $("modalBackdrop").hidden) { isRegisterMode = false; showAuthModal(); } }, 500);
      }
      updateAccountAvatar();
    });
  } catch (error) {
    console.error(error);
    $("connectionLabel").textContent = "Local study space";
    toast("Firebase could not connect. Local study tools are still available.");
  }
}

function updateAccountAvatar() {
  const name = displayName();
  $("avatarInitial").textContent = (name[0] || "S").toUpperCase();
}

function openAccountModal() {
  if (fb && authUser) {
    showModal("Your StudyNest account", `
      <p class="modal-copy">Signed in as <b>${escapeHTML(displayName())}</b><br>${escapeHTML(authUser.email || "")}</p>
      <div class="auth-form"><button class="outline-button" id="enableBrowserNotifications">Enable browser notifications</button><button class="primary-button" id="signOutButton">Sign out</button></div>
      <p class="modal-note">Browser notifications can appear while this tab is in the background. Push delivery after the browser is fully closed needs additional Firebase Cloud Messaging setup.</p>
    `);
    $("enableBrowserNotifications").addEventListener("click", async () => {
      if (!("Notification" in window)) return toast("This browser does not support browser notifications.");
      const permission = await Notification.requestPermission();
      toast(permission === "granted" ? "Browser notifications enabled." : "Notification permission was not granted.");
    });
    $("signOutButton").addEventListener("click", async () => { await leaveRoom().catch(()=>{}); await fb.authSdk.signOut(fb.auth); closeModal(); toast("Signed out."); });
    return;
  }
  if (!fb) {
    showModal("Your StudyNest account", `
      <p class="modal-copy">Your personal study tools work in local mode. To sync chat, shared tasks, room presence and Meet invitations between two devices, connect a Firebase project first.</p>
      <form class="auth-form" id="localNameForm"><label class="muted-copy">Your display name</label><input id="localDisplayName" maxlength="32" value="${escapeHTML(localState.displayName)}" required><button class="primary-button" type="submit">Save name</button></form>
      <p class="modal-note">See <b>FIREBASE_SETUP.md</b> in the project ZIP for the one-time setup steps. No Supabase is used.</p>
    `);
    $("localNameForm").addEventListener("submit", (e) => { e.preventDefault(); localState.displayName = $("localDisplayName").value.trim() || "Study partner"; saveLocalState(); updateAccountAvatar(); closeModal(); toast("Display name saved"); });
    return;
  }
  showAuthModal();
}
function showAuthModal() {
  const title = isRegisterMode ? "Create your account" : "Sign in to StudyNest";
  showModal(title, `
    <p class="modal-copy">Sign in to create a private two-person room and sync your shared study space.</p>
    <form class="auth-form" id="authForm">
      ${isRegisterMode ? '<input id="authName" placeholder="Display name" maxlength="32" required>' : ''}
      <input id="authEmail" type="email" placeholder="Email address" autocomplete="email" required>
      <input id="authPassword" type="password" placeholder="Password (at least 6 characters)" autocomplete="${isRegisterMode ? "new-password" : "current-password"}" minlength="6" required>
      <button class="primary-button" type="submit">${isRegisterMode ? "Create account" : "Sign in"}</button>
    </form>
    <button class="modal-link" id="authModeToggle">${isRegisterMode ? "Already have an account? Sign in" : "New here? Create an account"}</button>
    <p class="modal-note">You can continue using the personal study tools without signing in. Shared rooms require an account.</p>
  `);
  $("authForm").addEventListener("submit", handleAuthSubmit);
  $("authModeToggle").addEventListener("click", () => { isRegisterMode = !isRegisterMode; showAuthModal(); });
}
async function handleAuthSubmit(event) {
  event.preventDefault();
  const button = event.submitter; button.disabled = true;
  try {
    const email = $("authEmail").value.trim(); const password = $("authPassword").value;
    if (isRegisterMode) {
      const name = $("authName").value.trim() || "Study partner";
      const credential = await fb.authSdk.createUserWithEmailAndPassword(fb.auth, email, password);
      await fb.authSdk.updateProfile(credential.user, { displayName: name });
      await fb.dbSdk.set(fb.dbSdk.ref(fb.db, `users/${credential.user.uid}/profile`), { displayName: name, createdAt: fb.dbSdk.serverTimestamp() });
    } else {
      await fb.authSdk.signInWithEmailAndPassword(fb.auth, email, password);
    }
    closeModal();
  } catch (error) {
    toast(error.message || "Could not sign in.");
    button.disabled = false;
  }
}

// Personal and shared tasks.
function renderTasks() {
  const list = $("taskList"); list.replaceChildren();
  const isShared = currentTaskTab === "shared";
  const tasks = isShared ? (window.sharedTasks || []) : localState.personalTasks;
  if (isShared && !roomId) {
    const empty = document.createElement("div"); empty.className = "empty-state"; empty.textContent = "Join a study room to share tasks."; list.append(empty); return;
  }
  if (!tasks.length) {
    const empty = document.createElement("div"); empty.className = "empty-state"; empty.textContent = isShared ? "No shared tasks yet." : "Nothing here yet. Add your first task."; list.append(empty); return;
  }
  tasks.slice().sort((a,b) => Number(a.done)-Number(b.done) || ({high:0,medium:1,low:2}[a.priority] ?? 1)-({high:0,medium:1,low:2}[b.priority] ?? 1)).forEach((task) => {
    const row = document.createElement("div"); row.className = `task-item ${task.done ? "done" : ""}`;
    const check = document.createElement("input"); check.type = "checkbox"; check.className = "task-check"; check.checked = !!task.done; check.setAttribute("aria-label", `Mark ${task.title} completed`);
    check.addEventListener("change", () => updateTask(task.id, { done: check.checked }, isShared));
    const textWrap = document.createElement("div");
    const title = document.createElement("div"); title.className = "task-title"; title.textContent = task.title;
    const meta = document.createElement("span"); meta.className = "task-meta"; const dot = document.createElement("span"); dot.className = `priority-dot ${task.priority || "medium"}`; meta.append(dot, document.createTextNode(`${(task.priority || "medium").toUpperCase()} PRIORITY${isShared && task.createdByName ? ` · ${task.createdByName}` : ""}`));
    textWrap.append(title, meta);
    const menu = document.createElement("button"); menu.className = "task-menu"; menu.setAttribute("aria-label", "Edit task"); menu.innerHTML = '<i data-lucide="more-horizontal"></i>';
    menu.addEventListener("click", () => editTask(task, isShared));
    row.append(check, textWrap, menu); list.append(row);
  });
  refreshIcons();
}
async function addTask(title, priority, shared) {
  const task = { title: title.trim(), priority, done: false, createdAt: Date.now(), createdBy: authUser?.uid || "local", createdByName: displayName() };
  if (shared) {
    if (!roomId || !authUser) return toast("Sign in and join a room to use shared tasks.");
    const taskRef = fb.dbSdk.push(fb.dbSdk.ref(fb.db, `rooms/${roomId}/sharedTasks`));
    await fb.dbSdk.set(taskRef, task);
  } else {
    task.id = `t-${Date.now()}-${Math.random().toString(36).slice(2,7)}`;
    localState.personalTasks.push(task); saveLocalState(); renderTasks();
  }
}
async function updateTask(id, patch, shared) {
  if (shared) {
    const taskRef = fb.dbSdk.ref(fb.db, `rooms/${roomId}/sharedTasks/${id}`);
    await fb.dbSdk.update(taskRef, patch).catch((e) => toast(e.message));
  } else {
    localState.personalTasks = localState.personalTasks.map((t) => t.id === id ? { ...t, ...patch } : t); saveLocalState(); renderTasks();
  }
}
function editTask(task, shared) {
  showModal("Edit task", `<form class="auth-form" id="editTaskForm"><input id="editTaskTitle" maxlength="120" value="${escapeHTML(task.title)}" required><select id="editTaskPriority"><option value="low">Low priority</option><option value="medium">Medium priority</option><option value="high">High priority</option></select><div class="form-row"><button class="primary-button" type="submit">Save changes</button><button class="outline-button" type="button" id="deleteTask">Delete</button></div></form>`);
  $("editTaskPriority").value = task.priority || "medium";
  $("editTaskForm").addEventListener("submit", async (e) => { e.preventDefault(); await updateTask(task.id, { title: $("editTaskTitle").value.trim(), priority: $("editTaskPriority").value }, shared); closeModal(); });
  $("deleteTask").addEventListener("click", async () => {
    if (shared) await fb.dbSdk.remove(fb.dbSdk.ref(fb.db, `rooms/${roomId}/sharedTasks/${task.id}`));
    else { localState.personalTasks = localState.personalTasks.filter((t) => t.id !== task.id); saveLocalState(); renderTasks(); }
    closeModal();
  });
}

// YouTube player and playlist.
queue = localState.queue || [];
function extractYouTubeId(raw) {
  try {
    const url = new URL(raw.trim());
    const host = url.hostname.replace(/^www\./, "");
    if (host === "youtu.be") return url.pathname.split("/").filter(Boolean)[0] || null;
    if (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtube-nocookie.com") {
      if (url.pathname.startsWith("/shorts/")) return { shorts: true };
      if (url.pathname === "/watch") return url.searchParams.get("v");
      const parts = url.pathname.split("/").filter(Boolean);
      if (["embed", "live", "v"].includes(parts[0])) return parts[1] || null;
    }
  } catch {}
  return null;
}
function storeQueue() { localState.queue = queue; saveLocalState(); }
function addVideo(raw) {
  const result = extractYouTubeId(raw);
  if (result?.shorts) { showPlayerError("Shorts links are not supported here. Please paste a standard lecture video link."); return; }
  if (!result || !/^[\w-]{11}$/.test(result)) { showPlayerError("That link does not look like a supported YouTube video URL."); return; }
  const item = { id: result, title: `YouTube lecture · ${result}`, url: `https://www.youtube.com/watch?v=${result}` };
  if (!currentVideo) loadVideo(item);
  else { queue.push(item); storeQueue(); renderQueue(); toast("Added to your lecture queue"); }
  $("videoUrl").value = "";
}
function showPlayerError(message) { $("playerError").hidden = false; $("playerError").textContent = message; setTimeout(() => { $("playerError").hidden = true; }, 5000); }
function ensureYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve();
  if (youtubeApiPromise) return youtubeApiPromise;
  youtubeApiPromise = new Promise((resolve, reject) => {
    const prior = window.onYouTubeIframeAPIReady;
    const timeout = setTimeout(() => reject(new Error("YouTube player API timed out.")), 12000);
    window.onYouTubeIframeAPIReady = () => { prior?.(); clearTimeout(timeout); resolve(); };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => { clearTimeout(timeout); reject(new Error("YouTube player API could not load.")); };
    document.head.append(script);
  });
  return youtubeApiPromise;
}
function updateResumeButton() {
  const saved = localState.lastVideo;
  const button = $("resumeLecture");
  if (button) {
    button.hidden = !saved?.id;
    if (saved?.id) button.innerHTML = `<i data-lucide="history"></i> Resume · ${Math.floor((saved.time||0)/60)}:${String(Math.floor((saved.time||0)%60)).padStart(2,"0")}`;
    refreshIcons();
  }
}
function savePlaybackCheckpoint() {
  if (!currentVideo) return;
  let time = localState.lastVideo?.time || 0;
  if (playerReady && youtubePlayer?.getCurrentTime) {
    try { time = Math.max(0, youtubePlayer.getCurrentTime() || 0); } catch {}
  }
  localState.lastVideo = { id: currentVideo.id, title: currentVideo.title || `YouTube lecture · ${currentVideo.id}`, url: currentVideo.url, time };
  saveLocalState(); updateResumeButton();
}
function loadVideo(item, startAt = 0) {
  currentVideo = item; pendingStartAt = Math.max(0, Number(startAt) || 0);
  localState.lastVideo = { id:item.id, title:item.title || `YouTube lecture · ${item.id}`, url:item.url, time:pendingStartAt };
  saveLocalState(); updateResumeButton();
  $("lectureTitle").textContent = item.title || "Your lecture"; $("playerPlaceholder").hidden = true; $("playerError").hidden = true; $("closeLecture").disabled = false;
  $("playbackStatus").textContent = "Loading lecture…";
  if (youtubePlayer?.loadVideoById) youtubePlayer.loadVideoById({ videoId:item.id, startSeconds:pendingStartAt });
  else ensureYouTubeApi().then(() => createYouTubePlayer(item.id)).catch(error => showPlayerError(`${error.message} Check your connection or browser content settings.`));
  renderQueue();
}
function createYouTubePlayer(videoId) {
  if (!window.YT?.Player) return;
  youtubePlayer = new YT.Player("youtubePlayer", {
    width: "100%", height: "100%", videoId,
    playerVars: { autoplay: 1, controls: 1, disablekb: 0, fs: 1, iv_load_policy: 3, modestbranding: 1, playsinline: 1, rel: 0, start: Math.floor(pendingStartAt), origin: location.origin },
    events: {
      onReady: (event) => {
        playerReady = true; pendingStartAt = 0; event.target.setPlaybackRate(Number($("playbackSpeed").value));
        $("playbackStatus").textContent = "Ready to study";
        syncAvailableSpeeds();
      },
      onStateChange: onPlayerState,
      onError: (event) => showPlayerError(event.data === 101 || event.data === 150 ? "This video does not allow embedded playback." : "The lecture could not be played. Try another video.")
    }
  });
}
function syncAvailableSpeeds() {
  if (!playerReady || !youtubePlayer?.getAvailablePlaybackRates) return;
  const available = youtubePlayer.getAvailablePlaybackRates(); const select = $("playbackSpeed");
  [...select.options].forEach((o) => { o.hidden = !available.includes(Number(o.value)); });
  if (!available.includes(Number(select.value))) select.value = "1";
}
function onPlayerState(event) {
  if (event.data === YT.PlayerState.PLAYING) {
    $("playbackStatus").textContent = "Lecture playing · tracking time"; $("playbackDot").classList.add("playing"); setTracking(true, "lecture"); savePlaybackCheckpoint();
  } else if (event.data === YT.PlayerState.PAUSED) {
    $("playbackStatus").textContent = "Lecture paused"; $("playbackDot").classList.remove("playing"); if (tracker.source === "lecture") setTracking(false, "lecture"); savePlaybackCheckpoint();
  } else if (event.data === YT.PlayerState.ENDED) {
    $("playbackStatus").textContent = "Lecture finished"; $("playbackDot").classList.remove("playing"); if (tracker.source === "lecture") stopTracking(); localState.lastVideo = null; saveLocalState(); updateResumeButton(); playNextVideo();
  } else if (event.data === YT.PlayerState.BUFFERING) {
    $("playbackStatus").textContent = "Buffering…"; if (tracker.source === "lecture") setTracking(false, "lecture");
  }
}
function closeLecture() {
  savePlaybackCheckpoint();
  if (tracker.source === "lecture") stopTracking();
  youtubePlayer?.stopVideo?.(); currentVideo = null; playerReady = false;
  if (youtubePlayer?.destroy) { try { youtubePlayer.destroy(); } catch {} }
  youtubePlayer = null;
  if (!document.getElementById("youtubePlayer")) {
    const replacement = document.createElement("div"); replacement.id = "youtubePlayer"; replacement.className = "youtube-player"; $("playerWrap").prepend(replacement);
  } else { $("youtubePlayer").innerHTML = ""; }
  $("playerPlaceholder").hidden = false; $("closeLecture").disabled = true;
  $("lectureTitle").textContent = "Your lecture"; $("playbackStatus").textContent = "Ready when you are"; $("playbackDot").classList.remove("playing"); renderQueue();
}
function playNextVideo() { if (!queue.length) return; const next = queue.shift(); storeQueue(); loadVideo(next); }
function renderQueue() {
  $("queueCount").textContent = String(queue.length); const section = $("queueSection"); section.hidden = !queue.length;
  const list = $("queueList"); list.replaceChildren();
  queue.forEach((item, index) => {
    const row = document.createElement("div"); row.className = "queue-item";
    const name = document.createElement("span"); name.className = "queue-name"; name.textContent = item.title || item.id;
    const play = document.createElement("button"); play.title = "Play now"; play.innerHTML = '<i data-lucide="play"></i>'; play.addEventListener("click", () => { queue.splice(index,1); storeQueue(); loadVideo(item); });
    const up = document.createElement("button"); up.title = "Move up"; up.innerHTML = '<i data-lucide="chevron-up"></i>'; up.disabled = index === 0; up.addEventListener("click", () => { [queue[index-1],queue[index]]=[queue[index],queue[index-1]];storeQueue();renderQueue(); });
    const down = document.createElement("button"); down.title = "Move down"; down.innerHTML = '<i data-lucide="chevron-down"></i>'; down.disabled = index === queue.length-1; down.addEventListener("click", () => { [queue[index+1],queue[index]]=[queue[index],queue[index+1]];storeQueue();renderQueue(); });
    const remove = document.createElement("button"); remove.title = "Remove"; remove.innerHTML = '<i data-lucide="x"></i>'; remove.addEventListener("click", () => { queue.splice(index,1); storeQueue(); renderQueue(); });
    row.append(name, play, up, down, remove); list.append(row);
  }); refreshIcons();
}

// One shared clock prevents manual and automatic study tracking from double-counting.
function initialiseTracker() {
  if (localState.dailyStudy.date !== todayKey()) localState.dailyStudy = { date: todayKey(), seconds: 0 };
  tracker.total = localState.dailyStudy.seconds || 0; renderStudyTime();
  // A short localStorage lease elects one tab to accrue time. Other tabs can
  // still play lectures, but they cannot add the same wall-clock second twice.
  trackerTick = setInterval(() => {
    if (!tracker.active) {
      try {
        const lease = JSON.parse(localStorage.getItem(TRACKER_LEASE_KEY) || "null");
        if (lease?.tabId === TRACKER_TAB_ID) localStorage.removeItem(TRACKER_LEASE_KEY);
      } catch {}
      return;
    }
    const now = Date.now();
    let lease = null;
    try { lease = JSON.parse(localStorage.getItem(TRACKER_LEASE_KEY) || "null"); } catch {}
    if (lease && lease.tabId !== TRACKER_TAB_ID && lease.expiresAt > now) return;
    try { localStorage.setItem(TRACKER_LEASE_KEY, JSON.stringify({ tabId: TRACKER_TAB_ID, expiresAt: now + 5000 })); } catch {}
    tracker.accumulated += 1;
    tracker.total = Math.max(tracker.total, Number(localState.dailyStudy.seconds) || 0) + 1;
    localState.dailyStudy = { date: todayKey(), seconds: tracker.total };
    saveLocalState(); renderStudyTime();
  }, 1000);
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY && event.newValue) {
      try {
        const next = JSON.parse(event.newValue);
        if (next.dailyStudy?.date === todayKey()) {
          localState.dailyStudy = next.dailyStudy;
          tracker.total = Math.max(tracker.total, Number(next.dailyStudy.seconds) || 0);
          renderStudyTime();
        }
      } catch {}
    }
  });
}
function setTracking(active, source) {
  if (source === "lecture" && tracker.manualOverride) return;
  if (active) {
    if (tracker.active && tracker.source === source) return;
    tracker.active = true; tracker.source = source; $("trackingTag").textContent = source === "lecture" ? "LECTURE" : "MANUAL"; $("trackingTag").classList.add("active");
    $("studyDescription").textContent = source === "lecture" ? "Counting while your lecture plays." : "Manual study session is running.";
  } else {
    tracker.active = false;
    if (tracker.source === source) { $("trackingTag").textContent = "PAUSED"; $("trackingTag").classList.remove("active"); }
  }
  renderStudyTime();
  $("manualStart").disabled = tracker.active && tracker.source === "manual";
  $("manualPause").disabled = !tracker.active || tracker.source !== "manual";
  $("manualStop").disabled = !tracker.source;
}
function stopTracking() {
  tracker.manualOverride = false;
  tracker.active = false; tracker.source = ""; $("trackingTag").textContent = "IDLE"; $("trackingTag").classList.remove("active"); $("studyDescription").textContent = "Time counts while your lecture plays.";
  $("manualStart").disabled = false; $("manualPause").disabled = true; $("manualStop").disabled = true; renderStudyTime();
}
function renderStudyTime() {
  const sec = tracker.total; const h = Math.floor(sec/3600), m = Math.floor(sec%3600/60), s = sec%60;
  $("studyTime").textContent = [h,m,s].map(v => String(v).padStart(2,"0")).join(":");
}

// Pomodoro timer uses a target timestamp so the countdown survives refreshes.
function savePomodoro() { localStorage.setItem("studynest.pomodoro", JSON.stringify(pomodoro)); }
function loadPomodoro() {
  try { const saved = JSON.parse(localStorage.getItem("studynest.pomodoro") || "null"); if (saved) pomodoro = { ...pomodoro, ...saved }; } catch {}
  if (pomodoro.running && pomodoro.endAt) pomodoro.remaining = Math.max(0, Math.ceil((pomodoro.endAt - Date.now()) / 1000));
  $("focusMinutes").value = pomodoro.focus;
  $("breakMinutes").value = pomodoro.rest;
  if (pomodoro.running && pomodoro.remaining <= 0) finishPomodoro();
  renderPomodoro();
  pomodoroTick = setInterval(() => {
    if (pomodoro.running) {
      pomodoro.remaining = Math.max(0, Math.ceil((pomodoro.endAt - Date.now()) / 1000));
      if (pomodoro.remaining <= 0) finishPomodoro(); else renderPomodoro();
    }
  }, 350);
}
function renderPomodoro() {
  const m = Math.floor(pomodoro.remaining/60), s = pomodoro.remaining%60;
  $("pomodoroDisplay").textContent = `${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;
  $("pomodoroMode").textContent = pomodoro.mode === "focus" ? "FOCUS SESSION" : "BREAK";
  $("pomodoroStart").innerHTML = pomodoro.running ? '<i data-lucide="pause"></i> Pause' : '<i data-lucide="play"></i> Start';
  refreshIcons();
}
function togglePomodoro() {
  if (pomodoro.running) { pomodoro.remaining = Math.max(0, Math.ceil((pomodoro.endAt-Date.now())/1000)); pomodoro.running = false; pomodoro.endAt = 0; }
  else { pomodoro.running = true; pomodoro.endAt = Date.now() + pomodoro.remaining*1000; }
  savePomodoro(); renderPomodoro();
}
function resetPomodoro() { pomodoro.running=false; pomodoro.endAt=0; pomodoro.remaining=(pomodoro.mode === "focus" ? pomodoro.focus : pomodoro.rest)*60; savePomodoro(); renderPomodoro(); }
function finishPomodoro() {
  const finished = pomodoro.mode; pomodoro.running = false; pomodoro.endAt = 0; pomodoro.mode = finished === "focus" ? "break" : "focus"; pomodoro.remaining = (pomodoro.mode === "focus" ? pomodoro.focus : pomodoro.rest)*60; savePomodoro(); renderPomodoro();
  toast(finished === "focus" ? "Focus session complete. Take a little break." : "Break complete. Ready when you are.");
  try { const ctx = new AudioContext(); const osc = ctx.createOscillator(); const gain = ctx.createGain(); osc.frequency.value=660; gain.gain.value=.05; osc.connect(gain).connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime+.16); osc.onended=()=>ctx.close(); } catch {}
}

// Meet shortcuts, stored locally on this device.
function renderMeetLinks() {
  const list = $("meetList"); list.replaceChildren();
  if (!localState.meetLinks.length) { const p=document.createElement("p");p.className="empty-small";p.textContent="No saved links yet.";list.append(p);return; }
  localState.meetLinks.forEach((link,index) => {
    const row=document.createElement("div");row.className="meet-link";
    const icon=document.createElement("span");icon.innerHTML='<i data-lucide="video"></i>';
    const text=document.createElement("div");const title=document.createElement("strong");title.textContent=link.name;const url=document.createElement("small");url.textContent="meet.google.com";text.append(title,url);
    const open=document.createElement("button");open.title="Open Meet";open.innerHTML='<i data-lucide="external-link"></i>';open.addEventListener("click",()=>window.open(link.url,"_blank","noopener,noreferrer"));
    const edit=document.createElement("button");edit.title="Edit link";edit.innerHTML='<i data-lucide="pencil"></i>';edit.addEventListener("click",()=>editMeetLink(index));
    const del=document.createElement("button");del.title="Delete link";del.innerHTML='<i data-lucide="x"></i>';del.addEventListener("click",()=>{localState.meetLinks.splice(index,1);saveLocalState();renderMeetLinks();});
    row.append(icon,text,open,edit,del);list.append(row);
  });refreshIcons();
}

function editMeetLink(index) {
  const link = localState.meetLinks[index]; if (!link) return;
  showModal("Edit Meet link", `<form class="auth-form" id="editMeetForm"><input id="editMeetName" maxlength="40" value="${escapeHTML(link.name)}" required><input id="editMeetUrl" type="url" value="${escapeHTML(link.url)}" required><button class="primary-button" type="submit">Save link</button></form>`);
  $("editMeetForm").addEventListener("submit", (event) => {
    event.preventDefault(); const url = safeMeetUrl($("editMeetUrl").value.trim()); if (!url) return toast("Please enter a valid Google Meet link.");
    localState.meetLinks[index] = { name: $("editMeetName").value.trim() || "Study call", url }; saveLocalState(); renderMeetLinks(); closeModal();
  });
}

// Shared room, chat, notifications and presence. These only activate with Firebase auth.
window.sharedTasks = [];
function requireAccount() { if (!fb) { openAccountModal(); return false; } if (!authUser) { isRegisterMode=false; showAuthModal(); return false; } return true; }
function roomPath(path) { return `rooms/${roomId}/${path}`; }
function roomMemberCheck() { return Boolean(roomId && authUser); }
function createRoomCode() { const bytes = new Uint8Array(10); crypto.getRandomValues(bytes); return [...bytes].map(b=>b.toString(16).padStart(2,"0")).join(""); }
async function createRoom() {
  if (!requireAccount()) return;
  if (roomId) return toast("You're already in a study room.");
  const id = createRoomCode(); const name = displayName();
  try {
    await fb.dbSdk.set(fb.dbSdk.ref(fb.db, `rooms/${id}/invite`), { ownerUid: authUser.uid, ownerName: name, inviteOpen: true, createdAt: fb.dbSdk.serverTimestamp() });
    await fb.dbSdk.set(fb.dbSdk.ref(fb.db, `rooms/${id}/members/${authUser.uid}`), { name, joinedAt: fb.dbSdk.serverTimestamp() });
    roomId = id; localStorage.setItem("studynest.room", id); roomInviteUrl = makeInviteUrl(id); await activateRoom();
    toast("Private study room created. Share the invite link with your partner.");
  } catch (error) { console.error(error); toast(`Could not create room: ${error.message}`); }
}
function makeInviteUrl(id) { const url = new URL(location.href); url.searchParams.set("room",id); return url.href; }
async function joinRoom(id, fromUrl=false) {
  if (!requireAccount()) return;
  if (roomId) { toast("Leave your current room first."); return; }
  const cleanId = String(id || "").trim().replace(/[^a-f0-9]/gi,"").slice(0,40);
  if (cleanId.length < 12) { toast("That room code does not look valid."); return; }
  try {
    const inviteSnap = await fb.dbSdk.get(fb.dbSdk.ref(fb.db, `rooms/${cleanId}/invite`));
    if (!inviteSnap.exists() || inviteSnap.val().inviteOpen !== true) throw new Error("This study room invite is not available.");
    const roomOwner = inviteSnap.val().ownerUid;
    if (roomOwner === authUser.uid) {
      const ownMembership = await fb.dbSdk.get(fb.dbSdk.ref(fb.db, `rooms/${cleanId}/members/${authUser.uid}`));
      if (!ownMembership.exists()) throw new Error("This invite belongs to this account, but its membership could not be found.");
      roomId = cleanId; localStorage.setItem("studynest.room", cleanId); roomInviteUrl = makeInviteUrl(cleanId);
      await activateRoom();
      if (fromUrl) { const u=new URL(location.href);u.searchParams.delete("room");history.replaceState({},"",u); }
      toast("Reconnected to your own study room.");
      return;
    }
    const guestRef = fb.dbSdk.ref(fb.db, `rooms/${cleanId}/guestUid`);
    const tx = await fb.dbSdk.runTransaction(guestRef, current => current == null || current === authUser.uid ? authUser.uid : undefined);
    if (!tx.committed) throw new Error("This room already has two members.");
    roomId = cleanId; localStorage.setItem("studynest.room", cleanId); roomInviteUrl = makeInviteUrl(cleanId);
    await fb.dbSdk.set(fb.dbSdk.ref(fb.db, `rooms/${cleanId}/members/${authUser.uid}`), { name: displayName(), joinedAt: fb.dbSdk.serverTimestamp() });
    await activateRoom();
    if (fromUrl) { const u=new URL(location.href);u.searchParams.delete("room");history.replaceState({},"",u); }
    const notificationRef = fb.dbSdk.push(fb.dbSdk.ref(fb.db, roomPath("notifications")));
    await fb.dbSdk.set(notificationRef,{kind:"room_joined",message:`${displayName()} joined your study room`,meetUrl:null,fromUid:authUser.uid,fromName:displayName(),toUid:roomOwner,status:"pending",createdAt:fb.dbSdk.serverTimestamp()}).catch(()=>{});
    toast("Joined your shared study room.");
  } catch (error) { console.error(error); if (fromUrl) toast(`Could not join room: ${error.message}`); else toast(error.message); }
}
async function restoreRoom(id) {
  if (!fb || !authUser || roomId) return;
  try {
    const memberSnap = await fb.dbSdk.get(fb.dbSdk.ref(fb.db, `rooms/${id}/members/${authUser.uid}`));
    if (!memberSnap.exists()) { localStorage.removeItem("studynest.room"); return; }
    roomId = id; roomInviteUrl = makeInviteUrl(id); await activateRoom();
    toast("Reconnected to your study room.");
  } catch (error) {
    console.warn("Saved room could not be restored", error);
    localStorage.removeItem("studynest.room");
  }
}

async function activateRoom() {
  roomInviteUrl = makeInviteUrl(roomId);
  $("chatMessages").innerHTML = '<p class="chat-empty">Say hello when you're ready.</p>';
  $("roomActions").hidden = true; $("roomConnected").hidden = false; $("roomNote").hidden = true; $("roomStatus").textContent = "Connected"; $("roomStatus").style.color = "var(--success)"; $("sharedLock").textContent = "";
  if (currentTaskTab === "shared") renderTasks();
  const memberRef = fb.dbSdk.ref(fb.db, roomPath("members"));
  roomUnsubs.push(fb.dbSdk.onValue(memberRef, snap => {
    const members = snap.val() || {}; const other = Object.entries(members).find(([uid]) => uid !== authUser.uid);
    partnerUid = other?.[0] || null; partnerInfo = other?.[1] || null;
    $("partnerName").textContent = partnerInfo?.name || "Waiting for your partner";
    $("partnerAvatar").textContent = (partnerInfo?.name || "?").slice(0,1).toUpperCase();
    $("remoteCameraName").textContent = partnerInfo?.name || "Partner";
    $("partnerPresence").textContent = partnerUid ? "In your study room" : "Invite sent · waiting to join";
    $("roomStatus").textContent = partnerUid ? "2 people" : "Waiting";
    if (partnerUid && localStream && !peerConnection && rtcUnsubs.length === 0) startWebRTC().catch(console.error);
  }));
  roomUnsubs.push(fb.dbSdk.onValue(fb.dbSdk.ref(fb.db, roomPath("sharedTasks")), snap => {
    const data = snap.val() || {}; window.sharedTasks = Object.entries(data).map(([id,value])=>({id,...value})); if (currentTaskTab === "shared") renderTasks();
  }));
  roomUnsubs.push(fb.dbSdk.onChildAdded(fb.dbSdk.ref(fb.db, roomPath("chat")), snap => renderChatMessage(snap.key, snap.val())));
  roomUnsubs.push(fb.dbSdk.onChildAdded(fb.dbSdk.ref(fb.db, roomPath("notifications")), snap => handleRoomNotification(snap.key, snap.val())));
  roomUnsubs.push(fb.dbSdk.onValue(fb.dbSdk.ref(fb.db, roomPath("typing")), snap => {
    const data=snap.val()||{};const typing=Object.entries(data).find(([uid,value])=>uid!==authUser.uid&&value?.typing);$("typingLabel").textContent=typing?"typing…":"";
  }));
  roomPresenceRef = fb.dbSdk.ref(fb.db, roomPath(`presence/${authUser.uid}`));
  await fb.dbSdk.onDisconnect(roomPresenceRef).set({ online:false, name:displayName(), at:fb.dbSdk.serverTimestamp() });
  await fb.dbSdk.set(roomPresenceRef,{ online:true, name:displayName(), at:fb.dbSdk.serverTimestamp() });
  roomUnsubs.push(fb.dbSdk.onValue(fb.dbSdk.ref(fb.db, roomPath("presence")), snap => {
    const presence = snap.val() || {};
    const otherPresence = partnerUid ? presence[partnerUid] : null;
    $("partnerPresence").textContent = partnerUid ? (otherPresence?.online ? "Online in study room" : "Offline · waiting") : "Invite sent · waiting to join";
  }));
  $("connectionLabel").textContent = "Shared study room"; $("connectionDot").classList.add("online");
}
async function leaveRoom() {
  if (!roomId || !authUser) return;
  await stopLocalCamera();
  stopWebRTC();
  for (const off of roomUnsubs) { try { off(); } catch {} } roomUnsubs=[];
  if (roomPresenceRef) await fb.dbSdk.set(roomPresenceRef,{online:false,name:displayName(),at:fb.dbSdk.serverTimestamp()}).catch(()=>{});
  if (partnerUid) await notifyPartner("room_left", `${displayName()} left the study room`, null).catch(()=>{});
  // Keep the two-person room invitation reserved for its original partner, avoiding an unintended third entrant.
  roomId=null; localStorage.removeItem("studynest.room"); partnerUid=null;partnerInfo=null;window.sharedTasks=[];roomPresenceRef=null;roomInviteUrl="";
  $("roomActions").hidden=false;$("roomConnected").hidden=true;$("roomNote").hidden=false;$("roomStatus").textContent="Not connected";$("roomStatus").style.color="";$("sharedLock").textContent="·";
  $("connectionLabel").textContent="Connected account";renderTasks();toast("You left the study room.");
  const u=new URL(location.href);u.searchParams.delete("room");history.replaceState({},"",u);
}
async function copyInvite() {
  if (!roomInviteUrl) return;
  try { await navigator.clipboard.writeText(roomInviteUrl); toast("Room invitation copied."); }
  catch { showModal("Invite your study partner", `<p class="modal-copy">Copy this room link and send it to your partner.</p><input id="inviteText" value="${escapeHTML(roomInviteUrl)}" readonly style="width:100%;padding:10px;background:var(--panel-2);border:1px solid var(--border);border-radius:8px;color:var(--text)"><button class="primary-button" id="copyInviteFallback" style="width:100%;margin-top:10px">Copy link</button>`);$("copyInviteFallback").onclick=()=>{ $("inviteText").select();document.execCommand("copy");closeModal();toast("Link copied.");}; }
}
async function sendChat(text) {
  if (!roomId || !authUser || !text.trim()) return;
  const messageRef=fb.dbSdk.push(fb.dbSdk.ref(fb.db,roomPath("chat")));
  await fb.dbSdk.set(messageRef,{text:text.trim().slice(0,500),senderUid:authUser.uid,senderName:displayName(),createdAt:fb.dbSdk.serverTimestamp()});
  await fb.dbSdk.remove(fb.dbSdk.ref(fb.db,roomPath(`typing/${authUser.uid}`))).catch(()=>{});
}
function renderChatMessage(id, message) {
  if (!message || !message.text) return;
  const box=$("chatMessages"); if (box.querySelector(".chat-empty")) box.replaceChildren();
  if (box.querySelector(`[data-message-id="${CSS.escape(id)}"]`)) return;
  const item=document.createElement("div");item.className=`chat-message ${message.senderUid===authUser?.uid?"mine":""}`;item.dataset.messageId=id;
  const sender=document.createElement("span");sender.className="sender";sender.textContent=message.senderUid===authUser?.uid?"You":(message.senderName||"Partner");
  const bubble=document.createElement("span");bubble.className="bubble";bubble.textContent=message.text;
  const time=document.createElement("time");time.textContent=message.createdAt?new Date(message.createdAt).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"}):"now";
  item.append(sender,bubble,time);box.append(item);box.scrollTop=box.scrollHeight;
  if(message.senderUid!==authUser?.uid && document.hidden) toast(`New message from ${message.senderName||"your partner"}`);
}
async function notifyPartner(kind, message, meetUrl) {
  if (!roomId || !authUser || !partnerUid) return;
  const node=fb.dbSdk.push(fb.dbSdk.ref(fb.db,roomPath("notifications")));
  await fb.dbSdk.set(node,{kind,message,meetUrl:meetUrl||null,fromUid:authUser.uid,fromName:displayName(),toUid:partnerUid,status:"pending",createdAt:fb.dbSdk.serverTimestamp()});
}
function handleRoomNotification(id, n) {
  if (!n || n.toUid!==authUser?.uid || n.fromUid===authUser.uid || n.status!=="pending") return;
  if (n.kind === "meet_invite") {
    notifyPopup({title:`${n.fromName || "Your partner"} is inviting you to Meet`,message:n.message || "Join the study call?",actions:[
      {label:"Dismiss",run:()=>updateNotificationStatus(id,"dismissed")},
      {label:"Join Meet",primary:true,run:async()=>{const url=safeMeetUrl(n.meetUrl||"");if(url)window.open(url,"_blank","noopener,noreferrer");await updateNotificationStatus(id,"accepted");if(!url)toast("The invitation link is invalid.");}}
    ]});
  } else if (n.kind === "room_joined") notifyPopup({title:"Your study partner is here",message:n.message,actions:[{label:"Got it",primary:true,run:()=>updateNotificationStatus(id,"seen")} ]});
  else if (n.kind === "room_left") notifyPopup({title:"Study room update",message:n.message,actions:[{label:"Okay",primary:true,run:()=>updateNotificationStatus(id,"seen")} ]});
}
async function updateNotificationStatus(id,status) { if(roomId) await fb.dbSdk.update(fb.dbSdk.ref(fb.db,roomPath(`notifications/${id}`)),{status}).catch(()=>{}); }
async function inviteToMeet() {
  if (!roomId || !partnerUid) return toast("Your partner needs to join the room first.");
  if (!localState.meetLinks.length) return toast("Add a saved Meet link first.");
  showModal("Invite to Google Meet", `<p class="modal-copy">Choose a saved link to send a join invitation to your partner.</p><form class="auth-form" id="sendMeetForm"><select id="selectMeetLink">${localState.meetLinks.map((l,i)=>`<option value="${i}">${escapeHTML(l.name)}</option>`).join("")}</select><button class="primary-button" type="submit">Send invitation</button></form>`);
  $("sendMeetForm").addEventListener("submit",async(e)=>{e.preventDefault();const link=localState.meetLinks[Number($("selectMeetLink").value)];if(!link)return;await notifyPartner("meet_invite",`${displayName()} invited you to ${link.name}`,link.url);closeModal();toast("Meet invitation sent.");});
}

// WebRTC: each user keeps their own YouTube player; only camera/mic streams are exchanged.
function rtcPath(uid) { return roomPath(`rtc/${uid}`); }
function addRtcUnsub(off) { rtcUnsubs.push(off); }
async function startLocalCamera() {
  if (!roomId || !authUser) return toast("Join a shared room first.");
  if (!navigator.mediaDevices?.getUserMedia) return toast("Camera access is not available in this browser context. Use your HTTPS GitHub Pages site.");
  try {
    localStream = await navigator.mediaDevices.getUserMedia({video:{facingMode:"user"},audio:true});
    $("localVideo").srcObject=localStream;$("localCameraCard").hidden=false;
    $("cameraButton").innerHTML='<i data-lucide="video-off"></i> Camera on';
    refreshIcons();
    if (partnerUid) await startWebRTC();
  } catch(error) { toast(`Could not access camera/microphone: ${error.message}`); }
}
async function stopLocalCamera() {
  stopWebRTC();
  localStream?.getTracks().forEach(track=>track.stop());localStream=null;
  $("localVideo").srcObject=null;$("localCameraCard").hidden=true;$("remoteCameraCard").hidden=true;
  $("cameraButton").innerHTML='<i data-lucide="video"></i> Camera';refreshIcons();
  if(roomId&&authUser) await fb.dbSdk.remove(fb.dbSdk.ref(fb.db,rtcPath(authUser.uid))).catch(()=>{});
}
async function startWebRTC() {
  if (!localStream || !partnerUid || !roomId || peerConnection || rtcUnsubs.length) return;
  stopWebRTC(true);
  const initiator=authUser.uid.localeCompare(partnerUid)<0;
  if (initiator) await createRtcOffer();
  else listenForRtcOffer();
}
function createPeerConnection(sessionId) {
  const pc=new RTCPeerConnection({iceServers:rtcIceServers});peerConnection=pc;rtcSessionId=sessionId;
  localStream?.getTracks().forEach(track=>pc.addTrack(track,localStream));
  pc.ontrack=(event)=>{const stream=event.streams?.[0];if(stream){$("remoteVideo").srcObject=stream;$("remoteCameraCard").hidden=partnerCameraHidden;$("remoteCameraName").textContent=partnerInfo?.name||"Partner";$("remoteCameraToggle").disabled=false;}};
  pc.onconnectionstatechange=()=>{if(["failed","disconnected"].includes(pc.connectionState))$("partnerPresence").textContent="Reconnecting camera…";else if(pc.connectionState==="connected")$("partnerPresence").textContent="Camera connected";};
  pc.onicecandidate=(event)=>{if(event.candidate&&fb&&roomId){const candidateRef=fb.dbSdk.push(fb.dbSdk.ref(fb.db,rtcPath(authUser.uid)+"/candidates"));fb.dbSdk.set(candidateRef,{sessionId,candidate:event.candidate.toJSON()}).catch(()=>{});}};
  listenForRemoteCandidates(sessionId);
  return pc;
}
async function createRtcOffer() {
  const sessionId=`${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
  const ownRef=fb.dbSdk.ref(fb.db,rtcPath(authUser.uid));
  await fb.dbSdk.set(ownRef,{sessionId,role:"offerer",offer:null,answer:null,candidates:{}});
  const pc=createPeerConnection(sessionId);const offer=await pc.createOffer();await pc.setLocalDescription(offer);
  await fb.dbSdk.update(ownRef,{offer:{type:offer.type,sdp:offer.sdp}});
  addRtcUnsub(fb.dbSdk.onValue(fb.dbSdk.ref(fb.db,rtcPath(partnerUid)),async snap=>{
    const data=snap.val();if(!data?.answer||data.sessionId!==sessionId||pc.currentRemoteDescription)return;
    try{await pc.setRemoteDescription(new RTCSessionDescription(data.answer));}catch(e){console.warn(e);}
  }));
}
function listenForRtcOffer() {
  addRtcUnsub(fb.dbSdk.onValue(fb.dbSdk.ref(fb.db,rtcPath(partnerUid)),async snap=>{
    const data=snap.val();if(!data?.offer||!data.sessionId||rtcSessionId===data.sessionId)return;
    try{
      if(peerConnection){peerConnection.close();peerConnection=null;}
      await fb.dbSdk.set(fb.dbSdk.ref(fb.db,rtcPath(authUser.uid)),{sessionId:data.sessionId,role:"answerer",answer:null,candidates:{}});
      const pc=createPeerConnection(data.sessionId);await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
      const answer=await pc.createAnswer();await pc.setLocalDescription(answer);
      await fb.dbSdk.update(fb.dbSdk.ref(fb.db,rtcPath(authUser.uid)),{answer:{type:answer.type,sdp:answer.sdp}});
    }catch(error){console.error(error);toast("Camera connection could not be established. Try toggling the camera off and on.");}
  }));
}
function listenForRemoteCandidates(sessionId) {
  addRtcUnsub(fb.dbSdk.onChildAdded(fb.dbSdk.ref(fb.db,rtcPath(partnerUid)+"/candidates"),async snap=>{
    const value=snap.val();if(value?.sessionId!==sessionId||!value.candidate||!peerConnection)return;
    try{await peerConnection.addIceCandidate(new RTCIceCandidate(value.candidate));}catch(error){console.warn("ICE candidate skipped",error);}
  }));
}
function stopWebRTC(clearListeners=true) {
  if(clearListeners){for(const off of rtcUnsubs){try{off();}catch{}}rtcUnsubs=[];}
  if(peerConnection){try{peerConnection.close();}catch{}peerConnection=null;}
  rtcSessionId=null;$("remoteVideo").srcObject=null;$("remoteCameraCard").hidden=true;
}

function initAudioUI() {
  const audio = new AmbientAudio((state)=>updateAudioUI(state));
  window.studyNestAudio = audio;
  for (const row of document.querySelectorAll(".sound-row")) {
    const name=row.dataset.sound;const input=row.querySelector("input[type=range]");input.value=Math.round(audio.volumes[name]*100);row.querySelector(".sound-percent").textContent=`${input.value}%`;
    row.querySelector(".sound-toggle").classList.toggle("active",false);
    row.querySelector(".sound-toggle").addEventListener("click",async()=>{try{await audio.toggle(name);}catch(e){toast(e.message);}});
    input.addEventListener("input",async()=>{try{await audio.setVolume(name,input.value);}catch(e){toast(e.message);}});
  }
  $("masterVolume").value=Math.round(audio.masterVolume*100);$("masterPercent").textContent=`${Math.round(audio.masterVolume*100)}%`;
  $("masterVolume").addEventListener("input",()=>audio.setMaster($("masterVolume").value));
  $("stopAllSounds").addEventListener("click",()=>audio.stopAll());
  function updateAudioUI(state){
    for(const row of document.querySelectorAll(".sound-row")){const name=row.dataset.sound;const value=Math.round(state.volumes[name]*100);row.querySelector("input").value=value;row.querySelector(".sound-percent").textContent=`${value}%`;row.querySelector(".sound-toggle").classList.toggle("active",Boolean(state.playing?.[name]));}
    $("masterVolume").value=Math.round(state.masterVolume*100);$("masterPercent").textContent=`${Math.round(state.masterVolume*100)}%`;
  }
}

function applyTheme(theme) {
  localState.theme=theme;saveLocalState();document.documentElement.dataset.theme=theme==="black"?"black":theme; 
}
function cycleTheme(){const themes=["black","charcoal","grey"];const next=themes[(themes.indexOf(localState.theme)+1)%themes.length];applyTheme(next);toast(`Theme: ${next=== "black"?"Pure Black":next=== "charcoal"?"Dark Charcoal":"Soft Dark Grey"}`);}
function toggleFocus(){document.body.classList.toggle("focus-mode");const enabled=document.body.classList.contains("focus-mode");$("focusToggle").innerHTML=enabled?'<i data-lucide="minimize"></i>':'<i data-lucide="maximize"></i>';if(!enabled)document.body.classList.remove("parallel-mode");syncParallelUI();refreshIcons();}
function enterLectureFocus(){document.body.classList.add("focus-mode");$("focusToggle").innerHTML='<i data-lucide="minimize"></i>';refreshIcons();}
function syncParallelUI(){
  const enabled=document.body.classList.contains("parallel-mode");
  $("parallelStudyToggle").setAttribute("aria-pressed",String(enabled));
  $("parallelStudyToggle").classList.toggle("active",enabled);
  $("parallelHint").hidden=!enabled;
  $("parallelMiniControls").hidden=!enabled;
  $("focusToggle").innerHTML=document.body.classList.contains("focus-mode")?'<i data-lucide="minimize"></i>':'<i data-lucide="maximize"></i>';
}
function toggleParallelStudy(){
  const enabled=!document.body.classList.contains("parallel-mode");
  if(enabled&&!roomId){toast("Join your private study room first. You can still use your own lecture independently.");return;}
  document.body.classList.toggle("parallel-mode",enabled);
  if(enabled){document.body.classList.add("focus-mode");toast(partnerUid?"Parallel study view on. Your lecture stays independent.":"Parallel view on. Invite your partner to connect their camera.");}
  else {document.body.classList.remove("focus-mode");toast("Parallel study view off.");}
  syncParallelUI();refreshIcons();
}
function toggleLocalCameraTrack(){
  if(!localStream){startLocalCamera();return;}
  const track=localStream.getVideoTracks()[0];if(!track)return;
  track.enabled=!track.enabled;
  $("localCameraCard").hidden=!track.enabled;
  $("cameraButton").innerHTML=track.enabled?'<i data-lucide="video-off"></i> Camera on':'<i data-lucide="video"></i> Camera off';
  $("parallelCameraMini").innerHTML=track.enabled?'<i data-lucide="video"></i>':'<i data-lucide="video-off"></i>';
  refreshIcons();
}
function toggleLocalMic(){
  if(!localStream)return toast("Turn your camera on first.");
  const audio=localStream.getAudioTracks();if(!audio.length)return;
  const next=!audio[0].enabled;audio.forEach(t=>t.enabled=next);
  $("micButton").innerHTML=next?'<i data-lucide="mic"></i> Mic':'<i data-lucide="mic-off"></i> Muted';
  $("parallelMicMini").innerHTML=next?'<i data-lucide="mic"></i>':'<i data-lucide="mic-off"></i>';
  refreshIcons();
}

function bindEvents() {
  $("accountButton").addEventListener("click",openAccountModal);
  $("modalClose").addEventListener("click",closeModal);$("modalBackdrop").addEventListener("click",e=>{if(e.target===$("modalBackdrop"))closeModal();});
  $("videoForm").addEventListener("submit",e=>{e.preventDefault();addVideo($("videoUrl").value);});
  $("closeLecture").addEventListener("click",closeLecture);
  $("resumeLecture").addEventListener("click",()=>{const saved=localState.lastVideo;if(saved?.id)loadVideo({id:saved.id,title:saved.title,url:saved.url||`https://www.youtube.com/watch?v=${saved.id}`},saved.time||0);});
  $("playbackSpeed").addEventListener("change",()=>{if(playerReady&&youtubePlayer?.setPlaybackRate)youtubePlayer.setPlaybackRate(Number($("playbackSpeed").value));});
  $("playlistToggle").addEventListener("click",()=>{$("queueSection").hidden=!$("queueSection").hidden;});
  $("clearQueue").addEventListener("click",()=>{queue=[];storeQueue();renderQueue();});
  $("lectureFocus").addEventListener("click",enterLectureFocus);$("focusToggle").addEventListener("click",toggleFocus);$("themeToggle").addEventListener("click",cycleTheme);
  $("parallelStudyToggle").addEventListener("click",toggleParallelStudy);
  $("parallelCameraMini").addEventListener("click",toggleLocalCameraTrack);
  $("parallelMicMini").addEventListener("click",toggleLocalMic);
  $("parallelExitMini").addEventListener("click",()=>{document.body.classList.remove("parallel-mode","focus-mode");syncParallelUI();refreshIcons();});
  $("taskForm").addEventListener("submit",async e=>{e.preventDefault();const title=$("taskInput").value.trim();if(!title)return;await addTask(title,$("taskPriority").value,currentTaskTab==="shared");$("taskInput").value="";});
  for(const button of document.querySelectorAll("[data-task-tab]")){button.addEventListener("click",()=>{currentTaskTab=button.dataset.taskTab;document.querySelectorAll("[data-task-tab]").forEach(b=>{b.classList.toggle("active",b===button);b.setAttribute("aria-selected",String(b===button));});renderTasks();});}
  for(const button of document.querySelectorAll("[data-collapse]")){button.addEventListener("click",()=>$(button.dataset.collapse).classList.toggle("collapsed"));}
  $("manualStart").addEventListener("click",()=>{tracker.manualOverride=true;setTracking(true,"manual");});$("manualPause").addEventListener("click",()=>{tracker.manualOverride=true;setTracking(false,"manual");});$("manualStop").addEventListener("click",stopTracking);
  $("pomodoroStart").addEventListener("click",togglePomodoro);$("pomodoroReset").addEventListener("click",resetPomodoro);
  $("timerSettings").addEventListener("click",()=>{$("timerSettingsBox").hidden=!$("timerSettingsBox").hidden;});
  $("saveTimerSettings").addEventListener("click",()=>{pomodoro.focus=Math.max(1,Math.min(180,Number($("focusMinutes").value)||25));pomodoro.rest=Math.max(1,Math.min(60,Number($("breakMinutes").value)||5));resetPomodoro();$("timerSettingsBox").hidden=true;toast("Timer durations saved.");});
  $("addMeetLink").addEventListener("click",()=>{$("meetAddForm").hidden=!$("meetAddForm").hidden;});
  $("meetAddForm").addEventListener("submit",e=>{e.preventDefault();const name=$("meetName").value.trim()||"Study call";const url=safeMeetUrl($("meetUrl").value.trim());if(!url)return toast("Please enter a valid Google Meet link.");localState.meetLinks.push({name,url});saveLocalState();renderMeetLinks();$("meetName").value="";$("meetUrl").value="";$ ("meetAddForm").hidden=true;});
  $("createRoom").addEventListener("click",createRoom);
  $("joinRoomButton").addEventListener("click",()=>{if(!requireAccount())return;showModal("Join a study room",`<p class="modal-copy">Paste the room code or the full invitation link your partner sent you.</p><form class="join-form" id="joinForm"><input id="roomCodeInput" placeholder="Room code or invitation URL" required><button class="primary-button" type="submit">Join room</button></form>`);$("joinForm").addEventListener("submit",async e=>{e.preventDefault();const raw=$("roomCodeInput").value.trim();let id=raw;try{const u=new URL(raw);id=u.searchParams.get("room")||raw;}catch{}closeModal();await joinRoom(id);});});
  $("copyInvite").addEventListener("click",copyInvite);$("leaveRoom").addEventListener("click",leaveRoom);$("inviteMeet").addEventListener("click",inviteToMeet);
  $("chatForm").addEventListener("submit",async e=>{e.preventDefault();const text=$("chatInput").value.trim();if(!text)return;await sendChat(text);$("chatInput").value="";});
  $("chatInput").addEventListener("input",()=>{if(!roomId||!authUser)return;fb.dbSdk.set(fb.dbSdk.ref(fb.db,roomPath(`typing/${authUser.uid}`)),{typing:true});clearTimeout(localTypingTimer);localTypingTimer=setTimeout(()=>fb.dbSdk.remove(fb.dbSdk.ref(fb.db,roomPath(`typing/${authUser.uid}`))).catch(()=>{}),1200);});
  $("cameraButton").addEventListener("click",toggleLocalCameraTrack);
  $("micButton").addEventListener("click",toggleLocalMic);
  $("remoteCameraToggle").addEventListener("click",()=>{partnerCameraHidden=!partnerCameraHidden;$("remoteCameraCard").hidden=partnerCameraHidden;$("remoteCameraToggle").innerHTML=partnerCameraHidden?'<i data-lucide="eye"></i> Show partner':'<i data-lucide="eye-off"></i> Hide partner';refreshIcons();});
  for(const video of document.querySelectorAll(".camera-float")){let drag=null;video.addEventListener("pointerdown",e=>{if(e.target.tagName==="VIDEO"||e.target.classList.contains("camera-label")){drag={x:e.clientX,y:e.clientY,left:video.offsetLeft,top:video.offsetTop};video.setPointerCapture(e.pointerId);}});video.addEventListener("pointermove",e=>{if(!drag)return;const parent=video.parentElement.getBoundingClientRect();const left=Math.max(0,Math.min(parent.width-video.offsetWidth,drag.left+e.clientX-drag.x));const top=Math.max(0,Math.min(parent.height-video.offsetHeight,drag.top+e.clientY-drag.y));video.style.left=`${left}px`;video.style.top=`${top}px`;video.style.right="auto";video.style.bottom="auto";});video.addEventListener("pointerup",()=>drag=null);}
  for(const button of document.querySelectorAll("[data-mobile-panel]")){button.addEventListener("click",()=>{document.querySelectorAll(".panel").forEach(p=>p.classList.remove("mobile-active"));$(button.dataset.mobilePanel).classList.add("mobile-active");document.querySelectorAll("[data-mobile-panel]").forEach(b=>b.classList.toggle("active",b===button));});}
  window.addEventListener("beforeunload",()=>{savePlaybackCheckpoint();if(tracker.active){tracker.active=false;localState.dailyStudy.seconds=tracker.total;saveLocalState();}});
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&roomId)$("connectionLabel").textContent="Shared study room";});
}

function init() {
  applyTheme(localState.theme);updateAccountAvatar();renderTasks();renderQueue();renderMeetLinks();bindEvents();initAudioUI();initialiseTracker();loadPomodoro();updateResumeButton();
  setInterval(()=>{if(playerReady&&currentVideo&&youtubePlayer?.getPlayerState?.()===1)savePlaybackCheckpoint();},5000);
  document.querySelector("[data-mobile-panel='lecturePanel']")?.classList.add("active");$("lecturePanel").classList.add("mobile-active");
  refreshIcons();
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register(new URL("./service-worker.js", import.meta.url), { scope: "./" }).catch((error) => console.warn("StudyNest service worker registration failed:", error));
  initialiseFirebase();
}

// Keep startup failures visible instead of leaving the whole interface silently unresponsive.
function showStartupError(error) {
  const message = error instanceof Error ? (error.stack || error.message) : String(error);
  console.error("StudyNest startup/runtime error:", error);
  const panel = document.createElement("pre");
  panel.id = "studynest-debug-error";
  panel.style.cssText = "position:fixed;z-index:99999;left:12px;right:12px;bottom:12px;max-height:45vh;overflow:auto;padding:14px;background:#2b1010;color:#fff;border:1px solid #e06b6b;border-radius:10px;font:12px/1.45 monospace;white-space:pre-wrap";
  panel.textContent = "StudyNest encountered a JavaScript error. Please send this message to ChatGPT:\n\n" + message;
  document.body.append(panel);
}
window.addEventListener("error", (event) => {
  if (event.error) showStartupError(event.error);
  else console.error("StudyNest resource error:", event.message, event.filename, event.lineno);
});
window.addEventListener("unhandledrejection", (event) => showStartupError(event.reason));
try {
  init();
} catch (error) {
  showStartupError(error);
}

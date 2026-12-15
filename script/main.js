/*
 * Renewal Christmas Store Parking — Version 4.1 workflow & reliability update
 */
(function () {
  "use strict";
  const FIREBASE_CONFIG = {
    apiKey: "AIzaSyDbs6UgbaxuxKZyG3v464lkeEtMJQbZ6-4",
    authDomain: "renewalparking.firebaseapp.com",
    databaseURL: "https://renewalparking-default-rtdb.firebaseio.com",
    projectId: "renewalparking",
    storageBucket: "renewalparking.appspot.com",
    messagingSenderId: "398724226058",
    appId: "1:398724226058:web:cfb4d70283c546944d13f3",
    measurementId: "G-SGV7YXDJ8X",
  };

  const APP = {
    totalSpots: 65,
    languages: ["English", "Spanish", "Other"],
    workflow: {
      "In-Car": { next: "Fetch-to-shop", role: "registration", label: "Fetch for Registration", visibleTo: ["registration"] },
      "Fetch-to-shop": { next: "Awaiting Shopper", role: "registration", visibleTo: ["registration"] },
      "Awaiting Shopper": { next: "Shopping", role: "shopper", label: "Start Shopping", visibleTo: ["registration", "shopper"] },
      "Shopping": { next: "Wrapping", role: "shopper", label: "Finish Shopping", visibleTo: ["shopper", "wrapper"] },
      "Wrapping": { next: "Waiting for Reindeer", role: "wrapper", visibleTo: ["wrapper"] },
      "Waiting for Reindeer": { visibleTo: ["reindeer"] },
    },
    defaultEventId: "TestEvent11.4",
    get statuses() { return Object.keys(this.workflow); },
    roles: [
      "parking",
      "registration",
      "shopper",
      "wrapper",
      "reindeer",
      "admin",
    ],
    roleLabels: {
      parking: "Parking Management",
      registration: "Registration",
      shopper: "Shopper",
      wrapper: "Wrapper",
      reindeer: "Reindeer Team",
      admin: "Administrator",
    },
    rolePages: {
      parking: "createVehicle.html",
      registration: "registration.html",
      shopper: "shopping.html",
      wrapper: "giftWrap.html",
      reindeer: "reindeer.html",
      admin: "admin-page.html",
    },
  };

  const body = document.body;
  const page = body.dataset.page || "home";
  let currentRole =
    body.dataset.role || sessionStorage.getItem("renewalSelectedRole") || "";
  const rootPrefix = ["home", "roles"].includes(page) ? "" : "../";
  const loginUrl = rootPrefix ? "login.html" : "pages/login.html";

  const state = {
    user: null,
    userRecord: null,
    eventId: null,
    vehicles: {},
    bags: {},
    deliveries: {},
    removed: {},
    activity: {},
    presence: {},
    users: {},
    allEvents: {},
    search: "",
    sortBy: "spot",
    spotIndex: {},
    carIndex: {},
    statusHistory: {},
    totalSpots: 65,
    selectedStatuses: new Set(),
    listeners: [],
    connected: false,
    lastSavedAt: null,
    clockTimer: null,
    presenceTimer: null,
    presenceRef: null,
    vehicleSnapshotReady: false,
    fetchReadySpots: new Set(),
    fetchReadyTimer: null,
    fetchNoticeTimer: null,
    analyticsBagsEventId: null,
    analyticsBagsLoading: false,
    wrapSearch: "",
    wrapClockTimer: null,
    wrapSort: { "still-shopping": "column", waiting: "column", active: "column", completed: "column", archived: "column" },
  };

  function esc(value) {
    return String(value ?? "").replace(
      /[&<>'"]/g,
      (char) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          "'": "&#39;",
          '"': "&quot;",
        })[char],
    );
  }

  function slug(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
  }

  function normalizeCarNumber(value) {
    return String(value || "")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "-")
      .replace(/[^A-Z0-9-]/g, "");
  }

  function formatDuration(start, end = Date.now()) {
    if (!Number(start)) return "Just now";
    const mins = Math.max(0, Math.floor((end - Number(start)) / 60000));
    const hours = Math.floor(mins / 60);
    const remainder = mins % 60;
    return hours ? `${hours}h ${remainder}m` : `${remainder} min`;
  }

  function formatMs(ms) {
    if (!Number.isFinite(Number(ms)) || Number(ms) < 0) return "—";
    const minutes = Math.floor(Number(ms) / 60000);
    return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes} min`;
  }

  function spotLimit() { return Number(state.totalSpots) || APP.totalSpots; }
  function validSpot(spot) {
    return /^\d+$/.test(String(spot || "")) && Number(spot) >= 1 && Number(spot) <= spotLimit();
  }
  function validTicket(ticket) { return /^[A-Z0-9][A-Z0-9-]*$/.test(ticket); }

  function formatDate(timestamp) {
    if (!Number(timestamp)) return "—";
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(Number(timestamp));
  }

  function serverTime() {
    return firebase.database.ServerValue.TIMESTAMP;
  }

  function eventPath(child = "") {
    return `events/${state.eventId}${child ? `/${child}` : ""}`;
  }

  function initFirebase() {
    if (!window.firebase) throw new Error("Firebase did not load.");
    if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
    // Only on localhost: emulator users and records never touch production.
    if (["localhost", "127.0.0.1"].includes(location.hostname) && location.port === "4173") {
      firebase.auth().useEmulator("http://127.0.0.1:9099");
      firebase.database().useEmulator("127.0.0.1", 9000);
    }
  }

  function injectApp(viewLabel, markup) {
    const app = document.getElementById("app");
    if (!app) throw new Error('This page is missing <main id="app">.');
    app.dataset.renderedView = viewLabel;
    app.innerHTML = markup;
  }



  function renderHome() {
    injectApp(
      "index.html / home",
      `
      <section class="hero-page">
        <div class="hero-card">
          <div class="hero-content">
            <div class="asset-slot logo-slot">
              <img class="brand-logo-image" src="assets/renewal-logo.PNG" alt="Renewal Neighborhood Church logo" onerror="Renewal.showAssetPlaceholder(this)">
              <div class="asset-fallback logo-fallback" hidden><span>✚</span><small>renewal-logo.png</small></div>
            </div>
            <div class="brand-name">RENEWAL</div>
            <div class="brand-sub">NEIGHBORHOOD MINISTRY</div>
            <h1 class="hero-title">CHRISTMAS STORE<br>PARKING APP</h1>
            <div class="desc_cont">
            <p class="hero-copy">Helping families.<br>Sharing the love of Jesus.</p>
            </div>
          </div>
          <div class="hero-photo" aria-label="Renewal church exterior image area">
            <img src="assets/renewal-church-home.png" alt="Renewal Neighborhood Church exterior" onerror="Renewal.showAssetPlaceholder(this)">
            <div class="asset-fallback photo-fallback" hidden><strong>Church photo</strong><small>renewal-church-home.png</small></div>
          </div>
          <button class="hero-button" type="button" onclick="location.href='pages/login.html'">Get Started <span aria-hidden="true">→</span></button>
        </div>
      </section>`,
    );
  }

  function renderRoles() {
    const roles = [
      ["parking", "Ⓟ", "Parking Management", "Add and manage parked vehicles"],
      [
        "registration",
        "✓",
        "Registration",
        "Register families and prepare them for a shopper",
      ],
      ["shopper", "🛍", "Shopper", "Move families through shopping"],
      ["wrapper", "🎁", "Wrapper", "Track gifts and wrapping bags"],
      ["reindeer", "🦌", "Reindeer Team", "Coordinate completed deliveries"],
      ["admin", "⚙", "Administrator", "System, users, and analytics"],
    ];
    const assignedRoles = roles.filter(([role]) =>
      Boolean(state.userRecord?.roles?.[role]),
    );
    // INJECTED HTML -> roles.html (body[data-page="roles"])
    injectApp(
      "roles.html / roles",
      `
      <section class="role-page"><div class="role-shell">
        <div class="role-brand">
          <div class="asset-slot role-logo-slot"><img src="assets/renewal-logo.PNG" alt="Renewal Neighborhood Church logo" onerror="Renewal.showAssetPlaceholder(this)"><div class="asset-fallback mini-logo-fallback" hidden>✚</div></div>
          <div><div class="brand-name">RENEWAL</div><div class="brand-sub">NEIGHBORHOOD MINISTRY</div></div>
        </div>
        <div class="page-heading" style="text-align:center"><h2>Choose Your Role</h2><p>Signed in as ${esc(state.user?.email || "")}</p></div>
        <div class="role-list">
          ${assignedRoles.length ? assignedRoles.map(([role, icon, title, copy]) => `<button class="role-card" onclick="Renewal.chooseRole('${role}')"><span class="role-icon">${icon}</span><span><strong>${title}</strong><small>${copy}</small></span><span>›</span></button>`).join("") : `<div class="empty-state role-empty"><strong>You don’t have any roles yet.</strong><br>Contact an administrator to have a role assigned, then refresh this page.</div>`}
        </div>
        <div class="role-session-actions"><button class="button ghost" type="button" onclick="location.reload()">Refresh Roles</button><button class="button secondary" type="button" onclick="Renewal.signOut()">Sign Out</button></div>
      </div></section>`,
    );
  }

  function chooseRole(role) {
    if (!APP.roles.includes(role) || !state.userRecord?.roles?.[role]) return;
    sessionStorage.setItem("renewalSelectedRole", role);
    location.href = `pages/${APP.rolePages[role]}`;
  }

  function brandBlock() {
    return `<div class="asset-slot auth-logo-slot"><img src="${rootPrefix}assets/renewal-logo-white.png" alt="Renewal Neighborhood Church logo" onerror="Renewal.showAssetPlaceholder(this)"><div class="asset-fallback auth-logo-fallback" hidden><span>✚</span><small>renewal-logo-white.png</small></div></div><div class="brand-name">RENEWAL</div><div class="brand-sub">NEIGHBORHOOD MINISTRY</div>`;
  }

  function showAssetPlaceholder(image) {
    if (!image) return;
    image.hidden = true;
    const fallback = image.nextElementSibling;
    if (fallback?.classList.contains("asset-fallback")) fallback.hidden = false;
  }


  function renderLogin(
    message = "Sign in first. Your assigned roles will appear on the next screen.",
    error = false,
  ) {
    currentRole = "";
    sessionStorage.removeItem("renewalSelectedRole");
    injectApp(
      "pages/login.html / login",
      `
      <section class="auth-page"><div class="auth-card">
        ${brandBlock()}
        <h1>Volunteer Sign In</h1>
        <p id="authMessage"${error ? ' class="alert error"' : ""}>${esc(message)}</p>
        <button class="google-button" type="button" onclick="Renewal.signInWithGoogle()"><span style="font-size:1.25rem">G</span> Continue with Google</button>
        <a class="auth-back" href="../index.html">← Back to Welcome</a>
      </div></section>`,
    );
  }

  async function signInWithGoogle() {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    try {
      await firebase.auth().signInWithPopup(provider);
    } catch (error) {
      if (error.code === "auth/popup-blocked") {
        renderLogin(
          "Your browser blocked the Google sign-in window. Allow pop-ups for this site, then try again.",
          true,
        );
      } else if (error.code === "auth/operation-not-supported-in-this-environment") {
        renderLogin(
          "Google sign-in cannot open in this in-app browser. Open this page directly in Safari or Chrome and try again.",
          true,
        );
      } else if (error.code !== "auth/popup-closed-by-user") {
        renderLogin(error.message || "Google sign-in failed.", true);
      }
    }
  }

  async function ensureUserProfile(user) {
    const ref = firebase.database().ref(`users/${user.uid}`);
    const snapshot = await ref.once("value");
    const existing = snapshot.val() || {};
    const profile = {
      uid: user.uid,
      email: user.email || "",
      displayName: user.displayName || user.email || "Volunteer",
      photoURL: user.photoURL || "",
      lastLoginAt: serverTime(),
    };
    if (!snapshot.exists()) profile.createdAt = serverTime();
    if (!snapshot.exists() || existing.email !== profile.email || existing.displayName !== profile.displayName || existing.photoURL !== profile.photoURL) {
      await ref.update(profile);
    }
    return { ...existing, ...profile, roles: existing.roles || {} };
  }

  function hasRole(record, role) {
    return Boolean(record?.roles?.admin || record?.roles?.[role]);
  }

  function hasAnyRole(record) {
    return APP.roles.some((role) => Boolean(record?.roles?.[role]));
  }

  async function authorize(user, role, isLoginPage = false) {
    state.user = user;
    state.userRecord = await ensureUserProfile(user);
    const permitted = role
      ? hasRole(state.userRecord, role)
      : hasAnyRole(state.userRecord);
    if (!permitted) {
      const message = `Signed in as ${user.email}, but this account does not have ${APP.roleLabels[role] || "app"} access yet. Ask an administrator to enable it, then try again.`;
      if (isLoginPage) renderLogin(message, true);
      else renderAccessDenied(message);
      return false;
    }
    return true;
  }

  function renderAccessDenied(message) {
    injectApp(
      "access denied",
      `
      <section class="auth-page">
        <div class="auth-card">
          ${brandBlock()}
          <h1>Access not enabled</h1>
          <p class="alert error">${esc(message)}</p>
          <a class="auth-back" href="${rootPrefix}roles.html">← Choose another role</a>
          <br>
          <button class="button ghost" style="margin-top:20px" onclick="Renewal.signOut()">Sign out</button>
        </div>
      </section>`,
    );
  }

  function roleHome(role = currentRole) {
    return `${rootPrefix === "" ? "pages/" : ""}${APP.rolePages[role] || "help.html"}`;
  }

  function pageFile(file) {
    return `${rootPrefix === "" ? "pages/" : ""}${file}`;
  }

  function navigationItems(active) {
    if (currentRole === "admin") {
      return [
        ["list", "☷", "Dashboard", pageFile("admin-page.html")],
        ["stats", "▮", "Stats", pageFile("analytics.html")],
        ["tools", "⚙", "Admin", pageFile("admin-tools.html")],
        ["map", "⌖", "Map", pageFile("map.html")],
      ];
    }
    return [
      ["map", "⌖", "Map", pageFile("map.html")],
      ["list", "☷", "List", roleHome()],
      ["roles", "♙", "Roles", `${rootPrefix}roles.html`],
      ["help", "?", "Help", pageFile("help.html")],
    ];
  }

  function renderAppShell(title, pageContent, active = "list") {
    const userLabel = state.user?.email || "Signed in user";
    injectApp(
      `${page} / signed-in shell`,
      `
      <header class="app-header">
        <button class="icon-button" aria-label="Open menu" onclick="Renewal.toggleDrawer(true)">☰</button>
        <h1>${esc(title)}</h1>
        <div class="sync-pill" id="syncPill" data-state="connecting" title="Firebase connection"><span class="sync-dot"></span><span id="syncText">Connecting</span></div>
      </header>
      <div class="drawer-backdrop" id="drawerBackdrop" onclick="Renewal.closeDrawerFromBackdrop(event)"><nav class="drawer" aria-label="Main menu">
        <div class="drawer-brand">RENEWAL</div>
        <a href="${roleHome()}">☷ &nbsp; My workspace</a>
        ${currentRole === "wrapper" ? `<a href="${pageFile("giftWrap.html")}">🎁 &nbsp; Gift wrap tracker</a>` : ""}
        ${currentRole === "admin" ? `<a href="#admin-top" onclick="Renewal.toggleDrawer(false)">⌂ &nbsp; Overview</a><a href="#admin-parking" onclick="Renewal.toggleDrawer(false)">▦ &nbsp; Parking master</a><a href="#admin-wrap" onclick="Renewal.toggleDrawer(false)">♢ &nbsp; Gift wrap tracker</a><a href="#admin-analytics" onclick="Renewal.toggleDrawer(false)">▤ &nbsp; Analytics</a><a href="#admin-history" onclick="Renewal.toggleDrawer(false)">◷ &nbsp; Vehicle history</a><a href="#admin-people" onclick="Renewal.toggleDrawer(false)">♙ &nbsp; Users &amp; roles</a><a href="#admin-events" onclick="Renewal.toggleDrawer(false)">⚙ &nbsp; Events</a>` : ""}
        ${currentRole !== "admin" ? `<a href="${pageFile("map.html")}">⌖ &nbsp; Parking lot map</a><a href="${pageFile("help.html")}">? &nbsp; Help and app guide</a><a href="${rootPrefix}roles.html">♙ &nbsp; Change role</a>` : ""}
        <a href="${rootPrefix}roles.html">♙ &nbsp; Change role</a>
        <button onclick="Renewal.signOut()">↪ &nbsp; Sign out</button>
        <div class="drawer-user">${esc(userLabel)}<br><strong>${esc(APP.roleLabels[currentRole] || "Volunteer")}</strong></div>
      </nav></div>
      <main class="page-shell">${pageContent}</main>
      <nav class="bottom-nav" aria-label="Bottom navigation" ${page === "admin" ? 'hidden' : ''}>
        ${navigationItems(active)
        .map(
          ([key, icon, label, href]) => `
          <a class="${key === active ? "active" : ""}" href="${href}">
            <span>${icon}</span>
            <span>${label}</span>
          </a>`,
        )
        .join("")}
      </nav>`,
    );
    updateSyncPill();
  }

  function toggleDrawer(open) {
    document.getElementById("drawerBackdrop")?.classList.toggle("open", open);
  }

  function closeDrawerFromBackdrop(event) {
    if (event.target?.id === "drawerBackdrop") toggleDrawer(false);
  }

  function updateSyncPill(temporaryState) {
    const pill = document.getElementById("syncPill");
    const text = document.getElementById("syncText");
    if (!pill || !text) return;
    const displayState =
      temporaryState || (state.connected ? "online" : "offline");
    pill.dataset.state = displayState;
    if (displayState === "saving") text.textContent = "Saving…";
    else if (displayState === "offline") text.textContent = "Offline";
    else if (state.lastSavedAt)
      text.textContent = `Saved ${new Date(state.lastSavedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
    else text.textContent = "Connected";
  }

  function friendlyError(error) {
    const message = String(error?.code || error?.message || "").toLowerCase();
    if (message.includes("permission_denied") || message.includes("permission-denied"))
      return "You do not have permission to make this change. Contact an administrator.";
    if (message.includes("network") || message.includes("disconnected"))
      return "Connection lost. Check your internet and try again.";
    return "We could not save that change. Please try again or contact a team lead.";
  }

  async function write(promise) {
    console.log("Attempting to Write");
    updateSyncPill("saving");
    try {
      const result = await promise;
      state.lastSavedAt = Date.now();
      updateSyncPill();
      return result;
    } catch (error) {
      console.error("Firebase write failed:", error);
      updateSyncPill();
      // Keep the form open so the volunteer can retry after resolving the issue.
      throw error;
    }
  }


  function watchConnection() {
    firebase
      .database()
      .ref(".info/connected")
      .on("value", (snapshot) => {
        state.connected = snapshot.val() === true;
        updateSyncPill();
        if (state.connected && state.eventId) startPresence();
      });
  }

  function startPresence() {
    if (!state.user || !state.eventId) return;
    clearInterval(state.presenceTimer);
    if (state.presenceRef) state.presenceRef.onDisconnect().cancel();
    const path = `presence/${state.eventId}/${state.user.uid}`;
    const ref = firebase.database().ref(path);
    state.presenceRef = ref;
    const data = {
      online: true,
      uid: state.user.uid,
      email: state.user.email || "",
      displayName: state.user.displayName || "Volunteer",
      role: currentRole || "viewer",
      page,
      connectedAt: serverTime(),
      lastSeen: serverTime(),
    };
    ref.onDisconnect().update({ online: false, lastSeen: serverTime() });
    ref.update(data);
    const historyRef = firebase
      .database()
      .ref(`${eventPath("connections")}/${state.user.uid}`);
    historyRef.update({ ...data, firstConnectedAt: serverTime() });
    state.presenceTimer = setInterval(() => {
      ref.update({ online: true, lastSeen: serverTime(), page });
      historyRef.update({
        lastSeen: serverTime(),
        page,
        role: currentRole || "viewer",
      });
    }, 30000);
  }

  function clearEventListeners() {
    state.listeners.forEach(({ ref, eventName, callback }) =>
      ref.off(eventName, callback),
    );
    state.listeners = [];
  }

  function listen(ref, eventName, callback) {
    ref.on(eventName, callback);
    state.listeners.push({ ref, eventName, callback });
  }

  function watchActiveEvent(onReady) {
    firebase
      .database()
      .ref("config/activeEventId")
      .on("value", (snapshot) => {
        const nextEvent = snapshot.val() || APP.defaultEventId;
        if (nextEvent === state.eventId) return;
        clearEventListeners();
        state.eventId = nextEvent;
        state.vehicles = {};
        state.bags = {};
        state.deliveries = {};
        state.removed = {};
        state.activity = {};
        state.spotIndex = {};
        state.carIndex = {};
        state.statusHistory = {};
        state.totalSpots = APP.totalSpots;
        state.presence = {};
        state.analyticsBagsEventId = null;
        state.analyticsBagsLoading = false;
        state.vehicleSnapshotReady = false;
        state.fetchReadySpots.clear();
        clearTimeout(state.fetchReadyTimer);
        firebase.database().ref(`events/${nextEvent}/meta/totalSpots`).once("value").then(snapshot => {
          const count = Number(snapshot.val());
          if (state.eventId === nextEvent && count > 0 && count <= 500) { state.totalSpots = count; if (page === "spots") renderSpotsPage(); }
        }).catch(console.error);
        startPresence();
        onReady();
      });
  }

  function listenCore(callback) {
    const mappings = [
      ["vehicles", "vehicles"],
      ["bags", "bags"],
      ["deliveries", "deliveries"],
      ["removed", "removed"],
      ["activity", "activity"],
      ["spotIndex", "spotIndex"],
      ["carIndex", "carIndex"],
      ["statusHistory", "statusHistory"],
    ].filter(([child]) => !(page === "analytics" && child === "bags"));
    const listenerEventId = state.eventId;
    mappings.forEach(([child, key]) => {
      const ref = firebase.database().ref(eventPath(child));
      const handler = (snapshot) => {
        if (state.eventId !== listenerEventId) return;
        const nextValue = snapshot.val() || {};
        if (
          key === "vehicles" &&
          state.vehicleSnapshotReady &&
          currentRole === "parking"
        ) {
          Object.entries(nextValue).forEach(([id, vehicle]) => {
            const previous = state.vehicles[id];
            if (
              vehicle.status === "Fetch-to-shop" &&
              previous?.status !== "Fetch-to-shop"
            ) {
              queueFetchReadySpot(vehicle.parkingSpot);
            }
          });
        }
        state[key] = nextValue;
        if (key === "vehicles") state.vehicleSnapshotReady = true;
        callback(key);
      };
      listen(ref, "value", handler);
    });
  }

  function queueFetchReadySpot(parkingSpot) {
    if (!parkingSpot) return;
    state.fetchReadySpots.add(String(parkingSpot));
    if (state.fetchReadyTimer) return;
    state.fetchReadyTimer = setTimeout(showFetchReadyNotice, 10000);
  }

  function showFetchReadyNotice() {
    state.fetchReadyTimer = null;
    const spots = [...state.fetchReadySpots].sort(
      (a, b) => Number(a) - Number(b),
    );
    state.fetchReadySpots.clear();
    if (!spots.length || currentRole !== "parking") return;
    document.getElementById("fetchReadyNotice")?.remove();
    const notice = document.createElement("section");
    notice.id = "fetchReadyNotice";
    notice.className = "fetch-ready-notice";
    notice.setAttribute("role", "alert");
    notice.setAttribute("aria-live", "assertive");
    const label = spots.length === 1 ? "Spot" : "Spots";
    notice.innerHTML = `<button type="button" aria-label="Dismiss notification" onclick="this.parentElement.remove()">×</button><strong>Ready to be sent in</strong><p>${label} ${spots.map(esc).join(", ")} ${spots.length === 1 ? "is" : "are"} ready to be sent in.</p>`;
    document.body.appendChild(notice);
    clearTimeout(state.fetchNoticeTimer);
    state.fetchNoticeTimer = setTimeout(() => notice.remove(), 15000);
  }


  function statusOptions(selected = "") {
    return APP.statuses
      .map(
        (status) =>
          `<option value="${esc(status)}"${status === selected ? " selected" : ""}>${esc(status)}</option>`,
      )
      .join("");
  }

  function filterToolbar(extra = "") {
    return `<div class="toolbar">
      <label class="search-wrap"><span>⌕</span><input class="input" id="vehicleSearch" type="search" placeholder="Search by car # or spot #" value="${esc(state.search)}" oninput="Renewal.setSearch(this.value)"></label>
      <details class="filter-menu"><summary class="button ghost">Statuses ▾</summary><div class="filter-popover">
        ${APP.statuses.map((status) => `<label class="filter-option"><input type="checkbox" value="${esc(status)}" ${state.selectedStatuses.has(status) ? "checked" : ""} onchange="Renewal.toggleStatusFilter(this.value,this.checked)"><span>${esc(status)}</span></label>`).join("")}
        <button class="button secondary small full" type="button" onclick="Renewal.clearStatusFilters()">Show all statuses</button>
      </div></details><label class="sort-control">Sort <select class="select" aria-label="Sort vehicles" onchange="Renewal.setSort(this.value)">
        <option value="spot" ${state.sortBy === "spot" ? "selected" : ""}>Spot #</option>
        <option value="arrival" ${state.sortBy === "arrival" ? "selected" : ""}>Total waiting time</option>
        <option value="status-time" ${state.sortBy === "status-time" ? "selected" : ""}>Time in current status</option>
      </select></label>${extra}
    </div>`;
  }

  function setSearch(value) {
    state.search = String(value || "")
      .trim()
      .toLowerCase();
    if (page === "spots") renderSpots();
    else renderVehicleGrid();
  }

  function toggleStatusFilter(status, checked) {
    if (checked) state.selectedStatuses.add(status);
    else state.selectedStatuses.delete(status);
    if (page === "spots") renderSpots();
    else renderVehicleGrid();
  }

  function clearStatusFilters() {
    state.selectedStatuses.clear();
    document.querySelectorAll(".filter-option input").forEach((input) => {
      input.checked = false;
    });
    if (page === "spots") renderSpots();
    else renderVehicleGrid();
  }

  function roleVisible(vehicle) {
    if (["admin", "parking"].includes(currentRole)) return true;
    return (APP.workflow[vehicle.status]?.visibleTo || []).includes(currentRole);
  }

  function sortVehicles(items) {
    const mode = state.sortBy;
    return items.sort((a, b) => {
      if (mode === "arrival") return Number(a.parkedAt || 0) - Number(b.parkedAt || 0);
      if (mode === "status-time") return Number(a.statusChangedAt || a.parkedAt || 0) - Number(b.statusChangedAt || b.parkedAt || 0);
      return Number(a.parkingSpot) - Number(b.parkingSpot);
    });
  }

  function setSort(value) {
    state.sortBy = ["spot", "arrival", "status-time"].includes(value) ? value : "spot";
    if (page === "spots") renderSpots(); else renderVehicleGrid();
  }

  function filteredVehicles() {
    return Object.entries(state.vehicles)
      .map(([id, vehicle]) => ({ id, ...vehicle }))
      .filter(roleVisible)
      .filter(
        (vehicle) =>
          !state.selectedStatuses.size ||
          state.selectedStatuses.has(vehicle.status),
      )
      .filter((vehicle) => {
        if (!state.search) return true;
        return (
          String(vehicle.carNumber || "")
            .toLowerCase()
            .includes(state.search) ||
          String(vehicle.parkingSpot || "")
            .toLowerCase()
            .includes(state.search)
        );
      })
      .sort((a, b) => {
        if (state.sortBy === "arrival") return Number(a.parkedAt || 0) - Number(b.parkedAt || 0);
        if (state.sortBy === "status-time") return Number(a.statusChangedAt || a.parkedAt || 0) - Number(b.statusChangedAt || b.parkedAt || 0);
        return Number(a.parkingSpot) - Number(b.parkingSpot);
      });
  }

  function timerMarkup(start, type = "column") {
    const timestamp = Number(start) || 0;
    return `<span class="live-elapsed" data-start="${timestamp}" data-kind="${esc(type)}">${timestamp ? formatDuration(timestamp) : "—"}</span>`;
  }

  function refreshElapsedTimers() {
    document.querySelectorAll(".live-elapsed").forEach(node => {
      const start = Number(node.dataset.start);
      if (start) node.textContent = formatDuration(start);
    });
  }

  function vehicleCard(vehicle) {
    // INJECTED HTML -> repeating vehicle card on all vehicle/spots pages.
    return `<button type="button" class="vehicle-card status-${slug(vehicle.status)}" onclick="Renewal.openVehicle('${esc(vehicle.id)}')">
      <div class="card-top"><div><div class="spot-number">Spot #${esc(vehicle.parkingSpot)}</div><div class="car-number">${esc(vehicle.carNumber)}</div></div><span class="language-tag">${esc(vehicle.language || "N/A")}</span></div>
      <div class="card-bottom"><span class="status-label">${esc(vehicle.status)}</span><span class="wait-time">${formatDuration(vehicle.parkedAt)} total · ${formatDuration(vehicle.statusChangedAt || vehicle.parkedAt)} in stage</span></div>
      ${vehicle.bagCount ? `<div class="wait-time" style="margin-top:9px">${esc(vehicle.completedBagCount || 0)}/${esc(vehicle.bagCount)} bags accounted for · ${vehicle.shoppingComplete ? "Shopping finished" : "Shopping in progress"}</div>` : ""}
    </button>`;
  }

  function renderVehiclePage() {
    const title = APP.roleLabels[currentRole];
    const descriptions = {
      parking: "Add vehicles and send arrived families to the next stage.",
      registration:
        "Fetch families, complete registration, and place them in the shopper queue.",
      shopper: "Move waiting families into Shopping and track active tickets.",
      wrapper: "Receive individual bags from shopping, wrap or hold them, then release the complete ticket.",
      reindeer:
        "Vehicles appear after every bag is complete or gift wrapping is marked unnecessary.",
    };
    const extra =
      currentRole === "parking"
        ? `<button class="button" onclick="Renewal.openAddVehicle()">＋ Add Vehicle</button>`
        : currentRole === "wrapper"
          ? `<a class="button" href="${pageFile("giftWrap.html")}" style="text-decoration:none">Gift Wrap Tracker</a>`
          : "";

    const deliveryUndo =
      currentRole === "reindeer" ? `<div id="deliveryUndo"></div>` : "";

    renderAppShell(
      title,
      `
      <div class="page-heading">
        <h2>${esc(title)}</h2>
        <p>${esc(descriptions[currentRole])}</p>
      </div>
      ${deliveryUndo}
      ${filterToolbar(extra)}
      <div class="card-grid" id="vehicleGrid"></div>
      <div id="modalRoot"></div>
    `,
      "list",
    );

    renderVehicleGrid();
    renderDeliveryUndo();
  }

  function renderVehicleGrid() {
    const grid = document.getElementById("vehicleGrid");
    if (!grid) return;
    const vehicles = filteredVehicles();
    grid.innerHTML = vehicles.length
      ? vehicles.map(vehicleCard).join("")
      : `<div class="empty-state"><strong>No matching vehicles</strong><br>Try another search or status filter.</div>`;
  }

  function openAddVehicle(prefillSpot = "") {
    document.getElementById("modalRoot").innerHTML = modal(
      `Add Vehicle`,
      `
      <form onsubmit="Renewal.createVehicle(event)">
        <div class="form-grid two">
          <div class="field">
            <label for="addSpot">Parking Spot #</label>
            <input class="input" id="addSpot" name="parkingSpot" type="number" value="${esc(prefillSpot)}" min="1" max="${spotLimit()}" required>
          </div>
          <div class="field">
            <label for="addCar">Car / Ticket Number</label>
            <input class="input" id="addCar" name="carNumber" maxlength="20" required>
          </div>
          <div class="field">
            <label for="addLanguage">Language</label>
            <select class="select" id="addLanguage" name="language">
              <option>English</option>
              <option>Spanish</option>
              <option>Other</option>
            </select>
          </div>
          <div class="field">
            <label>Status</label>
            <input class="input" value="In-Car" disabled>
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="button secondary" onclick="Renewal.closeModal()">Cancel</button>
          <button class="button" type="submit">Add Vehicle</button>
        </div>
      </form>`,
    );
    openModalElement();
  }

  function modal(title, content) {
    return `
      <div class="modal" id="appModal" role="dialog" aria-modal="true">
        <div class="modal-card">
          <div class="modal-head">
            <h2>${esc(title)}</h2>
            <button class="icon-button" aria-label="Close" onclick="Renewal.closeModal()">×</button>
          </div>
          ${content}
        </div>
      </div>`;
  }

  function openModalElement() {
    requestAnimationFrame(() =>
      document.getElementById("appModal")?.classList.add("open"),
    );
  }

  function closeModal() {
    const modalNode = document.getElementById("appModal");
    modalNode?.classList.remove("open");
    setTimeout(() => {
      const root = document.getElementById("modalRoot");
      // Never clear a newer modal opened while the old one animates away.
      if (root && modalNode && root.contains(modalNode) &&
        !modalNode.classList.contains("open")) root.innerHTML = "";
    }, 120);
  }

  async function createVehicle(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const rawSpot = String(form.get("parkingSpot") ?? "").trim();
    const parkingSpot = rawSpot && /^\d+$/.test(rawSpot) ? String(Number(rawSpot)) : "";
    const carNumber = normalizeCarNumber(form.get("carNumber"));
    const language = String(form.get("language") || "English");
    if (
      !validTicket(carNumber) || !validSpot(parkingSpot)
    )
      return alert("Enter a valid parking spot and car number.");
    const duplicate = Boolean(state.carIndex[carNumber]) || Object.values(state.vehicles).some(
      (vehicle) => normalizeCarNumber(vehicle.carNumber) === carNumber,
    );
    const occupied = Boolean(state.spotIndex[parkingSpot]) || Object.values(state.vehicles).some(
      (vehicle) => String(vehicle.parkingSpot) === parkingSpot,
    );
    if (duplicate)
      return alert(`${carNumber} is already active in the parking app.`);
    if (occupied)
      return alert(`Parking spot ${parkingSpot} is already occupied.`);
    const vehicleRef = firebase.database().ref(eventPath("vehicles")).push();
    const activityRef = firebase.database().ref(eventPath("activity")).push();
    const vehicle = {
      carNumber,
      parkingSpot,
      language,
      status: "In-Car",
      parkedAt: serverTime(),
      statusChangedAt: serverTime(),
      notes: "",
      createdBy: state.user.uid,
      createdByName: state.user.displayName || state.user.email || "Parking",
    };
    const updates = {};
    updates[`${eventPath("vehicles")}/${vehicleRef.key}`] = vehicle;
    updates[`${eventPath("spotIndex")}/${parkingSpot}`] = vehicleRef.key;
    updates[`${eventPath("carIndex")}/${carNumber}`] = vehicleRef.key;
    updates[
      `${eventPath("statusHistory")}/${vehicleRef.key}/${activityRef.key}`
    ] = { status: "In-Car", at: serverTime(), by: state.user.uid };
    updates[`${eventPath("activity")}/${activityRef.key}`] = activity(
      "Vehicle added",
      vehicle,
      "In-Car",
    );
    await write(firebase.database().ref().update(updates));
    closeModal();
  }

  // Kelly workflow: register bags at payment and track each independently.
  const finalBagStatuses = new Set(["completed", "no-wrap"]);
  const bagKey = (vehicleId, n) => `${vehicleId}_bag_${n}`;
  function bagsFor(vehicleId, bagMap = state.bags) {
    return Object.entries(bagMap).filter(([, bag]) => bag.vehicleId === vehicleId).map(([id, bag]) => ({ id, ...bag }));
  }
  function readyForReindeer(vehicle, bags) {
    return Boolean(vehicle?.shoppingComplete && Number(vehicle.bagCount) > 0 &&
      bags.length === Number(vehicle.bagCount) &&
      bags.every(bag => finalBagStatuses.has(bag.status)));
  }
  function openRegistrationConfirm(id) {
    const vehicle = state.vehicles[id];
    if (!vehicle || !["Fetch-to-shop", "Awaiting Shopper"].includes(vehicle.status)) return;
    document.getElementById("modalRoot").innerHTML = modal("Registration · Confirm Payment & Bags", `
      <div class="alert">Ticket ${esc(vehicle.carNumber)} · Count bags before sending to a shopper.</div>
      <form onsubmit="Renewal.confirmRegistration(event,'${esc(id)}')">
        <div class="field"><label for="registrationBagCount">Expected number of bags</label><input id="registrationBagCount" class="input" type="number" name="bagCount" min="1" max="25" value="${esc(vehicle.bagCount || 1)}" required></div>
        <label class="payment-confirmation"><input class="payment-checkbox" type="checkbox" name="paid" ${vehicle.paymentConfirmed ? "checked" : ""} required> Payment confirmed</label>
        <button class="button success full" type="submit">Save & ${vehicle.status === "Fetch-to-shop" ? "Move to Awaiting Shopper" : "Update Count"}</button>
      </form>`);
    openModalElement();
  }
  async function confirmRegistration(event, id) {
    event.preventDefault();
    if (currentRole !== "registration" && currentRole !== "admin") return;
    const vehicle = state.vehicles[id];
    const form = new FormData(event.currentTarget);
    const count = Number(form.get("bagCount"));
    if (!vehicle || !["Fetch-to-shop", "Awaiting Shopper"].includes(vehicle.status) || !form.has("paid") || !Number.isInteger(count) || count < 1 || count > 25) return alert("Confirm payment and enter 1–25 bags.");
    const existing = bagsFor(id);
    if (existing.some(bag => bag.status !== "still-shopping") && count !== Number(vehicle.bagCount)) return alert("A bag has left shopping. Ask an administrator to correct this ticket before changing the count.");
    const current = (await firebase.database().ref(`${eventPath("vehicles")}/${id}`).once("value")).val();
    if (!current || current.status !== vehicle.status || Number(current.bagCount || 0) !== Number(vehicle.bagCount || 0)) return alert("Registration changed on another device. Refresh and retry.");
    const updates = {};
    updates[`${eventPath("vehicles")}/${id}/bagCount`] = count;
    updates[`${eventPath("vehicles")}/${id}/paymentConfirmed`] = true;
    updates[`${eventPath("vehicles")}/${id}/completedBagCount`] = 0;
    updates[`${eventPath("vehicles")}/${id}/shoppingComplete`] = false;
    for (let n = 1; n <= Math.max(count, Number(vehicle.bagCount) || 0); n++) {
      const path = `${eventPath("bags")}/${bagKey(id, n)}`;
      if (n > count) updates[path] = null;
      else updates[path] = {
        ...(state.bags[bagKey(id, n)] || {}), vehicleId: id, carNumber: vehicle.carNumber,
        parkingSpot: vehicle.parkingSpot, parkedAt: vehicle.parkedAt, bagIndex: n, bagMax: count,
        status: "still-shopping", wrapped: false, workStation: "",
        createdAt: state.bags[bagKey(id, n)]?.createdAt || serverTime()
      };
    }
    if (vehicle.status === "Fetch-to-shop") {
      updates[`${eventPath("vehicles")}/${id}/status`] = "Awaiting Shopper";
      updates[`${eventPath("vehicles")}/${id}/statusChangedAt`] = serverTime();
    }
    if (vehicle.status === "Fetch-to-shop") {
      const historyRef = firebase.database().ref(`${eventPath("statusHistory")}/${id}`).push();
      updates[`${eventPath("statusHistory")}/${id}/${historyRef.key}`] = { from: "Fetch-to-shop", status: "Awaiting Shopper", at: serverTime(), by: state.user.uid };
    }
    await write(firebase.database().ref().update(updates));
    closeModal();
  }
  async function skipGiftWrap() { alert("Select an individual bag in Gift Wrap and choose No Wrap instead."); }

  function nextAction(vehicle) {
    const stage = APP.workflow[vehicle.status];
    return stage?.role === currentRole && stage?.label && stage.next
      ? [stage.next, stage.label] : null;
  }

  function openVehicle(id) {
    const vehicle = state.vehicles[id];
    if (!vehicle) return;
    const isAdmin = currentRole === "admin";
    const next = nextAction(vehicle);
    const reindeerAction =
      currentRole === "reindeer" && vehicle.status === "Waiting for Reindeer";
    const wrapBlocked =
      currentRole === "wrapper" && vehicle.status === "Wrapping";
    const wrapDecision = false; // Bags move individually in the Gift Wrap Tracker.
    const immutable = isAdmin ? "" : "disabled";

    document.getElementById("modalRoot").innerHTML = modal(
      "Vehicle Details",
      `
      ${wrapBlocked
        ? `
        <div class="alert">
          This vehicle advances automatically when all
          ${esc(vehicle.bagCount || "required")} bags are completed in the Gift Wrap Tracker.
        </div>`
        : ""
      }

      <form onsubmit="Renewal.saveVehicle(event,'${esc(id)}')">
        <div class="form-grid two">
          <div class="field">
            <label>Parking Spot #</label>
            <input class="input" name="parkingSpot" type="number" min="1" max="${spotLimit()}"
              value="${esc(vehicle.parkingSpot)}" ${immutable}>
          </div>
          <div class="field">
            <label>Car / Ticket Number</label>
            <input class="input" name="carNumber" value="${esc(vehicle.carNumber)}" ${immutable}>
          </div>
          <div class="field">
            <label>Language</label>
            <select class="select" name="language" ${immutable}>
              ${APP.languages
        .map(
          (item) => `
                <option${item === vehicle.language ? " selected" : ""}>${item}</option>
              `,
        )
        .join("")}
            </select>
          </div>
          <div class="field">
            <label>Status</label>
            ${isAdmin
        ? `<select class="select" name="status" onchange="Renewal.toggleAdminRegistration(this.value)">${statusOptions(vehicle.status)}</select>`
        : `<input class="input" value="${esc(vehicle.status)}" disabled>`
      }
          </div>
          ${isAdmin ? `<div class="admin-registration-fields field" id="adminRegistrationFields" ${vehicle.status === "Awaiting Shopper" ? "" : "hidden"}>
            <label for="adminBagCount">Expected number of bags</label>
            <input class="input" id="adminBagCount" name="adminBagCount" type="number" min="1" max="25" value="${esc(vehicle.bagCount || 1)}">
            <label class="payment-confirmation"><input class="payment-checkbox" name="adminPaid" type="checkbox" ${vehicle.paymentConfirmed ? "checked" : ""}> I verified payment for this ticket</label>
            <small>Required when an administrator places a ticket in Awaiting Shopper. Bag trackers are created automatically.</small>
          </div>` : ""}
        </div>

        <div class="field" style="margin-top:12px">
          <label>Team Notes</label>
          <textarea class="textarea" name="notes" placeholder="Optional note for other teams" ${currentRole === "reindeer" ? "disabled" : ""}>${esc(vehicle.notes || "")}</textarea>
        </div>

        <div class="field" style="margin-top:12px">
          <small>Arrived ${formatDate(vehicle.parkedAt)} · Waiting ${formatDuration(vehicle.parkedAt)}</small>
        </div>

        <div class="modal-actions">
          <button type="button" class="button secondary" onclick="Renewal.closeModal()">Cancel</button>
          ${currentRole === "reindeer" ? "" : `<button class="button" type="submit">Save Changes</button>`}
        </div>
      </form>

      ${currentRole === "registration" && vehicle.status === "Fetch-to-shop" ? `
        <button class="button success full" onclick="Renewal.openRegistrationConfirm('${esc(id)}')">Confirm Payment & Bags</button>
        ` : ""}
      ${currentRole === "registration" && vehicle.status === "Awaiting Shopper" ? `<button class="button secondary full" onclick="Renewal.openRegistrationConfirm('${esc(id)}')">Adjust Bag Count</button>` : ""}
      ${next
        ? `
        <button class="button success full" style="margin-top:10px"
          onclick="Renewal.advanceVehicle('${esc(id)}','${esc(next[0])}')">
          ${esc(next[1])}
        </button>`
        : ""
      }

      ${wrapDecision
        ? `
        <div class="wrap-decision">
          <button class="button success full" onclick="Renewal.advanceVehicle('${esc(id)}','Wrapping')">Send to Gift Wrap</button>
          <button class="button secondary full" onclick="Renewal.skipGiftWrap('${esc(id)}')">No Gift Wrap Needed</button>
        </div>`
        : ""
      }

      ${reindeerAction
        ? `
        <button class="button success full" style="margin-top:10px"
          onclick="Renewal.markDelivered('${esc(id)}')">
          Mark as Delivered
        </button>`
        : ""
      }

      ${isAdmin
        ? `
        <div class="danger-zone">
          <button class="button danger full" onclick="Renewal.adminRemoveVehicle('${esc(id)}')">
            Remove Vehicle from Active Event
          </button>
        </div>`
        : ""
      }
    `,
    );
    openModalElement();
  }

  function toggleAdminRegistration(status) {
    const fields = document.getElementById("adminRegistrationFields");
    if (fields) fields.hidden = status !== "Awaiting Shopper";
  }

  async function saveVehicle(event, id) {
    event.preventDefault();
    const vehicle = state.vehicles[id];
    if (!vehicle) return;
    const form = new FormData(event.currentTarget);
    if (currentRole !== "admin") {
      await write(
        firebase
          .database()
          .ref(`${eventPath("vehicles")}/${id}/notes`)
          .set(String(form.get("notes") || "").trim()),
      );
      closeModal();
      return;
    }
    const rawSpot = String(form.get("parkingSpot") ?? "").trim();
    const parkingSpot = rawSpot && /^\d+$/.test(rawSpot) ? String(Number(rawSpot)) : "";
    const carNumber = normalizeCarNumber(form.get("carNumber"));
    if (!validSpot(parkingSpot) || !validTicket(carNumber))
      return alert(`Enter a valid spot (1–${spotLimit()}) and a ticket number.`);
    const status = String(form.get("status"));
    const occupied = (state.spotIndex[parkingSpot] && state.spotIndex[parkingSpot] !== id) || Object.entries(state.vehicles).some(
      ([otherId, item]) =>
        otherId !== id && String(item.parkingSpot) === parkingSpot,
    );
    const duplicate = (state.carIndex[carNumber] && state.carIndex[carNumber] !== id) || Object.entries(state.vehicles).some(
      ([otherId, item]) =>
        otherId !== id && normalizeCarNumber(item.carNumber) === carNumber,
    );
    if (occupied || duplicate)
      return alert(
        occupied
          ? `Spot ${parkingSpot} is occupied.`
          : `${carNumber} is already active.`,
      );
    // Admin route into Awaiting Shopper must perform the same registration
    // checks and bag creation as the regular Registration screen.
    const adminRegistration = status === "Awaiting Shopper" &&
      (vehicle.status !== "Awaiting Shopper" || !vehicle.paymentConfirmed || !Number(vehicle.bagCount));
    const count = Number(form.get("adminBagCount"));
    if (status === "Awaiting Shopper") {
      if (!form.has("adminPaid") || !Number.isInteger(count) || count < 1 || count > 25)
        return alert("Confirm payment and enter a bag count between 1 and 25 before sending this ticket to a shopper.");
      const previousBags = bagsFor(id);
      if (previousBags.some(b => b.status !== "still-shopping") &&
        (status !== vehicle.status || count !== Number(vehicle.bagCount)))
        return alert("This ticket has processed bags. Do not move it back to Awaiting Shopper or change its bag count; contact a team lead.");
    }
    if (status === "Shopping" && (!vehicle.paymentConfirmed || !Number(vehicle.bagCount)))
      return alert("First move this ticket to Awaiting Shopper and confirm payment and the expected bag count.");
    const updates = {};
    updates[`${eventPath("vehicles")}/${id}/parkingSpot`] = parkingSpot;
    updates[`${eventPath("vehicles")}/${id}/carNumber`] = carNumber;
    updates[`${eventPath("vehicles")}/${id}/language`] = String(
      form.get("language"),
    );
    updates[`${eventPath("vehicles")}/${id}/notes`] = String(
      form.get("notes") || "",
    ).trim();
    if (parkingSpot !== String(vehicle.parkingSpot)) {
      updates[`${eventPath("spotIndex")}/${vehicle.parkingSpot}`] = null;
      updates[`${eventPath("spotIndex")}/${parkingSpot}`] = id;
    }
    if (carNumber !== vehicle.carNumber) {
      updates[`${eventPath("carIndex")}/${vehicle.carNumber}`] = null;
      updates[`${eventPath("carIndex")}/${carNumber}`] = id;
    }
    if (status === "Awaiting Shopper") {
      updates[`${eventPath("vehicles")}/${id}/paymentConfirmed`] = true;
      updates[`${eventPath("vehicles")}/${id}/bagCount`] = count;
      if (adminRegistration) {
        updates[`${eventPath("vehicles")}/${id}/completedBagCount`] = 0;
        updates[`${eventPath("vehicles")}/${id}/shoppingComplete`] = false;
      }
      for (let n = 1; n <= Math.max(count, Number(vehicle.bagCount) || 0); n++) {
        const key = bagKey(id, n);
        const path = `${eventPath("bags")}/${key}`;
        if (n > count) updates[path] = null;
        else if (!state.bags[key] || state.bags[key].status === "still-shopping")
          updates[path] = {
            ...(state.bags[key] || {}), vehicleId: id,
            carNumber, parkingSpot, parkedAt: vehicle.parkedAt, bagIndex: n, bagMax: count,
            status: "still-shopping", wrapped: false,
            createdAt: state.bags[key]?.createdAt || serverTime()
          };
      }
      if (status !== vehicle.status) {
        updates[`${eventPath("vehicles")}/${id}/status`] = status;
        updates[`${eventPath("vehicles")}/${id}/statusChangedAt`] = serverTime();
        const historyRef = firebase.database().ref(`${eventPath("statusHistory")}/${id}`).push();
        updates[`${eventPath("statusHistory")}/${id}/${historyRef.key}`] =
          { from: vehicle.status, status, at: serverTime(), by: state.user.uid };
      }
      const actRef = firebase.database().ref(eventPath("activity")).push();
      updates[`${eventPath("activity")}/${actRef.key}`] = activity("Admin confirmed payment and bag count", { id, ...vehicle }, status);
      await write(firebase.database().ref().update(updates));
    } else {
      await write(firebase.database().ref().update(updates));
      if (status !== vehicle.status)
        await setVehicleStatus(id, status, "Administrator corrected status");
    }
    closeModal();
  }

  function activity(action, vehicle, status = vehicle.status) {
    return {
      action,
      vehicleId: vehicle.id || "",
      carNumber: vehicle.carNumber,
      parkingSpot: vehicle.parkingSpot,
      status,
      at: serverTime(),
      by: state.user.uid,
      byName:
        state.user.displayName ||
        state.user.email ||
        APP.roleLabels[currentRole],
    };
  }

  async function setVehicleStatus(id, status, actionText) {
    const local = state.vehicles[id];
    if (!local || !APP.statuses.includes(status)) return false;
    const currentSnap = await firebase.database().ref(`${eventPath("vehicles")}/${id}`).once("value");
    const current = currentSnap.val();
    if (!current || current.status !== local.status) {
      alert("This ticket changed on another device. Refresh and try again."); return false;
    }
    const bags = bagsFor(id, (await firebase.database().ref(eventPath("bags")).once("value")).val() || {});
    if (status === "Shopping" && (!current.paymentConfirmed || !current.bagCount || current.status !== "Awaiting Shopper")) return alert("Complete registration and payment first."), false;
    if (status === "Wrapping" && (current.status !== "Shopping" || !current.bagCount)) return alert("Shopping must be in progress with a confirmed bag count."), false;
    if (status === "Waiting for Reindeer" && !readyForReindeer(current, bags)) return alert("All expected bags must arrive and be completed or marked No Wrap before Reindeer."), false;
    const step = APP.workflow[current.status];
    if (currentRole !== "admin" && (currentRole !== step?.role || step.next !== status))
      return alert("This role cannot perform that workflow step."), false;
    const ref = firebase.database().ref(`${eventPath("vehicles")}/${id}`);
    const tx = await ref.transaction(v => {
      if (!v || v.status !== current.status) return;
      if (status === "Wrapping") v.shoppingComplete = true;
      v.status = status; v.statusChangedAt = Date.now();
      return v;
    }, undefined, false);
    if (!tx.committed) return alert("Ticket was changed by another device. Refresh and retry."), false;
    const history = firebase.database().ref(`${eventPath("statusHistory")}/${id}`).push();
    const activityRef = firebase.database().ref(eventPath("activity")).push();
    await write(firebase.database().ref().update({
      [`${eventPath("statusHistory")}/${id}/${history.key}`]: { from: current.status, status, at: serverTime(), by: state.user.uid },
      [`${eventPath("activity")}/${activityRef.key}`]: activity(actionText || `Moved to ${status}`, { id, ...current }, status)
    }));
    return true;
  }


  async function advanceVehicle(id, status) {
    await setVehicleStatus(
      id,
      status,
      `Moved from ${state.vehicles[id]?.status} to ${status}`,
    );
    closeModal();
    if (status === "Wrapping") await checkWrapCompletion(id);
  }

  async function markDelivered(id) {
    const vehicle = state.vehicles[id];
    if (!vehicle || vehicle.status !== "Waiting for Reindeer")
      return alert("Only vehicles waiting for Reindeer can be delivered.");
    if (
      !confirm(
        `Mark ${vehicle.carNumber} in spot ${vehicle.parkingSpot} as delivered?`,
      )
    )
      return;
    const latestVehicle = (await firebase.database().ref(`${eventPath("vehicles")}/${id}`).once("value")).val();
    const latestBags = bagsFor(id, (await firebase.database().ref(eventPath("bags")).once("value")).val() || {});
    if (!readyForReindeer(latestVehicle, latestBags)) return alert("This ticket has incomplete or missing bags.");
    const claim = await firebase.database().ref(`${eventPath("vehicles")}/${id}`).transaction(v => {
      if (!v || v.status !== "Waiting for Reindeer") return;
      v.status = "Delivering";
      return v;
    }, undefined, false);
    if (!claim.committed) return alert("This ticket was already delivered or changed on another device.");
    const deliveryRef = firebase.database().ref(eventPath("deliveries")).push();
    const activityRef = firebase.database().ref(eventPath("activity")).push();
    const delivered = {
      ...vehicle,
      vehicleId: id,
      deliveredAt: serverTime(),
      deliveredBy: state.user.uid,
      deliveredByName: state.user.displayName || state.user.email || "Reindeer",
    };
    const updates = {};
    updates[`${eventPath("deliveries")}/${deliveryRef.key}`] = delivered;
    if ((await firebase.database().ref(`eventDirectory/${state.eventId}`).once("value")).exists())
      updates[`eventDirectory/${state.eventId}/delivered`] = firebase.database.ServerValue.increment(1);
    latestBags.forEach(bag => { updates[`${eventPath("bags")}/${bag.id}/archived`] = true; updates[`${eventPath("bags")}/${bag.id}/archivedAt`] = serverTime(); });
    updates[`${eventPath("vehicles")}/${id}`] = null;
    updates[`${eventPath("spotIndex")}/${vehicle.parkingSpot}`] = null;
    updates[`${eventPath("carIndex")}/${vehicle.carNumber}`] = null;
    updates[`${eventPath("activity")}/${activityRef.key}`] = activity(
      "Marked as delivered",
      { id, ...vehicle },
      "Delivered",
    );
    await write(firebase.database().ref().update(updates));
    localStorage.setItem(
      `renewalLastDelivery:${state.eventId}`,
      deliveryRef.key,
    );
    closeModal();
    renderDeliveryUndo();
  }

  function renderDeliveryUndo() {
    const container = document.getElementById("deliveryUndo");
    if (!container || !state.eventId) return;
    const id = localStorage.getItem(`renewalLastDelivery:${state.eventId}`);
    const delivery = id && state.deliveries[id];
    container.innerHTML = delivery
      ? `<div class="alert success">Last delivery: <strong>${esc(delivery.carNumber)}</strong> from spot ${esc(delivery.parkingSpot)}. <button class="button ghost small" onclick="Renewal.undoDelivery('${esc(id)}')">Undo delivery</button></div>`
      : "";
  }

  async function undoDelivery(deliveryId) {
    const delivery = state.deliveries[deliveryId];
    if (!delivery)
      return alert("That delivery is no longer available to undo.");
    const occupied = Object.values(state.vehicles).some(
      (vehicle) => String(vehicle.parkingSpot) === String(delivery.parkingSpot),
    );
    if (occupied)
      return alert(
        `Spot ${delivery.parkingSpot} is occupied, so this delivery cannot be restored.`,
      );
    if (!confirm(`Restore ${delivery.carNumber} to active vehicles?`)) return;
    const { vehicleId, deliveredAt, deliveredBy, deliveredByName, ...vehicle } =
      delivery;
    const restoreBags = bagsFor(vehicleId, (await firebase.database().ref(eventPath("bags")).once("value")).val() || {});
    const activityRef = firebase.database().ref(eventPath("activity")).push();
    const updates = {};
    restoreBags.forEach(bag => { updates[`${eventPath("bags")}/${bag.id}/archived`] = false; updates[`${eventPath("bags")}/${bag.id}/archivedAt`] = null; });
    updates[`${eventPath("vehicles")}/${vehicleId}`] = vehicle;
    updates[`${eventPath("deliveries")}/${deliveryId}`] = null;
    if ((await firebase.database().ref(`eventDirectory/${state.eventId}`).once("value")).exists())
      updates[`eventDirectory/${state.eventId}/delivered`] = firebase.database.ServerValue.increment(-1);
    updates[`${eventPath("spotIndex")}/${vehicle.parkingSpot}`] = vehicleId;
    updates[`${eventPath("carIndex")}/${vehicle.carNumber}`] = vehicleId;
    updates[`${eventPath("activity")}/${activityRef.key}`] = activity(
      "Delivery undone",
      { id: vehicleId, ...vehicle },
    );
    await write(firebase.database().ref().update(updates));
    localStorage.removeItem(`renewalLastDelivery:${state.eventId}`);
    renderDeliveryUndo();
  }

  async function adminRemoveVehicle(id) {
    const vehicle = state.vehicles[id];
    if (!vehicle || currentRole !== "admin") return;
    if (
      !confirm(
        `ADMIN REMOVE: Remove ${vehicle.carNumber} from the active event? This is separate from delivery.`,
      )
    )
      return;
    const freshBags = bagsFor(id, (await firebase.database().ref(eventPath("bags")).once("value")).val() || {});
    const removalRef = firebase.database().ref(eventPath("removed")).push();
    const activityRef = firebase.database().ref(eventPath("activity")).push();
    const removed = {
      ...vehicle,
      vehicleId: id,
      removedAt: serverTime(),
      removedBy: state.user.uid,
      removedByName:
        state.user.displayName || state.user.email || "Administrator",
    };
    const updates = {};
    updates[`${eventPath("removed")}/${removalRef.key}`] = removed;
    freshBags.forEach(bag => { updates[`${eventPath("bags")}/${bag.id}/archived`] = true; updates[`${eventPath("bags")}/${bag.id}/archivedAt`] = serverTime(); });
    updates[`${eventPath("vehicles")}/${id}`] = null;
    updates[`${eventPath("spotIndex")}/${vehicle.parkingSpot}`] = null;
    updates[`${eventPath("carIndex")}/${vehicle.carNumber}`] = null;
    updates[`${eventPath("activity")}/${activityRef.key}`] = activity(
      "Administrator removed vehicle",
      { id, ...vehicle },
    );
    await write(firebase.database().ref().update(updates));
    closeModal();
  }

  async function restoreRemoval(removalId) {
    const removed = state.removed[removalId];
    if (!removed || currentRole !== "admin") return;
    const occupied = Object.values(state.vehicles).some(
      (vehicle) => String(vehicle.parkingSpot) === String(removed.parkingSpot),
    );
    if (occupied)
      return alert(
        `Spot ${removed.parkingSpot} is occupied. Change that vehicle first.`,
      );
    const { vehicleId, removedAt, removedBy, removedByName, ...vehicle } =
      removed;
    const restoreBags = bagsFor(vehicleId, (await firebase.database().ref(eventPath("bags")).once("value")).val() || {});
    const activityRef = firebase.database().ref(eventPath("activity")).push();
    const updates = {};
    restoreBags.forEach(bag => { updates[`${eventPath("bags")}/${bag.id}/archived`] = false; updates[`${eventPath("bags")}/${bag.id}/archivedAt`] = null; });
    updates[`${eventPath("vehicles")}/${vehicleId}`] = vehicle;
    updates[`${eventPath("removed")}/${removalId}`] = null;
    updates[`${eventPath("spotIndex")}/${vehicle.parkingSpot}`] = vehicleId;
    updates[`${eventPath("carIndex")}/${vehicle.carNumber}`] = vehicleId;
    updates[`${eventPath("activity")}/${activityRef.key}`] = activity(
      "Administrator removal undone",
      { id: vehicleId, ...vehicle },
    );
    await write(firebase.database().ref().update(updates));
  }


  function renderGiftWrapPage() {
    renderAppShell(
      "Gift Wrap Tracker",
      `
      <div class="page-heading">
        <a class="back-link prominent-back" href="${pageFile("wrapper.html")}">← Wrapper List (optional)</a>
        <h2>Gift Wrap Tracker</h2>
        <p>Bags are registered at payment. Receive bags individually. Choose No Wrap This Bag only for the selected bag. Finished bags are held until every expected bag is accounted for, then the ticket is ready for Reindeer.</p>
      </div>

      <div class="wrap-toolbar">
        <label class="search-wrap"><span>⌕</span><input class="input" id="wrapSearch" type="search" placeholder="Search ticket # or spot #" oninput="Renewal.setWrapSearch(this.value)"></label>
        <span class="wrap-search-hint">Sort each column independently using its menu.</span>
      </div>
      <div class="metrics-grid wrap-metrics" id="wrapMetrics"></div>

      <section class="wrap-setup" hidden><div id="wrapSetupList"></div></section>

      <div class="wrap-columns">
        <section class="wrap-column"><h3>Still Shopping <span id="stillShoppingCount">0</span></h3><label class="wrap-column-sort">Sort <select aria-label="Sort Still Shopping bags" onchange="Renewal.setWrapSort('still-shopping',this.value)"><option value="column">Time in this column</option><option value="total">Total family wait</option><option value="ticket">Ticket number</option></select></label><div class="bag-list" id="stillShoppingBags"></div></section>
        <section class="wrap-column">
          <h3>Waiting <span id="waitingCount">0</span></h3><label class="wrap-column-sort">Sort <select aria-label="Sort Waiting bags" onchange="Renewal.setWrapSort('waiting',this.value)"><option value="column">Time in this column</option><option value="total">Total family wait</option><option value="ticket">Ticket number</option></select></label>
          <div class="bag-list" id="waitingBags"></div>
        </section>
        <section class="wrap-column">
          <h3>In Progress <span id="activeCount">0</span></h3><label class="wrap-column-sort">Sort <select aria-label="Sort In Progress bags" onchange="Renewal.setWrapSort('active',this.value)"><option value="column">Time in this column</option><option value="total">Total family wait</option><option value="ticket">Ticket number</option></select></label>
          <div class="bag-list" id="activeBags"></div>
        </section>
        <section class="wrap-column">
          <h3>Completed / Held <span id="completedCount">0</span></h3><label class="wrap-column-sort">Sort <select aria-label="Sort Completed Held bags" onchange="Renewal.setWrapSort('completed',this.value)"><option value="column">Time in this column</option><option value="total">Total family wait</option><option value="ticket">Ticket number</option></select></label>
          <div class="bag-list" id="completedBags"></div>
        </section>
      </div>

      <details class="panel archive-panel">
        <summary>Archived Tickets <span id="archivedCount">0</span></summary>
        <label class="wrap-column-sort">Sort <select aria-label="Sort archived tickets" onchange="Renewal.setWrapSort('archived',this.value)"><option value="column">Archived time</option><option value="total">Total family wait</option><option value="ticket">Ticket number</option></select></label>
        <div class="bag-list" id="archivedBags"></div>
      </details>

      <div id="modalRoot"></div>
    `,
      "list",
    );
    renderWrapData();
  }

  function setWrapSearch(value) {
    state.wrapSearch = String(value || "").trim().toLowerCase();
    renderWrapData();
  }
  function setWrapSort(column, mode) {
    if (!["still-shopping", "waiting", "active", "completed", "archived"].includes(column)) return;
    state.wrapSort[column] = ["column", "total", "ticket"].includes(mode) ? mode : "column";
    renderWrapData();
  }

  function renderWrapData() {
    const setup = document.getElementById("wrapSetupList");
    if (!setup) return;
    const waitingSetup = [];
    setup.innerHTML = waitingSetup.length
      ? waitingSetup.map(vehicleCard).join("")
      : `<div class="empty-state">No vehicles are waiting for a bag number.</div>`;
    const bags = Object.entries(state.bags).map(([id, bag]) => ({ id, ...bag }));
    const matches = bag => !state.wrapSearch ||
      String(bag.carNumber || "").toLowerCase().includes(state.wrapSearch) ||
      String(bag.parkingSpot || "").toLowerCase().includes(state.wrapSearch);
    const sortWrap = (a, b, column) => {
      const mode = state.wrapSort[column] || "column";
      const vehicleA = state.vehicles[a.vehicleId] || {};
      const vehicleB = state.vehicles[b.vehicleId] || {};
      if (mode === "ticket") return String(a.carNumber || "").localeCompare(String(b.carNumber || ""), undefined, { numeric: true });
      if (mode === "total") return Number(vehicleA.parkedAt || a.parkedAt || a.createdAt || 0) - Number(vehicleB.parkedAt || b.parkedAt || b.createdAt || 0);
      const entered = bag => column === "waiting" ? (bag.receivedAt || bag.createdAt) :
        column === "active" ? (bag.assignedAt || bag.receivedAt || bag.createdAt) :
          column === "completed" ? (bag.completedAt || bag.createdAt) : bag.createdAt;
      return Number(entered(a) || 0) - Number(entered(b) || 0);
    };
    ["still-shopping", "waiting", "active"].forEach((status) => {
      const items = bags
        .filter((bag) => bag.status === status && !bag.archived && matches(bag))
        .sort((a, b) => sortWrap(a, b, status));
      const prefix = status === "still-shopping" ? "stillShopping" : status;
      const target = document.getElementById(`${prefix}Bags`);
      const count = document.getElementById(`${prefix}Count`);
      if (count) count.textContent = items.length;
      if (target)
        target.innerHTML = items.length
          ? items.map(bagCard).join("")
          : `<div class="empty-state" style="padding:18px 8px">Empty</div>`;
    });
    // One summary per ticket when every bag is accounted for. A mixed ticket
    // may contain both wrapped and No Wrap bags; do not show separate cards.
    const completed = bags.filter(bag => finalBagStatuses.has(bag.status) && !bag.archived && matches(bag));
    const completedGroups = groupBagsByVehicle(completed);
    completedGroups.sort((a, b) => sortWrap(a.bags[0], b.bags[0], "completed"));
    const completedCards = completedGroups.flatMap(group => {
      const vehicle = state.vehicles[group.vehicleId];
      const allVehicleBags = bags.filter(bag => bag.vehicleId === group.vehicleId && !bag.archived);
      const allReady = allVehicleBags.length > 0 &&
        allVehicleBags.every(bag => finalBagStatuses.has(bag.status)) &&
        (vehicle ? allVehicleBags.length === Number(vehicle.bagCount) : true);
      return allReady ? [completedVehicleCard({ ...group, bags: allVehicleBags })] : group.bags.map(bagCard);
    });
    const completedTarget = document.getElementById("completedBags");
    const completedCount = document.getElementById("completedCount");
    if (completedCount) completedCount.textContent = completedCards.length;
    if (completedTarget) completedTarget.innerHTML = completedCards.length
      ? completedCards.join("") : `<div class="empty-state" style="padding:18px 8px">Empty</div>`;

    const archivedGroups = groupBagsByVehicle(bags.filter(bag => bag.archived && matches(bag)));
    archivedGroups.sort((a, b) => sortWrap(a.bags[0], b.bags[0], "archived"));
    const archivedTarget = document.getElementById("archivedBags");
    const archivedCount = document.getElementById("archivedCount");
    if (archivedCount) archivedCount.textContent = archivedGroups.length;
    if (archivedTarget) archivedTarget.innerHTML = archivedGroups.length
      ? archivedGroups.map(group => completedVehicleCard(group, true)).join("")
      : `<div class="empty-state compact">No archived tickets.</div>`;

    // Arrange long bag lists in two columns when four or more cards exist.
    ["stillShoppingBags", "waitingBags", "activeBags", "completedBags", "archivedBags"].forEach(id => {
      const list = document.getElementById(id);
      if (list) list.classList.toggle("multi-bag", list.querySelectorAll(".bag-card").length > 3);
    });

    const finishedBags = bags.filter(
      (bag) => bag.status === "completed" && Number(bag.completedAt),
    );
    const bagDurations = finishedBags
      .map((bag) => Number(bag.completedAt) - Number(bag.assignedAt))
      .filter((value) => Number.isFinite(value) && value >= 0);
    const avgBag = bagDurations.length
      ? bagDurations.reduce((sum, value) => sum + value, 0) /
      bagDurations.length
      : 0;
    const metrics = document.getElementById("wrapMetrics");
    if (metrics)
      metrics.innerHTML =
        metric("Completed Bags", finishedBags.length) +
        metric(
          "Average Bag Time",
          avgBag ? formatMs(avgBag) : "—",
        ) +
        metric(
          "Active Bags",
          bags.filter((bag) => bag.status === "active").length,
        ) +
        metric("Archived Vehicles", archivedGroups.length);
  }

  function groupBagsByVehicle(bags) {
    const groups = new Map();
    bags.forEach((bag) => {
      const key = bag.vehicleId || `unknown-${bag.carNumber}`;
      if (!groups.has(key))
        groups.set(key, {
          vehicleId: bag.vehicleId || "",
          carNumber: bag.carNumber,
          parkingSpot: bag.parkingSpot,
          bags: [],
        });
      groups.get(key).bags.push(bag);
    });
    return [...groups.values()].sort(
      (a, b) =>
        Math.max(
          ...b.bags.map((item) =>
            Number(item.completedAt || item.archivedAt || 0),
          ),
        ) -
        Math.max(
          ...a.bags.map((item) =>
            Number(item.completedAt || item.archivedAt || 0),
          ),
        ),
    );
  }

  function completedVehicleCard(group, archived = false) {
    const wrapped = group.bags.filter(bag => bag.status === "completed").length;
    const noWrap = group.bags.filter(bag => bag.status === "no-wrap").length;
    const times = group.bags.filter(bag => bag.status === "completed")
      .map(bag => Number(bag.completedAt) - Number(bag.assignedAt))
      .filter(ms => Number.isFinite(ms) && ms >= 0);
    const average = times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0;
    return `<article class="bag-card completed-summary" data-ticket="${esc(group.vehicleId)}"
      onmouseenter="Renewal.highlightTicket(this.dataset.ticket,true)"
      onmouseleave="Renewal.highlightTicket(this.dataset.ticket,false)">
      <div class="bag-banner completed">${archived ? "Archived Ticket" : "Bags Accounted For · Ready for Reindeer"}</div>
      <strong class="bag-ticket">Ticket ${esc(group.carNumber)}</strong>
      <div>Spot ${esc(group.parkingSpot)} · ${group.bags.length} bags total</div>
      <div class="bag-summary-counts"><strong>${wrapped} wrapped</strong><strong>${noWrap} No Wrap</strong></div>
       <div class="wrap-card-timers">Total wait ${timerMarkup(state.vehicles[group.vehicleId]?.parkedAt || group.bags[0]?.parkedAt || group.bags[0]?.createdAt)} · Ready for ${timerMarkup(Math.max(...group.bags.map(b => Number(b.completedAt || b.createdAt || 0))))}</div>
       <small>${average ? `Average wrap time ${formatMs(average)}` : "No bags required wrapping"}</small>
       ${!archived && ["wrapper", "admin"].includes(currentRole) ? `<button type="button" class="button secondary small full" onclick="Renewal.archiveCompletedWrap('${esc(group.vehicleId)}')">Archive Ticket from Tracker</button>` : ""}
    </article>`;
  }

  function bagCard(bag) {
    const names = { "still-shopping": "Still Shopping", waiting: "Waiting · Workstation Needed", active: `Workstation ${esc(bag.workStation || "")}`, completed: "Wrapped · Held", "no-wrap": "No Wrap · Held" };
    return `<button type="button" class="bag-card" data-ticket="${esc(bag.vehicleId)}" style="text-align:left;width:100%" onmouseenter="Renewal.highlightTicket(this.dataset.ticket,true)" onmouseleave="Renewal.highlightTicket(this.dataset.ticket,false)" onfocus="Renewal.highlightTicket(this.dataset.ticket,true)" onblur="Renewal.highlightTicket(this.dataset.ticket,false)" onclick="Renewal.openBag('${esc(bag.id)}')"><div class="bag-banner ${esc(bag.status)}">${names[bag.status] || esc(bag.status)}</div><strong>Bag ${esc(bag.bagIndex)}/${esc(bag.bagMax)}</strong><div class="bag-ticket">Ticket ${esc(bag.carNumber)}</div><div>Spot ${esc(bag.parkingSpot)}</div><div class="wrap-card-timers">In column: ${timerMarkup(bag.status === "waiting" ? (bag.receivedAt || bag.createdAt) : bag.status === "active" ? (bag.assignedAt || bag.receivedAt || bag.createdAt) : bag.status === "still-shopping" ? bag.createdAt : bag.completedAt)}<div>Total: ${timerMarkup(state.vehicles[bag.vehicleId]?.parkedAt || bag.parkedAt || bag.createdAt)} · In vehicle status: ${timerMarkup(state.vehicles[bag.vehicleId]?.statusChangedAt || state.vehicles[bag.vehicleId]?.parkedAt || bag.parkedAt || bag.createdAt)}</div></div></button>`;
  }

  function openWrapSetup(vehicleId) {
    const vehicle = state.vehicles[vehicleId];
    if (!vehicle) return;
    // INJECTED HTML -> Add Bag Number modal on pages/giftWrap.html.
    document.getElementById("modalRoot").innerHTML = modal(
      "Add Bag Number",
      `
      <div class="alert">
        Ticket <strong>${esc(vehicle.carNumber)}</strong> · Spot ${esc(vehicle.parkingSpot)}<br>
        This creates one tracker card per bag.
      </div>
      <form onsubmit="Renewal.createBags(event,'${esc(vehicleId)}')">
        <div class="field">
          <label>Total number of bags</label>
          <input class="input" type="number" name="bagCount" min="1" max="25" required autofocus>
        </div>
        <div class="modal-actions">
          <button type="button" class="button secondary" onclick="Renewal.closeModal()">Cancel</button>
          <button class="button" type="submit">Create Bag Trackers</button>
        </div>
      </form>`,
    );
    openModalElement();
  }

  async function createBags(event, vehicleId) {
    event.preventDefault();
    const vehicle = state.vehicles[vehicleId];
    const count = Number(new FormData(event.currentTarget).get("bagCount"));
    if (!vehicle || vehicle.status !== "Wrapping" || vehicle.bagCount)
      return alert(
        "Bag trackers were already created or this vehicle is no longer wrapping.",
      );
    if (!Number.isInteger(count) || count < 1 || count > 25)
      return alert("Enter between 1 and 25 bags.");
    const updates = {};
    updates[`${eventPath("vehicles")}/${vehicleId}/bagCount`] = count;
    updates[`${eventPath("vehicles")}/${vehicleId}/completedBagCount`] = 0;
    for (let index = 1; index <= count; index += 1) {
      const ref = firebase.database().ref(eventPath("bags")).push();
      updates[`${eventPath("bags")}/${ref.key}`] = {
        vehicleId,
        carNumber: vehicle.carNumber,
        parkingSpot: vehicle.parkingSpot,
        parkedAt: vehicle.parkedAt,
        bagIndex: index,
        bagMax: count,
        status: "waiting",
        wrapped: false,
        workStation: "",
        createdAt: serverTime(),
      };
    }
    const activityRef = firebase.database().ref(eventPath("activity")).push();
    updates[`${eventPath("activity")}/${activityRef.key}`] = activity(
      `Created ${count} bag trackers`,
      { id: vehicleId, ...vehicle },
    );
    await write(firebase.database().ref().update(updates));
    closeModal();
  }

  function openBag(id) {
    const bag = state.bags[id];
    if (!bag) return;
    const done = finalBagStatuses.has(bag.status);
    document.getElementById("modalRoot").innerHTML = modal(`Bag ${bag.bagIndex} of ${bag.bagMax}`, `
      <div class="alert">Ticket ${esc(bag.carNumber)} · Spot ${esc(bag.parkingSpot)} · ${esc(bag.status)}</div>
      ${bag.status === "still-shopping" ? `<button class="button success full" onclick="Renewal.receiveBag('${esc(id)}')">Receive Bag at Wrapping</button>` : ""}
      ${!done && bag.status !== "still-shopping" ? `<form onsubmit="Renewal.saveBag(event,'${esc(id)}')"><div class="field"><label>Workstation #</label><input class="input" name="workStation" value="${esc(bag.workStation || "")}" placeholder="Assign workstation"></div><button class="button full" type="submit">Save Workstation</button></form><button class="button success full" onclick="Renewal.completeBag('${esc(id)}')" ${bag.workStation ? "" : "disabled"}>Mark Bag Wrapped</button><button class="button secondary full" onclick="Renewal.noWrapBag('${esc(id)}')">No Wrap This Bag</button>` : ""}
      ${done ? `<div class="alert success">This bag is accounted for. The ticket will move to Reindeer when all bags are ready.</div>` : ""}
      <button class="button secondary full" onclick="Renewal.closeModal()">Close</button>`);
    openModalElement();
  }
  async function receiveBag(id) {
    if (!["wrapper", "admin"].includes(currentRole)) return;
    const bag = state.bags[id];
    if (!bag || bag.status !== "still-shopping") return;
    const result = await firebase.database().ref(`${eventPath("bags")}/${id}`).transaction(v => {
      if (!v || v.status !== "still-shopping") return;
      v.status = "waiting"; v.receivedAt = Date.now(); v.receivedBy = state.user.uid; return v;
    }, undefined, false);
    if (!result.committed) return alert("This bag was already received.");
    const bagMap = (await firebase.database().ref(eventPath("bags")).once("value")).val() || {};
    const latestBags = bagsFor(bag.vehicleId, bagMap);
    const vehicleRef = firebase.database().ref(`${eventPath("vehicles")}/${bag.vehicleId}`);
    const previous = (await vehicleRef.once("value")).val();
    if (previous && latestBags.length === Number(previous.bagCount) &&
      latestBags.every(item => item.status !== "still-shopping") && previous.status === "Shopping") {
      const moved = await vehicleRef.transaction(v => {
        if (!v || v.status !== "Shopping") return;
        v.status = "Wrapping";
        v.shoppingComplete = true;
        v.statusChangedAt = Date.now();
        return v;
      }, undefined, false);
      if (moved.committed) await appendStatusHistory(bag.vehicleId, "Shopping", "Wrapping");
    }
    closeModal();
    await checkWrapCompletion(bag.vehicleId);
  }
  async function noWrapBag(id) {
    if (!["wrapper", "admin"].includes(currentRole)) return;
    const bag = state.bags[id];
    if (!bag || !["waiting", "active"].includes(bag.status)) return;
    const result = await firebase.database().ref(`${eventPath("bags")}/${id}`).transaction(v => {
      if (!v || !["waiting", "active"].includes(v.status)) return;
      v.status = "no-wrap"; v.wrapped = false; v.completedAt = Date.now(); v.completedBy = state.user.uid; return v;
    }, undefined, false);
    if (!result.committed) return alert("Bag already changed.");
    closeModal(); await checkWrapCompletion(bag.vehicleId);
  }

  async function saveBag(event, id) {
    event.preventDefault();
    if (!["wrapper", "admin"].includes(currentRole)) return;
    const bag = state.bags[id];
    if (!bag || !["waiting", "active"].includes(bag.status)) return;
    const workStation = String(
      new FormData(event.currentTarget).get("workStation") || "",
    ).trim();
    const updates = { workStation, status: workStation ? "active" : "waiting" };
    if (workStation && !bag.assignedAt) updates.assignedAt = serverTime();
    await write(
      firebase
        .database()
        .ref(`${eventPath("bags")}/${id}`)
        .update(updates),
    );
    closeModal();
  }

  async function completeBag(id) {
    if (!["wrapper", "admin"].includes(currentRole)) return;
    const bag = state.bags[id];
    if (!bag || bag.status !== "active" || !bag.workStation) return alert("Assign this bag to a workstation first.");
    const result = await firebase.database().ref(`${eventPath("bags")}/${id}`).transaction(v => {
      if (!v || v.status !== "active" || !v.workStation) return;
      v.status = "completed"; v.wrapped = true; v.completedAt = Date.now(); v.completedBy = state.user.uid; return v;
    }, undefined, false);
    if (!result.committed) return alert("This bag already changed on another device.");
    closeModal(); await checkWrapCompletion(bag.vehicleId);
  }

  async function checkWrapCompletion(vehicleId) {
    const [bagSnapshot, vehicleSnapshot] = await Promise.all([
      firebase.database().ref(eventPath("bags")).once("value"),
      firebase.database().ref(`${eventPath("vehicles")}/${vehicleId}`).once("value")
    ]);
    const vehicle = vehicleSnapshot.val();
    if (!vehicle) return;
    const bags = bagsFor(vehicleId, bagSnapshot.val() || {});
    const completed = bags.filter(b => finalBagStatuses.has(b.status)).length;
    await write(firebase.database().ref(`${eventPath("vehicles")}/${vehicleId}/completedBagCount`).set(completed));
    if (readyForReindeer(vehicle, bags) && ["Shopping", "Wrapping"].includes(vehicle.status)) {
      const tx = await firebase.database().ref(`${eventPath("vehicles")}/${vehicleId}`).transaction(v => {
        if (!v || !["Shopping", "Wrapping"].includes(v.status) || !v.shoppingComplete || Number(v.bagCount) !== bags.length) return;
        v.status = "Waiting for Reindeer";
        v.statusChangedAt = Date.now();
        return v;
      }, undefined, false);
      if (tx.committed) await appendStatusHistory(vehicleId, vehicle.status, "Waiting for Reindeer");
    }
  }

  function highlightTicket(vehicleId, on) {
    document.querySelectorAll("[data-ticket]").forEach(element => {
      if (element.dataset.ticket === vehicleId) element.classList.toggle("ticket-highlight", on);
    });
  }

  async function appendStatusHistory(id, from, status) {
    const ref = firebase.database().ref(`${eventPath("statusHistory")}/${id}`).push();
    await write(ref.set({ from, status, at: serverTime(), by: state.user.uid }));
  }

  // Family requests gifts without waiting for wrapping. Count every expected
  // bag and preserve work already completed. This is a ticket-wide choice;
  // the separate "No Wrap This Bag" action remains per bag.
  async function dontWantWrapping(vehicleId) {
    if (!["wrapper", "admin"].includes(currentRole)) return;
    const vehicleRef = firebase.database().ref(`${eventPath("vehicles")}/${vehicleId}`);
    const vehicle = (await vehicleRef.once("value")).val();
    if (!vehicle || !["Shopping", "Wrapping"].includes(vehicle.status))
      return alert("This ticket has already moved to the next stage or is unavailable.");
    if (!confirm(`Send ticket ${vehicle.carNumber} to Reindeer without more wrapping? Already wrapped gifts stay wrapped. Every unfinished bag will be marked No Wrap.`)) return;
    const snapshot = (await firebase.database().ref(eventPath("bags")).once("value")).val() || {};
    const bags = bagsFor(vehicleId, snapshot);
    if (!Number(vehicle.bagCount) || bags.length !== Number(vehicle.bagCount))
      return alert("The expected bag count does not match. Ask registration or an administrator to review this ticket.");
    const updates = {};
    for (const bag of bags) {
      if (finalBagStatuses.has(bag.status)) continue;
      updates[`${eventPath("bags")}/${bag.id}/status`] = "no-wrap";
      updates[`${eventPath("bags")}/${bag.id}/wrapped`] = false;
      updates[`${eventPath("bags")}/${bag.id}/workStation`] = null;
      updates[`${eventPath("bags")}/${bag.id}/completedAt`] = serverTime();
      updates[`${eventPath("bags")}/${bag.id}/completedBy`] = state.user.uid;
    }
    updates[`${eventPath("vehicles")}/${vehicleId}/status`] = "Waiting for Reindeer";
    updates[`${eventPath("vehicles")}/${vehicleId}/shoppingComplete`] = true;
    updates[`${eventPath("vehicles")}/${vehicleId}/completedBagCount`] = bags.length;
    updates[`${eventPath("vehicles")}/${vehicleId}/statusChangedAt`] = serverTime();
    const current = (await vehicleRef.once("value")).val();
    if (current?.status !== vehicle.status || Number(current?.bagCount) !== Number(vehicle.bagCount))
      return alert("This ticket changed on another device. Reopen it and try again.");
    await write(firebase.database().ref().update(updates));
    await appendStatusHistory(vehicleId, vehicle.status, "Waiting for Reindeer");
    closeModal();
  }

  async function archiveCompletedWrap(vehicleId) {
    const bags = Object.entries(state.bags).filter(
      ([, bag]) =>
        bag.vehicleId === vehicleId &&
        finalBagStatuses.has(bag.status) &&
        !bag.archived,
    );
    const vehicle = state.vehicles[vehicleId];
    if (!bags.length || (vehicle && bags.length !== Number(vehicle.bagCount)))
      return alert("Finish all expected bags before archiving the ticket.");
    if (
      !confirm(
        `Archive the completed gift-wrap card for ticket ${bags[0][1].carNumber}?`,
      )
    )
      return;
    const updates = {};
    bags.forEach(([bagId]) => {
      updates[`${eventPath("bags")}/${bagId}/archived`] = true;
      updates[`${eventPath("bags")}/${bagId}/archivedAt`] = serverTime();
      updates[`${eventPath("bags")}/${bagId}/archivedBy`] = state.user.uid;
    });
    await write(firebase.database().ref().update(updates));
  }

  function adminLaunchers(activeFile) {
    const items = [
      ["admin-page.html", "▮", "Live Operations", "Current totals, statuses, and activity"],
      ["analytics.html", "◫", "Statistics & Analytics", "Timing, throughput, and gift-wrap data"],
      ["admin-tools.html", "⚙", "Administrative Tools", "Users, synchronization, and events"]
    ];
    return `<div class="admin-launcher-grid">${items.map(([file, icon, title, detail]) =>
      `<a class="admin-launcher-card${file === activeFile ? " active" : ""}" href="${pageFile(file)}"><span>${icon}</span><strong>${esc(title)}</strong><small>${esc(detail)}</small></a>`
    ).join("")}</div>`;
  }

  // Dashboard controls are local UI state, never written to Firebase.
  const adminViewState = { view: "grid", search: "", status: "all", userSearch: "" };

  function adminJump(id) {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function renderAdminPage() {
    renderAppShell("Administrator", `
      <div class="admin-redesign admin-unified" id="admin-top">
        <header class="admin-dashboard-heading">
          <div><span class="admin-eyebrow">RENEWAL · CHRISTMAS STORE</span><h2>Event Operations</h2>
          <p>One workspace for parking, wrapping, volunteers, analytics and history.</p></div>
          <div class="admin-event-chip"><span>Active event</span><strong>${esc(state.eventId || APP.defaultEventId)}</strong></div>
        </header>
        <nav class="admin-section-nav" aria-label="Jump to dashboard section">
          <a href="#admin-parking">Parking</a><a href="#admin-wrap">Gift Wrap</a><a href="#admin-activity">Activity</a><a href="#admin-analytics">Analytics</a><a href="#admin-history">History</a><a href="#admin-people">Volunteers</a><a href="#admin-events">Events</a>
        </nav>
        <div class="admin-kpi-grid" id="adminKpis"></div>
        <section class="panel admin-shortcuts" aria-label="System shortcuts">
          <div class="admin-panel-heading"><h3>Quick actions</h3></div>
          <div class="admin-shortcut-row">
            <button type="button" class="button" onclick="Renewal.openAddVehicle()">＋ Add Vehicle</button>
            <button type="button" class="button ghost" onclick="Renewal.adminJump('admin-parking')">▦ Parking Master</button>
            <button type="button" class="button ghost" onclick="Renewal.adminJump('admin-wrap')">♢ Gift Wrap Tracker</button>
            <button type="button" class="button ghost" onclick="Renewal.createFreshEvent()">＋ Start Event</button>
            <button type="button" class="button ghost" onclick="Renewal.adminJump('admin-analytics')">▤ Analytics &amp; CSV</button>
            <button type="button" class="button ghost" onclick="Renewal.adminJump('admin-people')">♙ Manage Users</button>
          </div>
        </section>
        <div class="admin-primary-layout">
          <section id="admin-parking" class="panel admin-master-panel admin-section">
            <div class="admin-panel-heading"><div><h3>Parking Master</h3><p>Click an occupied vehicle to edit, or an empty spot to create a ticket.</p></div>
              <div class="admin-view-toggle" role="group" aria-label="Parking display">
                <button type="button" class="button small" id="adminGridToggle" onclick="Renewal.setAdminView('grid')">Grid</button>
                <button type="button" class="button small ghost" id="adminListToggle" onclick="Renewal.setAdminView('list')">List</button>
              </div>
            </div>
            <div class="admin-master-filters">
              <label class="admin-field">Status<select id="adminStatusFilter" class="select" onchange="Renewal.setAdminSpotStatus(this.value)"><option value="all">All statuses</option>${APP.statuses.map(status => `<option value="${esc(status)}">${esc(status)}</option>`).join("")}<option value="empty">Empty spots</option></select></label>
              <label class="admin-field admin-search-field">Search tickets and spots<input class="input" type="search" id="adminSpotSearch" placeholder="Ticket # or spot #" oninput="Renewal.setAdminSpotSearch(this.value)"></label>
            </div>
            <div class="admin-parking-summary" id="adminParkingSummary"></div>
            <div class="admin-master-results" id="adminMasterResults" aria-live="polite"></div>
          </section>
          <aside class="admin-side-stack">
            <section id="admin-activity" class="panel admin-activity-panel admin-section"><div class="admin-panel-heading"><h3>Recent Changes</h3><button class="admin-text-action" type="button" onclick="Renewal.openActivityHistory()">Full activity</button></div><div class="admin-activity-list" id="activityList"></div></section>
            <section class="panel admin-presence-panel"><div class="admin-panel-heading"><h3>Connection Status</h3><button class="admin-text-action" type="button" onclick="Renewal.adminJump('admin-people')">View volunteers</button></div><div id="adminPresenceSummary"></div></section>
            <section id="admin-events" class="panel admin-section"><div class="admin-panel-heading"><div><h3>Events &amp; Archives</h3><p>Start events, inspect previous events, export reports or delete archived events.</p></div><button class="button small" onclick="Renewal.createFreshEvent()">＋ Start Event</button></div><div class="event-list" id="eventList"></div></section>
          </aside>
        </div>

        <section id="admin-analytics" class="panel admin-section admin-analytics-panel"><div class="admin-panel-heading"><div><h3>Event Analytics</h3><p>Live stage times, active tickets, volunteer attendance and gift-wrap metrics.</p></div></div>
          <div class="metrics-grid analytics-metrics" id="analyticsMetrics"></div><h4>Time in Each Workflow Stage</h4><div class="analytics-status-list" id="analyticsStatusList"></div>
          <h4>Today’s Overview</h4><div class="today-grid" id="todayOverview"></div>
          <details class="admin-details-block"><summary>Volunteers Who Worked This Event</summary><button class="button ghost small" onclick="Renewal.loadUsersWorked()">Load recorded attendance</button><div class="device-list" id="workedUsersList"></div></details>
          <details class="admin-details-block" id="giftWrapAnalyticsPanel" ontoggle="Renewal.toggleGiftWrapAnalytics(this)"><summary>Gift Wrap Bag Analytics <small id="giftWrapLoadState">Open to load detailed statistics</small></summary><div class="metrics-grid" id="giftWrapMetrics"></div><div id="giftWrapDetails" class="analytics-status-list">${[["waiting", "Waiting for workstation"], ["active", "At workstation"], ["archived", "Archived tickets"]].map(([key, title]) => `<details ontoggle="Renewal.toggleGiftWrapAnalyticsList('${key}',this)"><summary class="analytics-status-row">${title}: <strong id="giftWrap${key[0].toUpperCase() + key.slice(1)}Count">0</strong></summary><div class="device-list" id="giftWrap${key[0].toUpperCase() + key.slice(1)}List"></div></details>`).join("")}</div></details>
        </section>
        <section id="admin-history" class="panel admin-section"><div class="admin-panel-heading"><div><h3>Delivered &amp; Removed History</h3><p>Restore tickets directly from the dashboard.</p></div><div class="admin-history-totals"><span>Delivered <strong id="deliveredMetric">0</strong></span><span>Admin removed <strong id="removedMetric">0</strong></span></div></div><div class="dashboard-grid"><section class="admin-history-list"><h4>Delivered</h4><div class="log-list" id="deliveryLog"></div></section>
        
        <section class="admin-history-list"><h4>Admin Removed</h4><div class="log-list" id="removedLog"></div></section></div></section>
        <section id="admin-people" class="panel admin-section admin-user-panel"><div class="admin-panel-heading"><div><h3>Users, Roles &amp; Synchronization</h3><p>Manage all recorded user profiles and current connections without leaving the page.</p></div><button type="button" class="button small ghost" onclick="Renewal.resetInstanceTracker()">Clear outdated connections</button></div><div id="syncSummary"></div><div class="device-list" id="deviceList"></div>
        <label class="admin-user-search">Search Users<input class="input" type="search" id="adminUserSearch" placeholder="Name or email" oninput="Renewal.setAdminUserSearch(this.value)"></label><div class="admin-user-table-wrap"><div id="adminDashboardUsers"></div></div><div class="admin-all-users"></section>
      </div>
      <div id="modalRoot"></div>
    `, "list");

    renderAdminData(); renderAdminToolsData(); renderAnalyticsData(); renderHistoryData(); renderWrapData();
    renderAdminDashboardPresence();
  }

  function setAdminView(view) {
    adminViewState.view = view === "list" ? "list" : "grid";
    renderAdminParking();
  }
  function setAdminSpotSearch(value) {
    adminViewState.search = String(value || "").trim().toLowerCase();
    renderAdminParking();
  }
  function setAdminSpotStatus(value) {
    adminViewState.status = value;
    renderAdminParking();
  }
  function setAdminUserSearch(value) {
    adminViewState.userSearch = String(value || "").trim().toLowerCase();
    renderAdminDashboardUsers();
  }

  function renderAdminParking() {
    const target = document.getElementById("adminMasterResults");
    if (!target) return;
    const status = adminViewState.status, search = adminViewState.search;
    const bySpot = new Map(Object.entries(state.vehicles).map(([id, v]) => [String(v.parkingSpot), { ...v, id }]));
    const matches = Array.from({ length: spotLimit() }, (_, i) => ({ spot: String(i + 1), vehicle: bySpot.get(String(i + 1)) })).filter(({ spot, vehicle }) => {
      if (status === "empty" && vehicle) return false;
      if (status !== "all" && status !== "empty" && vehicle?.status !== status) return false;
      if (status !== "all" && status !== "empty" && !vehicle) return false;
      return !search || spot.includes(search) || String(vehicle?.carNumber || "").toLowerCase().includes(search);
    });
    const occupied = matches.filter(item => !!item.vehicle);
    const gridBtn = document.getElementById("adminGridToggle"), listBtn = document.getElementById("adminListToggle");
    gridBtn?.classList.toggle("ghost", adminViewState.view !== "grid"); listBtn?.classList.toggle("ghost", adminViewState.view !== "list");
    gridBtn?.setAttribute("aria-pressed", String(adminViewState.view === "grid")); listBtn?.setAttribute("aria-pressed", String(adminViewState.view === "list"));
    const summary = document.getElementById("adminParkingSummary");
    if (summary) summary.textContent = adminViewState.view === "list" ? `${occupied.length} occupied vehicles listed · Switch to Grid to add to an empty spot` : `${matches.length} spots shown · ${occupied.length} occupied`;
    if (adminViewState.view === "list") {
      target.innerHTML = occupied.length ? `<div class="admin-list-table"><div class="admin-list-head"><span>Spot</span><span>Ticket</span><span>Status</span><span>Time</span></div>${occupied.sort((a, b) => Number(a.spot) - Number(b.spot)).map(({ spot, vehicle: v }) => `<button type="button" class="admin-list-row" onclick="Renewal.openVehicle('${esc(v.id)}')"><strong>#${esc(spot)}</strong><span>${esc(v.carNumber)}</span><span>${esc(v.status)}</span><span>${formatDuration(v.parkedAt)} total · ${formatDuration(v.statusChangedAt || v.parkedAt)} in status</span></button>`).join("")}</div>` : `<div class="empty-state compact">No occupied vehicles match the filters. Switch to Grid to add vehicles.</div>`;
      return;
    }
    target.innerHTML = matches.length ? `<div class="admin-parking-grid">${matches.map(({ spot, vehicle: v }) => `<button type="button" class="admin-parking-tile ${v ? `occupied status-${slug(v.status)}` : "empty"}" onclick="${v ? `Renewal.openVehicle('${esc(v.id)}')` : `Renewal.openAddVehicle('${spot}')`}"><span class="admin-tile-spot">Spot ${esc(spot)}</span>${v ? `<strong>#${esc(v.carNumber)}</strong><small>${esc(v.status)}</small><small>${formatDuration(v.parkedAt)} total</small><small>${formatDuration(v.statusChangedAt || v.parkedAt)} in status</small>` : `<strong class="admin-empty-plus">＋</strong><small>Add vehicle</small>`}</button>`).join("")}</div>` : `<div class="empty-state compact">No parking spots match these filters.</div>`;
  }

  function renderAdminDashboardUsers() {
    const target = document.getElementById("adminDashboardUsers");
    if (!target) return;
    const q = adminViewState.userSearch;
    const active = new Map(presenceSessions().map(item => [item.uid, item]));
    const users = Object.entries(state.users).filter(([, user]) => !q || `${user.displayName || ""} ${user.email || ""}`.toLowerCase().includes(q)).sort(([, a], [, b]) => String(a.displayName || a.email).localeCompare(String(b.displayName || b.email)));
    target.innerHTML = users.length ? `<div class="admin-user-head"><span>Volunteer</span><span>Roles</span><span>Presence</span><span>Action</span></div>${users.map(([uid, user]) => { const person = active.get(uid); const online = !!(person?.online && Date.now() - Number(person.lastSeen || 0) < 90000); const roles = APP.roles.filter(role => user.roles?.[role]).map(role => APP.roleLabels[role]); return `<div class="admin-user-table-row"><div class="admin-user-identity"><span class="user-avatar">${esc((user.displayName || user.email || "U").charAt(0).toUpperCase())}</span><span><strong>${esc(user.displayName || "Volunteer")}</strong><small>${esc(user.email || uid)}</small></span></div><div class="admin-role-pills">${roles.length ? roles.map(role => `<span>${esc(role)}</span>`).join("") : `<small>No roles</small>`}</div><div class="admin-presence-state ${online ? "online" : "offline"}">${online ? "● Online" : "○ Offline"}<small>${person?.lastSeen ? formatDate(person.lastSeen) : "Not active"}</small></div><button class="button ghost small" onclick="Renewal.openUserDetails('${esc(uid)}')">Manage</button></div>`; }).join("")}</div>` : `<div class="empty-state compact">No matching users.</div>`;
  }

  function renderAdminDashboardPresence() {
    const target = document.getElementById("adminPresenceSummary");
    if (!target) return;
    const people = presenceSessions();
    const online = people.filter(item => item.online && Date.now() - Number(item.lastSeen || 0) < 90000);
    target.innerHTML = `<div class="admin-presence-count"><strong>${online.length}</strong><span>volunteer${online.length === 1 ? "" : "s"} online<br><small>${state.connected ? "● Database connected" : "○ Database reconnecting"}</small></span></div><div class="admin-presence-names">${online.slice(0, 4).map(item => esc(item.displayName || item.email || "Volunteer")).join(" · ") || "No active connections"}${online.length > 4 ? ` · +${online.length - 4} more` : ""}</div>`;
    renderAdminDashboardUsers();
  }

  function renderAdminToolsPage() {
    renderAppShell(
      "Administrative Tools",
      `
      <div class="page-heading">
        <h2>Administrative Tools</h2>
        <p>Manage access, connected users, and event history in one place.</p>
      </div>

      ${adminLaunchers("admin-tools.html")}

      <div class="admin-tools-grid">
              <section class="panel wide">
          <div class="panel-heading"><div><h3>Events</h3><p>Start a new event or inspect and remove previous events.</p></div><button class="button" onclick="Renewal.createFreshEvent()">＋ Start Fresh Event</button></div>
          <div class="event-list" id="eventList"></div>
        </section>
        <section class="panel wide">
          <h3>System Shortcuts</h3>
          <div class="toolbar"><a class="button ghost" href="${pageFile("parkingmap.html")}">View All ${spotLimit()} Spots</a><a class="button ghost" href="${pageFile("removedCar.html")}">Delivered &amp; Removed History</a></div>
        </section>
        <section class="panel">
          <div class="panel-heading"><div><h3>Synchronization</h3><p>Each signed-in user appears once, showing their most recent role and page.</p></div><button class="button ghost small" onclick="Renewal.openInstances()">View All</button></div>
          <div id="syncSummary"></div>
          <div class="device-list" id="deviceList"></div>
        </section>
        <section class="panel">
          <h3>User Access</h3>
          <p class="admin-section-copy">Google users appear after signing in once. Select the roles each person may access.</p>
          <div class="user-admin-list" id="userList"></div>
        </section>
      </div>
      <div id="modalRoot"></div>
    `,
      "tools",
    );
    renderAdminToolsData();
  }

  function renderAdminToolsData() {
    renderPresence();
    renderUsers();
    renderEventList();
  }

  function averageDuration(items, endField) {
    const durations = items
      .map((item) => Number(item[endField]) - Number(item.parkedAt))
      .filter((value) => Number.isFinite(value) && value >= 0);
    return durations.length
      ? durations.reduce((sum, value) => sum + value, 0) / durations.length
      : 0;
  }

  function renderAnalyticsPage() {
    // INJECTED HTML -> pages/analytics.html.
    renderAppShell(
      "Analytics",
      `
      <div class="page-heading analytics-heading">
        <div>
          <h2>Event Analytics</h2>
          <p>Live timing and throughput for the active Christmas Store event.</p>
        </div>
        <div class="toolbar"><button class="button ghost" onclick="Renewal.downloadEventCsv()">Download Vehicle Times CSV</button><button class="button ghost" onclick="Renewal.downloadUsersCsv()">Download Volunteers Worked CSV</button></div>
      </div>

      ${adminLaunchers("analytics.html")}

      <section class="panel analytics-panel">
        <h3>Parking &amp; Family Workflow</h3>
        <div class="metrics-grid analytics-metrics" id="analyticsMetrics"></div>
      </section>

      <section class="panel analytics-panel">
        <h3>Average Time by Status (All Stage Visits)</h3>
        <p style="color:var(--muted);margin:6px 0 14px">Open a status to see every active car and how long it has been in that step. Vehicle cards continue to show total time since arrival.</p>
        <div class="analytics-status-list" id="analyticsStatusList"></div>
      </section>

      <section class="panel analytics-panel">
        <div class="panel-heading"><div><h3>Volunteers Who Worked This Event</h3><p>Shows accounts that connected during this event; this is attendance evidence, not verified shift hours.</p></div><button class="button ghost small" onclick="Renewal.loadUsersWorked()">Load Volunteers</button></div>
        <div id="workedUsersList" class="device-list"><div class="empty-state compact">Select Load Volunteers to view recorded connections.</div></div>
      </section>

      <section class="panel analytics-panel">
        <h3>Today’s Overview</h3>
        <div class="today-grid" id="todayOverview"></div>
      </section>

      <details class="panel analytics-panel" id="giftWrapAnalyticsPanel" ontoggle="Renewal.toggleGiftWrapAnalytics(this)">
        <summary style="cursor:pointer"><strong>Gift Wrap Bags</strong> <small id="giftWrapLoadState" style="display:block;color:var(--muted);margin-top:4px">Open to load this event’s gift-wrap data</small></summary>
        <div style="margin-top:18px">
          <div class="metrics-grid analytics-metrics" id="giftWrapMetrics"></div>
          <div class="analytics-status-list" id="giftWrapDetails">
            <details ontoggle="Renewal.toggleGiftWrapAnalyticsList('waiting',this)"><summary class="analytics-status-row" style="cursor:pointer"><span>Waiting for workstation</span><strong id="giftWrapWaitingCount">0</strong></summary><div class="device-list" id="giftWrapWaitingList"></div></details>
            <details ontoggle="Renewal.toggleGiftWrapAnalyticsList('active',this)"><summary class="analytics-status-row" style="cursor:pointer"><span>At workstation</span><strong id="giftWrapActiveCount">0</strong></summary><div class="device-list" id="giftWrapActiveList"></div></details>
            <details ontoggle="Renewal.toggleGiftWrapAnalyticsList('archived',this)"><summary class="analytics-status-row" style="cursor:pointer"><span>Archived completed vehicles</span><strong id="giftWrapArchivedCount">0</strong></summary><div class="device-list" id="giftWrapArchivedList"></div></details>
          </div>
        </div>
      </details>
    `,
      "stats",
    );
    renderAnalyticsData();
  }

  function renderAnalyticsData() {
    const metrics = document.getElementById("analyticsMetrics");
    if (!metrics) return;
    const vehicles = Object.values(state.vehicles);
    const delivered = Object.values(state.deliveries);
    const removed = Object.values(state.removed);
    const finished = [
      ...delivered.map((item) => ({ ...item, finishedAt: item.deliveredAt })),
      ...removed.map((item) => ({ ...item, finishedAt: item.removedAt })),
    ];
    const avgTotal = averageDuration(finished, "finishedAt");
    metrics.innerHTML =
      metric(
        "Average Parked Time (All)",
        avgTotal ? formatMs(avgTotal) : "—",
      ) +
      metric("Total Delivered", delivered.length) +
      metric("Currently Parked", vehicles.length) +
      metric("Empty Spots", spotLimit() - vehicles.length);

    const statusTimings = {};
    APP.statuses.forEach(status => statusTimings[status] = []);
    const endTimes = {};
    Object.values(state.deliveries).forEach(item => endTimes[item.vehicleId] = Number(item.deliveredAt));
    Object.values(state.removed).forEach(item => endTimes[item.vehicleId] = Number(item.removedAt));
    for (const [id, history] of Object.entries(state.statusHistory)) {
      const entries = Object.values(history || {}).filter(item => Number(item?.at))
        .sort((a, b) => Number(a.at) - Number(b.at));
      const vehicle = state.vehicles[id];
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const stage = entry.status;
        if (!statusTimings[stage]) continue;
        let until = Number(entries[i + 1]?.at || 0);
        if (!until && vehicle?.status === stage) until = Date.now();
        if (!until && endTimes[id]) until = endTimes[id];
        if (until >= Number(entry.at)) statusTimings[stage].push(until - Number(entry.at));
      }
    }
    const statusList = document.getElementById("analyticsStatusList");
    const openStatuses = new Set(
      Array.from(statusList?.querySelectorAll("details[open]") || []).map(
        (details) => details.dataset.status,
      ),
    );
    if (statusList)
      statusList.innerHTML = APP.statuses
        .map((status) => {
          const statusKey = slug(status);
          const matching = vehicles
            .filter(
              (vehicle) =>
                vehicle.status === status && Number(vehicle.statusChangedAt),
            )
            .sort(
              (a, b) =>
                Number(a.statusChangedAt) - Number(b.statusChangedAt),
            );
          const elapsed = statusTimings[status] || [];
          const average = elapsed.length ? elapsed.reduce((sum, ms) => sum + ms, 0) / elapsed.length : 0;
          const vehicleRows = matching.length
            ? matching
              .map(
                (vehicle) => `
                  <div class="device-item">
                    <strong>Car ${esc(vehicle.carNumber || "—")} · Spot ${esc(vehicle.parkingSpot || "—")}</strong>
                    <span>In ${esc(status)} for ${formatDuration(vehicle.statusChangedAt)}</span>
                    <small>Total parked time ${formatDuration(vehicle.parkedAt)} · Entered this status ${formatDate(vehicle.statusChangedAt)}</small>
                  </div>`,
              )
              .join("")
            : `<div class="empty-state compact">No cars are currently in ${esc(status)}.</div>`;
          return `
            <details class="status-${statusKey}" data-status="${statusKey}" ${openStatuses.has(statusKey) ? "open" : ""}>
              <summary class="analytics-status-row" style="cursor:pointer">
                <span><i aria-hidden="true"></i>${esc(status)} <small style="display:block;margin-left:20px;color:var(--muted)">${matching.length} active car${matching.length === 1 ? "" : "s"}</small></span>
                <strong>${elapsed.length ? `Avg ${formatMs(average)}` : "Avg —"} · ${elapsed.length} stage visit${elapsed.length === 1 ? "" : "s"}</strong>
              </summary>
              <div class="device-list" style="padding:10px 0 4px">${vehicleRows}</div>
            </details>`;
        })
        .join("");

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const activityToday = Object.values(state.activity).filter(
      (item) => Number(item.at) >= todayStart.getTime(),
    );
    const added = activityToday.filter(
      (item) => item.action === "Vehicle added",
    ).length;
    const deliveredToday = delivered.filter(
      (item) => Number(item.deliveredAt) >= todayStart.getTime(),
    ).length;
    const hours = activityToday.reduce((counts, item) => {
      const hour = new Date(Number(item.at)).getHours();
      counts[hour] = (counts[hour] || 0) + 1;
      return counts;
    }, {});
    const peakHour = Object.keys(hours).sort((a, b) => hours[b] - hours[a])[0];
    const peakLabel =
      peakHour === undefined
        ? "—"
        : new Intl.DateTimeFormat(undefined, { hour: "numeric" }).format(
          new Date(todayStart.getTime() + Number(peakHour) * 3600000),
        );
    document.getElementById("todayOverview").innerHTML =
      metric("Added", added) +
      metric("Delivered", deliveredToday) +
      metric("Peak Time", peakLabel);
    if (state.analyticsBagsEventId === state.eventId)
      renderGiftWrapAnalyticsData();
  }

  async function toggleGiftWrapAnalytics(details) {
    if (!details.open) return;
    if (state.analyticsBagsLoading) return;
    state.analyticsBagsLoading = true;
    const requestedEventId = state.eventId;
    const loadState = document.getElementById("giftWrapLoadState");
    if (loadState) loadState.textContent = "Loading gift-wrap data…";
    try {
      const snapshot = await firebase
        .database()
        .ref(`events/${requestedEventId}/bags`)
        .once("value");
      if (state.eventId !== requestedEventId) return;
      state.bags = snapshot.val() || {};
      state.analyticsBagsEventId = requestedEventId;
      renderGiftWrapAnalyticsData();
    } catch (error) {
      console.error(error);
      if (loadState)
        loadState.textContent =
          "Gift-wrap data could not be loaded. Close and reopen to retry.";
    } finally {
      state.analyticsBagsLoading = false;
    }
  }

  function renderGiftWrapAnalyticsData() {
    if (state.analyticsBagsEventId !== state.eventId) return;
    const bags = Object.values(state.bags);
    const delivered = Object.values(state.deliveries);
    const removed = Object.values(state.removed);
    const completedBags = bags.filter(
      (bag) => bag.status === "completed" && Number(bag.completedAt),
    );
    const bagDurations = completedBags
      .map((bag) => Number(bag.completedAt) - Number(bag.assignedAt))
      .filter((value) => Number.isFinite(value) && value >= 0);
    const avgBag = bagDurations.length
      ? bagDurations.reduce((sum, value) => sum + value, 0) /
      bagDurations.length
      : 0;
    const groups = groupBagsByVehicle(completedBags).filter(
      (group) => group.bags.length === Number(group.bags[0]?.bagMax || 0),
    );
    const wrapTotals = groups
      .map((group) => {
        const vehicle =
          state.vehicles[group.vehicleId] ||
          delivered.find((item) => item.vehicleId === group.vehicleId) ||
          removed.find((item) => item.vehicleId === group.vehicleId) ||
          {};
        if (!Number(vehicle.wrapStartedAt)) return Number.NaN;
        const end = Math.max(
          ...group.bags.map((bag) => Number(bag.completedAt || 0)),
        );
        return end - Number(vehicle.wrapStartedAt);
      })
      .filter((value) => Number.isFinite(value) && value >= 0);
    const avgWrap = wrapTotals.length
      ? wrapTotals.reduce((sum, value) => sum + value, 0) / wrapTotals.length
      : 0;
    const wrapMetrics = document.getElementById("giftWrapMetrics");
    if (wrapMetrics)
      wrapMetrics.innerHTML =
        metric("Completed Bags", completedBags.length) +
        metric(
          "Avg. Bag Time",
          avgBag ? formatMs(avgBag) : "—",
        ) +
        metric("Completed Vehicles", groups.length) +
        metric(
          "Avg. Total Wrap",
          avgWrap ? formatMs(avgWrap) : "—",
        );
    const wrapDetails = document.getElementById("giftWrapDetails");
    if (!wrapDetails) return;
    const waiting = bags.filter(
      (bag) => bag.status === "waiting" && !bag.archived,
    );
    const active = bags.filter(
      (bag) => bag.status === "active" && !bag.archived,
    );
    const archived = groupBagsByVehicle(bags.filter((bag) => bag.archived));
    document.getElementById("giftWrapWaitingCount").textContent = waiting.length;
    document.getElementById("giftWrapActiveCount").textContent = active.length;
    document.getElementById("giftWrapArchivedCount").textContent = archived.length;
    const loadState = document.getElementById("giftWrapLoadState");
    if (loadState)
      loadState.textContent = `Loaded for ${state.eventId || "the active event"} · Close and reopen to refresh`;
    ["waiting", "active", "archived"].forEach((type) => {
      const list = document.getElementById(
        `giftWrap${type[0].toUpperCase()}${type.slice(1)}List`,
      );
      if (list?.closest("details")?.open) renderGiftWrapAnalyticsList(type);
    });
  }

  function toggleGiftWrapAnalyticsList(type, details) {
    if (details.open) renderGiftWrapAnalyticsList(type);
  }

  function renderGiftWrapAnalyticsList(type) {
    if (state.analyticsBagsEventId !== state.eventId) return;
    const target = document.getElementById(
      `giftWrap${type[0].toUpperCase()}${type.slice(1)}List`,
    );
    if (!target) return;
    const bags = Object.entries(state.bags).map(([id, bag]) => ({ id, ...bag }));
    if (type === "archived") {
      const groups = groupBagsByVehicle(bags.filter((bag) => bag.archived));
      target.innerHTML = groups.length
        ? groups
          .map(
            (group) => `<div class="device-item"><strong>Ticket ${esc(group.carNumber || "—")} · Spot ${esc(group.parkingSpot || "—")}</strong><span>${group.bags.length} archived bag${group.bags.length === 1 ? "" : "s"}</span><small>Archived ${formatDate(Math.max(...group.bags.map((bag) => Number(bag.archivedAt || 0))))}</small></div>`,
          )
          .join("")
        : `<div class="empty-state compact">No archived completed vehicles in this event.</div>`;
      return;
    }
    const matching = bags
      .filter((bag) => bag.status === type && !bag.archived)
      .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
    target.innerHTML = matching.length
      ? matching
        .map(
          (bag) => `<div class="device-item"><strong>Ticket ${esc(bag.carNumber || "—")} · Spot ${esc(bag.parkingSpot || "—")}</strong><span>Bag ${esc(bag.bagIndex || "—")} of ${esc(bag.bagMax || "—")}</span><small>${type === "active" ? `Workstation ${esc(bag.workStation || "Unassigned")}` : "Waiting for workstation"}</small></div>`,
        )
        .join("")
      : `<div class="empty-state compact">No ${type === "active" ? "bags at a workstation" : "bags waiting for a workstation"} in this event.</div>`;
  }

  function renderAdminData() {
    const vehicles = Object.values(state.vehicles);
    const delivered = Object.values(state.deliveries);
    const removed = Object.values(state.removed);
    const durations = [
      ...delivered.map(
        (item) => Number(item.deliveredAt) - Number(item.parkedAt),
      ),
      ...removed.map((item) => Number(item.removedAt) - Number(item.parkedAt)),
    ].filter(Number.isFinite);
    const avg = durations.length
      ? durations.reduce((sum, value) => sum + value, 0) / durations.length
      : 0;
    const kpis = document.getElementById("adminKpis");
    if (kpis) {
      const stat = (label, value, symbol, color = "purple") => `<div class="admin-kpi ${color}"><span class="admin-kpi-symbol" aria-hidden="true">${symbol}</span><span class="admin-kpi-label">${esc(label)}</span><strong>${esc(value)}</strong></div>`;
      kpis.innerHTML = stat("Currently Parked", vehicles.length, "▣") +
        stat("Empty Spots", Math.max(0, spotLimit() - vehicles.length), "＋", "green") +
        stat("Awaiting Shopper", vehicles.filter(v => v.status === "Awaiting Shopper").length, "◷", "gold") +
        stat("Shopping", vehicles.filter(v => v.status === "Shopping").length, "▤", "blue") +
        stat("Wrapping", vehicles.filter(v => v.status === "Wrapping").length, "♢", "purple") +
        stat("Waiting for Reindeer", vehicles.filter(v => v.status === "Waiting for Reindeer").length, "◈", "orange") +
        stat("Delivered", delivered.length, "✓", "green") +
        stat("Avg. Total Visit", avg ? formatMs(avg) : "—", "◴", "purple");
    }
    renderAdminParking();
    const activities = Object.values(state.activity)
      .sort((a, b) => Number(b.at) - Number(a.at))
      .slice(0, 8);
    document.getElementById("activityList").innerHTML = activities.length
      ? activities
        .map(
          (item) =>
            `<div class="admin-activity-row"><span class="admin-activity-icon">◷</span><div><strong>${esc(item.action)}</strong><small>Ticket ${esc(item.carNumber)} · Spot ${esc(item.parkingSpot)} · ${esc(item.byName || "Volunteer")}</small></div><time>${formatDate(item.at)}</time></div>`,
        )
        .join("")
      : `<div class="empty-state" style="padding:18px">No activity yet.</div>`;
  }

  function openActivityHistory() {
    const items = Object.values(state.activity).sort((a, b) => Number(b.at || 0) - Number(a.at || 0));
    document.getElementById("modalRoot").innerHTML = modal("Full Activity History", `
      <p>${items.length} recorded changes in this event.</p>
      <div class="activity-history-scroll">${items.map(item => `<div class="activity-item"><strong>${esc(item.action)}</strong><span>Spot ${esc(item.parkingSpot)} · Ticket ${esc(item.carNumber)}</span><small>${formatDate(item.at)} · ${esc(item.byName || "Volunteer")}</small></div>`).join("") || '<div class="empty-state compact">No changes recorded.</div>'}</div>
      <button class="button secondary full" onclick="Renewal.closeModal()">Close</button>`);
    openModalElement();
  }

  function metric(label, value) {
    return `<div class="metric"><span class="metric-label">${esc(label)}</span><strong class="metric-value">${esc(value)}</strong></div>`;
  }

  function renderPresence() {
    const users = presenceSessions();
    const online = users.filter(
      (item) => item.online && Date.now() - Number(item.lastSeen || 0) < 90000,
    );
    const summary = document.getElementById("syncSummary");
    const list = document.getElementById("deviceList");
    if (summary)
      summary.innerHTML = `<div class="alert ${online.length ? "success" : "error"}"><strong>${online.length} user${online.length === 1 ? "" : "s"} online</strong><br>One current connection is shown for each signed-in user.</div>`;
    if (list)
      list.innerHTML =
        users
          .slice(0, 4)
          .map(
            (item) =>
              `<div class="device-item"><strong>${item.online && Date.now() - Number(item.lastSeen || 0) < 90000 ? "● Online" : "○ Outdated"} · ${esc(APP.roleLabels[item.role] || item.role || "Viewer")}</strong><span>${esc(item.displayName || item.email || "Unknown user")}</span><small>${esc(item.page || "page")} · Last seen ${formatDate(item.lastSeen)}</small></div>`,
          )
          .join("") ||
        `<div class="empty-state" style="padding:18px">No users have connected.</div>`;
  }

  function presenceSessions() {
    const users = [];
    Object.entries(state.presence || {}).forEach(([uid, value]) => {
      if (value && Object.prototype.hasOwnProperty.call(value, "lastSeen")) {
        users.push({ uid, path: `presence/${state.eventId}/${uid}`, ...value });
        return;
      }
      const legacy = Object.entries(value || {})
        .map(([sessionId, item]) => ({
          uid,
          sessionId,
          path: `presence/${state.eventId}/${uid}/${sessionId}`,
          ...item,
        }))
        .sort((a, b) => Number(b.lastSeen || 0) - Number(a.lastSeen || 0));
      if (legacy[0]) users.push(legacy[0]);
    });
    return users.sort(
      (a, b) =>
        Number(b.online) - Number(a.online) ||
        Number(b.lastSeen) - Number(a.lastSeen),
    );
  }

  function openInstances() {
    const users = presenceSessions();
    document.getElementById("modalRoot").innerHTML = modal(
      "Connected Users",
      `
      <div class="modal-toolbar"><p>${users.length} tracked user${users.length === 1 ? "" : "s"}</p><button class="button danger small" onclick="Renewal.resetInstanceTracker()">Clear Outdated Users</button></div>
      <div class="instance-user-list">${users.length
        ? users.map((item) => {
          const live = item.online && Date.now() - Number(item.lastSeen || 0) < 90000;
          return `<section class="instance-user"><h3>${esc(item.displayName || item.email || state.users[item.uid]?.displayName || "Unknown user")}</h3><small>${esc(item.email || state.users[item.uid]?.email || item.uid)}</small><div class="device-item"><strong>${live ? "● Online" : "○ Outdated"} · ${esc(APP.roleLabels[item.role] || item.role || "Viewer")}</strong><span>${esc(item.page || "page")}</span><small>Connected ${formatDate(item.connectedAt)} · Last seen ${formatDate(item.lastSeen)}</small></div></section>`;
        }).join("")
        : `<div class="empty-state compact">No tracked users.</div>`
      }</div>
      <button class="button secondary full" onclick="Renewal.closeModal()">Close</button>
    `,
    );
    openModalElement();
  }

  async function resetInstanceTracker() {
    const stale = presenceSessions().filter(
      (item) =>
        !item.online || Date.now() - Number(item.lastSeen || 0) >= 90000,
    );
    if (!stale.length)
      return alert("There are no outdated users to clear.");
    if (
      !confirm(
        `Remove ${stale.length} outdated user connection${stale.length === 1 ? "" : "s"}? Active users will remain.`,
      )
    )
      return;
    const updates = {};
    stale.forEach((item) => {
      updates[item.path] = null;
    });
    await write(firebase.database().ref().update(updates));
    closeModal();
  }

  function trackedStatusName(status) {
    return status === "Registration Complete" ? "Awaiting Shopper" : status;
  }

  function eventLastTimestamp(eventData) {
    const timestamps = [
      Number(eventData.meta?.endedAt),
      Number(eventData.meta?.createdAt),
    ];
    const addFields = (collection, fields) => {
      Object.values(collection || {}).forEach((item) => {
        fields.forEach((field) => timestamps.push(Number(item?.[field])));
      });
    };
    addFields(eventData.vehicles, ["parkedAt", "statusChangedAt"]);
    addFields(eventData.deliveries, ["parkedAt", "deliveredAt"]);
    addFields(eventData.removed, ["parkedAt", "removedAt"]);
    addFields(eventData.activity, ["at"]);
    addFields(eventData.bags, [
      "createdAt",
      "assignedAt",
      "completedAt",
      "archivedAt",
    ]);
    Object.values(eventData.statusHistory || {}).forEach((vehicleHistory) =>
      addFields(vehicleHistory, ["at"]),
    );
    Object.values(eventData.connections || {}).forEach((value) => {
      if (value && Object.prototype.hasOwnProperty.call(value, "lastSeen")) {
        timestamps.push(Number(value.lastSeen));
        return;
      }
      addFields(value, ["connectedAt", "lastSeen"]);
    });
    const valid = timestamps.filter(
      (value) => Number.isFinite(value) && value > 0,
    );
    return valid.length ? Math.max(...valid) : Date.now();
  }

  function eventVehicleTimelines(eventId, eventData, activeEvent = false) {
    const records = new Map();
    const addRecord = (vehicleId, vehicle, outcome, completedAt) => {
      const fallbackId = `${outcome}-${vehicle.carNumber || "car"}-${vehicle.parkedAt || records.size}`;
      const id = vehicleId || vehicle.vehicleId || fallbackId;
      records.set(id, {
        ...vehicle,
        vehicleId: id,
        outcome,
        completedAt: Number(completedAt) || 0,
      });
    };
    Object.entries(eventData.vehicles || {}).forEach(([vehicleId, vehicle]) =>
      addRecord(vehicleId, vehicle, "Active", 0),
    );
    Object.values(eventData.deliveries || {}).forEach((vehicle) =>
      addRecord(
        vehicle.vehicleId,
        vehicle,
        "Delivered",
        vehicle.deliveredAt,
      ),
    );
    Object.values(eventData.removed || {}).forEach((vehicle) =>
      addRecord(
        vehicle.vehicleId,
        vehicle,
        "Admin Removed",
        vehicle.removedAt,
      ),
    );

    const closedEventAt = Number(eventData.meta?.endedAt) ||
      eventLastTimestamp(eventData);
    return Array.from(records.values())
      .map((vehicle) => {
        const statusDurations = Object.fromEntries(
          APP.statuses.map((status) => [status, 0]),
        );
        const visitedStatuses = new Set();
        const parkedAt = Number(vehicle.parkedAt) || 0;
        const history = Object.values(
          eventData.statusHistory?.[vehicle.vehicleId] || {},
        )
          .filter((entry) => Number(entry?.at) && entry?.status)
          .map((entry) => ({
            ...entry,
            status: trackedStatusName(entry.status),
            at: Number(entry.at),
          }))
          .sort((a, b) => a.at - b.at);

        if (!history.length) {
          history.push({
            status: trackedStatusName(vehicle.status || "In-Car"),
            at: Number(vehicle.statusChangedAt) || parkedAt,
          });
        } else if (parkedAt && history[0].status === "In-Car") {
          history[0].at = Math.min(history[0].at, parkedAt);
        } else if (parkedAt && history[0].at > parkedAt) {
          history.unshift({ status: "In-Car", at: parkedAt });
        }

        const finalAt = vehicle.completedAt ||
          (activeEvent ? Date.now() : closedEventAt);
        history.forEach((entry, index) => {
          const status = trackedStatusName(entry.status);
          if (!Object.prototype.hasOwnProperty.call(statusDurations, status))
            return;
          const nextAt = Number(history[index + 1]?.at) || finalAt;
          const duration = Math.max(0, nextAt - Number(entry.at));
          statusDurations[status] += duration;
          visitedStatuses.add(status);
        });
        const totalMs = parkedAt
          ? Math.max(0, finalAt - parkedAt)
          : Object.values(statusDurations).reduce(
            (sum, duration) => sum + duration,
            0,
          );
        return {
          eventId,
          eventName: eventData.meta?.name || eventId,
          vehicleId: vehicle.vehicleId,
          carNumber: vehicle.carNumber || "",
          parkingSpot: vehicle.parkingSpot || "",
          language: vehicle.language || "",
          parkedAt,
          completedAt: vehicle.completedAt,
          calculatedThrough: finalAt,
          outcome:
            vehicle.outcome === "Active" && !activeEvent
              ? "Still Active When Event Ended"
              : vehicle.outcome,
          finalStatus: vehicle.status || "",
          statusDurations,
          visitedStatuses,
          totalMs,
          bagCount: Number(vehicle.bagCount) || 0,
        };
      })
      .sort(
        (a, b) =>
          Number(a.parkingSpot || 0) - Number(b.parkingSpot || 0) ||
          String(a.carNumber).localeCompare(String(b.carNumber)),
      );
  }

  function durationMinutes(duration) {
    return Math.round((Math.max(0, Number(duration) || 0) / 60000) * 100) /
      100;
  }

  function csvDate(value) {
    if (!Number(value)) return "";
    return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(Number(value));
  }

  function csvValue(value) {
    if (typeof value === "number" && Number.isFinite(value))
      return String(value);
    return `"${String(value ?? "").replace(/"/g, '""')}"`;
  }

  async function downloadEventCsv(eventId = state.eventId) {
    if (currentRole !== "admin" || !eventId) return;
    try {
      const snapshot = await firebase
        .database()
        .ref(`events/${eventId}`)
        .once("value");
      const eventData = snapshot.val();
      if (!eventData) return alert("That event could not be found.");
      const rows = eventVehicleTimelines(
        eventId,
        eventData,
        eventId === state.eventId,
      );
      if (!rows.length)
        return alert("This event does not have any vehicle data to export.");
      const headers = [
        "Event ID",
        "Event Name",
        "Vehicle ID",
        "Ticket Number",
        "Parking Spot Number",
        "Language",
        "Arrival Date and Time",
        ...APP.statuses.map((status) =>
          status === "Awaiting Shopper"
            ? "Awaiting Shopper (Registration Complete) Minutes"
            : `${status} Minutes`,
        ),
        "Total Visit Time (Minutes)",
        "Expected Bags",
        "Wrapped Bags",
        "No Wrap Bags",
        "Last Recorded Status",
        "Ticket Outcome",
        "Departure Date and Time",
        "Times Calculated Through",
      ];
      const csvRows = rows.map((row) => [
        row.eventId,
        row.eventName,
        row.vehicleId,
        row.carNumber,
        row.parkingSpot,
        row.language,
        csvDate(row.parkedAt),
        ...APP.statuses.map((status) =>
          durationMinutes(row.statusDurations[status]),
        ),
        durationMinutes(row.totalMs),
        row.bagCount || 0,
        Object.values(eventData.bags || {}).filter(b => b.vehicleId === row.vehicleId && b.status === "completed").length,
        Object.values(eventData.bags || {}).filter(b => b.vehicleId === row.vehicleId && b.status === "no-wrap").length,
        row.finalStatus,
        row.outcome,
        csvDate(row.completedAt),
        csvDate(row.calculatedThrough),
      ]);
      const csv = `\uFEFF${[headers, ...csvRows]
        .map((row) => row.map(csvValue).join(","))
        .join("\r\n")}`;
      const url = URL.createObjectURL(
        new Blob([csv], { type: "text/csv;charset=utf-8" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `${slug(eventData.meta?.name || eventId)}-vehicle-status-times.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      console.error(error);
      alert("The event CSV could not be created. Check your connection and administrator permissions, then try again.");
    }
  }

  async function loadUsersWorked() {
    if (currentRole !== "admin" || !state.eventId) return;
    const target = document.getElementById("workedUsersList");
    if (!target) return;
    const eventId = state.eventId;
    const snapshot = await firebase.database().ref(`events/${eventId}/connections`).once("value");
    if (state.eventId !== eventId) return;
    const users = Object.entries(snapshot.val() || {}).map(([uid, raw]) => {
      if (raw && Object.prototype.hasOwnProperty.call(raw, "lastSeen")) return { uid, ...raw };
      const latest = Object.values(raw || {}).sort((a, b) => Number(b?.lastSeen || 0) - Number(a?.lastSeen || 0))[0];
      return { uid, ...(latest || {}) };
    });
    target.innerHTML = users.length ? users.sort((a, b) => String(a.displayName || a.email).localeCompare(String(b.displayName || b.email))).map(user =>
      `<div class="device-item"><strong>${esc(user.displayName || user.email || "Volunteer")}</strong><span>${esc(APP.roleLabels[user.role] || user.role || "Viewer")} · ${esc(user.email || "")}</span><small>First connected ${formatDate(user.firstConnectedAt || user.connectedAt)} · Last seen ${formatDate(user.lastSeen)}</small></div>`
    ).join("") : `<div class="empty-state compact">No volunteer connections recorded for this event.</div>`;
  }

  async function downloadUsersCsv(eventId = state.eventId) {
    if (currentRole !== "admin" || !eventId) return;
    const snapshot = await firebase.database().ref(`events/${eventId}/connections`).once("value");
    const connections = Object.entries(snapshot.val() || {}).map(([uid, raw]) => {
      if (raw && Object.prototype.hasOwnProperty.call(raw, "lastSeen")) return { uid, ...raw };
      const latest = Object.values(raw || {}).sort((a, b) => Number(b?.lastSeen || 0) - Number(a?.lastSeen || 0))[0];
      return { uid, ...(latest || {}) };
    });
    const headers = ["Volunteer Name", "Email Address", "User ID", "Most Recent Role", "First Connected", "Last Seen", "Last Page Visited"];
    const rows = connections.map(user => [user.displayName || "", user.email || "", user.uid, APP.roleLabels[user.role] || user.role || "", user.firstConnectedAt || user.connectedAt ? csvDate(user.firstConnectedAt || user.connectedAt) : "", csvDate(user.lastSeen), user.page || ""]);
    const csv = "\uFEFF" + [headers, ...rows].map(row => row.map(csvValue).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${slug(eventId)}-volunteers-worked.csv`;
    document.body.appendChild(anchor);
    anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function eventSummary(eventId, eventData) {
    const vehicles = Object.values(eventData.vehicles || {});
    const deliveries = Object.values(eventData.deliveries || {});
    const removed = Object.values(eventData.removed || {});
    const bags = Object.values(eventData.bags || {});
    const timelines = eventVehicleTimelines(
      eventId,
      eventData,
      eventId === state.eventId,
    );
    const statusTimings = APP.statuses.map((status) => {
      const durations = timelines
        .filter((row) => row.visitedStatuses.has(status))
        .map((row) => row.statusDurations[status]);
      return {
        status,
        count: durations.length,
        average: durations.length
          ? durations.reduce((sum, duration) => sum + duration, 0) /
          durations.length
          : 0,
      };
    });
    const completedBags = bags.filter((bag) => bag.status === "completed");
    const bagDurations = completedBags
      .map((bag) => Number(bag.completedAt) - Number(bag.assignedAt))
      .filter((value) => Number.isFinite(value) && value >= 0);
    const totalDurations = [
      ...deliveries.map(
        (item) => Number(item.deliveredAt) - Number(item.parkedAt),
      ),
      ...removed.map((item) => Number(item.removedAt) - Number(item.parkedAt)),
    ].filter((value) => Number.isFinite(value) && value >= 0);
    const connections = [];
    Object.entries(eventData.connections || {}).forEach(([uid, value]) => {
      if (value && Object.prototype.hasOwnProperty.call(value, "lastSeen")) {
        connections.push({ uid, ...value });
        return;
      }
      const latest = Object.values(value || {}).sort(
        (a, b) => Number(b?.lastSeen || 0) - Number(a?.lastSeen || 0),
      )[0];
      if (latest && typeof latest === "object") connections.push({ uid, ...latest });
    });
    return {
      eventId,
      name: eventData.meta?.name || eventId,
      createdAt: eventData.meta?.createdAt,
      vehicles: vehicles.length,
      delivered: deliveries.length,
      removed: removed.length,
      completedBags: completedBags.length,
      avgBag: bagDurations.length
        ? bagDurations.reduce((sum, value) => sum + value, 0) /
        bagDurations.length
        : 0,
      avgTotal: totalDurations.length
        ? totalDurations.reduce((sum, value) => sum + value, 0) /
        totalDurations.length
        : 0,
      timelines,
      statusTimings,
      connections,
      uniqueUsers: new Set(connections.map((item) => item.uid).filter(Boolean))
        .size,
      eventData,
    };
  }

  function renderEventList() {
    const list = document.getElementById("eventList");
    if (!list) return;
    const events = Object.entries(state.allEvents)
      .filter(([eventId]) => eventId !== state.eventId)
      .map(([eventId, data]) => data?.meta ? eventSummary(eventId, data) : {
        eventId, name: data?.name || eventId, createdAt: data?.createdAt,
        delivered: data?.delivered ?? "—", uniqueUsers: data?.uniqueUsers ?? "—"
      })
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
    list.innerHTML = events.length ? events.map(item =>
      `<article class="event-row"><div><strong>${esc(item.name)}</strong><small>${formatDate(item.createdAt)} · ${esc(item.delivered)} delivered · ${esc(item.uniqueUsers)} connected users</small></div><div class="event-actions"><button class="button ghost small" onclick="Renewal.openEventDetails('${esc(item.eventId)}')">View Stats</button><button class="button ghost small" onclick="Renewal.downloadEventCsv('${esc(item.eventId)}')">Download CSV</button><button class="button danger small" onclick="Renewal.deleteEvent('${esc(item.eventId)}')">Delete</button></div></article>`
    ).join("") : `<div class="empty-state compact">No indexed past events. <button class="button ghost small" onclick="Renewal.loadLegacyEvents()">Load older event history</button></div>`;
  }

  // Only an explicit legacy import reads the old full events tree.
  async function loadLegacyEvents() {
    if (currentRole !== "admin") return;
    const old = (await firebase.database().ref("events").once("value")).val() || {};
    const updates = {};
    Object.entries(old).forEach(([id, data]) => {
      if (!state.allEvents[id] && data?.meta) {
        const item = eventSummary(id, data);
        updates[`eventDirectory/${id}`] = {
          name: item.name, createdAt: item.createdAt || 0,
          delivered: item.delivered, uniqueUsers: item.uniqueUsers
        };
      }
    });
    if (Object.keys(updates).length) await write(firebase.database().ref().update(updates));
  }

  async function openEventDetails(eventId) {
    const snapshot = await firebase.database().ref(`events/${eventId}`).once("value");
    const data = snapshot.val();
    if (!data) return alert("This event no longer exists.");
    const item = eventSummary(eventId, data);
    const people = [
      ...new Map(
        item.connections.map((connection) => [
          connection.uid || connection.email,
          connection,
        ]),
      ).values(),
    ];
    document.getElementById("modalRoot").innerHTML = modal(
      item.name,
      `
      <div class="metrics-grid">${metric("Delivered", item.delivered)}${metric("Still Active", item.vehicles)}${metric("Avg. Total Time", item.avgTotal ? formatMs(item.avgTotal) : "—")}${metric("Connected Users", item.uniqueUsers)}</div>
      <section class="modal-section"><h3>Average Time by Status</h3><div class="analytics-status-list">${item.statusTimings.map((row) => `<div class="analytics-status-row status-${slug(row.status)}"><span><i></i>${esc(row.status)} <small style="display:block;margin-left:20px;color:var(--muted)">${row.count} car${row.count === 1 ? "" : "s"}</small></span><strong>${row.count ? formatMs(row.average) : "—"}</strong></div>`).join("")}</div></section>
      <section class="modal-section"><h3>Gift Wrap</h3><div class="metrics-grid">${metric("Completed Bags", item.completedBags)}${metric("Avg. Bag Time", item.avgBag ? formatMs(item.avgBag) : "—")}${metric("Archived Vehicles", groupBagsByVehicle(Object.values(data.bags || {}).filter((bag) => bag.archived)).length)}${metric("Admin Removed", item.removed)}</div></section>
      <section class="modal-section"><h3>Volunteers Who Worked (Recorded Connections)</h3><div class="device-list">${people.length ? people.map((person) => `<div class="device-item"><strong>${esc(person.displayName || person.email || "Volunteer")}</strong><span>${esc(APP.roleLabels[person.role] || person.role || "Viewer")}</span><small>Last seen ${formatDate(person.lastSeen)}</small></div>`).join("") : `<div class="empty-state compact">No connection history was recorded for this event.</div>`}</div></section>
      <div class="modal-actions"><button class="button secondary" onclick="Renewal.closeModal()">Close</button><button class="button" onclick="Renewal.downloadEventCsv('${esc(eventId)}')">Vehicle CSV</button><button class="button secondary" onclick="Renewal.downloadUsersCsv('${esc(eventId)}')">Volunteers CSV</button></div>
    `,
    );
    openModalElement();
  }

  async function deleteEvent(eventId) {
    if (currentRole !== "admin" || eventId === state.eventId)
      return alert(
        "The active event cannot be deleted. Start or switch to another event first.",
      );
    const name = state.allEvents[eventId]?.name || eventId;
    if (
      !confirm(
        `Permanently delete ${name} and all of its vehicles, bags, analytics, and connection history? This cannot be undone.`,
      )
    )
      return;
    const updates = {};
    updates[`events/${eventId}`] = null;
    updates[`eventDirectory/${eventId}`] = null;
    updates[`presence/${eventId}`] = null;
    await write(firebase.database().ref().update(updates));
  }

  function renderUsers() {
    const list = document.getElementById("userList");
    if (!list) return;
    const users = Object.entries(state.users).sort(([, a], [, b]) =>
      String(a.displayName || a.email).localeCompare(String(b.displayName || b.email)));
    list.innerHTML = users.length ? users.map(([uid, user]) => {
      const roles = APP.roles.filter(r => user.roles?.[r]).map(r => APP.roleLabels[r]);
      return `<button type="button" class="user-profile-card" onclick="Renewal.openUserDetails('${esc(uid)}')">
        <span class="user-avatar">${esc((user.displayName || user.email || "U").charAt(0).toUpperCase())}</span>
        <span class="user-card-detail"><strong>${esc(user.displayName || "Volunteer")}</strong><small>${esc(user.email || uid)}</small><small>${esc(roles.join(" · ") || "No roles assigned")}</small></span>
        <span aria-hidden="true">›</span>
      </button>`;
    }).join("") : `<div class="empty-state compact">Users appear after their first Google sign-in.</div>`;
  }

  function openUserDetails(uid) {
    if (currentRole !== "admin") return;
    const user = state.users[uid];
    if (!user) return alert("This user is no longer in the database.");
    document.getElementById("modalRoot").innerHTML = modal("Manage Volunteer", `
      <div class="user-detail-header"><span class="user-avatar">${esc((user.displayName || user.email || "U").charAt(0).toUpperCase())}</span><div><strong>${esc(user.displayName || "Volunteer")}</strong><div>${esc(user.email || uid)}</div><small>Last login ${formatDate(user.lastLoginAt)}</small></div></div>
      <div class="role-checks user-role-grid">${APP.roles.map(role => `<label><input type="checkbox" ${user.roles?.[role] ? "checked" : ""} onchange="Renewal.updateUserRole('${esc(uid)}','${role}',this.checked)">${esc(APP.roleLabels[role])}</label>`).join("")}</div>
      <div class="alert">Removing a User will remove them from the DB and their roles.</div>
      <button class="button danger full" onclick="Renewal.removeUserProfile('${esc(uid)}')" ${uid === state.user.uid ? "disabled" : ""}>Remove Database Profile and Revoke Roles</button>
      <button class="button secondary full" onclick="Renewal.closeModal()">Close</button>`);
    openModalElement();
  }

  async function removeUserProfile(uid) {
    if (currentRole !== "admin" || uid === state.user.uid) return;
    const user = state.users[uid];
    if (!user) return;
    if (!confirm(`Remove ${user.displayName || user.email || uid} from the app database and revoke their roles? This does NOT delete their Google or Firebase Authentication account.`)) return;
    await write(firebase.database().ref(`users/${uid}`).remove());
    closeModal();
  }

  async function updateUserRole(uid, role, enabled) {
    if (currentRole !== "admin" || !APP.roles.includes(role)) return;
    if (uid === state.user.uid && role === "admin" && !enabled) {
      renderUsers();
      return alert(
        "You cannot remove your own administrator access while signed in.",
      );
    }
    await write(
      firebase
        .database()
        .ref(`users/${uid}/roles/${role}`)
        .set(enabled ? true : null),
    );
  }

  async function createFreshEvent() {
    if (currentRole !== "admin") return;
    const label = prompt(
      "Name the new event (example: Christmas Store 2027 or Training Night):",
    );
    if (!label) return;
    const id = slug(label);
    if (!id) return alert("Enter a valid event name.");
    const exists = await firebase
      .database()
      .ref(`events/${id}/meta`)
      .once("value");
    if (
      exists.exists() &&
      !confirm(
        "That event already exists. Switch to it without erasing its data?",
      )
    )
      return;
    if (!exists.exists()) {
      await write(
        firebase.database().ref().update({
          [`events/${id}/meta`]: {
            name: label.trim(), createdAt: serverTime(),
            createdBy: state.user.uid, totalSpots: spotLimit()
          },
          [`eventDirectory/${id}`]: { name: label.trim(), createdAt: serverTime(), delivered: 0, uniqueUsers: 0 }
        }),
      );
    }
    const switchUpdates = {
      "config/activeEventId": id,
    };
    if (state.eventId && state.eventId !== id) {
      switchUpdates[`events/${state.eventId}/meta/endedAt`] = serverTime();
      switchUpdates[`events/${state.eventId}/meta/endedBy`] = state.user.uid;
    }
    await write(firebase.database().ref().update(switchUpdates));
    alert(
      `${label.trim()} is now active. Every connected device will switch automatically.`,
    );
  }

  function listenAdminExtras() {
    const presenceRef = firebase.database().ref(`presence/${state.eventId}`);
    const presenceHandler = (snapshot) => {
      state.presence = snapshot.val() || {};
      renderPresence();
      renderAdminDashboardPresence();
    };
    listen(presenceRef, "value", presenceHandler);
    const usersRef = firebase.database().ref("users");
    const usersHandler = (snapshot) => {
      state.users = snapshot.val() || {};
      renderUsers();
      renderAdminDashboardUsers();
    };
    listen(usersRef, "value", usersHandler);
    const eventsRef = firebase.database().ref("eventDirectory");
    const eventsHandler = (snapshot) => {
      state.allEvents = snapshot.val() || {};
      renderEventList();
    };
    listen(eventsRef, "value", eventsHandler);
  }


  function renderSpotsPage() {
    renderAppShell(
      "All Parking Spots",
      `
      <div class="page-heading">
        <h2>All ${spotLimit()} Parking Spots</h2>
        <p>Open occupied spots to edit, or select an empty spot to register a new vehicle.</p>
      </div>
      ${filterToolbar()}
      <div class="spot-grid" id="spotGrid"></div>
      <div id="modalRoot"></div>
    `,
      "spots",
    );
    renderSpots();
  }

  function renderSpots() {
    const grid = document.getElementById("spotGrid");
    if (!grid) return;
    const bySpot = new Map(
      Object.entries(state.vehicles).map(([id, vehicle]) => [
        String(vehicle.parkingSpot),
        { id, ...vehicle },
      ]),
    );
    grid.innerHTML = Array.from({ length: spotLimit() }, (_, index) => {
      const spot = String(index + 1);
      const vehicle = bySpot.get(spot);
      const hidden = vehicle
        ? (state.search &&
          !String(vehicle.carNumber).toLowerCase().includes(state.search) &&
          !spot.includes(state.search)) ||
        (state.selectedStatuses.size &&
          !state.selectedStatuses.has(vehicle.status))
        : Boolean(
          (state.search && !spot.includes(state.search)) ||
          state.selectedStatuses.size,
        );
      if (hidden) return "";
      return vehicle
        ? `<button class="spot-tile occupied status-${slug(vehicle.status)}" onclick="Renewal.openVehicle('${esc(vehicle.id)}')"><strong>${spot}</strong><small>${esc(vehicle.carNumber)}</small><br><small>${esc(vehicle.status)}</small></button>`
        : `<button type="button" class="spot-tile empty" onclick="Renewal.openAddVehicle('${spot}')"><strong>${spot}</strong><small>＋ Add Vehicle</small></button>`;
    }).join("");
  }

  function renderHistoryPage() {
    renderAppShell(
      "Vehicle History",
      `
      <div class="page-heading">
        <h2>Delivered and Removed</h2>
        <p>Deliveries and administrator removals are kept separate. Restoring a removal also updates every statistic.</p>
      </div>

      <div class="metrics-grid">
        <div class="metric">
          <span class="metric-label">Delivered</span>
          <strong class="metric-value" id="deliveredMetric">0</strong>
        </div>
        <div class="metric">
          <span class="metric-label">Admin Removed</span>
          <strong class="metric-value" id="removedMetric">0</strong>
        </div>
      </div>

      <div class="dashboard-grid">
        <section class="panel">
          <h3>Delivered</h3>
          <div class="log-list" id="deliveryLog"></div>
        </section>
        <section class="panel">
          <h3>Administrator Removed</h3>
          <div class="log-list" id="removedLog"></div>
        </section>
      </div>
    `,
      "history",
    );
    renderHistoryData();
  }

  function renderHistoryData() {
    const deliveryLog = document.getElementById("deliveryLog");
    if (!deliveryLog) return;
    const deliveries = Object.entries(state.deliveries).sort(
      ([, a], [, b]) => Number(b.deliveredAt) - Number(a.deliveredAt),
    );
    const removed = Object.entries(state.removed).sort(
      ([, a], [, b]) => Number(b.removedAt) - Number(a.removedAt),
    );
    document.getElementById("deliveredMetric").textContent = deliveries.length;
    document.getElementById("removedMetric").textContent = removed.length;
    deliveryLog.innerHTML = deliveries.length
      ? deliveries
        .map(
          ([id, item]) =>
            `<div class="log-item"><strong>Spot ${esc(item.parkingSpot)} · ${esc(item.carNumber)}</strong><span>Delivered ${formatDate(item.deliveredAt)}</span><small>Total time ${formatDuration(item.parkedAt, item.deliveredAt)}</small><button class="button ghost small" onclick="Renewal.undoDelivery('${esc(id)}')">Undo Delivery</button></div>`,
        )
        .join("")
      : `<div class="empty-state" style="padding:18px">No deliveries yet.</div>`;
    document.getElementById("removedLog").innerHTML = removed.length
      ? removed
        .map(
          ([id, item]) =>
            `<div class="log-item"><strong>Spot ${esc(item.parkingSpot)} · ${esc(item.carNumber)}</strong><span>Removed ${formatDate(item.removedAt)}</span><small>${esc(item.removedByName || "Administrator")}</small><button class="button ghost small" onclick="Renewal.restoreRemoval('${esc(id)}')">Undo Removal</button></div>`,
        )
        .join("")
      : `<div class="empty-state" style="padding:18px">No administrator removals.</div>`;
  }


  function renderMapPage() {
    renderAppShell(
      "Parking Lot Map",
      `
      <div class="page-heading">
        <h2>Parking Lot Map</h2>
        <p>Use this map to direct volunteers and families to the correct area.</p>
      </div>
      <div class="map-frame">
        <img class="map-image" id="parkingLotMap" src="../assets/parking-lot-map.png"
          alt="Renewal parking lot map" onerror="Renewal.showMapPlaceholder()">
        
      </div>
    `,
      "map",
    );
  }

  function showMapPlaceholder() {
    const image = document.getElementById("parkingLotMap");
    const placeholder = document.getElementById("mapPlaceholder");
    if (image) image.hidden = true;
    if (placeholder) placeholder.hidden = false;
  }

  function renderHelpPage() {
    renderAppShell(
      "Help",
      `
      <div class="Help_Container">
        <div class="page-heading"><h2>Welcome to the help page!</h2><p>A quick guide to statuses, roles, and getting support.</p></div>

        <h2><u>General Help:</u></h2>
        <div class="glass-card status-key-card">
          <b>Status Color Key:</b>
          ${APP.statuses.map((status, index) => `<div class="box status-${slug(status)}">${index + 1}. ${esc(status)}</div>`).join("")}
        </div>

        <h2><u>Jobs and their roles:</u></h2>
        <div class="help-role-grid">
          <div class="glass-card"><b>🚗 Parking Management</b><p><b>For all parking lot attendants.</b> Add new vehicles, assign the correct parking spot and preferred language, update details when needed, and keep parking records accurate throughout the event.</p></div>
          <div class="glass-card"><b>✅ Registration</b><p><b>For Registration Assistants.</b> Fetch families who are waiting in their cars, complete registration, and mark the ticket as Awaiting Shopper so the shopping lead knows it is ready.</p></div>
          <div class="glass-card"><b>🛒 Shopper</b><p><b>For Shopping Gate Keepers and Shoppers.</b> Move a registered family from Awaiting Shopper into Shopping and track active tickets through the shopping stage.</p></div>
          <div class="glass-card"><b>🎁 Wrapping Team</b><p><b>For Wrapping Gate Keepers and Wrapping Assistants.</b> Choose whether gifts need wrapping, assign bags to workstations, and mark each bag complete before the ticket moves to Reindeer.</p></div>
          <div class="glass-card"><b>🦌 Reindeer (Delivery Team)</b><p><b>For Reindeer volunteers in the wrapping area.</b> Confirm completed gifts are delivered to the correct vehicle. This finishes the ticket and removes the car from the active list.</p></div>
        </div>

        <h2><u>Unsure where to go?</u></h2>
        <div class="glass-card">
          <p>If you’re unsure of your assigned role for the day, check with a team lead or supervisor before beginning. Each role has specific responsibilities that contribute to the overall success of the operation.</p>
          <p>Clear communication and role awareness reduce confusion and help us provide a smooth, positive experience for everyone involved.</p>
          <p><b>Remember:</b> we’re all part of one team. Don’t hesitate to ask questions or confirm your assignment before jumping in.</p>
          <p id="phoneNum"><b>Need app help?</b><br>Text or call <a href="tel:3178208750"><u>317-820-8750</u></a> or email <a href="mailto:reasingerben@gmail.com">reasingerben@gmail.com</a>.</p>
        </div>
      </div>
    `,
      "help",
    );
  }



  function onCoreUpdate(key) {
    if (page === "vehicles") {
      renderVehicleGrid();
      if (key === "deliveries") renderDeliveryUndo();
    } else if (page === "gift-wrap") renderWrapData();
    else if (page === "admin") {
      renderAdminData(); renderAnalyticsData(); renderHistoryData(); renderWrapData();
    }
    else if (page === "admin-tools") renderAdminToolsData();
    else if (page === "analytics") renderAnalyticsData();
    else if (page === "spots") renderSpots();
    else if (page === "history") renderHistoryData();
  }

  function setupProtectedPage() {
    watchConnection();
    watchActiveEvent(() => {
      if (page === "vehicles") renderVehiclePage();
      else if (page === "gift-wrap") renderGiftWrapPage();
      else if (page === "admin") renderAdminPage();
      else if (page === "admin-tools") renderAdminToolsPage();
      else if (page === "analytics") renderAnalyticsPage();
      else if (page === "spots") renderSpotsPage();
      else if (page === "history") renderHistoryPage();
      else if (page === "map") renderMapPage();
      else if (page === "help") renderHelpPage();
      if (!["map", "help"].includes(page)) listenCore(onCoreUpdate);
      if (["admin", "admin-tools"].includes(page)) listenAdminExtras();
      clearInterval(state.clockTimer);
      state.clockTimer = setInterval(() => {
        if (page === "vehicles") renderVehicleGrid();
        if (page === "admin") { renderAdminData(); refreshElapsedTimers(); renderAdminDashboardPresence(); }
        if (page === "admin-tools") renderAdminToolsData();
        if (page === "analytics") renderAnalyticsData();
        refreshElapsedTimers();
      }, 60000);
      clearInterval(state.wrapClockTimer);
      state.wrapClockTimer = page === "gift-wrap" ? setInterval(refreshElapsedTimers, 15000) : null;
    });
  }

  async function signOut() {
    if (window.firebase?.auth) await firebase.auth().signOut();
    sessionStorage.removeItem("renewalSelectedRole");
    location.href = loginUrl;
  }

  function updateMobileBottomNav() {
    const viewport = window.visualViewport;

    if (!viewport) {
      document.documentElement.style.setProperty(
        "--mobile-browser-bottom",
        "0px"
      );
      return;
    }

    const hiddenBottomArea = Math.max(
      0,
      window.innerHeight - viewport.height - viewport.offsetTop
    );

    document.documentElement.style.setProperty(
      "--mobile-browser-bottom",
      `${hiddenBottomArea}px`
    );
  }

  window.visualViewport?.addEventListener("resize", updateMobileBottomNav);
  window.visualViewport?.addEventListener("scroll", updateMobileBottomNav);
  window.addEventListener("resize", updateMobileBottomNav);
  window.addEventListener("orientationchange", updateMobileBottomNav);

  updateMobileBottomNav();

  async function start() {
    if (page === "home") return renderHome();
    initFirebase();
    if (page === "login") {
      renderLogin();
      firebase.auth().onAuthStateChanged(async (user) => {
        if (!user) return;
        if (user.isAnonymous) {
          await firebase.auth().signOut();
          return;
        }
        state.user = user;
        state.userRecord = await ensureUserProfile(user);
        location.replace("../roles.html");
      });
      return;
    }
    if (page === "roles") {
      injectApp(
        "roles.html / loading",
        `<section class="boot-screen boot-screen-light"><div class="boot-spinner" aria-hidden="true"></div><p class="boot-label">Loading your assigned roles…</p></section>`,
      );
      firebase.auth().onAuthStateChanged(async (user) => {
        if (!user || user.isAnonymous) {
          location.replace("pages/login.html");
          return;
        }
        state.user = user;
        state.userRecord = await ensureUserProfile(user);
        firebase.database().ref(`users/${user.uid}`).on("value", (snapshot) => {
          state.userRecord = snapshot.val() || state.userRecord;
          renderRoles();
        });
      });
      return;
    }

    injectApp(
      "protected page / loading",
      `
      <section class="auth-page">
        <div class="auth-card">
          ${brandBlock()}
          <p>Loading your workspace…</p>
        </div>
      </section>`,
    );

    firebase.auth().onAuthStateChanged(async (user) => {
      if (!user || user.isAnonymous) {
        location.replace(
          loginUrl,
        );
        return;
      }
      const ok = await authorize(user, currentRole || null, false);
      if (ok) {
        if (!currentRole)
          currentRole =
            APP.roles.find((role) => state.userRecord.roles?.[role]) || "";
        setupProtectedPage();
      }
    });
  }


  const protectAction = fn => (...args) => {
    try {
      return Promise.resolve(fn(...args)).catch(error => {
        console.error("Renewal action failed:", error);
        alert(friendlyError(error));
      });
    } catch (error) {
      console.error("Renewal action failed:", error);
      alert(friendlyError(error));
    }
  };

  window.Renewal = {
    chooseRole,
    signInWithGoogle,
    signOut,
    toggleDrawer,
    closeDrawerFromBackdrop,
    setSearch,
    setSort,
    setWrapSearch,
    setWrapSort,
    toggleAdminRegistration,
    openUserDetails,
    removeUserProfile,
    adminJump,
    setAdminView,
    setAdminSpotSearch,
    setAdminSpotStatus,
    setAdminUserSearch,
    openActivityHistory,
    downloadUsersCsv,
    loadUsersWorked,
    highlightTicket,
    toggleStatusFilter,
    clearStatusFilters,
    openAddVehicle,
    createVehicle,
    openVehicle,
    saveVehicle,
    advanceVehicle,
    markDelivered,
    undoDelivery,
    adminRemoveVehicle,
    restoreRemoval,
    closeModal,
    openWrapSetup,
    createBags,
    openBag,
    saveBag,
    completeBag,
    receiveBag,
    noWrapBag,
    openRegistrationConfirm,
    confirmRegistration,
    archiveCompletedWrap,
    updateUserRole,
    createFreshEvent,
    skipGiftWrap,
    openInstances,
    loadLegacyEvents,
    resetInstanceTracker,
    openEventDetails,
    deleteEvent,
    downloadEventCsv,
    toggleGiftWrapAnalytics,
    toggleGiftWrapAnalyticsList,
    showMapPlaceholder,
    showAssetPlaceholder,
  };



  // Centralized error reporting for every UI action exposed through Renewal.
  Object.keys(window.Renewal).forEach(key => {
    window.Renewal[key] = protectAction(window.Renewal[key]);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeModal();
  });
  start().catch((error) => {
    console.error(error);
    injectApp(
      "startup error",
      `
      <section class="auth-page">
        <div class="auth-card">
          ${brandBlock()}
          <h1>Unable to start the app</h1>
          <p class="alert error">${esc(error.message)}</p>
        </div>
      </section>`,
    );
  });
})();

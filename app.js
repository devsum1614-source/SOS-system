(() => {
  const RING_CIRCUMFERENCE = 553;
  const HOLD_DURATION_MS = 2000;

  const state = {
    db: null,
    currentUserId: localStorage.getItem("ws_current_user") || "user_uid_101",
    isLoggedIn: localStorage.getItem("ws_logged_in") === "true",
    sessionRole: localStorage.getItem("ws_session_role") || "user",
    loginRole: "user",
    theme: localStorage.getItem("ws_theme") || "dark",
    activeTab: "sos",
    testMode: false,
    holdTimer: null,
    holdStart: 0,
    cancelTimer: null,
    cancelSeconds: 3,
    safeWalkTimer: null,
    safeWalkRemaining: 0,
    sirenActive: false,
    sirenTimer: null,
    audioCtx: null,
    sirenOsc: null,
    sirenGain: null,
    fakeCallTimer: null,
    ringtoneInterval: null,
    historyFilter: "all",
    voiceListening: false,
    speechRec: null,
    lastKnownAlertIds: null,
    geoWatchId: null,
  };

  // ==================== NOTIFICATION SOUND ====================
  function playNotificationSound(type = "info", force = false) {
    const user = currentUser();
    const enabled = user?.settings?.notificationSound !== false;
    if (!enabled && !force) return;

    try {
      if (!state.audioCtx) {
        state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (state.audioCtx.state === "suspended") {
        state.audioCtx.resume();
      }
      const ctx = state.audioCtx;
      const now = ctx.currentTime;

      const scheduleTone = (freq, startOffset, duration, wave = "sine", peak = 0.18) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = wave;
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(peak, now + startOffset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.02);
      };

      if (type === "sos") {
        scheduleTone(880, 0, 0.14, "triangle", 0.24);
        scheduleTone(1046, 0.17, 0.14, "triangle", 0.24);
        scheduleTone(1174, 0.34, 0.24, "triangle", 0.26);
      } else if (type === "safe") {
        scheduleTone(523.25, 0, 0.14, "sine", 0.18);
        scheduleTone(659.25, 0.15, 0.22, "sine", 0.18);
      } else {
        scheduleTone(740, 0, 0.14, "sine", 0.16);
      }
    } catch (_) {
      // Ignore Web Audio errors if blocked by browser autoplay policy
    }
  }

  // ==================== API HELPERS ====================
  async function apiGet(url) {
    const res = await fetch(url);
    return res.json();
  }

  async function apiPost(url, payload) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res.json();
  }

  async function refreshBootstrap() {
    try {
      const data = await apiGet("/api/bootstrap");
      if (data.ok) {
        const incomingAlerts = data.db.sosAlerts || [];
        if (state.lastKnownAlertIds !== null) {
          const newActive = incomingAlerts.find(
            (a) => a.status !== "closed" && !state.lastKnownAlertIds.has(a.alertId)
          );
          if (newActive) {
            playNotificationSound("sos");
            if (!state.sirenActive) {
              toggleReceiverAcousticAlarm();
            }
            showToast(
              `New ${newActive.isTest ? "TEST" : "LIVE"} SOS from ${newActive.userName}!`
            );
          }
        }
        state.lastKnownAlertIds = new Set(incomingAlerts.map((a) => a.alertId));
        state.db = data.db;
        renderAll();
      }
    } catch (_) {
      // Ignore transient polling errors
    }
  }

  function currentUser() {
    if (!state.db) return null;
    const users = state.db.all_user_info || {};
    return users[state.currentUserId] || Object.values(users)[0] || null;
  }

  function showToast(msg) {
    const toast = document.getElementById("phone-toast");
    toast.textContent = msg;
    toast.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => toast.classList.add("hidden"), 3200);
  }

  // ==================== THEME (LIGHT / DARK) ====================
  function applyTheme(theme) {
    state.theme = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", state.theme);
    localStorage.setItem("ws_theme", state.theme);

    const icon = document.getElementById("theme-toggle-icon");
    const label = document.getElementById("theme-toggle-label");
    if (icon && label) {
      icon.innerHTML = state.theme === "light" ? "&#9790;" : "&#9728;";
      label.textContent = state.theme === "light" ? "Dark Mode" : "Light Mode";
    }
    const settingToggle = document.getElementById("setting-theme-toggle");
    if (settingToggle) {
      settingToggle.checked = state.theme === "dark";
    }
    const appIcon = document.getElementById("app-theme-icon");
    const appLabel = document.getElementById("app-theme-label");
    if (appIcon && appLabel) {
      appIcon.innerHTML = state.theme === "light" ? "&#9790;" : "&#9728;";
      appLabel.textContent = state.theme === "light" ? "Dark" : "Light";
    }
    const inappIcon = document.getElementById("inapp-theme-icon");
    const inappLabel = document.getElementById("inapp-theme-label");
    if (inappIcon && inappLabel) {
      inappIcon.innerHTML = state.theme === "light" ? "&#9790;" : "&#9728;";
      inappLabel.textContent = state.theme === "light" ? "Dark" : "Light";
    }
  }

  document.getElementById("theme-toggle-btn").addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });

  document.getElementById("app-theme-toggle-btn").addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });

  document.getElementById("inapp-theme-toggle-btn").addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });

  document.getElementById("setting-theme-toggle").addEventListener("change", (e) => {
    applyTheme(e.target.checked ? "dark" : "light");
  });

  // ==================== MODE & NAV ====================
  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".mode-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const ws = document.getElementById("workspace");
      ws.className = `workspace mode-${btn.dataset.mode}`;
    });
  });

  function switchPhoneTab(tabName) {
    if (tabName === "admin" && state.sessionRole !== "admin") {
      showToast("Admin access only. Sign in with an Admin account.");
      return;
    }
    state.activeTab = tabName;
    document.querySelectorAll(".nav-item").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tabName);
    });
    document.querySelectorAll(".tab-view").forEach((v) => v.classList.remove("active"));
    const target = document.getElementById(`tab-${tabName}`);
    if (target) target.classList.add("active");
  }

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => switchPhoneTab(btn.dataset.tab));
  });

  // ==================== AUTH (USER / ADMIN, PHONE NUMBER, LOGIN, REGISTER, FORGOT PW) ====================
  const ROLE_CONFIG = {
    user: {
      index: 0,
      label: "Phone Number",
      btnText: "Login",
      pattern: /^[0-9+\-\s]{7,16}$/,
      errorMsg: "Enter a valid phone number (7–16 digits).",
    },
    admin: {
      index: 1,
      label: "Admin Username",
      btnText: "Login",
      pattern: /^[^\s]{3,40}$/,
      errorMsg: "Enter a valid Admin Username (at least 3 characters).",
    },
  };

  function setAuthView(viewName) {
    document.getElementById("login-form").classList.toggle("hidden", viewName !== "login");
    document.getElementById("forgot-form").classList.toggle("hidden", viewName !== "forgot");
    document.getElementById("register-form").classList.toggle("hidden", viewName !== "register");
  }

  function resetRadarShield() {
    const wrap = document.getElementById("radar-shield-wrap");
    wrap.classList.remove("locked");
    document.getElementById("shield-sos-svg").classList.remove("hidden");
    document.getElementById("shield-check-svg").classList.add("hidden");
    document.getElementById("hero-status-caption").textContent = "LIVE BEACON STANDBY";
  }

  function clearLoginErrors() {
    document.getElementById("login-id-error").classList.add("hidden");
    document.getElementById("login-pass-error").classList.add("hidden");
  }

  function switchLoginRole(role) {
    state.loginRole = role;
    const cfg = ROLE_CONFIG[role];
    const sheet = document.getElementById("bottom-sheet");
    sheet.classList.remove("role-user", "role-admin");
    sheet.classList.add(`role-${role}`);

    document.getElementById("role-pill-slider").style.transform = `translateX(${cfg.index * 100}%)`;
    document.querySelectorAll(".role-tab").forEach((t) => {
      const active = t.dataset.role === role;
      t.classList.toggle("active", active);
      t.setAttribute("aria-selected", active ? "true" : "false");
    });

    const idInput = document.getElementById("login-id-input");
    idInput.type = role === "user" ? "tel" : "text";
    idInput.inputMode = role === "user" ? "tel" : "text";
    document.getElementById("login-id-label").textContent = cfg.label;
    document.getElementById("login-btn-text").textContent = cfg.btnText;
    document.getElementById("forgot-id-type").textContent = cfg.label;
    clearLoginErrors();
  }

  document.querySelectorAll(".role-tab").forEach((tab) => {
    tab.addEventListener("click", () => switchLoginRole(tab.dataset.role));
  });

  // Keyboard-Aware Lift on Mobile Inputs
  ["login-id-input", "login-password-input"].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener("focus", () => document.getElementById("bottom-sheet").classList.add("keyboard-lift"));
    el.addEventListener("blur", () => document.getElementById("bottom-sheet").classList.remove("keyboard-lift"));
  });

  document.getElementById("toggle-password-vis").addEventListener("click", () => {
    const pwInput = document.getElementById("login-password-input");
    const isHidden = pwInput.type === "password";
    pwInput.type = isHidden ? "text" : "password";
    document.getElementById("eye-icon-open").classList.toggle("hidden", isHidden);
    document.getElementById("eye-icon-closed").classList.toggle("hidden", !isHidden);
  });

  document.getElementById("btn-forgot-password").addEventListener("click", () => setAuthView("forgot"));
  document.getElementById("btn-back-to-login").addEventListener("click", () => setAuthView("login"));
  document.getElementById("btn-show-register").addEventListener("click", () => setAuthView("register"));
  document.getElementById("btn-reg-back-login").addEventListener("click", () => setAuthView("login"));

  document.getElementById("forgot-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const val = document.getElementById("forgot-id-input").value.trim();
    const errEl = document.getElementById("forgot-id-error");
    if (val.length < 4) {
      errEl.textContent = "Please enter your Phone Number.";
      errEl.classList.remove("hidden");
      return;
    }
    errEl.classList.add("hidden");
    showToast(`Reset OTP sent to ${val}.`);
    setAuthView("login");
  });

  function completeShieldLockIn(idVal) {
    const wrap = document.getElementById("radar-shield-wrap");
    wrap.classList.add("locked");
    document.getElementById("shield-sos-svg").classList.add("hidden");
    document.getElementById("shield-check-svg").classList.remove("hidden");
    document.getElementById("hero-status-caption").textContent = "SHIELD LOCKED IN";

    setTimeout(() => {
      const remember = document.getElementById("remember-me-checkbox").checked;
      state.isLoggedIn = true;
      state.sessionRole = state.loginRole;
      localStorage.setItem("ws_logged_in", remember ? "true" : "false");
      localStorage.setItem("ws_session_role", remember ? state.loginRole : "user");
      if (state.loginRole === "admin") {
        switchPhoneTab("admin");
        showToast(`Logged in as Admin (${idVal}).`);
      } else {
        const user = currentUser();
        const hasContacts = Object.keys(user?.close_ones || {}).length > 0;
        switchPhoneTab(hasContacts ? "sos" : "contacts");
        captureSingleGps(4000);
        syncDeviceBattery();
        showToast(
          hasContacts
            ? `Logged in as ${user.name}.`
            : `Welcome ${user?.name || ""}! Add at least one family or friend contact.`
        );
      }
      resetRadarShield();
      setAuthView("login");
      renderAll();
    }, 550);
  }

  document.getElementById("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    clearLoginErrors();
    const cfg = ROLE_CONFIG[state.loginRole];
    const idVal = document.getElementById("login-id-input").value.trim();
    const pwVal = document.getElementById("login-password-input").value;
    const idErr = document.getElementById("login-id-error");
    const pwErr = document.getElementById("login-pass-error");

    let hasError = false;
    if (!cfg.pattern.test(idVal)) {
      idErr.textContent = cfg.errorMsg;
      idErr.classList.remove("hidden");
      hasError = true;
    }
    if (pwVal.length < 4) {
      pwErr.textContent = "Password must be at least 4 characters.";
      pwErr.classList.remove("hidden");
      hasError = true;
    }
    if (hasError) return;

    const btn = document.getElementById("login-submit-btn");
    const spinner = document.getElementById("login-spinner");
    const btnText = document.getElementById("login-btn-text");
    btn.disabled = true;
    spinner.classList.remove("hidden");
    btnText.textContent = "Verifying...";

    const res = await apiPost("/api/auth/login", {
      role: state.loginRole,
      identifier: idVal,
      password: pwVal,
    });

    btn.disabled = false;
    spinner.classList.add("hidden");
    btnText.textContent = cfg.btnText;

    if (!res.ok) {
      pwErr.textContent = res.error || "Invalid credentials.";
      pwErr.classList.remove("hidden");
      return;
    }

    state.db = res.db;
    if (res.userId) {
      state.currentUserId = res.userId;
      localStorage.setItem("ws_current_user", res.userId);
    }
    completeShieldLockIn(idVal);
  });

  document.getElementById("toggle-reg-password-vis").addEventListener("click", () => {
    const pw = document.getElementById("reg-password");
    const isHidden = pw.type === "password";
    pw.type = isHidden ? "text" : "password";
    document.getElementById("reg-eye-open").classList.toggle("hidden", isHidden);
    document.getElementById("reg-eye-closed").classList.toggle("hidden", !isHidden);
  });

  document.getElementById("btn-reg-send-code").addEventListener("click", () => {
    const phone = document.getElementById("reg-phone").value.trim();
    const phoneErr = document.getElementById("reg-phone-error");
    if (!/^[0-9+\-\s]{7,16}$/.test(phone)) {
      phoneErr.textContent = "Enter a valid phone number first.";
      phoneErr.classList.remove("hidden");
      return;
    }
    phoneErr.classList.add("hidden");
    document.getElementById("reg-code").value = "2468";
    showToast(`Verification code (2468) sent to ${phone}`);
  });

  document.getElementById("register-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = document.getElementById("reg-name").value.trim();
    const phone = document.getElementById("reg-phone").value.trim();
    const code = document.getElementById("reg-code").value.trim();
    const pw = document.getElementById("reg-password").value;

    const nameErr = document.getElementById("reg-name-error");
    const phoneErr = document.getElementById("reg-phone-error");
    const codeErr = document.getElementById("reg-code-error");
    const passErr = document.getElementById("reg-pass-error");
    [nameErr, phoneErr, codeErr, passErr].forEach((el) => el.classList.add("hidden"));

    let invalid = false;
    if (name.length < 2) {
      nameErr.textContent = "Enter your full name.";
      nameErr.classList.remove("hidden");
      invalid = true;
    }
    if (!/^[0-9+\-\s]{7,16}$/.test(phone)) {
      phoneErr.textContent = "Enter a valid phone number (7–16 digits).";
      phoneErr.classList.remove("hidden");
      invalid = true;
    }
    if (!/^\d{4,6}$/.test(code)) {
      codeErr.textContent = "Enter the 4–6 digit verification code.";
      codeErr.classList.remove("hidden");
      invalid = true;
    }
    if (pw.length < 4) {
      passErr.textContent = "Password must be at least 4 characters.";
      passErr.classList.remove("hidden");
      invalid = true;
    }
    if (invalid) return;

    const btn = document.getElementById("reg-submit-btn");
    const spinner = document.getElementById("reg-spinner");
    const btnText = document.getElementById("reg-btn-text");
    btn.disabled = true;
    spinner.classList.remove("hidden");
    btnText.textContent = "Creating Account...";

    const res = await apiPost("/api/auth/register", {
      name,
      phone,
      password: pw,
      safe_pin: code.slice(0, 4) || "2468",
    });
    btn.disabled = false;
    spinner.classList.add("hidden");
    btnText.textContent = "Create Account";

    if (res.ok) {
      state.db = res.db;
      state.loginRole = "user";
      state.currentUserId = res.userId;
      localStorage.setItem("ws_current_user", res.userId);
      completeShieldLockIn(phone);
      showToast("Account created! Your Safe PIN is saved.");
    } else {
      phoneErr.textContent = res.error || "Registration failed.";
      phoneErr.classList.remove("hidden");
      showToast(res.error || "Registration failed.");
    }
  });

  document.getElementById("btn-logout").addEventListener("click", () => {
    stopLiveLocationWatch();
    state.isLoggedIn = false;
    state.sessionRole = "user";
    localStorage.setItem("ws_logged_in", "false");
    localStorage.removeItem("ws_session_role");
    switchPhoneTab("sos");
    resetRadarShield();
    setAuthView("login");
    renderAll();
  });

  // ==================== TEST MODE ====================
  document.getElementById("test-mode-checkbox").addEventListener("change", (e) => {
    state.testMode = e.target.checked;
    document.getElementById("test-mode-banner").classList.toggle("hidden", !state.testMode);
  });

  // ==================== LIVE GPS & BATTERY TRACKING ====================
  async function syncDeviceBattery() {
    const user = currentUser();
    if (!user || !navigator.getBattery) return;
    try {
      const bat = await navigator.getBattery();
      const level = Math.round(bat.level * 100);
      const res = await apiPost("/api/location", {
        userId: user.userId,
        battery_level: level,
      });
      if (res.ok) {
        state.db = res.db;
        renderAll();
      }
    } catch (_) {}
  }

  function captureSingleGps(timeoutMs = 5000) {
    return new Promise((resolve) => {
      const user = currentUser();
      if (!user || !navigator.geolocation) {
        resolve(null);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const payload = {
            userId: user.userId,
            latitude: Number(pos.coords.latitude.toFixed(6)),
            longitude: Number(pos.coords.longitude.toFixed(6)),
            accuracy: Math.round(pos.coords.accuracy || 15),
            source: "Live Device GPS",
          };
          const res = await apiPost("/api/location", payload);
          if (res.ok) {
            state.db = res.db;
            renderAll();
          }
          resolve(payload);
        },
        () => resolve(null),
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 5000 }
      );
    });
  }

  function startLiveLocationWatch() {
    if (state.geoWatchId !== null || !navigator.geolocation) return;
    const user = currentUser();
    if (!user) return;
    state.geoWatchId = navigator.geolocation.watchPosition(
      async (pos) => {
        const u = currentUser();
        if (!u) return;
        const res = await apiPost("/api/location", {
          userId: u.userId,
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy || 15),
          source: "Live SOS GPS Watch",
        });
        if (res.ok) {
          state.db = res.db;
          renderAll();
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );
  }

  function stopLiveLocationWatch() {
    if (state.geoWatchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(state.geoWatchId);
      state.geoWatchId = null;
    }
  }

  // ==================== 2-SECOND HOLD SOS ====================
  const holdBtn = document.getElementById("sos-hold-btn");
  const ringFill = document.getElementById("sos-ring-fill");
  const holdHint = document.getElementById("sos-hold-hint");

  function resetHoldUI() {
    clearInterval(state.holdTimer);
    state.holdTimer = null;
    holdBtn.classList.remove("holding");
    ringFill.style.strokeDashoffset = RING_CIRCUMFERENCE;
    holdHint.textContent = "HOLD 2s";
  }

  function startHold(e) {
    e.preventDefault();
    if (state.holdTimer) return;
    state.holdStart = Date.now();
    holdBtn.classList.add("holding");

    state.holdTimer = setInterval(() => {
      const elapsed = Date.now() - state.holdStart;
      const pct = Math.min(1, elapsed / HOLD_DURATION_MS);
      ringFill.style.strokeDashoffset = RING_CIRCUMFERENCE * (1 - pct);
      const rem = Math.max(0, Math.ceil((HOLD_DURATION_MS - elapsed) / 1000));
      holdHint.textContent = pct >= 1 ? "SENDING..." : `HOLD ${rem}s`;

      if (pct >= 1) {
        resetHoldUI();
        startCancelWindow("2s_hold_button");
      }
    }, 40);
  }

  holdBtn.addEventListener("mousedown", startHold);
  holdBtn.addEventListener("touchstart", startHold, { passive: false });
  ["mouseup", "mouseleave", "touchend", "touchcancel"].forEach((ev) => {
    holdBtn.addEventListener(ev, () => {
      if (state.holdTimer) resetHoldUI();
    });
  });

  // Real Accelerometer Shake-to-SOS (3 rapid shakes within 2s)
  let shakeTimestamps = [];
  window.addEventListener("devicemotion", (event) => {
    if (!state.isLoggedIn || state.sessionRole === "admin") return;
    if (!state.db?.admin_features?.enable_shake_sos) return;
    const acc = event.accelerationIncludingGravity;
    if (!acc) return;
    const mag = Math.hypot(acc.x || 0, acc.y || 0, acc.z || 0);
    if (mag > 26) {
      const now = Date.now();
      shakeTimestamps = shakeTimestamps.filter((t) => now - t < 2000);
      if (!shakeTimestamps.length || now - shakeTimestamps[shakeTimestamps.length - 1] > 300) {
        shakeTimestamps.push(now);
      }
      if (shakeTimestamps.length >= 3) {
        shakeTimestamps = [];
        playNotificationSound("info");
        startCancelWindow("shake_3x_gesture");
      }
    }
  });

  // Cancel Window (3s before final backend dispatch)
  function startCancelWindow(triggerSource) {
    if (state.isLoggedIn) switchPhoneTab("sos");
    clearInterval(state.cancelTimer);
    state.cancelSeconds = 3;
    const win = document.getElementById("cancel-window-card");
    const cdEl = document.getElementById("cancel-countdown");
    cdEl.textContent = state.cancelSeconds;
    win.classList.remove("hidden");

    state.cancelTimer = setInterval(async () => {
      state.cancelSeconds -= 1;
      if (state.cancelSeconds <= 0) {
        clearInterval(state.cancelTimer);
        win.classList.add("hidden");
        await dispatchSOS(triggerSource);
      } else {
        cdEl.textContent = state.cancelSeconds;
      }
    }, 1000);
  }

  document.getElementById("btn-cancel-sos-window").addEventListener("click", () => {
    clearInterval(state.cancelTimer);
    document.getElementById("cancel-window-card").classList.add("hidden");
    showToast("SOS cancelled safely.");
  });

  async function dispatchSOS(triggerSource) {
    const user = currentUser();
    if (!user) return;
    if (user.status === "disabled") {
      showToast("Account is disabled by Admin.");
      return;
    }
    switchPhoneTab("sos");
    // Grab fresh GPS (up to 2.5s) before logging the alert
    await captureSingleGps(2500);
    const res = await apiPost("/api/sos/trigger", {
      userId: user.userId,
      triggerSource,
      isTest: state.testMode,
    });
    if (res.ok) {
      state.db = res.db;
      startLiveLocationWatch();
      renderAll();
      playNotificationSound("sos");
      const count = res.alert.notifiedCount;
      showToast(
        state.testMode
          ? `Test SOS logged (${triggerSource}). Tap WhatsApp/SMS/Call below to test.`
          : `LIVE SOS sent! Live GPS active. Tap Call, WhatsApp, or SMS for your ${count} contact(s).`
      );
    }
  }

  document.getElementById("btn-close-sos").addEventListener("click", async () => {
    const user = currentUser();
    if (!user) return;
    const res = await apiPost("/api/sos/close", { userId: user.userId });
    if (res.ok) {
      stopLiveLocationWatch();
      state.db = res.db;
      renderAll();
      playNotificationSound("safe");
      showToast("Alert closed. Live GPS watch stopped & contacts informed you are safe.");
    }
  });

  // ==================== REAL SOS MESSAGING (WHATSAPP, SMS, CALL, SHARE) ====================
  function buildSosMessage(user) {
    const loc = user?.live_location || {};
    const lat = Number(loc.latitude || 12.9141).toFixed(5);
    const lng = Number(loc.longitude || 74.8560).toFixed(5);
    const acc = loc.accuracy || 12;
    return `EMERGENCY SOS from ${user?.name || "SAFELINK User"}! I need help immediately. My live location: https://maps.google.com/?q=${lat},${lng} (±${acc}m)`;
  }

  function cleanPhoneDigits(phone) {
    return String(phone || "").replace(/[^\d]/g, "");
  }

  function openWhatsAppSos(phone) {
    const user = currentUser();
    if (!user) return;
    const msg = encodeURIComponent(buildSosMessage(user));
    const digits = cleanPhoneDigits(phone);
    const url = digits
      ? `https://wa.me/${digits}?text=${msg}`
      : `https://wa.me/?text=${msg}`;
    window.open(url, "_blank", "noopener");
    showToast("Opening WhatsApp with SOS message & live GPS link...");
  }

  function openSmsSos(phones) {
    const user = currentUser();
    if (!user) return;
    const list = Array.isArray(phones) ? phones.filter(Boolean) : [phones].filter(Boolean);
    if (!list.length) {
      showToast("No family/friend phone numbers saved. Add contacts first.");
      return;
    }
    const msg = encodeURIComponent(buildSosMessage(user));
    window.location.href = `sms:${list.join(",")}?body=${msg}`;
    showToast(`Opening SMS app for ${list.length} contact(s)...`);
  }

  function callPhone(phone, label) {
    if (!phone) {
      showToast("No phone number available.");
      return;
    }
    window.location.href = `tel:${phone}`;
    showToast(`Dialing ${label} (${phone})...`);
  }

  async function shareSosMessage() {
    const user = currentUser();
    if (!user) return;
    const text = buildSosMessage(user);
    if (navigator.share) {
      try {
        await navigator.share({ title: "EMERGENCY SOS", text });
        showToast("SOS message shared.");
        return;
      } catch (_) {}
    }
    await copySosMessage();
  }

  async function copySosMessage() {
    const user = currentUser();
    if (!user) return;
    const text = buildSosMessage(user);
    try {
      await navigator.clipboard.writeText(text);
      showToast("SOS message + GPS link copied to clipboard!");
    } catch (_) {
      showToast(text);
    }
  }

  // Explicit Call & Messaging Buttons
  document.getElementById("btn-call-primary").addEventListener("click", () => {
    const user = currentUser();
    if (!user) return;
    const contacts = Object.values(user.close_ones || {});
    const primary = contacts.find((c) => c.primary_call) || contacts[0];
    if (!primary) {
      showToast("No Close Ones saved. Add a contact first.");
      return;
    }
    callPhone(primary.phone, primary.name);
  });

  document.getElementById("btn-call-police").addEventListener("click", () => {
    const helpline = state.db?.admin_features?.police_helpline || "112";
    callPhone(helpline, "Emergency Police");
  });

  document.getElementById("btn-active-whatsapp").addEventListener("click", () => {
    const user = currentUser();
    if (!user) return;
    const contacts = Object.values(user.close_ones || {});
    const primary = contacts.find((c) => c.primary_call) || contacts[0];
    openWhatsAppSos(primary?.phone || "");
  });

  document.getElementById("btn-active-sms").addEventListener("click", () => {
    const user = currentUser();
    if (!user) return;
    const phones = Object.values(user.close_ones || {}).map((c) => c.phone);
    openSmsSos(phones);
  });

  document.getElementById("btn-share-sos-msg").addEventListener("click", shareSosMessage);
  document.getElementById("btn-copy-sos-msg").addEventListener("click", copySosMessage);

  // SAFELINK Home Quick Emergency Actions
  document.getElementById("btn-quick-call").addEventListener("click", () => {
    document.getElementById("btn-call-primary").click();
  });

  document.getElementById("btn-quick-sms").addEventListener("click", () => {
    const user = currentUser();
    if (!user) return;
    const phones = Object.values(user.close_ones || {}).map((c) => c.phone);
    openSmsSos(phones);
  });

  document.getElementById("btn-quick-whatsapp").addEventListener("click", () => {
    const user = currentUser();
    if (!user) return;
    const contacts = Object.values(user.close_ones || {});
    const primary = contacts.find((c) => c.primary_call) || contacts[0];
    openWhatsAppSos(primary?.phone || "");
  });

  document.getElementById("btn-quick-share").addEventListener("click", shareSosMessage);

  function updateReceiverAlarmButtons() {
    const label = state.sirenActive ? "Stop Alarm" : "Acoustic Alarm";
    const deskBtn = document.getElementById("btn-admin-acoustic-alarm");
    const mobBtn = document.getElementById("btn-m-admin-acoustic-alarm");
    if (deskBtn) deskBtn.textContent = label;
    if (mobBtn) mobBtn.textContent = label;
  }

  function toggleReceiverAcousticAlarm() {
    document.getElementById("btn-toggle-siren").click();
    updateReceiverAlarmButtons();
  }

  document.getElementById("btn-admin-acoustic-alarm").addEventListener("click", toggleReceiverAcousticAlarm);
  document.getElementById("btn-m-admin-acoustic-alarm").addEventListener("click", toggleReceiverAcousticAlarm);

  // ==================== GESTURE TRIGGER ====================
  document.getElementById("btn-sim-shake").addEventListener("click", () => {
    if (!state.db?.admin_features?.enable_shake_sos) {
      showToast("Shake-to-SOS is currently disabled by Admin.");
      return;
    }
    showToast("Accelerometer: 3 rapid shakes detected!");
    startCancelWindow("shake_3x_gesture");
  });

  // ==================== VOICE SOS (HANDS-FREE) ====================
  const VOICE_SOS_KEYWORDS = ["help", "sos", "emergency", "bachao", "save me"];

  function updateVoiceSosUI() {
    const badge = document.getElementById("voice-sos-badge");
    const toggleBtn = document.getElementById("btn-toggle-voice-sos");
    const quickBtn = document.getElementById("btn-quick-voice-sos");
    if (badge) {
      badge.textContent = state.voiceListening ? "Listening" : "Standby";
      badge.className = `badge ${state.voiceListening ? "ok" : "info"}`;
    }
    if (toggleBtn) {
      toggleBtn.textContent = state.voiceListening ? "Stop Voice Listener" : "Start Voice Listener";
    }
    if (quickBtn) {
      quickBtn.textContent = state.voiceListening ? "Voice SOS: Listening..." : "Voice SOS (Mic)";
      quickBtn.classList.toggle("listening", state.voiceListening);
    }
  }

  function stopVoiceSos() {
    state.voiceListening = false;
    if (state.speechRec) {
      try {
        state.speechRec.onend = null;
        state.speechRec.stop();
      } catch (_) {}
      state.speechRec = null;
    }
    updateVoiceSosUI();
  }

  function triggerVoiceSosMatch(phrase) {
    const trEl = document.getElementById("voice-sos-transcript");
    if (trEl) {
      trEl.classList.remove("hidden");
      trEl.textContent = `Detected emergency phrase: "${phrase}"`;
    }
    stopVoiceSos();
    playNotificationSound("info");
    showToast(`Voice SOS triggered ("${phrase}")!`);
    startCancelWindow("voice_sos");
  }

  function startVoiceSos() {
    const user = currentUser();
    if (user?.settings?.voiceSosEnabled === false) {
      showToast("Voice SOS is disabled in Settings.");
      return;
    }
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast("Live mic speech recognition not supported here. Use 'Simulate Help!' in Tools.");
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-IN";
      rec.onresult = (event) => {
        const transcript = Array.from(event.results)
          .map((r) => r[0].transcript)
          .join(" ")
          .toLowerCase();
        const trEl = document.getElementById("voice-sos-transcript");
        if (trEl) {
          trEl.classList.remove("hidden");
          trEl.textContent = `Heard: "${transcript.trim()}"`;
        }
        const matched = VOICE_SOS_KEYWORDS.find((kw) => transcript.includes(kw));
        if (matched) {
          triggerVoiceSosMatch(matched);
        }
      };
      rec.onerror = (err) => {
        stopVoiceSos();
        showToast(`Voice SOS mic error: ${err.error || "permission denied"}`);
      };
      rec.onend = () => {
        if (state.voiceListening) {
          try { rec.start(); } catch (_) { stopVoiceSos(); }
        }
      };
      rec.start();
      state.speechRec = rec;
      state.voiceListening = true;
      updateVoiceSosUI();
      playNotificationSound("info");
      showToast("Voice SOS listening for 'help', 'sos', 'emergency'...");
    } catch (_) {
      stopVoiceSos();
      showToast("Could not start microphone listener.");
    }
  }

  function toggleVoiceSos() {
    if (state.voiceListening) {
      stopVoiceSos();
      showToast("Voice SOS listener stopped.");
    } else {
      startVoiceSos();
    }
  }

  document.getElementById("btn-quick-voice-sos").addEventListener("click", toggleVoiceSos);
  document.getElementById("btn-toggle-voice-sos").addEventListener("click", toggleVoiceSos);
  document.getElementById("btn-sim-voice-sos").addEventListener("click", () => {
    const user = currentUser();
    if (user?.settings?.voiceSosEnabled === false) {
      showToast("Voice SOS is disabled in Settings.");
      return;
    }
    triggerVoiceSosMatch("help");
  });

  // ==================== GPS REFRESH ====================
  document.getElementById("btn-refresh-gps").addEventListener("click", () => {
    const user = currentUser();
    if (!user) return;
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const res = await apiPost("/api/location", {
            userId: user.userId,
            latitude: Number(pos.coords.latitude.toFixed(5)),
            longitude: Number(pos.coords.longitude.toFixed(5)),
            accuracy: Math.round(pos.coords.accuracy || 15),
            source: "Browser Geolocation API",
          });
          if (res.ok) {
            state.db = res.db;
            renderAll();
            showToast("Live GPS coordinates updated.");
          }
        },
        async () => {
          // Graceful fallback with slight realistic GPS jitter
          const loc = user.live_location;
          const lat = Number((loc.latitude + (Math.random() - 0.5) * 0.0008).toFixed(5));
          const lng = Number((loc.longitude + (Math.random() - 0.5) * 0.0008).toFixed(5));
          const res = await apiPost("/api/location", {
            userId: user.userId,
            latitude: lat,
            longitude: lng,
            accuracy: 10 + Math.floor(Math.random() * 8),
            source: "Simulated GPS (Mangalore)",
          });
          if (res.ok) {
            state.db = res.db;
            renderAll();
            showToast("GPS coordinates refreshed (fallback).");
          }
        },
        { timeout: 3000 }
      );
    }
  });

  // ==================== SAFETY TOOLS ====================
  // 1. Fake Incoming Call
  function playRingtoneBeep() {
    try {
      if (!state.audioCtx) state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = state.audioCtx.createOscillator();
      const gain = state.audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = 440;
      gain.gain.value = 0.08;
      osc.connect(gain);
      gain.connect(state.audioCtx.destination);
      osc.start();
      setTimeout(() => osc.stop(), 350);
    } catch (_) {}
  }

  document.getElementById("btn-fake-call").addEventListener("click", () => {
    if (!state.db?.admin_features?.enable_fake_call) {
      showToast("Fake Call feature is disabled by Admin.");
      return;
    }
    const caller = document.getElementById("fake-caller-select").value;
    const cdEl = document.getElementById("fake-call-countdown");
    let sec = 5;
    cdEl.classList.remove("hidden");
    cdEl.textContent = `Incoming call from ${caller} in ${sec}s...`;
    clearInterval(state.fakeCallTimer);
    state.fakeCallTimer = setInterval(() => {
      sec -= 1;
      if (sec <= 0) {
        clearInterval(state.fakeCallTimer);
        cdEl.classList.add("hidden");
        document.getElementById("fake-call-name").textContent = caller;
        document.querySelector(".fake-call-avatar").textContent = caller[0];
        document.getElementById("fake-call-overlay").classList.remove("hidden");
        playRingtoneBeep();
        state.ringtoneInterval = setInterval(playRingtoneBeep, 1200);
      } else {
        cdEl.textContent = `Incoming call from ${caller} in ${sec}s...`;
      }
    }, 1000);
  });

  function closeFakeCall(msg) {
    clearInterval(state.ringtoneInterval);
    document.getElementById("fake-call-overlay").classList.add("hidden");
    showToast(msg);
  }

  document.getElementById("btn-decline-fakecall").addEventListener("click", () => closeFakeCall("Fake call declined."));
  document.getElementById("btn-accept-fakecall").addEventListener("click", () => closeFakeCall("Fake call answered. Use this excuse to leave safely."));

  // 2. Safe Walk PIN Timer
  document.getElementById("btn-start-safewalk").addEventListener("click", () => {
    if (!state.db?.admin_features?.enable_safe_walk) {
      showToast("Safe Walk Timer is disabled by Admin.");
      return;
    }
    const seconds = parseInt(document.getElementById("safe-walk-duration").value, 10);
    state.safeWalkRemaining = seconds;
    document.getElementById("safe-walk-setup").classList.add("hidden");
    document.getElementById("safe-walk-active").classList.remove("hidden");
    document.getElementById("safe-walk-status").textContent = "Active";
    updateSafeWalkDisplay();

    clearInterval(state.safeWalkTimer);
    state.safeWalkTimer = setInterval(async () => {
      state.safeWalkRemaining -= 1;
      updateSafeWalkDisplay();
      if (state.safeWalkRemaining <= 0) {
        clearInterval(state.safeWalkTimer);
        resetSafeWalkUI();
        showToast("Safe Walk timer expired! Auto-triggering SOS.");
        await dispatchSOS("safe_walk_expired");
      }
    }, 1000);
  });

  function updateSafeWalkDisplay() {
    const m = String(Math.floor(state.safeWalkRemaining / 60)).padStart(2, "0");
    const s = String(state.safeWalkRemaining % 60).padStart(2, "0");
    document.getElementById("safewalk-timer-display").textContent = `${m}:${s}`;
  }

  function resetSafeWalkUI() {
    document.getElementById("safe-walk-setup").classList.remove("hidden");
    document.getElementById("safe-walk-active").classList.add("hidden");
    document.getElementById("safe-walk-status").textContent = "Idle";
    document.getElementById("safewalk-pin-input").value = "";
  }

  document.getElementById("btn-disarm-safewalk").addEventListener("click", () => {
    const user = currentUser();
    const entered = document.getElementById("safewalk-pin-input").value.trim();
    if (entered === (user?.safe_pin || "2468")) {
      clearInterval(state.safeWalkTimer);
      resetSafeWalkUI();
      showToast("Safe Walk disarmed with PIN.");
    } else {
      showToast("Incorrect Safe PIN! Try again.");
    }
  });

  // 3. Loud Deterrent Siren + 15s Audio Evidence
  function stopSiren() {
    state.sirenActive = false;
    clearInterval(state.sirenTimer);
    if (state.sirenOsc) {
      try { state.sirenOsc.stop(); } catch (_) {}
      state.sirenOsc = null;
    }
    document.getElementById("btn-toggle-siren").textContent = "Activate Siren + 15s Audio";
    document.getElementById("siren-status").textContent = "Ready";
    updateReceiverAlarmButtons();
  }

  document.getElementById("btn-toggle-siren").addEventListener("click", () => {
    if (state.sirenActive) {
      stopSiren();
      showToast("Siren stopped.");
      return;
    }
    state.sirenActive = true;
    document.getElementById("btn-toggle-siren").textContent = "Stop Siren";
    document.getElementById("siren-status").textContent = "Sounding";
    updateReceiverAlarmButtons();
    document.getElementById("audio-capture-bar").classList.remove("hidden");
    document.getElementById("audio-capture-text").classList.remove("hidden");

    try {
      if (!state.audioCtx) state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = state.audioCtx.createOscillator();
      const gain = state.audioCtx.createGain();
      osc.type = "sawtooth";
      osc.frequency.value = 780;
      gain.gain.value = 0.08;
      osc.connect(gain);
      gain.connect(state.audioCtx.destination);
      osc.start();
      state.sirenOsc = osc;
    } catch (_) {}

    let sec = 0;
    const fill = document.getElementById("audio-capture-fill");
    const txt = document.getElementById("audio-capture-text");
    fill.style.width = "0%";
    txt.textContent = "Recording 15s ambient audio evidence (0/15s)...";

    state.sirenTimer = setInterval(() => {
      sec += 1;
      if (state.sirenOsc && state.audioCtx) {
        state.sirenOsc.frequency.setValueAtTime(sec % 2 === 0 ? 920 : 660, state.audioCtx.currentTime);
      }
      const pct = Math.min(100, (sec / 15) * 100);
      fill.style.width = `${pct}%`;
      txt.textContent = `Recording 15s ambient audio evidence (${sec}/15s)...`;
      if (sec >= 15) {
        stopSiren();
        txt.textContent = "15s ambient audio evidence saved to alert log.";
        showToast("15s audio evidence captured.");
      }
    }, 1000);
  });

  // 4. Low Battery 5% Ping
  document.getElementById("btn-sim-lowbat").addEventListener("click", async () => {
    const user = currentUser();
    if (!user) return;
    const res = await apiPost("/api/location", {
      userId: user.userId,
      battery_level: 5,
      source: "Low-Battery 5% Auto-Ping",
    });
    if (res.ok) {
      state.db = res.db;
      renderAll();
      showToast("Battery at 5%: Final GPS coordinates sent via SMS to Close Ones.");
    }
  });

  // ==================== CONTACTS & REPORTS ====================
  document.getElementById("add-contact-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const user = currentUser();
    if (!user) return;
    const res = await apiPost("/api/contacts/save", {
      userId: user.userId,
      name: document.getElementById("contact-name").value.trim(),
      phone: document.getElementById("contact-phone").value.trim(),
      relation: document.getElementById("contact-relation").value,
      primary_call: document.getElementById("contact-primary").checked,
    });
    if (res.ok) {
      state.db = res.db;
      e.target.reset();
      renderAll();
      showToast("Trusted contact saved.");
    }
  });

  document.getElementById("incident-report-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const user = currentUser();
    if (!user) return;
    const note = document.getElementById("report-note").value.trim();
    const res = await apiPost("/api/reports/create", { userId: user.userId, note });
    if (res.ok) {
      state.db = res.db;
      e.target.reset();
      renderAll();
      showToast("GPS-tagged incident report sent to Admin.");
    }
  });

  // ==================== SETTINGS ====================
  [
    "setting-sms-toggle",
    "setting-audio-toggle",
    "setting-voice-sos-toggle",
    "setting-sound-toggle",
  ].forEach((id) => {
    document.getElementById(id).addEventListener("change", async () => {
      const user = currentUser();
      if (!user) return;
      const res = await apiPost("/api/settings", {
        userId: user.userId,
        settings: {
          smsFallback: document.getElementById("setting-sms-toggle").checked,
          audioEvidence: document.getElementById("setting-audio-toggle").checked,
          voiceSosEnabled: document.getElementById("setting-voice-sos-toggle").checked,
          notificationSound: document.getElementById("setting-sound-toggle").checked,
        },
      });
      if (res.ok) {
        state.db = res.db;
        renderAll();
        playNotificationSound("info");
        showToast("Settings saved.");
      }
    });
  });

  document.getElementById("btn-test-sound").addEventListener("click", () => {
    const enabled = document.getElementById("setting-sound-toggle").checked;
    playNotificationSound("sos", true);
    showToast(enabled ? "Playing SOS notification sound." : "Sound preview played (currently muted in Settings).");
  });

  // ==================== ALERT HISTORY FILTERS ====================
  document.querySelectorAll(".history-filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.historyFilter = btn.dataset.historyFilter;
      document.querySelectorAll(".history-filter-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.historyFilter === state.historyFilter);
      });
      const user = currentUser();
      if (user) renderAlertHistory(user);
    });
  });

  // ==================== ADMIN PORTAL ====================
  document.querySelectorAll("[data-flag]").forEach((cb) => {
    cb.addEventListener("change", async (e) => {
      const flag = e.target.dataset.flag;
      const res = await apiPost("/api/admin/features", {
        features: { [flag]: e.target.checked },
      });
      if (res.ok) {
        state.db = res.db;
        renderAll();
      }
    });
  });

  document.getElementById("btn-save-helpline").addEventListener("click", async () => {
    const val = document.getElementById("admin-helpline-input").value.trim() || "112";
    const res = await apiPost("/api/admin/features", {
      features: { police_helpline: val },
    });
    if (res.ok) {
      state.db = res.db;
      renderAll();
    }
  });

  document.getElementById("admin-user-search").addEventListener("input", () => renderAdmin());

  document.querySelectorAll("[data-m-flag]").forEach((cb) => {
    cb.addEventListener("change", async (e) => {
      const flag = e.target.dataset.mFlag;
      const res = await apiPost("/api/admin/features", {
        features: { [flag]: e.target.checked },
      });
      if (res.ok) {
        state.db = res.db;
        renderAll();
        showToast("Admin feature flag updated.");
      }
    });
  });

  document.getElementById("m-btn-save-helpline").addEventListener("click", async () => {
    const val = document.getElementById("m-admin-helpline-input").value.trim() || "112";
    const res = await apiPost("/api/admin/features", {
      features: { police_helpline: val },
    });
    if (res.ok) {
      state.db = res.db;
      renderAll();
      showToast(`Helpline updated to ${val}.`);
    }
  });

  document.getElementById("m-admin-user-search").addEventListener("input", () => renderMobileAdmin());

  // ==================== RENDERING ====================
  function renderAll() {
    if (!state.db) return;
    renderUserApp();
    renderAdmin();
  }

  function renderUserApp() {
    document.getElementById("auth-screen").classList.toggle("hidden", state.isLoggedIn);
    document.getElementById("app-shell").classList.toggle("hidden", !state.isLoggedIn);

    const isAdmin = state.isLoggedIn && state.sessionRole === "admin";
    const navAdminBtn = document.getElementById("nav-admin-btn");
    if (navAdminBtn) navAdminBtn.classList.toggle("hidden", !isAdmin);
    const phoneNav = document.querySelector(".phone-nav");
    if (phoneNav) phoneNav.classList.toggle("has-admin", isAdmin);
    const desktopAdminPanel = document.querySelector(".panel-admin");
    if (desktopAdminPanel) desktopAdminPanel.classList.toggle("hidden", !isAdmin);
    const adminModeBtn = document.querySelector('.mode-btn[data-mode="admin"]');
    if (adminModeBtn) adminModeBtn.classList.toggle("hidden", !isAdmin);
    const splitModeBtn = document.querySelector('.mode-btn[data-mode="split"]');
    if (splitModeBtn) splitModeBtn.classList.toggle("hidden", !isAdmin);
    if (!isAdmin && state.activeTab === "admin") {
      switchPhoneTab("sos");
    }

    const user = currentUser();
    if (!user) return;

    const features = state.db.admin_features || {};
    const loc = user.live_location || {};
    const contacts = Object.values(user.close_ones || {});
    const primary = contacts.find((c) => c.primary_call) || contacts[0];

    // Status bar & Header
    document.getElementById("header-user-name").textContent = user.name;
    document.getElementById("header-user-meta").textContent = `${loc.source || "GPS"} · ${features.police_helpline || "112"}`;
    const batEl = document.getElementById("status-battery-badge");
    batEl.textContent = `${loc.battery_level ?? 82}%`;
    batEl.className = `mini-pill ${(loc.battery_level ?? 82) <= 10 ? "warn" : ""}`;

    // Map & Coords
    const lat = Number(loc.latitude || 12.9141).toFixed(4);
    const lng = Number(loc.longitude || 74.8560).toFixed(4);
    document.getElementById("map-coords-text").textContent = `${lat}° N, ${lng}° E`;
    document.getElementById("map-accuracy-text").textContent = `±${loc.accuracy || 12}m accuracy`;
    document.getElementById("maps-external-link").href = `https://maps.google.com/?q=${lat},${lng}`;
    document.getElementById("gps-timestamp").textContent = `Updated: ${new Date(loc.capturedAt || Date.now()).toLocaleTimeString()}`;

    // Feature Flag Notes
    document.getElementById("trigger-flag-note").textContent =
      `Admin Flags — Shake SOS: ${features.enable_shake_sos ? "ON" : "OFF"} · Voice SOS: ${user.settings?.voiceSosEnabled !== false ? "ON" : "OFF"}`;
    document.getElementById("badge-fake-call").textContent = features.enable_fake_call ? "Enabled" : "Disabled";
    document.getElementById("display-safe-pin").textContent = user.safe_pin || "2468";

    // Active SOS Card
    const activeAlert = (state.db.sosAlerts || []).find(
      (a) => a.userId === user.userId && a.status !== "closed"
    );
    const sosCard = document.getElementById("active-sos-card");
    if (activeAlert) {
      sosCard.classList.remove("hidden");
      document.getElementById("sos-state-label").textContent = activeAlert.isTest ? "TEST SOS SENT" : "SOS ALERT SENT";
      document.getElementById("sos-state-sub").textContent = `Trigger: ${activeAlert.triggerSource} · ${activeAlert.notifiedCount} Close Ones notified`;
      document.getElementById("sos-badge-type").textContent = activeAlert.isTest ? "TEST" : "LIVE";
      document.getElementById("sos-loc-coords").textContent = `${activeAlert.location.latitude}, ${activeAlert.location.longitude}`;
      document.getElementById("sos-loc-meta").textContent = `±${activeAlert.location.accuracy}m · ${new Date(activeAlert.startedAt).toLocaleTimeString()}`;
      document.getElementById("primary-contact-label").textContent = primary ? primary.name : "Primary";
      document.getElementById("police-number-label").textContent = features.police_helpline || "112";

      const dispatchEl = document.getElementById("sos-dispatch-list");
      if (dispatchEl) {
        const msgEnc = encodeURIComponent(buildSosMessage(user));
        dispatchEl.innerHTML = contacts.length
          ? contacts
              .map((c) => {
                const digits = cleanPhoneDigits(c.phone);
                return `
                  <div class="dispatch-row">
                    <div>
                      <strong>${c.name}</strong>
                      <div class="small-muted">${c.phone}</div>
                    </div>
                    <div class="dispatch-btns">
                      <a class="btn-chip wa" href="https://wa.me/${digits}?text=${msgEnc}" target="_blank" rel="noopener">WhatsApp</a>
                      <a class="btn-chip" href="sms:${c.phone}?body=${msgEnc}">SMS</a>
                      <a class="btn-chip" href="tel:${c.phone}">Call</a>
                    </div>
                  </div>`;
              })
              .join("")
          : '<p class="small-muted">Add family or friends in Contacts to send SOS messages.</p>';
      }
    } else {
      sosCard.classList.add("hidden");
    }

    // Contacts List
    document.getElementById("contacts-count-label").textContent = `${contacts.length} contacts`;
    const contactsList = document.getElementById("contacts-list");
    contactsList.innerHTML = contacts.length
      ? contacts
          .map(
            (c) => `
        <div class="contact-item">
          <div>
            <strong>${c.name}</strong> ${c.primary_call ? '<span class="badge ok">Primary</span>' : ""}
            <div class="small-muted">${c.phone} &middot; ${c.relation}</div>
          </div>
          <div class="contact-actions">
            <button class="btn-link" data-del-contact="${c.contactId}">Remove</button>
          </div>
        </div>`
          )
          .join("")
      : '<p class="small-muted">No trusted contacts added yet.</p>';

    contactsList.querySelectorAll("[data-del-contact]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await apiPost("/api/contacts/delete", {
          userId: user.userId,
          contactId: btn.dataset.delContact,
        });
        if (res.ok) {
          state.db = res.db;
          renderAll();
          showToast("Contact removed.");
        }
      });
    });

    // Settings toggles
    document.getElementById("setting-sms-toggle").checked = !!user.settings?.smsFallback;
    document.getElementById("setting-audio-toggle").checked = !!user.settings?.audioEvidence;
    document.getElementById("setting-voice-sos-toggle").checked = user.settings?.voiceSosEnabled !== false;
    document.getElementById("setting-sound-toggle").checked = user.settings?.notificationSound !== false;

    updateVoiceSosUI();
    renderAlertHistory(user);
  }

  function renderAlertHistory(user) {
    const listEl = document.getElementById("alert-history-list");
    const countEl = document.getElementById("history-count-label");
    if (!listEl || !countEl) return;

    const allUserAlerts = (state.db.sosAlerts || []).filter((a) => a.userId === user.userId);
    const filtered = allUserAlerts.filter((a) => {
      if (state.historyFilter === "live") return !a.isTest;
      if (state.historyFilter === "test") return !!a.isTest;
      if (state.historyFilter === "closed") return a.status === "closed";
      return true;
    });

    countEl.textContent = `${filtered.length} of ${allUserAlerts.length} alerts`;

    if (!filtered.length) {
      listEl.innerHTML = '<p class="small-muted">No alerts match this filter yet.</p>';
      return;
    }

    listEl.innerHTML = filtered
      .map((a) => {
        const isClosed = a.status === "closed";
        const started = new Date(a.startedAt).toLocaleString();
        const ended = a.endedAt ? new Date(a.endedAt).toLocaleTimeString() : null;
        const lat = a.location?.latitude ?? 12.9141;
        const lng = a.location?.longitude ?? 74.8560;
        return `
          <div class="history-item">
            <div class="history-item-top">
              <strong>${a.alertId}</strong>
              <div class="history-item-badges">
                <span class="badge ${a.isTest ? "warning" : "danger"}">${a.isTest ? "TEST" : "LIVE"}</span>
                <span class="badge ${isClosed ? "ok" : "danger"}">${isClosed ? "CLOSED" : "ACTIVE"}</span>
              </div>
            </div>
            <div>Trigger: <code>${a.triggerSource}</code> &middot; Notified ${a.notifiedCount || 0} contacts</div>
            <div class="history-item-meta">
              <span>${started}${ended ? ` &rarr; ${ended}` : ""}</span>
              <a href="https://maps.google.com/?q=${lat},${lng}" target="_blank" rel="noopener">${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)} &nearr;</a>
            </div>
            ${
              !isClosed
                ? `<button class="btn safe-close-btn full mt-6" data-close-history-alert="${a.alertId}">Mark Safe &amp; Close</button>`
                : ""
            }
          </div>`;
      })
      .join("");

    listEl.querySelectorAll("[data-close-history-alert]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await apiPost("/api/sos/close", {
          userId: user.userId,
          alertId: btn.dataset.closeHistoryAlert,
        });
        if (res.ok) {
          state.db = res.db;
          renderAll();
          playNotificationSound("safe");
          showToast("Alert closed from history.");
        }
      });
    });
  }

  function renderAdmin() {
    const users = Object.values(state.db.all_user_info || {});
    const alerts = state.db.sosAlerts || [];
    const reports = state.db.app_reports || [];
    const features = state.db.admin_features || {};
    const audits = state.db.auditLogs || [];

    // KPIs
    document.getElementById("kpi-users").textContent = users.length;
    document.getElementById("kpi-active-sos").textContent = alerts.filter((a) => a.status !== "closed" && !a.isTest).length;
    document.getElementById("kpi-open-reports").textContent = reports.filter((r) => r.status === "open").length;

    // Feature Flags
    document.querySelectorAll("[data-flag]").forEach((cb) => {
      cb.checked = !!features[cb.dataset.flag];
    });
    document.getElementById("admin-helpline-input").value = features.police_helpline || "112";

    // Alerts Table
    const alertsBody = document.getElementById("admin-alerts-tbody");
    alertsBody.innerHTML = alerts.length
      ? alerts
          .slice(0, 8)
          .map(
            (a) => `
        <tr>
          <td><code>${a.alertId}</code></td>
          <td>${a.userName}</td>
          <td>${a.triggerSource} ${a.isTest ? '<span class="badge warning">TEST</span>' : ""}</td>
          <td><span class="badge ${a.status === "closed" ? "ok" : "danger"}">${a.status}</span></td>
          <td>${a.location.latitude}, ${a.location.longitude}</td>
          <td>${new Date(a.startedAt).toLocaleTimeString()}</td>
        </tr>`
          )
          .join("")
      : '<tr><td colspan="6" class="small-muted">No SOS alerts triggered yet.</td></tr>';

    // Users Table
    const query = (document.getElementById("admin-user-search").value || "").toLowerCase();
    const filteredUsers = users.filter(
      (u) => u.name.toLowerCase().includes(query) || u.phone.toLowerCase().includes(query)
    );
    const usersBody = document.getElementById("admin-users-tbody");
    usersBody.innerHTML = filteredUsers
      .map(
        (u) => `
      <tr>
        <td><strong>${u.name}</strong></td>
        <td>${u.phone}</td>
        <td>${Object.keys(u.close_ones || {}).length}</td>
        <td>${u.live_location?.battery_level ?? 80}%</td>
        <td><span class="badge ${u.status === "active" ? "ok" : "danger"}">${u.status}</span></td>
        <td>
          <button class="btn-link" data-toggle-user="${u.userId}" data-next-status="${u.status === "active" ? "disabled" : "active"}">
            ${u.status === "active" ? "Disable" : "Enable"}
          </button>
        </td>
      </tr>`
      )
      .join("");

    usersBody.querySelectorAll("[data-toggle-user]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await apiPost("/api/admin/user-status", {
          userId: btn.dataset.toggleUser,
          status: btn.dataset.nextStatus,
        });
        if (res.ok) {
          state.db = res.db;
          renderAll();
        }
      });
    });

    // Reports List
    const reportsEl = document.getElementById("admin-reports-list");
    reportsEl.innerHTML = reports
      .map(
        (r) => `
      <div class="admin-list-item">
        <div>
          <strong>${r.user_name}</strong> <span class="badge ${r.status === "open" ? "warning" : "ok"}">${r.status}</span>
          <div>${r.note}</div>
          <div class="small-muted">GPS: ${r.lat}, ${r.lng}</div>
        </div>
        ${
          r.status === "open"
            ? `<button class="btn-link" data-resolve-report="${r.reportId}">Resolve</button>`
            : ""
        }
      </div>`
      )
      .join("");

    reportsEl.querySelectorAll("[data-resolve-report]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await apiPost("/api/admin/report-status", {
          reportId: btn.dataset.resolveReport,
          status: "resolved",
        });
        if (res.ok) {
          state.db = res.db;
          renderAll();
        }
      });
    });

    // Audit Log
    document.getElementById("admin-audit-list").innerHTML = audits
      .slice(0, 10)
      .map(
        (l) => `
      <div class="admin-list-item">
        <div>
          <strong>${l.action}</strong>
          <div class="small-muted">Target: ${l.targetId}</div>
        </div>
        <span class="small-muted">${new Date(l.timestamp).toLocaleTimeString()}</span>
      </div>`
      )
      .join("");

    renderMobileAdmin();
  }

  function renderMobileAdmin() {
    if (!state.db) return;
    const users = Object.values(state.db.all_user_info || {});
    const alerts = state.db.sosAlerts || [];
    const reports = state.db.app_reports || [];
    const features = state.db.admin_features || {};
    const audits = state.db.auditLogs || [];

    const mUsers = document.getElementById("m-kpi-users");
    if (!mUsers) return;

    mUsers.textContent = users.length;
    document.getElementById("m-kpi-active-sos").textContent = alerts.filter(
      (a) => a.status !== "closed" && !a.isTest
    ).length;
    document.getElementById("m-kpi-open-reports").textContent = reports.filter(
      (r) => r.status === "open"
    ).length;
    document.getElementById("m-kpi-helpline").textContent = features.police_helpline || "112";
    document.getElementById("m-alerts-count").textContent = `${alerts.length} total`;

    document.querySelectorAll("[data-m-flag]").forEach((cb) => {
      cb.checked = !!features[cb.dataset.mFlag];
    });
    document.getElementById("m-admin-helpline-input").value = features.police_helpline || "112";

    // Mobile Admin Alerts
    const mAlertsEl = document.getElementById("m-admin-alerts-list");
    mAlertsEl.innerHTML = alerts.length
      ? alerts
          .slice(0, 8)
          .map((a) => {
            const isClosed = a.status === "closed";
            return `
              <div class="history-item">
                <div class="history-item-top">
                  <strong>${a.userName} (${a.alertId})</strong>
                  <div class="history-item-badges">
                    <span class="badge ${a.isTest ? "warning" : "danger"}">${a.isTest ? "TEST" : "LIVE"}</span>
                    <span class="badge ${isClosed ? "ok" : "danger"}">${a.status}</span>
                  </div>
                </div>
                <div class="small-muted">${a.triggerSource} &middot; ${new Date(a.startedAt).toLocaleTimeString()}</div>
                ${
                  !isClosed
                    ? `<button class="btn safe-close-btn full mt-6" data-m-close-alert="${a.alertId}">Close Alert</button>`
                    : ""
                }
              </div>`;
          })
          .join("")
      : '<p class="small-muted">No SOS alerts recorded.</p>';

    mAlertsEl.querySelectorAll("[data-m-close-alert]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await apiPost("/api/sos/close", { alertId: btn.dataset.mCloseAlert });
        if (res.ok) {
          state.db = res.db;
          renderAll();
          playNotificationSound("safe");
          showToast("Alert closed by Admin.");
        }
      });
    });

    // Mobile Admin Users
    const q = (document.getElementById("m-admin-user-search").value || "").toLowerCase();
    const filteredUsers = users.filter(
      (u) => u.name.toLowerCase().includes(q) || u.phone.toLowerCase().includes(q)
    );
    const mUsersEl = document.getElementById("m-admin-users-list");
    mUsersEl.innerHTML = filteredUsers.length
      ? filteredUsers
          .map(
            (u) => `
          <div class="history-item">
            <div class="history-item-top">
              <strong>${u.name}</strong>
              <span class="badge ${u.status === "active" ? "ok" : "danger"}">${u.status}</span>
            </div>
            <div class="history-item-meta">
              <span>${u.phone}</span>
              <button class="btn outline" data-m-toggle-user="${u.userId}" data-next-status="${
              u.status === "active" ? "disabled" : "active"
            }">${u.status === "active" ? "Disable" : "Enable"}</button>
            </div>
          </div>`
          )
          .join("")
      : '<p class="small-muted">No matching users.</p>';

    mUsersEl.querySelectorAll("[data-m-toggle-user]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await apiPost("/api/admin/user-status", {
          userId: btn.dataset.mToggleUser,
          status: btn.dataset.nextStatus,
        });
        if (res.ok) {
          state.db = res.db;
          renderAll();
          showToast("User status updated.");
        }
      });
    });

    // Mobile Admin Reports
    const mReportsEl = document.getElementById("m-admin-reports-list");
    mReportsEl.innerHTML = reports.length
      ? reports
          .map(
            (r) => `
          <div class="history-item">
            <div class="history-item-top">
              <strong>${r.user_name || "User"}</strong>
              <span class="badge ${r.status === "resolved" ? "ok" : "warning"}">${r.status}</span>
            </div>
            <div>${r.note || ""}</div>
            <div class="small-muted">GPS: ${r.lat}, ${r.lng}</div>
            ${
              r.status === "open"
                ? `<button class="btn outline full mt-6" data-m-resolve-report="${r.reportId}">Resolve</button>`
                : ""
            }
          </div>`
          )
          .join("")
      : '<p class="small-muted">No incident reports.</p>';

    mReportsEl.querySelectorAll("[data-m-resolve-report]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await apiPost("/api/admin/report-status", {
          reportId: btn.dataset.mResolveReport,
          status: "resolved",
        });
        if (res.ok) {
          state.db = res.db;
          renderAll();
          showToast("Report resolved.");
        }
      });
    });

    // Mobile Admin Audit Log
    document.getElementById("m-admin-audit-list").innerHTML = audits
      .slice(0, 6)
      .map(
        (l) => `
      <div class="history-item">
        <div class="history-item-top">
          <strong>${l.action}</strong>
          <span class="small-muted">${new Date(l.timestamp).toLocaleTimeString()}</span>
        </div>
        <div class="small-muted">Target: ${l.targetId}</div>
      </div>`
      )
      .join("");
  }

  // Clock
  setInterval(() => {
    const now = new Date();
    document.getElementById("phone-clock").textContent = now.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  }, 15000);

  applyTheme(state.theme);
  refreshBootstrap();
  setInterval(refreshBootstrap, 4000);

  // ==================== PWA INSTALL & SERVICE WORKER ====================
  let deferredInstallPrompt = null;
  const installBtns = [
    document.getElementById("btn-install-app"),
    document.getElementById("btn-install-app-settings"),
  ].filter(Boolean);

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installBtns.forEach((btn) => btn.classList.remove("hidden"));
  });

  installBtns.forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      if (outcome === "accepted") {
        showToast("Installing SAFELINK app...");
        installBtns.forEach((b) => b.classList.add("hidden"));
      }
      deferredInstallPrompt = null;
    });
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    installBtns.forEach((btn) => btn.classList.add("hidden"));
    showToast("SAFELINK installed successfully!");
  });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
  }
})();

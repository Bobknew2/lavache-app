/* ============================================================
   App UI
   ============================================================ */
(function () {
  const $ = (s) => document.querySelector(s);
  const S = window.Store;

  const state = { user: null, profile: null, photos: [], trash: [], loading: false, authMode: "in" };
  const PENDING_KEY = "lavache.pendingCode";

  /* ---------------- helpers ---------------- */
  let toastTimer;
  function toast(msg, ms = 2600) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), ms);
  }
  const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + "MB" : Math.round(b / 1024) + "KB");
  const day = 864e5;

  function errText(e) {
    const m = (e && (e.message || e.error_description || e.msg)) || "";
    if (/Invalid login credentials/i.test(m)) return "Wrong email or password";
    if (/already registered|already exists/i.test(m)) return "That email is already registered — try signing in";
    if (/Email not confirmed/i.test(m)) return "Confirm your email first — check your inbox";
    if (/Password should be at least/i.test(m)) return "Password too short — at least 6 characters";
    if (/Email address .* is invalid/i.test(m)) return "That email address is not accepted — use a real email address";
    if (/Failed to fetch|NetworkError/i.test(m)) return "Network problem — try again";
    if (/not a member/i.test(m)) return "This account is not in the group — enter the group code";
    if (/Could not find the function|function .* does not exist/i.test(m)) return "The group code is not set up in Supabase yet — the members-only SQL has to be run first";
    if (/Could not find the table|does not exist/i.test(m)) return "Tables not created in Supabase — run schema.sql";
    if (/Bucket not found/i.test(m)) return "Storage bucket missing in Supabase (run schema.sql)";
    if (/row-level security|new row violates/i.test(m)) return "Not allowed — this account is not in the group yet";
    return m || "Something went wrong — try again";
  }

  /* ---------------- auth ---------------- */
  function setAuthMode(mode) {
    state.authMode = mode;
    $("#tabIn").classList.toggle("on", mode === "in");
    $("#tabUp").classList.toggle("on", mode === "up");
    $("#authSubmit").textContent = mode === "in" ? "Sign in" : "Create account";
    $("#password").autocomplete = mode === "in" ? "current-password" : "new-password";
    $("#usernameField").classList.toggle("hidden", mode === "in");
    $("#username").required = mode === "up";
    $("#codeField").classList.toggle("hidden", mode === "in");
    $("#groupCode").required = mode === "up";
    const msg = $("#authMsg");
    msg.textContent = ""; msg.className = "msg";
  }
  $("#tabIn").onclick = () => setAuthMode("in");
  $("#tabUp").onclick = () => setAuthMode("up");

  $("#authForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("#email").value.trim();
    const password = $("#password").value;
    const username = $("#username").value.trim();
    const msg = $("#authMsg"), btn = $("#authSubmit");
    btn.disabled = true;
    msg.className = "msg"; msg.textContent = "One moment...";
    try {
      if (state.authMode === "in") {
        await S.signIn(email, password);
      } else {
        if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
          msg.className = "msg err";
          msg.textContent = "Username must be 3-20 letters, numbers or underscore";
          btn.disabled = false;
          return;
        }
        const code = $("#groupCode").value.trim();
        if (!code) {
          msg.className = "msg err";
          msg.textContent = "Enter the group code to create an account";
          btn.disabled = false;
          return;
        }
        msg.className = "msg"; msg.textContent = "Checking the code...";
        if (!(await S.checkCode(code))) {
          msg.className = "msg err";
          msg.textContent = "That group code is wrong — ask whoever sent you the link for the right one.";
          btn.disabled = false;
          return;
        }
        const r = await S.signUp(email, password, username, code);
        try { localStorage.setItem(PENDING_KEY, code); } catch (_) {}
        if (r && r.needConfirm) {
          msg.className = "msg ok";
          msg.textContent = "Account created ✅ Confirm your email, then sign in.";
          btn.disabled = false;
          return;
        }
      }
      await enter();
    } catch (err) {
      msg.className = "msg err";
      msg.textContent = errText(err);
    } finally {
      btn.disabled = false;
    }
  });

  /* ---------------- routing ---------------- */
  function showAuth() {
    $("#auth").classList.remove("hidden");
    $("#gate").classList.add("hidden");
    $("#app").classList.add("hidden");
  }

  function showGate(note) {
    $("#auth").classList.add("hidden");
    $("#app").classList.add("hidden");
    $("#gate").classList.remove("hidden");
    const msg = $("#gateMsg");
    msg.className = note ? "msg err" : "msg";
    msg.textContent = note || "";
    if (!$("#gateCode").value) {
      try { $("#gateCode").value = localStorage.getItem(PENDING_KEY) || ""; } catch (_) {}
    }
  }

  async function enter() {
    const user = await S.init();
    state.user = user;
    if (!user) {
      showAuth();
      return;
    }

    /* members only: an account without the group code sees nothing */
    let member = false, gateNote = "";
    try {
      member = await S.isMember();
    } catch (e) {
      gateNote = errText(e);
    }
    if (!member) {
      showGate(gateNote);
      return;
    }

    $("#auth").classList.add("hidden");
    $("#gate").classList.add("hidden");
    $("#app").classList.remove("hidden");
    try {
      state.profile = await S.getProfile();
    } catch (_) {
      state.profile = null;
    }
    $("#who").textContent = (state.profile && state.profile.username) || user.email || "";
    await loadPhotos();
    // purge photos older than 30 days in trash (instead of an external cron)
    try {
      const n = await S.purgeExpired();
      if (n) toast(`${n} old photos permanently deleted from Recently deleted`, 3200);
    } catch (_) {}
  }

  /* ---------------- group code gate ---------------- */
  $("#gateForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = $("#gateCode").value.trim();
    const msg = $("#gateMsg"), btn = $("#gateSubmit");
    if (!code) {
      msg.className = "msg err";
      msg.textContent = "Enter the group code";
      return;
    }
    btn.disabled = true;
    msg.className = "msg"; msg.textContent = "Checking...";
    try {
      const r = await S.joinGroup(code);
      if (r === "ok") {
        try { localStorage.removeItem(PENDING_KEY); } catch (_) {}
        msg.className = "msg ok"; msg.textContent = "Welcome ✓";
        await enter();
      } else if (r === "wrong_code") {
        msg.className = "msg err";
        msg.textContent = "Wrong group code — ask whoever sent you the link for the right one.";
      } else if (r === "no_code_set") {
        msg.className = "msg err";
        msg.textContent = "The group code has not been set up yet — the owner has to run the SQL in Supabase.";
      } else if (r === "not_signed_in") {
        msg.className = "msg err";
        msg.textContent = "Your session expired — sign in again.";
        showAuth();
      } else {
        msg.className = "msg err";
        msg.textContent = "Something went wrong — try again.";
      }
    } catch (err) {
      msg.className = "msg err";
      msg.textContent = errText(err);
    } finally {
      btn.disabled = false;
    }
  });

  $("#gateSignOut").onclick = () => $("#logoutBtn").click();

  $("#logoutBtn").onclick = async () => {
    await S.signOut();
    state.photos = []; state.trash = []; state.user = null; state.profile = null;
    $("#grid").innerHTML = "";
    closeTrash();
    $("#gateCode").value = "";
    $("#gateMsg").textContent = "";
    showAuth();
    $("#password").value = "";
  };

  $("#refreshBtn").onclick = () => loadPhotos(true);

  /* ---------------- gallery ---------------- */
  async function loadPhotos(showToast) {
    if (state.loading) return;
    state.loading = true;
    try {
      state.photos = await S.list();
      renderGrid();
      if (showToast) toast(state.photos.length ? "Refreshed ✓" : "No photos yet");
    } catch (e) {
      toast("Could not load photos: " + errText(e), 4000);
    } finally {
      state.loading = false;
    }
  }

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  function monthKey(p) {
    const d = new Date(p.createdAt || p.created_at || Date.now());
    if (isNaN(d.getTime())) return "0000-01";
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
  }
  function monthLabel(key) {
    const parts = key.split("-");
    return MONTHS[Number(parts[1]) - 1] + " " + parts[0];
  }

  function renderGrid() {
    const grid = $("#grid");
    grid.innerHTML = "";
    const empty = $("#empty");
    if (!state.photos.length) {
      empty.classList.remove("hidden");
      if (scrub) { scrub.classList.add("hidden"); scrubDate.classList.remove("on"); }
      return;
    }
    empty.classList.add("hidden");

    /* group by month, keeping the newest-first order the query returned */
    const groups = new Map();
    state.photos.forEach((p, i) => {
      const k = monthKey(p);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(i);
    });

    const frag = document.createDocumentFragment();
    groups.forEach((idxs, key) => {
      const sec = document.createElement("section");
      sec.className = "month";
      const head = document.createElement("h3");
      head.className = "month-head";
      head.id = "m-" + key;
      head.textContent = monthLabel(key);
      sec.appendChild(head);

      const box = document.createElement("div");
      box.className = "month-grid";
      idxs.forEach((i) => {
        const p = state.photos[i];
        const d = document.createElement("div");
        d.className = "tile"; d.dataset.i = i;
        const img = document.createElement("img");
        img.loading = "lazy"; img.decoding = "async"; img.src = p.url; img.alt = "";
        d.appendChild(img);
        box.appendChild(d);
      });
      sec.appendChild(box);
      frag.appendChild(sec);
    });
    grid.appendChild(frag);

    /* the scrubber is only worth showing once the grid actually scrolls */
    if (scrub) {
      const showScrub = state.photos.length >= 12;
      scrub.classList.toggle("hidden", !showScrub);
      if (!showScrub) scrubDate.classList.remove("on");
      syncHandle();
    }
  }



  $("#grid").addEventListener("click", (e) => {
    const tile = e.target.closest(".tile");
    if (tile) openViewer(Number(tile.dataset.i));
  });

  /* ---------------- side scrubber ---------------- */
  const scrub = $("#scrub"), scrubHandle = $("#scrubHandle"), scrubDate = $("#scrubDate");
  let scrubbing = false, scrubHideTimer = null;

  function docMax() {
    const el = document.documentElement;
    return Math.max(1, (el.scrollHeight || 0) - (window.innerHeight || 0));
  }
  function scrollFraction() {
    const y = window.scrollY || (document.documentElement && document.documentElement.scrollTop) || 0;
    return Math.min(1, Math.max(0, y / docMax()));
  }
  function syncHandle() {
    if (!scrub || scrub.classList.contains("hidden")) return;
    const track = scrub.clientHeight || 0;
    const h = scrubHandle.offsetHeight || 56;
    const y = scrollFraction() * Math.max(0, track - h);
    scrubHandle.style.transform = "translate(-50%, " + Math.round(y) + "px)";
  }
  function fmtDay(p) {
    const d = new Date(p.createdAt || p.created_at || Date.now());
    if (isNaN(d.getTime())) return "";
    return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear();
  }
  function photoAt(f) {
    const n = state.photos.length;
    if (!n) return null;
    return state.photos[Math.min(n - 1, Math.max(0, Math.round(f * (n - 1))))];
  }
  function paintLabel(clientY, f) {
    const p = photoAt(f);
    if (!p) return;
    scrubDate.textContent = fmtDay(p);
    scrubDate.style.top = Math.round(Math.max(76, Math.min((window.innerHeight || 800) - 40, clientY))) + "px";
    scrubDate.classList.add("on");
  }
  function scrubTo(clientY) {
    const r = scrub.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientY - r.top) / Math.max(1, r.height)));
    window.scrollTo(0, Math.round(f * docMax()));
    syncHandle();
    paintLabel(clientY, f);
  }
  function endScrub() {
    if (!scrubbing) return;
    scrubbing = false;
    scrub.classList.remove("on");
    clearTimeout(scrubHideTimer);
    scrubHideTimer = setTimeout(() => scrubDate.classList.remove("on"), 700);
  }

  /* press on the strip: a drag scrubs, a quick tap opens the photo underneath */
  let press = null;

  function photoUnder(x, y) {
    if (typeof document.elementFromPoint !== "function") return null;
    const prev = scrub.style.pointerEvents;
    scrub.style.pointerEvents = "none";
    let el = null;
    try { el = document.elementFromPoint(x, y); } catch (_) {}
    scrub.style.pointerEvents = prev;
    const tile = el && el.closest ? el.closest(".tile") : null;
    return tile ? Number(tile.dataset.i) : null;
  }

  if (scrub) scrub.addEventListener("pointerdown", (e) => {
    if (!state.photos.length) return;
    press = { x: e.clientX, y: e.clientY, moved: false };
    if (typeof scrub.setPointerCapture === "function") {
      try { scrub.setPointerCapture(e.pointerId); } catch (_) {}
    }
    if (e.preventDefault) e.preventDefault();
  });

  if (scrub) {
    window.addEventListener("pointermove", (e) => {
      if (!press) return;
      if (!press.moved) {
        /* a few pixels of travel means a drag, not a tap */
        if (Math.abs(e.clientY - press.y) < 6 && Math.abs(e.clientX - press.x) < 6) return;
        press.moved = true;
        scrubbing = true;
        scrub.classList.add("on");
      }
      if (e.preventDefault) e.preventDefault();
      scrubTo(e.clientY);
    }, { passive: false });

    window.addEventListener("pointerup", (e) => {
      if (!press) return;
      const wasDrag = press.moved;
      const at = { x: e.clientX, y: e.clientY };
      press = null;
      if (wasDrag) { endScrub(); return; }
      const i = photoUnder(at.x, at.y);
      if (i !== null && !isNaN(i)) openViewer(i);
    });

    window.addEventListener("pointercancel", () => { press = null; endScrub(); });
    window.addEventListener("scroll", syncHandle, { passive: true });
    window.addEventListener("resize", syncHandle);
  }

  /* ---------------- upload ---------------- */
  $("#fab").onclick = () => $("#fileInput").click();

  $("#fileInput").addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    const fab = $("#fab");
    fab.classList.add("busy"); fab.textContent = "…";
    let done = 0, failed = 0, lastInfo = "";
    for (const f of files) {
      try {
        const res = await S.upload(f, (stage) => { fab.textContent = stage === "compressing" ? "⏳" : "↑"; });
        done++;
        if (res._compression) {
          const c = res._compression;
          lastInfo = `Compressed ${c.srcW}×${c.srcH} (${fmtSize(c.srcBytes)}) → ${res.width}×${res.height} (${fmtSize(c.outBytes)})`;
        }
        state.photos.unshift(res);
        renderGrid();
      } catch (err) {
        failed++;
        toast("Upload failed: " + errText(err), 4000);
      }
    }
    fab.classList.remove("busy"); fab.textContent = "+";
    if (done) {
      toast((failed ? `${done} uploaded, ${failed} failed` : `${done} uploaded ✓`) + (lastInfo ? " — " + lastInfo : ""), 4200);
      await loadPhotos();
    }
  });

  /* ---------------- viewer ---------------- */
  const viewer = $("#viewer"), stage = $("#stage"), bigImg = $("#bigImg");
  const V = { idx: 0, scale: 1, tx: 0, ty: 0, dragging: false, sx: 0, sy: 0, dx: 0, dy: 0, pinch: false, d0: 0, s0: 1, lastTap: 0, moved: false };

  function applyTransform(animate) {
    bigImg.style.transition = animate ? "transform .18s ease-out" : "none";
    bigImg.style.transform = `translate(${V.tx}px, ${V.ty}px) scale(${V.scale})`;
    bigImg.classList.toggle("zoomed", V.scale > 1.01);
  }
  function resetZoom() { V.scale = 1; V.tx = 0; V.ty = 0; applyTransform(true); }

  function openViewer(i) {
    if (!state.photos.length) return;
    V.idx = Math.max(0, Math.min(i, state.photos.length - 1));
    resetZoom();
    bigImg.src = state.photos[V.idx].url;
    $("#counter").textContent = `${V.idx + 1} / ${state.photos.length}`;
    viewer.classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }
  function closeViewer() {
    viewer.classList.add("hidden");
    document.body.style.overflow = "";
    bigImg.src = "";
  }
  function go(delta) {
    const n = V.idx + delta;
    if (n < 0 || n >= state.photos.length) { V.tx = 0; applyTransform(true); return; }
    V.idx = n; resetZoom();
    bigImg.src = state.photos[V.idx].url;
    $("#counter").textContent = `${V.idx + 1} / ${state.photos.length}`;
  }
  $("#closeViewer").onclick = closeViewer;

  const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

  stage.addEventListener("touchstart", (e) => {
    if (e.touches.length === 2) {
      V.pinch = true; V.dragging = false;
      V.d0 = dist(e.touches[0], e.touches[1]); V.s0 = V.scale;
      e.preventDefault();
    } else if (e.touches.length === 1) {
      V.dragging = true; V.pinch = false; V.moved = false;
      V.sx = e.touches[0].clientX; V.sy = e.touches[0].clientY;
      V.dx = 0; V.dy = 0;
      bigImg.style.transition = "none";
    }
  }, { passive: false });

  stage.addEventListener("touchmove", (e) => {
    if (V.pinch && e.touches.length === 2) {
      const d = dist(e.touches[0], e.touches[1]);
      V.scale = Math.max(1, Math.min(5, V.s0 * (d / (V.d0 || 1))));
      if (V.scale <= 1.01) { V.tx = 0; V.ty = 0; }
      applyTransform(false);
      e.preventDefault();
      return;
    }
    if (V.dragging && e.touches.length === 1) {
      const t = e.touches[0];
      V.dx = t.clientX - V.sx; V.dy = t.clientY - V.sy;
      if (Math.abs(V.dx) > 8) V.moved = true;
      if (V.scale > 1.01) { V.tx = V.dx; V.ty = V.dy; applyTransform(false); }
      else if (Math.abs(V.dx) > Math.abs(V.dy)) bigImg.style.transform = `translate(${V.dx * 0.55}px, 0) scale(1)`;
      e.preventDefault();
    }
  }, { passive: false });

  stage.addEventListener("touchend", () => {
    if (V.pinch) { V.pinch = false; if (V.scale < 1.05) resetZoom(); return; }
    if (!V.dragging) return;
    V.dragging = false;
    if (V.scale > 1.01) { if (V.scale < 1.05) resetZoom(); return; }

    const now = Date.now();
    const isTap = !V.moved && Math.abs(V.dx) < 12 && Math.abs(V.dy) < 12;
    if (isTap && now - V.lastTap < 300) {
      V.scale = V.scale > 1.01 ? 1 : 2.5;
      V.tx = 0; V.ty = 0;
      applyTransform(true); V.lastTap = 0;
      return;
    }
    if (isTap) V.lastTap = now;

    if (Math.abs(V.dx) > 60 && Math.abs(V.dx) > Math.abs(V.dy)) go(V.dx > 0 ? -1 : 1);
    else { V.tx = 0; applyTransform(true); }
  });

  stage.addEventListener("mousedown", (e) => {
    V.dragging = true; V.moved = false;
    V.sx = e.clientX; V.sy = e.clientY; V.dx = 0; V.dy = 0;
    bigImg.style.transition = "none";
  });
  window.addEventListener("mousemove", (e) => {
    if (!V.dragging) return;
    V.dx = e.clientX - V.sx; V.dy = e.clientY - V.sy;
    if (Math.abs(V.dx) > 8) V.moved = true;
    if (V.scale > 1.01) { V.tx = V.dx; V.ty = V.dy; applyTransform(false); }
    else if (Math.abs(V.dx) > Math.abs(V.dy)) bigImg.style.transform = `translate(${V.dx * 0.55}px,0) scale(1)`;
  });
  window.addEventListener("mouseup", () => {
    if (!V.dragging) return;
    V.dragging = false;
    if (V.scale > 1.01) return;
    if (Math.abs(V.dx) > 80 && Math.abs(V.dx) > Math.abs(V.dy)) go(V.dx > 0 ? -1 : 1);
    else { V.tx = 0; applyTransform(true); }
  });

  stage.addEventListener("dblclick", (e) => {
    e.preventDefault();
    V.scale = V.scale > 1.01 ? 1 : 2.5;
    V.tx = 0; V.ty = 0;
    applyTransform(true);
  });

  stage.addEventListener("wheel", (e) => {
    if (viewer.classList.contains("hidden")) return;
    e.preventDefault();
    V.scale = Math.max(1, Math.min(5, V.scale + (e.deltaY < 0 ? 0.3 : -0.3)));
    if (V.scale <= 1.01) { V.tx = 0; V.ty = 0; }
    applyTransform(false);
  }, { passive: false });

  window.addEventListener("keydown", (e) => {
    if (viewer.classList.contains("hidden")) return;
    if (e.key === "Escape") closeViewer();
    if (e.key === "ArrowLeft") go(1);
    if (e.key === "ArrowRight") go(-1);
  });

  async function currentBlob() {
    const p = state.photos[V.idx];
    const res = await fetch(p.url);
    return { blob: await res.blob(), name: `lavache-${p.id}.jpg` };
  }

  $("#shareBtn").onclick = async () => {
    const p = state.photos[V.idx];
    try {
      const { blob, name } = await currentBlob();
      const file = new File([blob], name, { type: blob.type || "image/jpeg" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: "La vache qui rit" });
      } else if (navigator.share) {
        await navigator.share({ title: "La vache qui rit", url: p.url });
      } else throw new Error("no-share");
    } catch (e) {
      if (e && e.name === "AbortError") return;
      toast("Sharing is not supported here — downloading instead", 3200);
      $("#downloadBtn").click();
    }
  };

  $("#downloadBtn").onclick = async () => {
    try {
      const { blob, name } = await currentBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast("Saved ✓");
    } catch (e) { toast("Could not save the image", 3000); }
  };

  /* soft delete — any signed-in member */
  $("#deleteBtn").onclick = async () => {
    const p = state.photos[V.idx];
    if (!p) return;
    if (!confirm("Delete this photo? It moves to Recently deleted and can be restored within 30 days.")) return;
    try {
      await S.softDelete(p);
      state.photos.splice(V.idx, 1);
      renderGrid();
      if (!state.photos.length) { closeViewer(); toast("Moved to Recently deleted — restore it from 🗑"); return; }
      V.idx = Math.min(V.idx, state.photos.length - 1);
      bigImg.src = state.photos[V.idx].url;
      $("#counter").textContent = `${V.idx + 1} / ${state.photos.length}`;
      resetZoom();
      toast("Moved to Recently deleted — restorable for 30 days");
    } catch (e) { toast("Could not delete: " + errText(e), 4000); }
  };

  /* ---------------- recently deleted ---------------- */
  const trashView = $("#trashView");

  async function openTrash() {
    trashView.classList.remove("hidden");
    document.body.style.overflow = "hidden";
    await loadTrash();
  }
  function closeTrash() {
    trashView.classList.add("hidden");
    document.body.style.overflow = "";
  }
  $("#trashBtn").onclick = openTrash;
  $("#closeTrash").onclick = closeTrash;

  async function loadTrash() {
    const g = $("#trashGrid");
    g.innerHTML = "<div style='padding:30px;color:#8a8a8e;font-size:13px;text-align:center'>Loading...</div>";
    try {
      state.trash = await S.trashList();
      renderTrash();
    } catch (e) {
      g.innerHTML = "";
      toast("Could not load Recently deleted: " + errText(e), 4000);
    }
  }

  function renderTrash() {
    const g = $("#trashGrid");
    g.innerHTML = "";
    const empty = $("#trashEmpty");
    if (!state.trash.length) { empty.classList.remove("hidden"); return; }
    empty.classList.add("hidden");

    state.trash.forEach((p, i) => {
      const left = Math.max(0, 30 - Math.floor((Date.now() - new Date(p.deletedAt || p.deleted_at).getTime()) / day));
      const card = document.createElement("div");
      card.className = "tcard";
      card.innerHTML = `
        <div class="ph"><img loading="lazy" src="${p.url}" alt=""></div>
        <span class="left">${left} ${left === 1 ? "day" : "days"}</span>
        <div class="meta">Deleted by ${p.deletedByUsername || p.deleted_by_username || "—"}</div>
        <div class="acts">
          <button class="restore" data-act="restore" data-i="${i}">Restore</button>
          <button class="kill" data-act="kill" data-i="${i}">Delete forever</button>
        </div>`;
      g.appendChild(card);
    });
  }

  $("#trashGrid").addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const p = state.trash[Number(btn.dataset.i)];
    if (!p) return;
    btn.disabled = true;
    try {
      if (btn.dataset.act === "restore") {
        await S.restore(p);
        toast("Restored to the gallery ✓");
      } else {
        if (!confirm("Delete forever? This cannot be undone.")) { btn.disabled = false; return; }
        await S.purgeOne(p);
        toast("Permanently deleted");
      }
      await loadTrash();
      await loadPhotos();
    } catch (err) {
      btn.disabled = false;
      toast(errText(err), 4000);
    }
  });

  /* ---------------- boot ---------------- */
  // splash: this click is the user gesture that starts the music
  let booted = false;
  function boot() {
    if (booted) return;
    booted = true;
    $("#splash").classList.add("hidden");
    if (window.BgAudio) { window.BgAudio.show(true); window.BgAudio.start(); }
    enter();
  }
  $("#splashBtn").addEventListener("click", boot);

  // setTimeout: supabase blocks auth calls made directly inside the callback
  S.onAuth(() => { if (booted) setTimeout(enter, 0); });

  if ("serviceWorker" in navigator) {
    let swReloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (swReloading) return;
      const fab = document.querySelector("#fab");
      if (fab && fab.classList.contains("busy")) {
        setTimeout(() => window.location.reload(), 1500);
        return;
      }
      swReloading = true;
      window.location.reload();
    });
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw2.js").catch(() => {}));
  }

  const note = $("#modeNote");
  if (!S.hasKeys) {
    note.innerHTML = "Local test mode (photos stay on this device)<br>Add your Supabase keys in config.js";
  } else {
    note.textContent = "Connected to Supabase ✓";
  }
})();

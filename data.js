/* ============================================================
   Data layer — every cloud call lives here and only here.
   Two implementations:
     • supabase → active as soon as keys are set in config.js
     • local    → localStorage stand-in for testing without keys.
   ============================================================ */
(function () {
  const C = window.APP_CONFIG || {};
  const hasKeys = !!(C.SUPABASE_URL && C.SUPABASE_ANON_KEY && window.supabase);
  const TRASH_DAYS = 30;

  /* ---------- client-side image compression ---------- */
  async function compressImage(file, maxDim, quality) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch (e) {
      bitmap = await new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = rej;
        img.src = URL.createObjectURL(file);
      });
    }
    const sw = bitmap.width, sh = bitmap.height;
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, w, h);
    if (bitmap.close) bitmap.close();
    const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", quality));
    if (!blob) throw new Error("Image compression failed");
    return { blob, width: w, height: h, srcW: sw, srcH: sh };
  }

  /* ================= Supabase ================= */
  function SupabaseStore() {
    const client = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
    const BUCKET = C.BUCKET || "photos";
    const TTL = C.SIGNED_URL_TTL || 21600;

    async function sign(rows) {
      if (!rows || !rows.length) return [];
      const paths = rows.map((r) => r.path);
      const { data, error } = await client.storage.from(BUCKET).createSignedUrls(paths, TTL);
      if (error) throw error;
      const map = new Map((data || []).map((s) => [s.path, s.signedUrl]));
      return rows.map((r) => ({ ...r, url: map.get(r.path) || "" })).filter((r) => r.url);
    }

    return {
      mode: "supabase",
      client,
      TRASH_DAYS,

      async init() {
        const { data } = await client.auth.getSession();
        return data.session ? data.session.user : null;
      },

      onAuth(cb) {
        client.auth.onAuthStateChange((_e, s) => cb(s ? s.user : null));
      },

      async signIn(email, password) {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        return data.user;
      },

      async signUp(email, password, username, groupCode) {
        const { data, error } = await client.auth.signUp({
          email,
          password,
          options: { data: { username, group_code: groupCode || "" } },
        });
        if (error) throw error;
        return { user: data.user, needConfirm: !data.session };
      },

      /* ---- members only ---- */
      async isMember() {
        const { data, error } = await client.rpc("is_member");
        if (error) throw error;
        return data === true;
      },

      async checkCode(code) {
        const { data, error } = await client.rpc("check_group_code", { p_code: String(code || "") });
        if (error) throw error;
        return data === true;
      },

      /* 'ok' | 'wrong_code' | 'no_code_set' | 'not_signed_in' */
      async joinGroup(code) {
        const { data, error } = await client.rpc("join_group", { p_code: String(code || "") });
        if (error) throw error;
        return String(data || "");
      },

      async getProfile() {
        const { data: u } = await client.auth.getUser();
        const user = u && u.user;
        if (!user) return null;
        const fallback = { username: (user.email || "member").split("@")[0] };
        const { data, error } = await client
          .from("profiles")
          .select("username")
          .eq("id", user.id)
          .maybeSingle();
        if (error || !data) return fallback;
        return data;
      },

      async signOut() { await client.auth.signOut(); },

      /* gallery: live rows only (RLS hides deleted too) */
      async list() {
        const { data, error } = await client
          .from("photos")
          .select("id,owner,owner_email,path,width,height,created_at")
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
          .limit(500);
        if (error) throw error;
        return sign(data || []);
      },

      /* recently deleted */
      async trashList() {
        const { data, error } = await client.rpc("trash_list");
        if (error) throw error;
        return sign(data || []);
      },

      async upload(file, onStage) {
        const { data: u } = await client.auth.getUser();
        const user = u && u.user;
        if (!user) throw new Error("You need to sign in first");

        onStage && onStage("compressing");
        const { blob, width, height, srcW, srcH } = await compressImage(
          file, C.MAX_DIM || 1400, C.JPEG_QUALITY || 0.82
        );

        const path = `${user.id}/${crypto.randomUUID()}.jpg`;
        onStage && onStage("uploading");
        const { error: upErr } = await client.storage
          .from(BUCKET)
          .upload(path, blob, { contentType: "image/jpeg", upsert: false, cacheControl: "31536000" });
        if (upErr) throw upErr;

        const { data: row, error: dbErr } = await client
          .from("photos")
          .insert({ owner: user.id, owner_email: user.email, path, width, height, bytes: blob.size })
          .select()
          .single();

        if (dbErr) {
          await client.storage.from(BUCKET).remove([path]).catch(() => {});
          throw dbErr;
        }

        const { data: s } = await client.storage.from(BUCKET).createSignedUrl(path, TTL);
        return {
          id: row.id, owner: row.owner, ownerEmail: row.owner_email, path,
          width, height, createdAt: row.created_at,
          url: (s && s.signedUrl) || "",
          _compression: { srcW, srcH, srcBytes: file.size, outBytes: blob.size },
        };
      },

      /* soft delete — any member; runs in the database so the code can't be bypassed */
      async softDelete(photo) {
        const { error } = await client.rpc("soft_delete_photo", { p_id: photo.id });
        if (error) throw error;
      },

      async restore(photo) {
        const { error } = await client.rpc("restore_photo", { p_id: photo.id });
        if (error) throw error;
      },

      async purgeOne(photo) {
        const { error } = await client.rpc("purge_photo", { p_id: photo.id });
        if (error) throw error;
      },

      /* automatic purge after 30 days — called by the app itself */
      async purgeExpired() {
        const { data, error } = await client.rpc("purge_expired_trash");
        if (error) throw error;
        return data || 0;
      },
    };
  }

  /* ================= local implementation (testing only) ================= */
  function LocalStore() {
    const PH = "lavache.local.photos";
    const US = "lavache.local.user";
    const read = () => JSON.parse(localStorage.getItem(PH) || "[]");
    const write = (a) => localStorage.setItem(PH, JSON.stringify(a));
    const mkUser = (email) => ({ id: "local-" + btoa(unescape(encodeURIComponent(email))).replace(/=/g, ""), email });

    return {
      mode: "local",
      TRASH_DAYS,

      async init() {
        const raw = localStorage.getItem(US);
        return raw ? JSON.parse(raw) : null;
      },
      onAuth() {},
      async signIn(email) {
        if (String(email).length < 3) throw new Error("Invalid email");
        let username = null;
        const prev = localStorage.getItem(US);
        if (prev) {
          try {
            const p = JSON.parse(prev);
            if (p.email === email) username = p.username;
          } catch (_) {}
        }
        const u = { ...mkUser(email), username: username || String(email).split("@")[0] };
        localStorage.setItem(US, JSON.stringify(u));
        return u;
      },
      async signUp(email, _password, username) {
        const u = { ...mkUser(email), username: username || String(email).split("@")[0] };
        localStorage.setItem(US, JSON.stringify(u));
        return { user: u, needConfirm: false };
      },

      async isMember() { return localStorage.getItem("lavache.local.member") === "1"; },
      async checkCode(code) { return String(code || "").trim().length >= 4; },
      async joinGroup(code) {
        if (String(code || "").trim().length < 4) return "wrong_code";
        localStorage.setItem("lavache.local.member", "1");
        return "ok";
      },
      async getProfile() {
        const raw = localStorage.getItem(US);
        if (!raw) return null;
        const u = JSON.parse(raw);
        return { username: u.username || (u.email || "member").split("@")[0] };
      },
      async signOut() { localStorage.removeItem(US); localStorage.removeItem("lavache.local.member"); },

      async list() {
        return read().filter((p) => !p.deletedAt).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      },

      async trashList() {
        const cutoff = Date.now() - TRASH_DAYS * 864e5;
        return read()
          .filter((p) => p.deletedAt && new Date(p.deletedAt).getTime() > cutoff)
          .sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1));
      },

      async upload(file, onStage) {
        const raw = localStorage.getItem(US);
        if (!raw) throw new Error("You need to sign in first");
        const user = JSON.parse(raw);
        onStage && onStage("compressing");
        const { blob, width, height, srcW, srcH } = await compressImage(
          file, C.MAX_DIM || 1400, C.JPEG_QUALITY || 0.82
        );
        onStage && onStage("uploading");
        const dataUrl = await new Promise((res) => {
          const fr = new FileReader();
          fr.onload = () => res(fr.result);
          fr.readAsDataURL(blob);
        });
        const item = {
          id: "p-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
          owner: user.id, ownerEmail: user.email, path: "local/" + Date.now() + ".jpg",
          width, height, createdAt: new Date().toISOString(), url: dataUrl,
          deletedAt: null, deletedByEmail: null,
        };
        const all = read(); all.push(item); write(all);
        return { ...item, _compression: { srcW, srcH, srcBytes: file.size, outBytes: blob.size } };
      },

      async softDelete(photo) {
        const raw = localStorage.getItem(US);
        const user = raw ? JSON.parse(raw) : { email: "" };
        const all = read();
        const it = all.find((p) => p.id === photo.id);
        if (!it) return;
        it.deletedAt = new Date().toISOString();
        it.deletedByEmail = user.email;
        it.deletedByUsername = user.username || (user.email || "").split("@")[0];
        write(all);
      },

      async restore(photo) {
        const all = read();
        const it = all.find((p) => p.id === photo.id);
        if (!it) return;
        it.deletedAt = null; it.deletedByEmail = null; it.deletedByUsername = null;
        write(all);
      },

      async purgeOne(photo) {
        write(read().filter((p) => p.id !== photo.id));
      },

      async purgeExpired() {
        const cutoff = Date.now() - TRASH_DAYS * 864e5;
        const all = read();
        const keep = all.filter((p) => !(p.deletedAt && new Date(p.deletedAt).getTime() < cutoff));
        const removed = all.length - keep.length;
        if (removed) write(keep);
        return removed;
      },
    };
  }

  window.Store = hasKeys ? SupabaseStore() : LocalStore();
  window.Store.hasKeys = hasKeys;
})();

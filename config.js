/* ============================================================
   The only settings file — everything is configured here.
   ============================================================ */
window.APP_CONFIG = {
  // Supabase → Settings → API
  SUPABASE_URL: "https://jecptxxqipigfsytuvjw.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_orngOPXYn9iiUl71O2zH9g_0S1Zub5y",

  // Storage bucket name (created by supabase/schema.sql)
  BUCKET: "photos",

  // Client-side compression before upload
  MAX_DIM: 1800,           // longest edge in pixels
  JPEG_QUALITY: 0.85,

  // Signed URL lifetime in seconds (6 hours)
  SIGNED_URL_TTL: 21600,
};

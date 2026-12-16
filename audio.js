/* ============================================================
   Background music — the original repo file, bundled at media/theme.mp3
   Started by the splash Enter button (a real user gesture),
   not autoplay, and not on some random interaction.
   ============================================================ */
(function () {
  const KEY = "lavache.sound";          // "on" | "off"
  const VOLUME = 0.45;
  const audio = document.getElementById("bgm");
  const btn = document.getElementById("soundBtn");
  if (!audio || !btn) return;

  const ICON_ON =
    '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"></polygon>' +
    '<path d="M15.5 8.5a5 5 0 0 1 0 7"></path><path d="M18.5 5.5a9 9 0 0 1 0 13"></path></svg>';
  const ICON_OFF =
    '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"></polygon>' +
    '<line x1="16" y1="9" x2="21" y2="15"></line><line x1="21" y1="9" x2="16" y2="15"></line></svg>';

  audio.loop = true;
  audio.volume = VOLUME;

  // if the user muted it before, never start it on its own
  let enabled = localStorage.getItem(KEY) !== "off";
  let started = false;

  function paint() {
    btn.innerHTML = enabled ? ICON_ON : ICON_OFF;
    btn.classList.toggle("off", !enabled);
    btn.setAttribute("aria-label", enabled ? "Mute" : "Unmute");
    btn.title = enabled ? "Mute" : "Unmute";
  }

  function play() {
    const p = audio.play();
    if (p && p.catch) p.catch(() => {});
  }

  window.BgAudio = {
    // called by the splash Enter button
    start() {
      started = true;
      if (enabled) play();
    },
    show(v) {
      btn.classList.toggle("hidden", !v);
    },
    isPlaying() { return !audio.paused; },
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    enabled = !enabled;
    localStorage.setItem(KEY, enabled ? "on" : "off");
    if (enabled) play(); else audio.pause();
    paint();
  });

  // resume when the tab comes back if sound is on
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && enabled && started && audio.paused) play();
  });

  paint();
})();

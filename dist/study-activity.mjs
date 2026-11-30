export const STUDY_ACTIVITY = 'study-activity';
const IDLE_MS = 3 * 60 * 1000;

export function trackStudyActivity({isStudying, record}) {
  let activeSince = null;
  let lastAction = 0;
  let idleTimer = 0;
  let eligible = false;

  function finish(now = Date.now()) {
    clearTimeout(idleTimer);
    idleTimer = 0;
    if (activeSince === null) return;
    const start = activeSince;
    const end = Math.min(now, lastAction + IDLE_MS);
    activeSince = null;
    if (end > start) record(start, end);
  }

  function checkIdle() {
    const remaining = lastAction + IDLE_MS - Date.now();
    if (remaining > 0) idleTimer = setTimeout(checkIdle, remaining);
    else finish();
  }

  function touch() {
    const now = Date.now();
    if (activeSince !== null && (now < lastAction || now - lastAction >= IDLE_MS)) finish(now);
    activeSince ??= now;
    lastAction = now;
    if (!idleTimer) idleTimer = setTimeout(checkIdle, IDLE_MS);
  }

  function pause() {
    eligible = false;
    finish();
  }

  function refresh() {
    if (document.hidden || !document.hasFocus() || !isStudying()) {
      pause();
      return;
    }
    if (!eligible) {
      eligible = true;
      touch();
    }
  }

  const interact = () => {
    refresh();
    if (eligible) touch();
  };
  for (const event of ['pointerdown', 'keydown', 'input', 'scroll']) {
    document.addEventListener(event, interact, {capture:true, passive:true});
  }
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('focus', refresh);
  window.addEventListener('blur', pause);
  window.addEventListener('pageshow', refresh);
  window.addEventListener('pagehide', pause);
  return {refresh, pause, markActivity: interact};
}

export const PRACTICE_ACTIVITY_PREFIX = 'cet6-activity-pending:';
const PRACTICE_MODULES = new Set(['listening', 'reading', 'writing', 'translation', 'exam']);

export function trackPracticeActivity(module, isStudying) {
  const activity = trackStudyActivity({
    isStudying,
    record(start, at) {
      // Stage each interval separately so other pages can keep saving their own progress.
      const key = PRACTICE_ACTIVITY_PREFIX + [module, start, at].join(':');
      try {
        localStorage.setItem(key, JSON.stringify({mode: STUDY_ACTIVITY, module, start, at}));
      } catch {
        // Storage may be unavailable in this browsing context.
      }
    }
  });
  activity.refresh();
  return activity;
}

export function mergePendingPracticeActivity(rounds, persist, storage = localStorage) {
  const pending = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(PRACTICE_ACTIVITY_PREFIX)) continue;
      try {
        const item = JSON.parse(storage.getItem(key));
        if (item?.mode === STUDY_ACTIVITY && PRACTICE_MODULES.has(item.module) &&
            Number.isFinite(item.start) && Number.isFinite(item.at) &&
            item.start > 0 && item.at > item.start) pending.push([key, item]);
      } catch {
        // Ignore malformed entries and continue with the rest of the queue.
      }
    }
  } catch {
    return false;
  }
  if (!pending.length) return false;

  const seen = new Set(rounds.filter(item => item?.mode === STUDY_ACTIVITY && item.module)
    .map(item => [item.module, item.start, item.at].join(':')));
  const added = pending.map(([, item]) => item)
    .filter(item => !seen.has([item.module, item.start, item.at].join(':')));
  const previousLength = rounds.length;
  rounds.push(...added);
  if (added.length && !persist()) {
    rounds.length = previousLength;
    return false;
  }
  for (const [key] of pending) {
    try { storage.removeItem(key); } catch {}
  }
  return added.length > 0;
}

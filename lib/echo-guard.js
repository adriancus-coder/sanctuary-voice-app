'use strict';

// SV-ECHO-GUARD — break the acoustic feedback loop between the participants'
// read-aloud voice (speechSynthesis on /participant) and the operator's
// microphone.
//
// When a phone or tab with "Audio on" plays near the microphone that listens to
// the sermon, the read-aloud voice is picked up, recognised again and published
// again. While the preacher talks this is masked, but as soon as the sermon is
// paused the microphone hears only that voice: the last sentence comes back in a
// loop, each round slightly more garbled, and the loop keeps feeding itself even
// after the sermon resumes.
//
// The guard remembers what was recently published (source text and every
// translation) per event, and flags newly recognised text that is mostly made
// of those same words. Pure and timer-free: one shared instance, time injected.

const DEFAULT_WINDOW_MS = 60 * 1000;
const DEFAULT_MAX_ITEMS = 24;
const MIN_WORDS = 4;
const OVERLAP_THRESHOLD = 0.75;

function tokens(text) {
  return String(text == null ? '' : text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function createEchoGuard(options = {}) {
  const windowMs = Number(options.windowMs) > 0 ? Number(options.windowMs) : DEFAULT_WINDOW_MS;
  const maxItems = Number(options.maxItems) > 0 ? Number(options.maxItems) : DEFAULT_MAX_ITEMS;
  const recent = new Map(); // eventId -> [{ at, words: Set }]

  function prune(list, now) {
    while (list.length && (now - list[0].at > windowMs || list.length > maxItems)) list.shift();
  }

  // Remember a published text (call once per published source + translation).
  function remember(eventId, text, now = Date.now()) {
    const words = tokens(text);
    if (words.length < MIN_WORDS) return;
    const key = String(eventId);
    const list = recent.get(key) || [];
    list.push({ at: now, words: new Set(words) });
    prune(list, now);
    recent.set(key, list);
  }

  // True when `text` is mostly words we have just published (an echo).
  function isEcho(eventId, text, now = Date.now()) {
    const list = recent.get(String(eventId));
    if (!list || !list.length) return false;
    prune(list, now);
    const words = tokens(text);
    if (words.length < MIN_WORDS) return false;
    for (const item of list) {
      let hits = 0;
      for (const w of words) if (item.words.has(w)) hits += 1;
      if (hits / words.length >= OVERLAP_THRESHOLD) return true;
    }
    return false;
  }

  function clear(eventId) {
    recent.delete(String(eventId));
  }

  return { remember, isEcho, clear };
}

module.exports = { createEchoGuard, tokens };

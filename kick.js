'use strict'

/**
 * Minecraft 1.20.3+ sends disconnect/kick reasons as an NBT "component" rather
 * than a plain string, so a raw kick arrives as a nested {type, value} tree and
 * stringifies to "[object Object]". This walks that tree and flattens it.
 */

/** Depth guard so a malformed packet cannot cause runaway recursion. */
const MAX_DEPTH = 12;

/** Only these keys carry text; everything else is formatting or metadata. */
const CONTENT_KEYS = new Set(['text', 'extra', 'translate', 'value', 'with', 'contents']);

function walk(node, parts, depth) {
  if (node === null || node === undefined || depth > MAX_DEPTH) return;

  if (typeof node === 'string') {
    parts.push(node);
    return;
  }

  if (typeof node !== 'object') return;

  if (Array.isArray(node)) {
    for (const item of node) walk(item, parts, depth + 1);
    return;
  }

  // Chat component leaves: {"type":"string","value":"You were kicked"}
  if (node.type === 'string' && typeof node.value === 'string') {
    parts.push(node.value);
    return;
  }

  // Compound: recurse only into text-bearing fields. Skipping "color" and the
  // other style keys is what stops "red"/"gray" leaking into the message.
  for (const key of Object.keys(node)) {
    if (key === 'type' || !CONTENT_KEYS.has(key)) continue;
    walk(node[key], parts, depth + 1);
  }
}

/**
 * Join the text leaves without gluing words together.
 *
 * Velocity sends the reason as a translatable component, so the leaves arrive
 * as ["disconnect.timeout", "You were kicked from SMP-AFK-3:"] and a plain
 * join('') produced "disconnect.timeoutYou were kicked ..." - unreadable in the
 * log and in the dashboard's kick field.
 */
function joinParts(parts) {
  let text = '';
  for (const raw of parts) {
    const part = String(raw);
    if (!part) continue;
    if (text && !/\s$/.test(text) && !/^[\s.,;:!?)\]]/.test(part)) text += ' ';
    text += part;
  }
  return text;
}

/** Drop the section-sign colour codes a server puts in its messages. */
function plain(text) {
  return String(text).replace(/§[0-9a-fk-or]/gi, '').trim();
}

/**
 * Some proxies send the kick reason as a *string* containing JSON
 * (`{"text":"§cDu bist bereits auf dem Server!"}`). Parsing it keeps the
 * dashboard's kick column readable and lets the reconnect policy see the text.
 */
function parseJsonString(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return null;
  try {
    return JSON.parse(trimmed);
  } catch (_) {
    return null;
  }
}

/**
 * Best-effort human-readable text for a kick/disconnect payload.
 * Falls back to JSON, then to String(), so it always returns something usable.
 */
function describeReason(reason) {
  if (reason === null || reason === undefined) return 'unknown reason';

  if (typeof reason === 'string') {
    const parsed = parseJsonString(reason);
    if (parsed !== null) return describeReason(parsed);
    return plain(reason);
  }

  // Already a ChatMessage / prismarine object with useful toString
  if (typeof reason === 'object' && !Array.isArray(reason)) {
    const maybeString = String(reason);
    if (maybeString !== '[object Object]') {
      const parsed = parseJsonString(maybeString);
      if (parsed !== null) return describeReason(parsed);
      return plain(maybeString);
    }
  }

  const parts = [];
  walk(reason, parts, 0);
  const joined = plain(joinParts(parts));
  if (joined) return joined;

  try {
    return JSON.stringify(reason);
  } catch (_) {
    return String(reason);
  }
}

module.exports = { describeReason };
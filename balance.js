'use strict'

/**
 * Parses DonutsSMP balance replies and formats them for Discord.
 *
 * Replies seen in the wild:
 *   "You have $ 999,999,999"
 *   "Balance: $1,234,567"
 *   "$999,999,999"
 *
 * Plus Minecraft section-sign colour codes, which are stripped first.
 */

const LEGACY_CODES = /§[0-9a-fk-or]/gi;

function stripFormatting(text) {
  return String(text).replace(LEGACY_CODES, '');
}

// "$ 999,999,999", "$999,999,999", "$1,234,567.89", "$12"
const AMOUNT = String.raw`\$\s*([0-9][0-9,]*(?:\.[0-9]+)?)`;

function toNumber(raw) {
  const n = Number(String(raw).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/**
 * Extract a balance from a message.
 * @returns {number|null} balance, or null when this is not a balance reply
 */
function parseBalance(message) {
  if (!message) return null;

  const text = stripFormatting(message).trim();

  // Must actually look like a money reply.
  const hasCurrency = text.includes('$') || /\b(you have|balance|money)\b/i.test(text);
  if (!hasCurrency) return null;

  // Prefer an amount following an explicit phrase, since some replies list
  // other numbers too.
  const labelled = new RegExp(
    String.raw`(?:you have|balance(?:\s+is)?|money)\D{0,20}?${AMOUNT}`,
    'i'
  );
  const labelledMatch = text.match(labelled);
  if (labelledMatch) return toNumber(labelledMatch[1]);

  // Otherwise only accept a message that is essentially just an amount, so an
  // arbitrary "$100" in ordinary chat is never mistaken for a balance.
  const bare = text.match(new RegExp(String.raw`^[\s:»\-–]*${AMOUNT}[\s.!]*$`, 'i'));
  if (bare) return toNumber(bare[1]);

  return null;
}

/**
 * Format a balance into millions with exactly one decimal place.
 * The suffix is lowercase to match the house style.
 * 999999999 -> "$1,000.0m"
 */
function formatMillions(n) {
  if (typeof n !== 'number' || !isFinite(n)) return 'unknown';
  return (
    '$' +
    (n / 1e6).toLocaleString('en-US', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }) +
    'm'
  );
}

/** Full precision, e.g. "$999,999,999" */
function formatFull(n) {
  if (typeof n !== 'number' || !isFinite(n)) return 'unknown';
  return '$' + Math.floor(n).toLocaleString('en-US');
}

module.exports = { parseBalance, formatMillions, formatFull, stripFormatting };
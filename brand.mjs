import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('./brand.json', import.meta.url), 'utf8'));

if (typeof config.name !== 'string' || !config.name.trim() || config.name.length > 80 || /[\x00-\x1f\x7f]/.test(config.name)) {
  throw new Error('Brand name must contain 1–80 printable characters');
}

function darkColor(value, key) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) {
    throw new Error(key + ' must be a six-digit hex color');
  }
  const channels = value.slice(1).match(/../g).map(channel => parseInt(channel, 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  if (1.05 / (luminance + 0.05) < 4.5) throw new Error(key + ' needs at least 4.5:1 contrast against white');
  return value;
}

export const brand = Object.freeze({
  name: config.name.trim(),
  primary: darkColor(config.primary, 'primary'),
  header: darkColor(config.header, 'header'),
});

export function escapeHtml(value) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

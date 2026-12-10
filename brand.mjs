import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('./brand.json', import.meta.url), 'utf8'));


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

function pngData(value, key) {
  if (value == null || value === '') return '';
  const prefix = 'data:image/png;base64,';
  if (typeof value !== 'string' || !value.startsWith(prefix) || value.length > 350000) {
    throw new Error(key + ' must be a PNG data URL of at most 256 KiB');
  }
  const encoded = value.slice(prefix.length);
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length < 33 || bytes.length > 262144 || bytes.toString('base64') !== encoded ||
      !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error(key + ' must contain a valid PNG header and canonical base64');
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height || width > 1024 || height > 1024) {
    throw new Error(key + ' dimensions must be between 1 and 1024 pixels');
  }
  return value;
}

function supportEmail(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string' || value.length > 254 ||
      !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value)) {
    throw new Error('supportEmail must be a plain email address');
  }
  return value;
}

export function validateBrand(config) {
  if (typeof config.name !== 'string' || !config.name.trim() || config.name.length > 80 || /[\x00-\x1f\x7f]/.test(config.name)) {
    throw new Error('Brand name must contain 1–80 printable characters');
  }

  const logo = pngData(config.logo, 'logo');
  return Object.freeze({
    name: config.name.trim(),
    primary: darkColor(config.primary, 'primary'),
    header: darkColor(config.header, 'header'),
    logo,
    favicon: pngData(config.favicon, 'favicon') || logo,
    supportEmail: supportEmail(config.supportEmail),
  });
}

export let brand = validateBrand(config);

export function setBrand(profile) {
  brand = validateBrand(profile);
}

export function escapeHtml(value) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

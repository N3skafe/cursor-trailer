import { z } from "zod";

const OBSERVED_AT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$/;

export function isCanonicalObservedAt(value: string): boolean {
  const match = OBSERVED_AT.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const millisecond = Number(match[7]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return false;
  const utc = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
  if (Number.isNaN(utc)) return false;
  const date = new Date(utc);
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day
    && date.getUTCHours() === hour
    && date.getUTCMinutes() === minute
    && date.getUTCSeconds() === second
    && date.getUTCMilliseconds() === millisecond;
}

export const observedAtSchema = z.string().refine(isCanonicalObservedAt);

export function isRelativeCodePath(value: string): boolean {
  if (value.length < 1 || value.length > 256) return false;
  if (value.includes("\\") || value.includes("\0")) return false;
  if (value.startsWith("/") || value.startsWith("//")) return false;
  if (/^[A-Za-z]:/.test(value)) return false;
  const parts = value.split("/");
  for (const part of parts) {
    if (part.length === 0 || part === "." || part === "..") return false;
    for (const character of part) {
      const code = character.charCodeAt(0);
      if (code <= 31 || code === 127) return false;
    }
  }
  return true;
}

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { UserDto, UserRow } from './types.js';

const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
const DEFAULT_SECRET = 'vulnsight-dev-secret-change-me';

export function sessionSecret(): string {
  return process.env.SESSION_SECRET || DEFAULT_SECRET;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, expected] = stored.split(':');
  if (!salt || !expected) return false;
  const actual = scryptSync(password, salt, 32);
  const expectedBuf = Buffer.from(expected, 'hex');
  if (actual.length !== expectedBuf.length) return false;
  return timingSafeEqual(actual, expectedBuf);
}

interface TokenPayload {
  nonce: string;
  uid: number;
  username: string;
  exp: number;
}

function sign(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

export function createToken(user: Pick<UserRow, 'id' | 'username'>, secret = sessionSecret()): string {
  const payload: TokenPayload = {
    nonce: randomBytes(24).toString('hex'),
    uid: user.id,
    username: user.username,
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${encoded}.${sign(encoded, secret)}`;
}

export function verifyToken(token: string, secret = sessionSecret()): TokenPayload | null {
  const [encoded, signature] = token.split('.');
  if (!encoded || !signature) return null;
  const expected = sign(encoded, secret);
  const actualBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length) return null;
  if (!timingSafeEqual(actualBuf, expectedBuf)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (typeof payload.uid !== 'number' || typeof payload.exp !== 'number') return null;
    if (payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name) {
      try {
        result[name] = decodeURIComponent(value);
      } catch {
        result[name] = value;
      }
    }
  }
  return result;
}

export function envAdminUsernames(): Set<string> {
  const raw = process.env.NANOBOT_ADMIN_USERNAMES || '';
  return new Set(
    raw
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function toUserDto(row: UserRow): UserDto {
  const envAdmins = envAdminUsernames();
  return {
    id: row.id,
    username: row.username,
    isAdmin: Boolean(row.is_admin) || envAdmins.has(row.username.toLowerCase()),
  };
}

export const SESSION_COOKIE = 'vulnsight_session';
export const SESSION_TTL_MS = TOKEN_TTL_SECONDS * 1000;

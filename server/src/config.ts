import { config as loadDotenv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export const serverDir = resolve(here, '..');
export const workspaceRoot = resolve(here, '../..');

export function initEnv(): void {
  loadDotenv({ path: resolve(serverDir, '.env'), quiet: true });
  loadDotenv({ path: resolve(workspaceRoot, '.env'), quiet: true });
}

export function defaultDbPath(): string {
  return process.env.DB_PATH?.trim() || resolve(serverDir, 'data/vulnsight.db');
}

export function serverPort(): number {
  const parsed = Number(process.env.PORT);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 8787;
}

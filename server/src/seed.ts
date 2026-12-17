import { hashPassword } from './auth.js';
import type { Store } from './db.js';

export function seedInitialAdmin(store: Store, now = new Date()): void {
  if (store.countUsers() === 0) {
    store.createUser('admin', hashPassword('Admin@12345'), true, now.toISOString());
  }
}

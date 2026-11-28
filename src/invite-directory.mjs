import { DurableObject } from 'cloudflare:workers';
import { CODE_LETTERS } from './room-game.mjs';

const pendingLife = 15 * 60 * 1000;

export class InviteDirectory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS invites (short TEXT PRIMARY KEY, owner TEXT UNIQUE NOT NULL, game TEXT NOT NULL, room TEXT UNIQUE NOT NULL, expiresAt INTEGER NOT NULL, started INTEGER NOT NULL DEFAULT 0)'
    );
  }

  reserve(game,owner) {
    const now = Date.now();
    return this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM invites WHERE expiresAt <= ?',now);
      const existing = this.sql.exec('SELECT short, room, started, expiresAt FROM invites WHERE owner = ?',owner).toArray()[0];
      if (existing) {
        if (!existing.started && existing.expiresAt - now < pendingLife / 2) {
          existing.expiresAt = now + pendingLife;
          this.sql.exec('UPDATE invites SET expiresAt = ? WHERE owner = ?',existing.expiresAt,owner);
        }
        return existing;
      }
      const taken = new Set(this.sql.exec('SELECT short FROM invites').toArray().map(row=>row.short));
      const free = Array.from({length:900},(_,index)=>String(index+100)).filter(code=>!taken.has(code));
      if (!free.length) return null;
      const short = free[crypto.getRandomValues(new Uint32Array(1))[0] % free.length];
      const room = Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>CODE_LETTERS[byte & 31]).join('');
      const expiresAt = now + pendingLife;
      this.sql.exec('INSERT INTO invites (short, owner, game, room, expiresAt) VALUES (?,?,?,?,?)',short,owner,game,room,expiresAt);
      return {short, room, started:0, expiresAt};
    });
  }

  lookup(short) {
    return this.sql.exec('SELECT game, room, started FROM invites WHERE short = ? AND expiresAt > ?',short,Date.now()).toArray()[0] ?? null;
  }

  activate(room,owner,expiresAt) {
    this.sql.exec('UPDATE invites SET started = 1, expiresAt = ? WHERE room = ? AND owner = ?',expiresAt,room,owner);
  }

  release(room,owner) {
    this.sql.exec('DELETE FROM invites WHERE room = ? AND owner = ?',room,owner);
  }
}

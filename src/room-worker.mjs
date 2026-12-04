import { DurableObject } from 'cloudflare:workers';
import { routeRooms } from './room-api.mjs';
import { GameError, newRoom, joinRoom, roomAction, roomState, tick } from './room-game.mjs';
export { InviteDirectory } from './invite-directory.mjs';

export class PartyRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
  }

  async run({ operation, code, data, token, origin }) {
    const now = Date.now();
    let expireAt;
    let inviteExpiry;
    let closedInviteOwner;
    try {
      const payload = this.ctx.storage.transactionSync(() => {
        // Unknown room lookups don't create a table or write to storage.
        const exists = this.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'room_state'").toArray().length;
        const row = exists ? this.sql.exec('SELECT body FROM room_state WHERE slot = 1').toArray()[0] : null;
        let room = row ? JSON.parse(row.body) : null;
        if (room?.expiresAt <= now) room = null;
        if (operation === 'create') {
          if (room) {
            if (room.phase === 'closed') {
              if (data.invite?.owner === room.invite?.owner) closedInviteOwner = room.invite?.owner;
              throw new GameError('That room has ended. Get a new invite.',409);
            }
            if (data.invite && room.invite?.owner === data.invite.owner) {
              inviteExpiry = room.expiresAt;
              token = room.invite.creator;
              return {token,state:roomState(room,token,origin,now)};
            }
            throw new GameError('That room code is in use.');
          }
          ({ room, token } = newRoom(code,data,now));
          if (data.invite) {
            room.invite = { ...data.invite, creator: token };
            inviteExpiry = room.expiresAt;
          }
          this.sql.exec('CREATE TABLE IF NOT EXISTS room_state (slot INTEGER PRIMARY KEY, body TEXT NOT NULL)');
          expireAt = room.expiresAt;
        } else {
          if (!room) throw new GameError('Room not found. Check the room code.',404);
          if (operation === 'close') {
            if (!Object.hasOwn(room.players,token)) throw new GameError('Join this room to see its game.',401);
            if (token !== room.master) throw new GameError('Only the game master can end this room.',403);
            if (room.phase !== 'closed') {
              room.phase = 'closed';
              this.#save(room);
            }
            closedInviteOwner = room.invite?.owner;
            return {closed:true};
          }
          if (room.phase === 'closed') throw new GameError('The game master ended this room.',404);
          if (operation === 'watch') {
            const encoder = new TextEncoder();
            if (!room.watchKey || !crypto.subtle.timingSafeEqual(encoder.encode(token),encoder.encode(room.watchKey))) {
              throw new GameError('Open the TV link shared by the game master.',401);
            }
            if (tick(room,now)) this.#save(room);
            return roomState(room,null,origin,now);
          }
          if (operation === 'join') {
            token = joinRoom(room,data.name);
          } else {
            if (!Object.hasOwn(room.players,token)) {
              const removed = Object.hasOwn(room.departed ?? {},token);
              throw new GameError(removed ? 'The game master removed you from this room.' : 'Join this room to see its game.',401);
            }
            if (operation === 'state') {
              if (tick(room,now)) this.#save(room);
              return roomState(room,token,origin,now);
            }
            tick(room,now);
            roomAction(room,token,data,now);
          }
        }
        this.#save(room);
        const state = roomState(room,token,origin,now);
        return operation === 'action' ? {state} : {token,state};
      });
      if (expireAt) await this.ctx.storage.setAlarm(expireAt);
      return {status:200,payload,inviteExpiry,closedInviteOwner};
    } catch (error) {
      if (error instanceof GameError) return {status:error.status,payload:{error:error.message},closedInviteOwner};
      throw error;
    }
  }

  #save(room) {
    this.sql.exec('INSERT OR REPLACE INTO room_state (slot,body) VALUES (1,?)',JSON.stringify(room));
  }

  async alarm() {
    const row = this.sql.exec('SELECT body FROM room_state WHERE slot = 1').toArray()[0];
    if (!row) return;
    const { expiresAt } = JSON.parse(row.body);
    if (expiresAt > Date.now()) await this.ctx.storage.setAlarm(expiresAt);
    else this.sql.exec('DELETE FROM room_state WHERE slot = 1');
  }
}


export default {
  fetch: (request, env) => routeRooms(request, env)
};

import test from 'node:test';
import assert from 'node:assert/strict';
import { newRoom, joinRoom, roomAction, roomState, tick } from '../src/room-game.mjs';

test('room creator can play and pass control without revealing the private objective', () => {
  const {room,token:first}=newRoom('ABCDE',{game:'plot',rounds:1,name:'Ames'},0);
  const second=joinRoom(room,'Bo');
  joinRoom(room,'Cy');
  roomAction(room,first,{action:'advance',phase:'lobby',round:0},30);
  const before=roomState(room,first,'https://playagame.ai',30);
  const secondState=roomState(room,second,'https://playagame.ai',30);
  roomAction(room,first,{action:'transfer',player:secondState.me.id},31);
  assert.throws(()=>roomAction(room,first,{action:'transfer',player:before.me.id},32),{status:403});
  assert.equal(roomState(room,second,'https://playagame.ai',32).canManage,true);
  assert.notEqual(before.me.task,secondState.me.task);
  assert.ok(before.players.every(player=>!Object.hasOwn(player,'task')));
});

test('elapsed writing with no submissions reveals cleanly',() => {
  const {room,token}=newRoom('ABCDE',{game:'press',rounds:1,name:'Ames'},0);
  joinRoom(room,'Bo');
  joinRoom(room,'Cy');
  roomAction(room,token,{action:'advance',phase:'lobby',round:0},1);
  assert.equal(tick(room,90_001),true);
  assert.equal(room.phase,'result');
  assert.equal(room.result.winner,null);
});

test('reaction edits validate the selected word and preserve everything else',() => {
  const {room,token}=newRoom('ABCDE',{game:'press',rounds:1,name:'Ames'},0);
  joinRoom(room,'Bo'); joinRoom(room,'Cy');
  roomAction(room,token,{action:'advance',phase:'lobby',round:0},1);
  const original=room.scene.reactions[0];
  const first=original.match(/\p{L}+/u);
  const action={action:'submit',phase:'write',round:1,reaction:0,word:0};
  assert.throws(()=>roomAction(room,token,{...action,replacement:'two words'},2),{status:400});
  roomAction(room,token,{...action,replacement:'casserole'},2);
  assert.equal(Object.values(room.entries)[0].text,original.slice(0,first.index)+'casserole'+original.slice(first.index+first[0].length));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { newRoom, joinRoom, roomAction, roomState, tick } from '../src/room-game.mjs';

function openPlotBallot(room, reader, now) {
  for (let response=0; response<room.order.length-1; response++) {
    roomAction(room,reader,{action:'read-next',phase:'read',round:room.number,response},now);
  }
  roomAction(room,reader,{action:'open-ballot',phase:'read',round:room.number,response:room.order.length-1},now);
}

function markEveryoneReady(room, players, now) {
  const round = room.number;
  for (const token of players) roomAction(room,token,{action:'ready',phase:'result',round},now);
}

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

test('Lost the Plot submits three replacements and carries the winning passage forward', () => {
  const url = 'https://playagame.ai';
  const {room,token:first}=newRoom('ABCDE',{game:'plot',rounds:3,name:'Ames'},0);
  const second=joinRoom(room,'Bo');
  const third=joinRoom(room,'Cy');
  roomAction(room,first,{action:'advance',phase:'lobby',round:0},1);
  const snapshot = roomState(room,first,url,1);
  const {lead,edits} = snapshot.me.plotDraft;
  assert.equal(edits.length,3);
  assert.ok(edits.every(edit=>edit.options.length===4));
  assert.ok(snapshot.players.every(player => !Object.hasOwn(player,'plotDraft')));
  const submit = {action:'submit',phase:'write',round:1};
  const presets = ['0','1','2'].map(choice=>({choice}));
  const customFirst = customWord => [{choice:'custom',customWord},...presets.slice(1)];
  assert.throws(()=>roomAction(room,first,{...submit,replacements:presets.slice(0,2)},2),{status:400});
  assert.throws(()=>roomAction(room,first,{...submit,replacements:customFirst('two words')},2),{status:400});
  assert.throws(()=>roomAction(room,first,{...submit,replacements:customFirst(edits[0].target)},2),{status:400});
  const winnerPicks = [{choice:'custom',customWord:'zeppelin'},{choice:'custom',customWord:'kazoo'},presets[2]];
  roomAction(room,first,{...submit,replacements:winnerPicks},2);
  roomAction(room,second,{...submit,replacements:customFirst('flamingo')},2);
  assert.equal(tick(room,1_000_000),false);
  assert.throws(()=>roomAction(room,first,{action:'advance',phase:'write',round:1},2),{status:409});
  roomAction(room,third,{...submit,replacements:presets},2);
  const read = (token,action,response) => roomAction(room,token,{action,phase:'read',round:1,response},2);
  const firstReading = roomState(room,first,url,2).reading;
  assert.deepEqual(firstReading,{
    active:true,index:0,count:3,text:room.entries[room.order[0]].text
  });
  assert.deepEqual(roomState(room,second,url,2).reading,{active:false});
  assert.deepEqual(roomState(room,second,url,2).entries,[]);
  assert.throws(()=>read(second,'read-next',0),{status:403});
  assert.throws(()=>read(first,'open-ballot',0),{status:409});
  assert.throws(()=>read(first,'read-back',0),{status:409});
  read(first,'read-next',0);
  assert.equal(roomState(room,first,url,2).reading.index,1);
  assert.throws(()=>read(first,'read-next',0),{status:409});
  read(first,'read-back',1);
  assert.deepEqual(roomState(room,first,url,2).reading,firstReading);
  openPlotBallot(room,first,2);
  const ballot=roomState(room,first,url,2).entries;
  const winner=ballot.find(entry=>entry.own);
  assert.equal(winner.text,lead + edits.map((edit,index)=>{
    const {choice,customWord} = winnerPicks[index];
    return (customWord ?? edit.options[choice]) + edit.after;
  }).join(''));
  assert.equal(winner.changes.length,3);
  assert.ok(ballot.every(entry=>!Object.hasOwn(entry,'author')));
  const vote = {action:'vote',phase:'vote',round:1};
  const secondEntry = Object.keys(room.entries).find(id => room.entries[id].author === second);
  assert.throws(()=>roomAction(room,first,{...vote,choice:secondEntry},3),{status:400});
  roomAction(room,first,{...vote,choice:secondEntry,guess:room.players[third].id},3);
  roomAction(room,second,{...vote,choice:winner.id,guess:room.players[first].id},3);
  assert.equal(tick(room,1_000_000),false);
  assert.equal(roomState(room,second,url,3).me.authorGuess,undefined);
  roomAction(room,third,{...vote,choice:winner.id,guess:room.players[second].id},3);
  const result = roomState(room,first,url,3);
  assert.deepEqual(result.players.map(player=>player.points),[4,2,0]);
  assert.equal(result.result.points[result.players[0].id].writeInBonus,2);
  assert.equal(result.result.points[result.players[1].id].writeInBonus,0);
  assert.equal(result.result.winner,winner.id);
  assert.deepEqual(result.me.authorGuess,{correct:false,author:'Bo'});
  assert.deepEqual(roomState(room,second,url,3).me.authorGuess,{correct:true,author:'Ames'});

  const ready = {action:'ready',phase:'result',round:1};
  roomAction(room,second,ready,4);
  roomAction(room,second,ready,4);
  assert.equal(roomState(room,second,url,4).me.roundReady,true);
  assert.equal(roomState(room,first,url,4).readyForRound,1);
  assert.throws(()=>roomAction(room,first,{action:'advance',phase:'result',round:1},4),{status:409});
  roomAction(room,first,ready,4);
  assert.equal(roomState(room,first,url,4).phase,'result');
  roomAction(room,third,ready,4);
  const next=roomState(room,first,url,4);
  assert.equal(next.round,2);
  assert.equal(next.readyForRound,0);
  assert.equal(next.story,snapshot.story + '\n\n' + winner.text);
  assert.notEqual(next.me.task,snapshot.me.task);
});

test('all twelve Lost the Plot players get distinct objectives, targets, and choices', () => {
  const url = 'https://playagame.ai';
  const {room,token:first} = newRoom('ABCDE',{game:'plot',rounds:6,name:'Player 1'},0);
  assert.equal(room.rounds,5);
  const players = [first,...Array.from({length:11},(_,index)=>joinRoom(room,'Player ' + (index+2)))];
  const objectivesSeen = players.map(()=>new Set());
  roomAction(room,first,{action:'advance',phase:'lobby',round:0},0);

  for (let round=1; round<=room.rounds; round++) {
    const started = (round-1)*100_000;
    const snapshots = players.map(token=>roomState(room,token,url,started));
    const objectives = snapshots.map(({me})=>me.task);
    const slots = snapshots.flatMap(({me})=>me.plotDraft.edits);
    const targets = slots.map(slot=>slot.target.toLowerCase());
    const options = slots.flatMap(slot=>slot.options).map(word=>word.normalize('NFC').toLowerCase());

    assert.equal(new Set(objectives).size,12);
    assert.equal(new Set(targets).size,36);
    assert.ok(slots.every(slot=>slot.options.length===4));
    assert.equal(new Set(options).size,144);
    assert.ok(options.every(word=>!targets.includes(word)));
    objectives.forEach((objective,index)=>{
      assert.ok(!objectivesSeen[index].has(objective));
      objectivesSeen[index].add(objective);
    });

    if (round<room.rounds) {
      const replacements = [{choice:'0'},{choice:'1'},{choice:'2'}];
      for (const token of players) roomAction(room,token,{action:'submit',phase:'write',round,replacements},started);
      openPlotBallot(room,players[round-1],started);
      const ids = Object.keys(room.entries);
      players.forEach((token,index) => {
        const next = (index+1) % players.length;
        roomAction(room,token,{action:'vote',phase:'vote',round,choice:ids[next],guess:room.players[players[next]].id},started);
      });
      markEveryoneReady(room,players,started+100_000);
    }
  }
});

test('Lost the Plot finishes five story rounds and continues a tie until one player wins', () => {
  const url = 'https://playagame.ai';
  const {room,token:first} = newRoom('ABCDE',{game:'plot',rounds:5,name:'Ames'},0);
  const second = joinRoom(room,'Bo');
  const third = joinRoom(room,'Cy');
  const tokens = [first,second,third];
  const replacements = [{choice:'0'},{choice:'1'},{choice:'2'}];
  const snapshot = () => roomState(room,first,url,0);
  const advance = () => roomAction(room,first,{action:'advance',phase:room.phase,round:room.number},0);

  function playRound(winner, runnerUp, correctGuesses = []) {
    const {round,story} = snapshot();
    for (const token of tokens) roomAction(room,token,{action:'submit',phase:'write',round,replacements},0);
    openPlotBallot(room,tokens[(round-1)%tokens.length],0);
    const byAuthor = Object.fromEntries(Object.entries(room.entries).map(([id,entry])=>[entry.author,id]));
    assert.throws(advance,{status:409});
    for (const token of tokens) {
      assert.equal(snapshot().phase,'vote');
      const pick = token === winner ? runnerUp : winner;
      const guess = correctGuesses.includes(token) ? pick : tokens.find(player => player !== token && player !== pick);
      roomAction(room,token,{action:'vote',phase:'vote',round,choice:byAuthor[pick],guess:room.players[guess].id},0);
    }
    assert.equal(snapshot().result.winner,byAuthor[winner]);
    if (snapshot().phase !== 'final') assert.equal(snapshot().story,story + '\n\n' + room.entries[byAuthor[winner]].text);
  }

  advance();
  for (const [winner,runnerUp] of [[first,third],[second,first],[first,third],[second,third]]) {
    playRound(winner,runnerUp);
    assert.equal(snapshot().next,'round');
    markEveryoneReady(room,tokens,0);
  }
  playRound(third,second);
  const completedStory = snapshot().story;
  assert.equal(snapshot().next,'sudden-death');
  assert.equal(completedStory.split('\n\n').length,6);
  markEveryoneReady(room,tokens,0);
  assert.equal(snapshot().suddenDeath,true);
  assert.notEqual(snapshot().story,completedStory);

  playRound(first,second,[second]);
  const overtimeStory = snapshot().story;
  assert.equal(snapshot().next,'sudden-death');
  markEveryoneReady(room,tokens,0);
  assert.equal(snapshot().story,overtimeStory);
  playRound(second,third);
  assert.equal(snapshot().phase,'final');
  assert.equal(snapshot().champion,'Bo');
  assert.equal(snapshot().story,completedStory);
  assert.deepEqual(snapshot().players.map(player=>player.points),[7,9,6]);
});

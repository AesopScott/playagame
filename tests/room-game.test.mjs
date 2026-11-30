import test from 'node:test';
import assert from 'node:assert/strict';
import legacyDecks from '../src/party-scenarios.json' with { type: 'json' };
import { plotStories } from '../src/plot-stories.mjs';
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

test('the current game master can change play mode without exposing private objectives', () => {
  const {room,token:first}=newRoom('ABCDE',{game:'plot',rounds:1,name:'Ames'},0);
  const second=joinRoom(room,'Bo');
  joinRoom(room,'Cy');
  assert.equal(roomState(room,first,'https://playagame.ai',25).remote,false);
  assert.throws(()=>roomAction(room,second,{action:'set-mode',remote:true},26),{status:403});
  assert.throws(()=>roomAction(room,first,{action:'set-mode',remote:'true'},27),{status:400});
  roomAction(room,first,{action:'set-mode',remote:true},28);
  roomAction(room,first,{action:'advance',phase:'lobby',round:0},30);
  const before=roomState(room,first,'https://playagame.ai',30);
  const secondState=roomState(room,second,'https://playagame.ai',30);
  roomAction(room,first,{action:'transfer',player:secondState.me.id},31);
  assert.throws(()=>roomAction(room,first,{action:'transfer',player:before.me.id},32),{status:403});
  assert.throws(()=>roomAction(room,first,{action:'set-mode',remote:false},32),{status:403});
  assert.equal(secondState.remote,true);
  roomAction(room,second,{action:'set-mode',remote:false},33);
  assert.equal(roomState(room,first,'https://playagame.ai',33).remote,false);
  assert.equal(roomState(room,second,'https://playagame.ai',32).canManage,true);
  assert.notEqual(before.me.task,secondState.me.task);
  assert.ok(before.players.every(player=>!Object.hasOwn(player,'task')));
});

test('the game master can remove a lobby player and free their seat', () => {
  const {room,token:host} = newRoom('ABCDE',{game:'admit',rounds:1,name:'Host'},0);
  const guest = joinRoom(room,'Guest');
  const remove = {action:'remove-player',player:room.players[guest].id};
  assert.throws(()=>roomAction(room,guest,{...remove,player:room.players[host].id},0),{status:403});
  assert.throws(()=>roomAction(room,host,{...remove,player:room.players[host].id},0),{status:400});
  roomAction(room,host,remove,0);
  assert.deepEqual(Object.keys(room.players),[host]);
  assert.equal(room.rounds,1);
  joinRoom(room,'Riley');
  joinRoom(room,'Morgan');
  assert.equal(room.rounds,3);
});

test('removing an active player restarts the plot round and invalidates the old draft', () => {
  const {room,token:host} = newRoom('ABCDE',{game:'plot',rounds:5,name:'Host'},0);
  const second = joinRoom(room,'Riley');
  const third = joinRoom(room,'Casey');
  const guest = joinRoom(room,'Morgan');
  roomAction(room,host,{action:'advance',phase:'lobby',round:0},0);
  const opening = roomState(room,host,'https://playagame.ai',0);
  room.players[host].points = 4;
  const draft = {action:'submit',phase:'write',round:1,replacements:[{choice:'0'},{choice:'0'},{choice:'0'}]};
  roomAction(room,host,draft,1);
  roomAction(room,host,{action:'remove-player',player:room.players[guest].id},2);
  const state = roomState(room,host,'https://playagame.ai',2);
  assert.equal(state.phase,'write');
  assert.equal(state.round,1);
  assert.equal(state.rounds,opening.rounds);
  assert.deepEqual(state.plotChapter,opening.plotChapter);
  assert.equal(state.story,opening.story);
  assert.equal(state.me.submitted,false);
  assert.equal(state.players[0].points,4);
  assert.equal(state.revision,1);
  assert.throws(()=>roomAction(room,host,draft,3),{status:409});
  for (const token of [host,second,third]) roomAction(room,token,{...draft,revision:1},3);
  assert.equal(room.phase,'read');
  assert.equal(roomState(room,host,'https://playagame.ai',3).reading.count,3);
  roomAction(room,host,{action:'remove-player',player:room.players[second].id},4);
  assert.equal(room.phase,'lobby');
  assert.equal(room.number,0);
  assert.equal(room.players[host].points,0);
  assert.equal(room.story,room.originalStory);
  joinRoom(room,'Jordan');
  roomAction(room,host,{action:'advance',phase:'lobby',round:0,revision:2},5);
  assert.deepEqual(room.plotChapters.map(({number})=>number),[1,7,12]);
});

test('Admit It preserves a removed culprit in the revealed case and skips their future reading turn', () => {
  const {room,token:host} = newRoom('ABCDE',{game:'admit',rounds:1,name:'Host'},0);
  const guest = joinRoom(room,'Culprit');
  const remaining = joinRoom(room,'Remaining');
  const fourth = joinRoom(room,'Fourth');
  const tokens = [host,guest,remaining,fourth];
  const culprit = room.players[guest].id;
  const act = (token, action, extra={}) =>
    roomAction(room,token,{action,phase:room.phase,round:room.number,revision:room.revision,clue:room.admit?.clue,...extra},0);
  act(host,'advance');
  for (let clue=0; clue<3; clue++) {
    act(host,'admit-open');
    for (const token of tokens) act(token,'admit-pick',{choice:culprit});
  }
  for (const token of tokens) act(token,'admit-accuse',{choice:culprit});
  for (let clue=0; clue<3; clue++) {
    for (const token of tokens) act(token,'admit-ready');
  }
  act(host,'remove-player',{player:culprit});
  const result = roomState(room,host,'https://playagame.ai',0);
  assert.equal(result.phase,'result');
  assert.equal(result.admit.culpritName,'Culprit');
  assert.equal(result.admit.predictionName,'Culprit');
  assert.equal(result.rounds,3);
  act(host,'admit-ready');
  act(remaining,'admit-ready');
  act(fourth,'admit-ready');
  const next = roomState(room,remaining,'https://playagame.ai',0);
  assert.equal(next.round,2);
  assert.equal(next.admit.canRead,true);
  assert.equal(room.players[host].points,6);
});

test('elapsed writing with no submissions reveals cleanly',() => {
  const {room,token}=newRoom('ABCDE',{game:'press',rounds:1,name:'Ames'},0);
  room.pressCabinet=false;
  room.deck=legacyDecks.press.slice(0,1);
  joinRoom(room,'Bo');
  joinRoom(room,'Cy');
  roomAction(room,token,{action:'advance',phase:'lobby',round:0},1);
  assert.equal(tick(room,90_001),true);
  assert.equal(room.phase,'result');
  assert.equal(room.result.winner,null);
});

test('legacy reaction edits validate the selected word and preserve everything else',() => {
  const {room,token}=newRoom('ABCDE',{game:'press',rounds:1,name:'Ames'},0);
  room.pressCabinet=false;
  room.deck=legacyDecks.press.slice(0,1);
  joinRoom(room,'Bo'); joinRoom(room,'Cy');
  roomAction(room,token,{action:'advance',phase:'lobby',round:0},1);
  const original=room.scene.reactions[0];
  const first=original.match(/\p{L}+/u);
  const action={action:'submit',phase:'write',round:1,reaction:0,word:0};
  assert.throws(()=>roomAction(room,token,{...action,replacement:'  '},2),{status:400});
  roomAction(room,token,{...action,replacement:'  casserole   delivery  '},2);
  assert.equal(Object.values(room.entries)[0].text,original.slice(0,first.index)+'casserole delivery'+original.slice(first.index+first[0].length));
});

test('Not My President replaces one marked word with a phrase and supports existing cabinet-first ballots', () => {
  const {room,token:first} = newRoom('ABCDE',{game:'press',rounds:6,name:'Ames'},0);
  const second = joinRoom(room,'Bo');
  const third = joinRoom(room,'Cy');
  assert.equal(room.rounds,3);
  assert.equal(room.deck.length,12);
  for (const scene of room.deck) {
    assert.equal(scene.report.split('\n\n').length,3);
    assert.equal(scene.reactions.length,4);
    for (const {text,targets} of scene.reactions) {
      const matches = [...text.matchAll(/\p{L}+(?:[’'-]\p{L}+)*/gu)];
      assert.equal(new Set(targets).size,3);
      assert.ok(targets.every(index=>Number.isInteger(index) && matches[index]));
    }
  }
  const act = (token,action,data={})=>roomAction(room,token,{action,phase:room.phase,round:room.number,...data},2);
  const snapshot = token=>roomState(room,token,'https://playagame.ai',2);
  act(first,'advance');
  assert.ok(snapshot(first).press.story);
  assert.equal(snapshot(second).press.story,undefined);
  act(first,'set-mode',{remote:true});
  assert.deepEqual(snapshot(second).press.story,snapshot(first).press.story);
  assert.equal(snapshot(second).press.canRead,false);
  assert.throws(()=>act(second,'press-open'),{status:403});
  act(first,'press-open');
  // Simulate a crisis already open before private solutions were introduced.
  delete room.press.solutionHands;
  const {text,targets} = snapshot(first).press.reactions[0];
  const match = [...text.matchAll(/\p{L}+(?:[’'-]\p{L}+)*/gu)][targets[0]];
  const edit = {reaction:0,word:targets[0],replacement:'a ceremonial kazoo'};
  assert.throws(()=>act(first,'submit',{...edit,word:99}),{status:400});
  assert.throws(()=>act(first,'submit',{...edit,replacement:'...'}),{status:400});
  assert.throws(()=>act(first,'submit',{...edit,replacement:match[0]}),{status:400});
  act(first,'submit',edit);
  const submission = snapshot(first).me.pressSubmission;
  assert.equal(submission.text,text.slice(0,match.index)+edit.replacement+text.slice(match.index+match[0].length));
  assert.deepEqual(submission.change,[match.index,edit.replacement.length]);
  assert.equal(snapshot(second).me.pressSubmission,undefined);
  const duplicateError = {status:409,message:'Someone already submitted that answer. Try a different word or phrase.'};
  assert.throws(()=>act(second,'submit',edit),duplicateError);
  assert.throws(()=>act(second,'submit',{...edit,replacement:'A CEREMONIAL   KAZOO'}),duplicateError);
  assert.equal(snapshot(second).me.submitted,false);
  act(second,'submit',{...edit,replacement:'banjo'});
  act(third,'submit',{...edit,replacement:'casserole'});
  assert.equal(room.phase,'press-read');
  const entries = snapshot(first).entries;
  const firstEntry = entries.find(entry=>entry.own);
  assert.equal(entries.length,3);
  assert.equal(firstEntry.text,text.slice(0,match.index)+edit.replacement+text.slice(match.index+match[0].length));
  assert.deepEqual(firstEntry.change,[match.index,edit.replacement.length]);
  assert.deepEqual(snapshot(second).entries.map(entry=>entry.text),entries.map(entry=>entry.text));
  assert.ok(snapshot(second).entries.every(entry=>!Object.hasOwn(entry,'author')));
  act(first,'set-mode',{remote:false});
  assert.deepEqual(snapshot(second).entries,[]);
  assert.match(snapshot(second).me.pressSubmission.text,/banjo/);
  assert.throws(()=>act(second,'press-cabinet'),{status:403});
  act(first,'press-cabinet');
  const thirdEntry = snapshot(third).entries.find(entry=>entry.own);
  assert.throws(()=>act(first,'press-vote',{choice:thirdEntry.id}),{status:403});
  assert.throws(()=>act(third,'press-vote',{choice:thirdEntry.id}),{status:400});
  act(second,'press-vote',{choice:firstEntry.id});
  assert.equal(room.phase,'press-vote');
  act(third,'press-vote',{choice:firstEntry.id});
  assert.equal(room.phase,'press-reader-vote');
  assert.deepEqual(snapshot(second).entries,[]);
  assert.throws(()=>act(first,'press-vote',{choice:firstEntry.id}),{status:400});
  act(first,'press-vote',{choice:thirdEntry.id});
  assert.deepEqual([first,second,third].map(token=>room.players[token].points),[2,0,1]);
  assert.equal(snapshot(first).entries.find(entry=>entry.own).votes,2);
  act(first,'press-ready');
  act(second,'press-ready');
  assert.equal(room.phase,'result');
  act(third,'press-ready');
  assert.equal(snapshot(second).press.canRead,true);
  assert.equal(room.number,2);
});

test('Not My President gives all 12 players distinct solutions in every crisis and reveals the final winner', () => {
  const {room,token:first} = newRoom('ABCDE',{game:'press',rounds:1,name:'Player 1'},0);
  const tokens = [first,...Array.from({length:11},(_,index)=>joinRoom(room,'Player ' + (index+2)))];
  const act = (token,action,data={})=>roomAction(room,token,{action,phase:room.phase,round:room.number,...data},2);
  const snapshot = token=>roomState(room,token,'https://playagame.ai',2);
  const titles = new Set();
  const replacements = ['wombat','tuba','trombone','pancake','banjo','turnip','pudding','casserole','trampoline','popsicle','ukulele','accordion'];
  act(first,'advance');
  for (const reader of tokens) {
    assert.equal(snapshot(reader).press.canRead,true);
    titles.add(snapshot(reader).press.story.title);
    act(reader,'press-open');
    const states = tokens.map(snapshot);
    const hands = states.map(state=>state.press.reactions);
    assert.ok(hands.every(hand=>hand.length===4));
    assert.ok(states.every(state=>state.scene===null && !Object.hasOwn(state.press,'solutionHands')));
    const options = hands.flat();
    assert.equal(new Set(options.map(({text})=>text.normalize('NFC').toLowerCase().replaceAll('’', "'"))).size,48);
    for (const {text,targets} of options) {
      const matches = [...text.matchAll(/\p{L}+(?:[’'-]\p{L}+)*/gu)];
      assert.doesNotMatch(text,/[\[\]]/);
      assert.equal(new Set(targets).size,3);
      assert.ok(targets.every(index=>Number.isInteger(index) && matches[index]));
    }
    for (const [index, token] of tokens.entries()) {
      const {text,targets} = hands[index][0];
      const word = targets[0];
      const match = [...text.matchAll(/\p{L}+(?:[’'-]\p{L}+)*/gu)][word];
      const replacement = 'a ceremonial ' + replacements[index];
      act(token,'submit',{reaction:0,word,replacement});
      assert.equal(snapshot(token).me.pressSubmission.text,text.slice(0,match.index)+replacement+text.slice(match.index+match[0].length));
    }
    act(reader,'press-cabinet',{voteTogether:true});
    assert.equal(snapshot(reader).entries.length,tokens.length);
    const ids = Object.fromEntries(Object.entries(room.entries).map(([id,{author}])=>[author,id]));
    act(reader,'press-vote',{choice:ids[reader===first ? tokens[1] : first]});
    assert.equal(room.phase,'press-vote');
    for (const token of tokens.filter(token=>token!==reader)) {
      act(token,'press-vote',{choice:ids[token===first ? tokens[1] : first]});
    }
    assert.equal(room.phase,'result');
    for (const token of tokens) act(token,'press-ready');
  }
  assert.equal(titles.size,12);
  assert.equal(room.phase,'final');
  assert.equal(snapshot(first).press.champion,room.players[first].id);
  assert.equal(snapshot(first).players[0].points,132);
});

test('Admit It scores question leaders and awards three points for the culprit after a tied tally', () => {
  const url = 'https://playagame.ai';
  const {room,token:first} = newRoom('ABCDE',{game:'admit',rounds:6,name:'Scott'},0);
  assert.equal(room.rounds,1);
  const second = joinRoom(room,'Kevin');
  const third = joinRoom(room,'Deb');
  const tokens = [first,second,third];
  const [scott,kevin,deb] = tokens.map(token=>room.players[token].id);
  assert.equal(room.rounds,3);
  roomAction(room,first,{action:'advance',phase:'lobby',round:0},1);
  const snapshot = token => roomState(room,token,url,2);
  const act = (token,action,clue,choice) =>
    roomAction(room,token,{action,phase:room.phase,round:room.number,clue,choice},2);
  assert.equal(snapshot(first).admit.story.title,'The Mayor’s Prize Pig');
  assert.equal(snapshot(second).admit.story,undefined);
  roomAction(room,first,{action:'set-mode',remote:true},2);
  assert.deepEqual(snapshot(second).admit.story,snapshot(first).admit.story);
  assert.equal(snapshot(second).admit.canRead,false);
  assert.throws(()=>act(second,'admit-open',0),{status:403});
  const votes = [[scott,scott,scott],[scott,kevin,kevin],[kevin,kevin,deb]];
  for (let clue=0; clue<votes.length; clue++) {
    act(first,'admit-open',Math.max(0,clue-1));
    assert.equal(snapshot(first).admit.clue,clue);
    assert.throws(()=>act(first,'admit-pick',clue,'missing'),{status:400});
    act(first,'admit-pick',clue,votes[clue][0]);
    assert.throws(()=>act(first,'admit-pick',clue,scott),{status:409});
    assert.equal(snapshot(second).admit.choice,undefined);
    assert.throws(()=>act(first,'admit-open',clue),{status:409});
    act(second,'admit-pick',clue,votes[clue][1]);
    act(third,'admit-pick',clue,votes[clue][2]);
  }
  assert.equal(tick(room,100_000),false);
  assert.equal(snapshot(first).phase,'admit-accusation');
  act(first,'admit-accuse',2,deb);
  assert.equal(snapshot(first).admit.prediction,deb);
  assert.equal(snapshot(second).admit.prediction,undefined);
  act(first,'admit-undo',2);
  assert.equal(snapshot(first).admit.prediction,undefined);
  act(first,'admit-accuse',2,scott);
  act(second,'admit-accuse',2,kevin);
  assert.equal(snapshot(first).result,null);
  act(third,'admit-accuse',2,deb);

  const tallies = [{[scott]:3,[kevin]:0,[deb]:0},{[scott]:1,[kevin]:2,[deb]:0},{[scott]:0,[kevin]:2,[deb]:1}];
  for (let clue=0; clue<tallies.length; clue++) {
    assert.equal(snapshot(first).phase,'admit-reveal');
    assert.equal(snapshot(first).result,null);
    assert.deepEqual(snapshot(first).admit.tallies,tallies[clue]);
    assert.throws(()=>act(first,'admit-undo',clue),{status:409});
    assert.throws(()=>act(first,'admit-ready',clue-1),{status:409});
    act(first,'admit-ready',clue);
    act(first,'admit-ready',clue);
    act(second,'admit-ready',clue);
    assert.equal(snapshot(third).admit.count,2);
    assert.equal(snapshot(third).admit.clue,clue);
    act(third,'admit-ready',clue);
  }
  const {result,phase} = snapshot(third);
  assert.equal(phase,'result');
  assert.deepEqual(result.tallies,{[scott]:[3,1,0],[kevin]:[0,2,2],[deb]:[0,0,1]});
  assert.deepEqual(result.questionLeaders,[[scott],[kevin],[kevin]]);
  assert.equal(result.tied,true);
  assert.ok([scott,kevin].includes(result.culpritId));
  assert.deepEqual(result.correct,[result.culpritId]);
  assert.deepEqual(tokens.map(token=>room.players[token].points),[
    2 + (result.culpritId === scott ? 3 : 0),
    3 + (result.culpritId === kevin ? 3 : 0),
    2
  ]);
  assert.deepEqual(result.scores[deb],{questionPoints:2,culpritPoints:0});
  assert.equal(snapshot(third).admit.prediction,deb);
  assert.equal(snapshot(third).admit.culpritReveal,'is the pig thief');
  const {culpritReveal,...savedScene} = room.scene;
  assert.equal(roomState({...room,scene:savedScene},third,url,2).admit.culpritReveal,culpritReveal);
});

test('Admit It lets the reader return to the story from clue one and preserves its votes', () => {
  const {room,token:reader} = newRoom('ABCDE',{game:'admit',rounds:1,name:'Scott'},0);
  const second = joinRoom(room,'Riley');
  const third = joinRoom(room,'Morgan');
  const choice = room.players[reader].id;
  const snapshot = token => roomState(room,token,'https://playagame.ai',2);
  const act = (token,action,data={}) => roomAction(room,token,{action,phase:room.phase,round:room.number,
    revision:room.revision,clue:room.admit?.clue,...data},2);
  act(reader,'advance');
  act(reader,'transfer',{player:room.players[second].id});
  act(reader,'admit-open');
  const staleVote = {action:'admit-pick',phase:'admit-vote',round:1,revision:room.revision,clue:0,choice};
  assert.throws(()=>act(second,'admit-back-to-story'),{status:403});
  act(second,'admit-pick',{choice});
  act(reader,'admit-back-to-story');
  assert.equal(snapshot(reader).admit.story.title,'The Mayor’s Prize Pig');
  assert.equal(snapshot(third).admit.story,undefined);
  act(second,'set-mode',{remote:true});
  assert.deepEqual(snapshot(third).admit.story,snapshot(reader).admit.story);
  act(reader,'admit-open');
  assert.equal(snapshot(second).admit.choice,choice);
  assert.equal(snapshot(third).admit.count,1);
  assert.throws(()=>roomAction(room,third,staleVote,2),{status:409});
  act(reader,'admit-pick',{choice});
  act(third,'admit-pick',{choice});
  assert.equal(snapshot(reader).phase,'admit-clue-ready');
  act(reader,'admit-back-to-story');
  act(reader,'admit-open');
  assert.equal(snapshot(reader).phase,'admit-clue-ready');
  act(reader,'admit-open');
  assert.equal(snapshot(reader).admit.clue,1);
  assert.throws(()=>act(reader,'admit-back-to-story'),{status:409});
});

test('Admit It gives all twelve players one reading turn and reveals final scores after the last ready-up', () => {
  const url = 'https://playagame.ai';
  const {room,token:first} = newRoom('ABCDE',{game:'admit',rounds:1,name:'Player 1'},0);
  const players = [first,...Array.from({length:11},(_,index)=>joinRoom(room,'Player ' + (index+2)))];
  const firstId = room.players[first].id;
  const otherId = room.players[players[1]].id;
  const titles = new Set();
  const reveals = new Set();
  const act = (token,action,clue,choice) =>
    roomAction(room,token,{action,phase:room.phase,round:room.number,clue,choice},2);
  act(first,'advance');
  for (const [index,reader] of players.entries()) {
    assert.equal(room.number,index+1);
    assert.equal(room.phase,'admit-story');
    assert.equal(roomState(room,reader,url,2).admit.canRead,true);
    titles.add(roomState(room,reader,url,2).admit.story.title);
    for (let clue=0; clue<3; clue++) {
      act(reader,'admit-open',Math.max(0,clue-1));
      for (const token of players) act(token,'admit-pick',clue,firstId);
    }
    for (const token of players) act(token,'admit-accuse',2,token === first ? firstId : otherId);
    for (let clue=0; clue<3; clue++) {
      for (const token of players) act(token,'admit-ready',clue);
    }
    assert.equal(room.phase,'result');
    const result = roomState(room,first,url,2);
    assert.equal(Object.hasOwn(result.players[0],'points'),false);
    assert.ok(result.admit.culpritReveal);
    reveals.add(result.admit.culpritReveal);
    for (const token of players) act(token,'admit-ready',2);
  }
  assert.equal(titles.size,12);
  assert.equal(reveals.size,titles.size);
  const final = roomState(room,first,url,2);
  assert.equal(final.phase,'final');
  assert.equal(final.admit.champion,firstId);
  assert.deepEqual(final.admit.mostAccused,{names:['Player 1'],count:432,rounds:12});
  const savedFinal = roomState({...room,admitAccusations:undefined},first,url,2);
  assert.deepEqual(savedFinal.admit.mostAccused,{names:['Player 1'],count:36,rounds:1});
  const tiedFinal = roomState({...room,admitAccusations:{rounds:12,totals:{[firstId]:24,[otherId]:24}}},first,url,2);
  assert.deepEqual(tiedFinal.admit.mostAccused,{names:['Player 1','Player 2'],count:24,rounds:12});
  assert.equal(final.players[0].points,72);
  assert.ok(final.players.slice(1).every(player=>player.points===36));
});

test('I’d Buy That! deals private choices to twelve players and rejects matching final pitches', () => {
  const {room,token:first} = newRoom('ABCDE',{game:'pitch',rounds:1,name:'Host'},0);
  const players = [first,...Array.from({length:11},(_,index)=>joinRoom(room,'Player ' + (index+1)))];
  const act = (token,action,data={})=>roomAction(room,token,{action,phase:room.phase,round:room.number,...data},2);
  const snapshot = token=>roomState(room,token,'https://playagame.ai',2);
  act(first,'advance');
  act(first,'pitch-open');
  const snapshots = players.map(snapshot);
  const hands = snapshots.map(({pitch})=>pitch.options);
  assert.ok(snapshots.every(({pitch,scene})=>!Object.hasOwn(pitch,'hands') && scene === null));
  assert.ok(snapshots.every(({pitch})=>pitch.product.title === snapshots[0].pitch.product.title));
  for (let category=0;category<3;category++) {
    const options = hands.map(hand=>hand[category]);
    assert.ok(options.every(list=>new Set(list).size===4));
    assert.equal(new Set(options.slice(0,4).flat()).size,16);
    assert.equal(new Set(options.map(list=>JSON.stringify([...list].sort()))).size,12);
    const counts = new Map();
    for (const item of options.flat()) counts.set(item,(counts.get(item) ?? 0) + 1);
    assert.ok([...counts.values()].every(count=>count===3));
  }
  const second = players[4];
  const shared = hands[0].map((options,index)=>options.find(option=>hands[4][index].includes(option)));
  const uniqueSlogan = hands[0][2].find(option=>!hands[4][2].includes(option));
  const [firstAudience,firstCampaign] = shared.map((option,index)=>hands[0][index].indexOf(option));
  const [audience,campaign] = shared.map((option,index)=>hands[4][index].indexOf(option));
  act(first,'submit',{audience:firstAudience,campaign:firstCampaign,slogan:hands[0][2].indexOf(uniqueSlogan)});
  assert.throws(()=>act(second,'submit',{audience,campaign,slogan:'custom',customSlogan:uniqueSlogan.toUpperCase()}),{status:409});
  assert.equal(snapshot(second).me.submitted,false);
  act(second,'submit',{audience,campaign,slogan:'custom',customSlogan:'This one is ours.'});
  assert.equal(snapshot(second).me.submitted,true);
});

test('Lost the Plot scores three replacements and advances the written story independently', () => {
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
  assert.throws(()=>roomAction(room,first,{...submit,replacements:customFirst('two words '.repeat(10))},2),{status:400});
  assert.throws(()=>roomAction(room,first,{...submit,replacements:customFirst(edits[0].target)},2),{status:400});
  const winnerPicks = [{choice:'custom',customWord:'a tiny zeppelin'},{choice:'custom',customWord:'a marching-band kazoo'},presets[2]];
  roomAction(room,first,{...submit,replacements:winnerPicks},2);
  const submission = roomState(room,first,url,2).me.plotSubmission;
  const submissionId = submission.id;
  assert.equal(submission.text,room.entries[submissionId].text);
  const undo = {action:'plot-undo',phase:'write',round:1,entry:submissionId};
  assert.equal(roomState(room,second,url,2).me.plotSubmission,undefined);
  assert.throws(()=>roomAction(room,second,undo,2),{status:403});
  // A room created before Undo has text and highlights but no saved choices.
  delete room.entries[submissionId].answers;
  roomAction(room,first,undo,2);
  roomAction(room,first,undo,2);
  const reopened = roomState(room,first,url,2);
  assert.equal(reopened.ready,0);
  assert.equal(reopened.me.submitted,false);
  assert.deepEqual(reopened.me.plotAnswers,winnerPicks);
  assert.equal(roomState(room,second,url,2).me.plotAnswers,undefined);
  roomAction(room,second,{...submit,replacements:customFirst('flamingo')},2);
  roomAction(room,first,{...submit,replacements:reopened.me.plotAnswers},2);
  assert.notEqual(roomState(room,first,url,2).me.plotSubmission.id,submissionId);
  assert.throws(()=>roomAction(room,first,undo,2),{status:409});
  assert.equal(tick(room,1_000_000),false);
  assert.throws(()=>roomAction(room,first,{action:'advance',phase:'write',round:1},2),{status:409});
  roomAction(room,third,{...submit,replacements:presets},2);
  assert.throws(()=>roomAction(room,first,{...undo,phase:'read'},2),{status:409});
  const read = (token,action,response) => roomAction(room,token,{action,phase:'read',round:1,response},2);
  const firstReading = roomState(room,first,url,2).reading;
  assert.deepEqual(firstReading,{
    active:true,index:0,count:3,text:room.entries[room.order[0]].text
  });
  assert.deepEqual(roomState(room,second,url,2).reading,{active:false});
  assert.deepEqual(roomState(room,second,url,2).entries,[]);
  roomAction(room,first,{action:'set-mode',remote:true},2);
  assert.deepEqual(roomState(room,second,url,2).reading,{...firstReading,active:false});
  assert.throws(()=>read(second,'read-next',0),{status:403});
  assert.throws(()=>read(first,'open-ballot',0),{status:409});
  assert.throws(()=>read(first,'read-back',0),{status:409});
  read(first,'read-next',0);
  assert.equal(roomState(room,first,url,2).reading.index,1);
  assert.equal(roomState(room,second,url,2).reading.text,roomState(room,first,url,2).reading.text);
  assert.throws(()=>read(first,'read-next',0),{status:409});
  read(first,'read-back',1);
  assert.deepEqual(roomState(room,first,url,2).reading,firstReading);
  roomAction(room,first,{action:'set-mode',remote:false},2);
  assert.deepEqual(roomState(room,second,url,2).reading,{active:false});
  openPlotBallot(room,first,2);
  const ballot=roomState(room,first,url,2).entries;
  const winner=ballot.find(entry=>entry.own);
  assert.equal(winner.text,lead + edits.map((edit,index)=>{
    const {choice,customWord} = winnerPicks[index];
    return (customWord ?? edit.options[choice]) + edit.after;
  }).join(''));
  assert.deepEqual(winner.changes.map(([start,length])=>winner.text.slice(start,start+length)),[
    winnerPicks[0].customWord,winnerPicks[1].customWord,edits[2].options[2]
  ]);
  assert.ok(ballot.every(entry=>!Object.hasOwn(entry,'author')));
  const vote = {action:'vote',phase:'vote',round:1};
  const secondEntry = Object.keys(room.entries).find(id => room.entries[id].author === second);
  assert.throws(()=>roomAction(room,first,{...vote,choice:secondEntry},3),{status:400});
  roomAction(room,first,{...vote,choice:secondEntry,guess:room.players[third].id},3);
  roomAction(room,second,{...vote,choice:winner.id,guess:room.players[first].id},3);
  assert.equal(tick(room,1_000_000),false);
  const lockedVote = roomState(room,second,url,3);
  assert.deepEqual(lockedVote.me.plotVote,{choice:winner.id,guessedAuthor:'Ames'});
  assert.equal(lockedVote.me.authorGuess,undefined);
  assert.equal(roomState(room,third,url,3).me.plotVote,undefined);
  roomAction(room,third,{...vote,choice:winner.id,guess:room.players[second].id},3);
  const result = roomState(room,first,url,3);
  assert.deepEqual(result.players.map(player=>player.points),[4,2,0]);
  assert.equal(result.result.points[result.players[0].id].writeInBonus,2);
  assert.equal(result.result.points[result.players[1].id].writeInBonus,0);
  assert.equal(result.result.winner,winner.id);
  assert.equal(result.story,snapshot.story);
  assert.deepEqual(result.me.authorGuess,{correct:false,author:'Bo'});
  assert.deepEqual(result.me.plotVote,{choice:secondEntry,guessedAuthor:'Cy'});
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
  assert.equal(next.me.plotAnswers,undefined);
  assert.equal(next.plotChapter.number,7);
  assert.equal(next.story,snapshot.story + '\n\n' + room.plotChapters[1].text);
  assert.ok(!next.story.includes(winner.text));
  assert.equal(room.history[0].response,winner.text);
  assert.notEqual(next.me.task,snapshot.me.task);
});

test('Lost the Plot closes Undo for every player 45 seconds after the first submission', () => {
  const {room,token:first} = newRoom('ABCDE',{game:'plot',rounds:5,name:'Host'},0);
  const second = joinRoom(room,'Riley');
  const third = joinRoom(room,'Morgan');
  const snapshot = (token,now) => roomState(room,token,'https://playagame.ai',now);
  const submit = {action:'submit',phase:'write',round:1,replacements:['0','1','2'].map(choice=>({choice}))};
  const undo = (token,now) => roomAction(room,token,
    {action:'plot-undo',phase:'write',round:1,entry:snapshot(token,now).me.plotSubmission.id},now);
  roomAction(room,first,{action:'advance',phase:'lobby',round:0},2);
  roomAction(room,first,submit,1000);
  assert.equal(snapshot(first,1000).me.plotSubmission.undoRemainingMs,45000);

  const savedRoom = structuredClone(room);
  delete savedRoom.plotUndoUntil;
  assert.equal(tick(savedRoom,10000),true);
  assert.equal(tick(savedRoom,12000),false);
  assert.equal(roomState(savedRoom,first,'https://playagame.ai',12000).me.plotSubmission.undoRemainingMs,43000);

  undo(first,10000);
  assert.equal(snapshot(first,10000).ready,0);
  roomAction(room,second,submit,20000);
  assert.equal(snapshot(second,20000).me.plotSubmission.undoRemainingMs,26000);
  roomAction(room,first,submit,45999);
  for (const token of [first,second]) {
    assert.equal(snapshot(token,45999).me.plotSubmission.undoRemainingMs,1);
    assert.equal(snapshot(token,46000).me.plotSubmission.undoRemainingMs,0);
    assert.throws(()=>undo(token,46000),{status:409,message:'The 45-second Undo window has closed.'});
    assert.equal(snapshot(token,46000).me.submitted,true);
  }
  assert.equal(tick(room,47000),false);
  assert.equal(room.phase,'write');
  roomAction(room,third,submit,48000);
  assert.equal(room.phase,'read');
});

test('all twelve Lost the Plot players get distinct objectives, targets, and choices', () => {
  const url = 'https://playagame.ai';
  const {room,token:first} = newRoom('ABCDE',{game:'plot',rounds:6,name:'Player 1'},0);
  const players = [first,...Array.from({length:11},(_,index)=>joinRoom(room,'Player ' + (index+2)))];
  assert.equal(room.rounds,12);
  const objectivesSeen = players.map(()=>new Set());
  roomAction(room,first,{action:'advance',phase:'lobby',round:0},0);

  for (let round=1; round<=room.rounds; round++) {
    const started = (round-1)*100_000;
    const snapshots = players.map(token=>roomState(room,token,url,started));
    assert.ok(snapshots.every(({plotChapter})=>plotChapter.number===round));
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

test('Lost the Plot selects ordered chapters from every storyline for each room size', () => {
  assert.equal(new Set(plotStories.map(({title})=>title)).size,5);
  for (const storyline of plotStories) {
    assert.equal(storyline.chapters.length,12);
    assert.equal(new Set(storyline.chapters.map(({title})=>title)).size,12);
    for (let count=3; count<=12; count++) {
      const {room,token} = newRoom('ABCDE',{game:'plot',rounds:1,name:'Player 1'},0);
      room.storyTitle = storyline.title;
      for (let index=2; index<=count; index++) joinRoom(room,'Player ' + index);
      roomAction(room,token,{action:'advance',phase:'lobby',round:0},0);
      const numbers = room.plotChapters.map(({number})=>number);
      assert.equal(room.rounds,count);
      assert.equal(numbers.length,count);
      assert.equal(numbers[0],1);
      assert.equal(numbers.at(-1),12);
      assert.ok(numbers.slice(1).every((number,index)=>number > numbers[index]));
      for (const {number,title,text} of room.plotChapters) {
        assert.deepEqual({title,text},storyline.chapters[number - 1]);
      }
      const snapshot = roomState(room,token,'https://playagame.ai',0);
      assert.equal(snapshot.story,storyline.chapters[0].text);
      assert.equal(snapshot.plotChapter.number,1);
      assert.ok(!Object.hasOwn(snapshot,'plotChapters'));
      if (count===6) assert.deepEqual(numbers,[1,3,5,8,10,12]);
      if (count===8) assert.deepEqual(numbers,[1,3,4,6,7,9,10,12]);
    }
  }
});

test('Lost the Plot finishes on chapter twelve and keeps the ending through tiebreakers', () => {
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
    if (snapshot().phase !== 'final') assert.equal(snapshot().story,story);
  }

  advance();
  for (const [winner,runnerUp] of [[first,third],[second,first]]) {
    playRound(winner,runnerUp);
    assert.equal(snapshot().next,'round');
    markEveryoneReady(room,tokens,0);
  }
  playRound(third,second);
  const completedStory = snapshot().story;
  assert.equal(snapshot().next,'sudden-death');
  assert.equal(snapshot().plotChapter.number,12);
  assert.equal(completedStory,room.plotChapters.map(({text})=>text).join('\n\n'));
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
  assert.deepEqual(snapshot().players.map(player=>player.points),[5,7,4]);
});

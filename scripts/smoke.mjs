import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const origin = new URL(process.argv[2] ?? 'http://localhost:8788').origin;
const version = (await readFile(new URL('../VERSION', import.meta.url),'utf8')).trim();

async function request(path, {data,token} = {}) {
  return fetch(origin + path,{
    method:data ? 'POST' : 'GET',
    headers:{...(data ? {'Content-Type':'application/json'} : {}), ...(token ? {Authorization:'Bearer '+token} : {})},
    ...(data ? {body:JSON.stringify(data)} : {}),
    signal:AbortSignal.timeout(6500)
  });
}

async function ready() {
  for (let attempt=0;attempt<25;attempt++) {
    try {
      const response = await request('/version.json');
      if (response.ok && (await response.json()).version === version) return;
    } catch { /* Wait for the server or Pages edge to finish starting. */ }
    await delay(1500);
  }
  throw new Error('Expected version ' + version + ' did not become available.');
}

async function api(path,data,token,status=200) {
  const response = await request('/api/'+path,{data,token});
  const result = await response.json();
  assert.equal(response.status,status,JSON.stringify(result.error ?? {operation:path}));
  assert.equal(response.headers.get('cache-control'),'no-store');
  return result;
}

await ready();
const homepage = await (await request('/')).text();
assert.ok(homepage.includes('Five mobile games'));
assert.ok(homepage.includes('End all my games'));
assert.ok(homepage.includes(`assets/browser-session.mjs?v=${encodeURIComponent(version)}"`));
assert.match(homepage, /class="night-card gnomes"[^>]*>[\s\S]*?class="night-play">Play Solo /);
for (const title of ['Lost the Plot','Admit It','Not My President','I’d Buy That!','Game of Gnomes']) {
  assert.ok(homepage.includes(title),title+' is missing from Game Night');
}
for (const [slug,title] of [['lost-the-plot','Lost the Plot'],['admit-it','Admit It'],['not-my-president','Not My President'],['id-buy-that','I’d Buy That!'],['game-of-gnomes','Game of Gnomes'],['room','Join a room']]) {
  const response=await request(slug==='room'?'/room/':'/games/'+slug+'/');
  assert.equal(response.status,200,slug);
  const html = await response.text();
  assert.ok(html.includes(title),slug);
  if (slug !== 'game-of-gnomes') {
    for (const asset of ['room.js','room.css']) {
      assert.ok(html.includes(`assets/${asset}?v=${encodeURIComponent(version)}"`),slug + ' should load ' + asset + ' for the release');
    }
  }
}
const legacy = await request('/assemble-your-team.html');
assert.equal(legacy.status,200,'Legacy game link resolves');
assert.match(new URL(legacy.url).pathname,/^\/games\/game-of-gnomes\/assemble-your-team(?:\.html)?$/);
assert.match(await (await request('/games/game-of-gnomes/ui-shared.js')).text(),/gogGameStateV2/);
console.log('Verified Game Night, five game pages, the join screen, and legacy Game of Gnomes links.');

const browserSession = randomBytes(32).toString('hex');
const invites = await Promise.all(['plot','admit','press','gnomes','pitch'].map(game => api('invite',{game,session:browserSession})));
assert.equal(new Set(invites.map(invite=>invite.short)).size,5);
for (const invite of invites) {
  assert.equal(new URL(invite.joinUrl).origin,origin);
  assert.match(new URL(invite.joinUrl).pathname,/^\/[1-9]\d{2}$/);
}
const {short, room:privateRoom} = invites[0];
assert.equal((await api('invite',{game:'plot',session:browserSession})).short,short);
assert.notEqual((await api('invite',{game:'plot',session:randomBytes(32).toString('hex')})).short,short);
const landing = await fetch(origin+'/'+short,{redirect:'manual'});
assert.equal(landing.status,302);
assert.equal(landing.headers.get('cache-control'),'no-store');
assert.equal(new URL(landing.headers.get('location')).searchParams.get('invite'),short);
assert.match((await api('join',{room:short,name:'Early player'},undefined,409)).error,/setting up/);
const masterRequest = {game:'plot',rounds:5,name:'Short-link host',remote:true,session:browserSession};
const shortRoom = await api('create',masterRequest);
assert.equal(shortRoom.state.code,privateRoom);
assert.equal(shortRoom.state.joinUrl,origin+'/'+short);
assert.equal(shortRoom.state.remote,true);
assert.equal((await api('create',masterRequest)).token,shortRoom.token);
const shortJoin = await api('join',{room:short,name:'Short-link player'});
assert.equal(shortJoin.state.code,privateRoom);
assert.equal(shortJoin.state.remote,true);
const removal = {room:privateRoom,action:'remove-player',player:shortJoin.state.me.id};
await api('action',removal,shortJoin.token,403);
const updated = await api('action',removal,shortRoom.token);
assert.deepEqual(updated.state.players.map(player=>player.name),['Short-link host']);
assert.match((await api('state?room='+privateRoom,undefined,shortJoin.token,401)).error,/removed you/);
const replacement = await api('join',{room:short,name:'Replacement player'});
assert.equal(replacement.state.players.length,2);
const closeRoom = {room:privateRoom};
await api('close',closeRoom,undefined,401);
await api('close',closeRoom,replacement.token,403);
assert.deepEqual(await api('close',closeRoom,shortRoom.token),{closed:true});
assert.deepEqual(await api('close',closeRoom,shortRoom.token),{closed:true});
assert.match((await api('state?room='+privateRoom,undefined,replacement.token,404)).error,/ended this room/);
await api('join',{room:short,name:'Late player'},undefined,404);
await api('join',{room:privateRoom,name:'Late player'},undefined,404);
assert.notEqual((await api('invite',{game:'plot',session:browserSession})).room,privateRoom);
assert.equal(new URL((await request('/'+invites[3].short)).url).pathname,'/games/game-of-gnomes/');
console.log('Verified unique three-digit invites, repeat visits, delayed joining, and the Game of Gnomes launch link.');
console.log('Verified game-master-only room closure, disabled invites, and retrying closure.');

for (const game of ['plot','admit','press','pitch']) {
  const invite = game === 'pitch' ? invites[4].short : undefined;
  const {token:first,state:initial} = await api('create',{game,rounds:1,name:'Release Check A',
    ...(invite ? {session:browserSession,short:invite} : {})});
  const room=initial.code;
  const {token:second,state:other} = await api('join',{room:invite ?? room,name:'Release Check B'});
  const {token:third} = await api('join',{room:invite ?? room,name:'Release Check C'});
  assert.equal(initial.canManage,true);
  assert.equal(initial.rounds,1);
  assert.equal(other.canManage,false);
  assert.equal(new URL(initial.joinUrl).origin,origin);
  const state=token=>api('state?room='+room,undefined,token);
  const action=(token,action,phase,round,data={},status)=>api('action',{room,action,phase,round,...data},token,status);
  await api('state?room='+room,undefined,undefined,401);
  const watchEndpoint = 'watch?room=' + room;
  await api(watchEndpoint,undefined,undefined,401);
  await action(second,'watch-link','lobby',0,{},403);
  const tvUrl = new URL((await action(first,'watch-link','lobby',0)).state.watchUrl);
  const tvKey = tvUrl.hash.slice(1);
  assert.equal(tvUrl.origin,origin);
  assert.equal(tvUrl.pathname,'/room/');
  assert.equal(tvUrl.searchParams.get('tv'),'1');
  assert.equal(tvUrl.searchParams.get('room'),room);
  assert.notEqual(tvKey,first);
  assert.equal((await state(second)).watchUrl,undefined);
  await api(watchEndpoint,undefined,second,401);
  await api('state?room='+room,undefined,tvKey,401);
  await action(tvKey,'advance','lobby',0,{},401);
  await api('close',{room},tvKey,401);
  const watch = async phase => {
    const view = await api(watchEndpoint,undefined,tvKey);
    assert.equal(view.phase,phase);
    assert.equal(view.players.length,3);
    assert.equal(view.rounds,3);
    assert.equal(view.me,null);
    assert.equal(view.canManage,false);
    assert.equal(view.watchUrl,undefined);
    return view;
  };
  const verifyFinalTV = async final => {
    const view = await watch('final');
    assert.deepEqual(view.players,final.players);
    assert.equal(view.admit?.champion ?? view.press?.champion ?? view.pitch?.champion ?? view.champion,
      final.admit?.champion ?? final.press?.champion ?? final.pitch?.champion ?? final.champion);
    await api('close',{room},second);
    await api(watchEndpoint,undefined,tvKey,404);
    console.log('Verified read-only TV view for '+view.title+' from lobby through final standings.');
  };
  await watch('lobby');
  await action(first,'advance','lobby',0);
  const opening = {admit:'admit-story',press:'press-story',pitch:'pitch-brief',plot:'write'}[game];
  await action(first,'transfer',opening,1,{player:other.me.id});
  await action(first,'advance',opening,1,{},403);
  assert.equal((await state(first)).watchUrl,undefined);
  assert.equal((await state(second)).watchUrl,tvUrl.href);
  const tokens=[first,second,third];
  const drafts=await Promise.all(tokens.map(state));
  if (game==='plot') {
    const onTV = await watch('write');
    assert.equal(onTV.story,drafts[0].story);
    assert.deepEqual(onTV.entries,[]);
    assert.ok(drafts.every(item=>item.rounds===tokens.length && item.plotChapter.number===1 && item.story===drafts[0].story));
    assert.equal(new Set(drafts.map(item=>item.me.task)).size,3);
    assert.ok(drafts.every(item=>item.me.plotDraft.edits.length===3 &&
      item.me.plotDraft.edits.every(edit=>edit.options.length===4)));
    for (const name of ['plot-wait','plot-reveal']) {
      const music = await fetch(origin + '/assets/' + name + '.mp3',{method:'HEAD',signal:AbortSignal.timeout(6500)});
      assert.ok(music.ok);
      assert.match(music.headers.get('content-type'),/^audio\/mpeg/);
    }
  }
  if (game==='admit') {
    const [scott,kevin,deb] = drafts.map(item=>item.me.id);
    const votes = [[scott,kevin,deb],[kevin,kevin,kevin],[deb,scott,kevin]];
    const titles = ['The Mayor’s Prize Pig','The Great Bingo Ball Robbery','The Dinosaur Who Never Called Home'];
    await action(second,'advance','admit-story',1,{},409);
    for (const [index,reader] of tokens.entries()) {
      const round = index + 1;
      const waiting = tokens[(index+1)%tokens.length];
      const story = await state(reader);
      assert.equal(story.rounds,tokens.length);
      assert.equal(story.admit.story.title,titles[index]);
      assert.equal((await state(waiting)).admit.story,undefined);
      if (round === 1) {
        assert.deepEqual((await watch('admit-story')).admit.story,story.admit.story);
        await action(second,'set-mode','admit-story',round,{remote:true});
        assert.deepEqual((await state(waiting)).admit.story,story.admit.story);
        await action(second,'set-mode','admit-story',round,{remote:false});
      }
      await action(waiting,'admit-open','admit-story',round,{clue:0},403);
      for (let clue=0; clue<votes.length; clue++) {
        const phase = clue === 0 ? 'admit-story' : 'admit-clue-ready';
        await action(reader,'admit-open',phase,round,{clue:Math.max(0,clue-1)});
        assert.equal((await state(waiting)).admit.question.length,3);
        if (round === 1) {
          const view = await watch('admit-vote');
          assert.equal(view.admit.clue,clue);
          assert.equal(view.admit.question.length,3);
          assert.equal(view.admit.choice,undefined);
          assert.equal(view.admit.tallies,undefined);
          assert.equal(view.result,null);
        }
        await Promise.all(tokens.map((token,i)=>action(token,'admit-pick','admit-vote',round,{clue,choice:votes[clue][i]})));
      }
      await action(first,'admit-accuse','admit-accusation',round,{clue:2,choice:scott});
      await action(first,'admit-undo','admit-accusation',round,{clue:2});
      await action(first,'admit-accuse','admit-accusation',round,{clue:2,choice:kevin});
      await action(second,'admit-accuse','admit-accusation',round,{clue:2,choice:kevin});
      assert.equal((await state(third)).result,null);
      await action(third,'admit-accuse','admit-accusation',round,{clue:2,choice:scott});
      for (let clue=0; clue<votes.length; clue++) {
        const reveal = await state(reader);
        assert.equal(reveal.phase,'admit-reveal');
        assert.equal(reveal.admit.clue,clue);
        assert.equal(reveal.result,null);
        if (round === 1) {
          const view = await watch('admit-reveal');
          assert.deepEqual(view.admit.tallies,reveal.admit.tallies);
          assert.equal(view.result,null);
        }
        await Promise.all(tokens.map(token=>action(token,'admit-ready','admit-reveal',round,{clue})));
      }
      const result = await state(second);
      assert.equal(result.phase,'result');
      assert.equal(result.result.culpritId,kevin);
      assert.deepEqual(result.result.tallies,{[scott]:[1,0,1],[kevin]:[1,3,1],[deb]:[1,0,1]});
      assert.deepEqual(result.result.correct,[scott,kevin]);
      assert.deepEqual(result.result.scores,{
        [scott]:{questionPoints:3,culpritPoints:3},
        [kevin]:{questionPoints:3,culpritPoints:3},
        [deb]:{questionPoints:3,culpritPoints:0}
      });
      await Promise.all(tokens.map(token=>action(token,'admit-ready','result',round,{clue:2})));
    }
    const final = await state(third);
    assert.equal(final.phase,'final');
    assert.ok([scott,kevin].includes(final.admit.champion));
    assert.deepEqual(final.players.map(player=>player.points),[18,18,9]);
    assert.deepEqual(final.admit.mostAccused,{names:[other.me.name],count:15,rounds:3});
    await verifyFinalTV(final);
    console.log('Verified Admit It reader rotation, synchronized reveals, Master Detective standings, and most accused.');
    continue;
  }
  if (game==='press') {
    const [firstId] = drafts.map(item=>item.me.id);
    const titles = new Set();
    const music = await fetch(origin + '/assets/hail-to-the-chief.mp3',{method:'HEAD',signal:AbortSignal.timeout(6500)});
    assert.ok(music.ok);
    assert.match(music.headers.get('content-type'),/^audio\/mpeg/);
    for (const [index,reader] of tokens.entries()) {
      const round = index + 1;
      const cabinet = tokens.filter(token=>token!==reader);
      const opening = await state(reader);
      const listener = await state(cabinet[0]);
      assert.equal(opening.rounds,tokens.length);
      assert.equal(opening.press.story.report.split('\n\n').length,3);
      assert.equal(listener.press.story,undefined);
      if (round === 1) {
        assert.deepEqual((await watch('press-story')).press.story,opening.press.story);
        await action(second,'set-mode','press-story',round,{remote:true});
        assert.deepEqual((await state(cabinet[0])).press.story,opening.press.story);
      }
      titles.add(opening.press.story.title);
      await action(cabinet[0],'press-open','press-story',round,{},403);
      await action(reader,'press-open','press-story',round);
      const hands = (await Promise.all(tokens.map(state))).map(({press})=>press.reactions);
      if (round === 1) {
        const view = await watch('press-write');
        assert.equal(view.press.reactions,undefined);
        assert.deepEqual(view.entries,[]);
      }
      assert.ok(hands.every(hand=>hand.length===4));
      const options = hands.flat();
      assert.ok(options.every(line=>line.targets.length===3));
      assert.equal(new Set(options.map(line=>line.text)).size,tokens.length*4);
      const replacement = 'a turnip-shaped suitcase';
      const edits = hands.map(reactions=>({reaction:0,word:reactions[0].targets[0],replacement}));
      await action(first,'submit','press-write',round,{...edits[0],replacement:' '},400);
      await Promise.all(tokens.map((token,i)=>action(token,'submit','press-write',round,edits[i])));
      const read = await state(reader);
      assert.equal(read.entries.length,3);
      if (round === 2) {
        const view = await watch('press-read');
        assert.deepEqual(view.entries.map(entry=>entry.text),read.entries.map(entry=>entry.text));
        assert.ok(view.entries.every(entry=>!('author' in entry)));
      }
      if (round === 1) {
        const shared = (await state(cabinet[0])).entries;
        assert.deepEqual(shared.map(entry=>entry.text),read.entries.map(entry=>entry.text));
        assert.ok(shared.every(entry=>!('author' in entry)));
        await action(second,'set-mode','press-read',round,{remote:false});
      }
      assert.equal((await state(cabinet[0])).entries.length,0);
      const entryIds = {[reader]:read.entries.find(entry=>entry.own).id};
      await action(reader,'press-cabinet','press-read',round,{voteTogether:true});
      await Promise.all(tokens.map(async token=>{
        const ballot = await state(token);
        assert.ok(ballot.entries.every(entry=>!('author' in entry)));
        entryIds[token] = ballot.entries.find(entry=>entry.own).id;
      }));
      await action(reader,'press-vote','press-vote',round,{choice:entryIds[reader]},400);
      await action(cabinet[0],'press-vote','press-vote',round,{choice:entryIds[cabinet[0]]},400);
      const voteFor = token=>({choice:entryIds[token===first ? second : first]});
      await action(reader,'press-vote','press-vote',round,voteFor(reader));
      assert.equal((await state(reader)).phase,'press-vote');
      await Promise.all(cabinet.map(token=>action(token,'press-vote','press-vote',round,voteFor(token))));
      const results = await state(first);
      assert.equal(results.phase,'result');
      assert.equal(results.entries.find(entry=>entry.own).votes,2);
      assert.ok(results.entries.every(({text,author,change})=>
        author && change?.length===2 && text.slice(change[0],change[0]+change[1])===replacement));
      await Promise.all(tokens.map(token=>action(token,'press-ready','result',round)));
    }
    assert.equal(titles.size,tokens.length);
    const final = await state(third);
    assert.equal(final.phase,'final');
    assert.equal(final.press.champion,firstId);
    assert.deepEqual(final.players.map(player=>player.points),[6,3,0]);
    await verifyFinalTV(final);
    console.log('Verified Not My President private solutions, reader rotation, shared voting, scores, and the finale recording.');
    continue;
  }
  if (game==='pitch') {
    const products = new Set();
    for (const [index,reader] of tokens.entries()) {
      const round = index + 1;
      const guest = tokens[(index+1)%tokens.length];
      const opening = await state(reader);
      const inPerson = round !== 2;
      assert.equal(opening.pitch.canRead,inPerson);
      assert.equal(opening.rounds,tokens.length);
      products.add(opening.pitch.product.title);
      if (inPerson) {
        assert.equal(opening.phase,'pitch-brief');
        assert.equal((await state(guest)).pitch.product,undefined);
        if (round === 1) assert.deepEqual((await watch('pitch-brief')).pitch.product,opening.pitch.product);
        await action(guest,'pitch-open','pitch-brief',round,{},403);
        await action(reader,'pitch-open','pitch-brief',round);
      } else {
        assert.equal(opening.phase,'pitch-write');
        assert.equal(opening.pitch.reader,undefined);
        assert.deepEqual((await state(guest)).pitch.product,opening.pitch.product);
      }
      const drafts = await Promise.all(tokens.map(state));
      const hands = drafts.map(snapshot=>snapshot.pitch.options);
      if (round === 1) assert.equal((await watch('pitch-write')).pitch.options,undefined);
      assert.ok(hands.every(hand=>hand.length===3 && hand.every(list=>list.length===4)));
      for (let category=0;category<3;category++) {
        assert.equal(new Set(hands.flatMap(hand=>hand[category])).size,12);
      }
      const preset = {audience:0,campaign:0,slogan:0};
      await action(first,'submit','pitch-write',round,{...preset,campaign:4},400);
      await action(first,'submit','pitch-write',round,preset);
      await action(second,'submit','pitch-write',round,{...preset,slogan:'custom',customSlogan:' '},400);
      await action(second,'submit','pitch-write',round,{...preset,audience:'custom',customAudience:hands[1][0][0].toUpperCase()},400);
      assert.equal((await state(second)).me.submitted,false);
      await action(second,'submit','pitch-write',round,{audience:'custom',campaign:'custom',slogan:'custom',
        customAudience:'Cranky jockeys',customCampaign:'Rent a blimp for the parking lot',customSlogan:'The board approves this message.'});
      await action(third,'submit','pitch-write',round,{...preset,campaign:1});
      if (inPerson) {
        const presentation = await state(reader);
        assert.equal(presentation.phase,'pitch-read');
        assert.equal(presentation.entries.length,3);
        assert.ok(presentation.entries.every(entry=>entry.text.split('\n').length===3));
        assert.equal((await state(guest)).entries.length,0);
        if (round === 1) {
          const view = await watch('pitch-read');
          assert.deepEqual(view.entries.map(entry=>entry.text),presentation.entries.map(entry=>entry.text));
          assert.ok(view.entries.every(entry=>!('author' in entry)));
        }
        await action(guest,'pitch-ballot','pitch-read',round,{},403);
        if (round===3) await action(second,'set-mode','pitch-read',round,{remote:true});
        else await action(reader,'pitch-ballot','pitch-read',round);
      }
      const ballots = await Promise.all(tokens.map(state));
      const ids = ballots.map(snapshot => {
        assert.equal(snapshot.phase,'pitch-vote');
        assert.equal(snapshot.entries.length,3);
        assert.ok(snapshot.entries.every(entry=>!('author' in entry) && !('customEntries' in entry)));
        assert.deepEqual(snapshot.pitch.product,opening.pitch.product);
        return snapshot.entries.find(entry=>entry.own).id;
      });
      await action(first,'pitch-vote','pitch-vote',round,{choice:ids[0]},400);
      await Promise.all(tokens.map((token,i)=>action(token,'pitch-vote','pitch-vote',round,{choice:ids[i===0 ? 1 : 0]})));
      const results = await state(first);
      assert.equal(results.phase,'result');
      assert.equal(results.entries.find(entry=>entry.own).votes,2);
      assert.equal(results.entries.find(entry=>entry.own).text,hands[0].map(options=>options[0]).join('\n'));
      const custom = results.entries.find(entry=>entry.text.endsWith('The board approves this message.'));
      assert.equal(custom.customEntries,3);
      assert.equal(custom.votes,1);
      if (round<3) await action(second,'set-mode','result',round,{remote:round===1});
      await Promise.all(tokens.map(token=>action(token,'pitch-ready','result',round)));
    }
    const final = await state(third);
    assert.equal(products.size,tokens.length);
    assert.equal(final.phase,'final');
    assert.equal(final.pitch.champion,other.me.id);
    assert.deepEqual(final.players.map(player=>player.points),[6,12,0]);
    await verifyFinalTV(final);
    console.log('Verified I’d Buy That! invites, private cards, hotseat and remote play, voting, and write-in points.');
    continue;
  }
  const submission = index => ({replacements:[
    index === 0 ? {choice:'custom',customWord:'a suspicious flamingo'} : {choice:String(index)},
    {choice:'0'},{choice:'1'}
  ]});
  const rounds = tokens.length;
  const chapters = [1,7,12];
  let story = drafts[0].story;
  for (let round=1; round<=rounds; round++) {
    if (round===1) {
      const {replacements} = submission(0);
      const {state:submitted} = await action(first,'submit','write',round,{replacements});
      assert.match(submitted.me.plotSubmission.text,/a suspicious flamingo/);
      assert.equal(submitted.me.plotSubmission.undoRemainingMs,45000);
      assert.equal((await state(second)).me.plotSubmission,undefined);
      const {state:reopened} = await action(first,'plot-undo','write',round,{entry:submitted.me.plotSubmission.id});
      assert.equal(reopened.ready,0);
      assert.equal(reopened.me.submitted,false);
      assert.deepEqual(reopened.me.plotAnswers,replacements);
    }
    await Promise.all(tokens.map((token,index)=>action(token,'submit','write',round,submission(index))));
    if (game==='plot') {
      const reader = tokens[(round-1)%tokens.length];
      const waiting = tokens.find(token=>token!==reader);
      assert.deepEqual((await state(waiting)).reading,{active:false});
      assert.equal((await state(reader)).reading.index,0);
      if (round === 1) {
        const view = await watch('read');
        assert.deepEqual(view.reading,{...(await state(reader)).reading,active:false});
        assert.deepEqual(view.entries,[]);
        await action(first,'set-mode','read',round,{remote:true},403);
        await action(second,'set-mode','read',round,{remote:true});
        const display = (await state(reader)).reading;
        assert.deepEqual((await state(waiting)).reading,{...display,active:false});
        await action(second,'set-mode','read',round,{remote:false});
      }
      await action(waiting,'read-next','read',round,{response:0},403);
      await action(reader,'read-next','read',round,{response:0});
      await action(reader,'read-back','read',round,{response:1});
      for (let response=0; response<tokens.length-1; response++) await action(reader,'read-next','read',round,{response});
      await action(reader,'open-ballot','read',round,{response:tokens.length-1});
    }
    const ballots = await Promise.all(tokens.map(state));
    const ballot = ballots[0];
    assert.equal(ballot.entries.length,3);
    assert.ok(ballot.entries.every(entry=>!('author' in entry)));
    const firstEntry = ballot.entries.find(entry=>entry.own);
    const secondEntry = ballots[1].entries.find(entry=>entry.own);
    if (round === 1) await action(first,'vote','vote',round,{choice:firstEntry.id},400);
    await Promise.all(tokens.map((token,index)=>action(token,'vote','vote',round,{
      choice:index === 0 ? secondEntry.id : firstEntry.id,
      guess:index === 0 ? other.me.id : initial.me.id
    })));
    const result=await state(second);
    assert.equal(result.phase,game==='plot' && round===rounds ? 'final' : 'result');
    assert.ok(result.entries.every(entry=>entry.author));
    assert.equal(result.players.reduce((sum,player)=>sum+player.points,0),round*(game==='plot' ? 7 : 3));
    if (game==='plot') {
      assert.equal(result.result.winner,firstEntry.id);
      assert.equal(result.result.points[initial.me.id].writeInBonus,1);
      assert.deepEqual(result.me.authorGuess,{correct:true,author:initial.me.name});
      assert.equal(result.plotChapter.number,chapters[round-1]);
      assert.equal(result.story,story);
      assert.ok(!result.story.includes(firstEntry.text));
      assert.ok(result.entries.some(entry=>entry.text.includes('a suspicious flamingo')));
      assert.ok(result.entries.every(entry=>entry.changes.length===3));
    }
    if (round < rounds) {
      await action(first,'ready','result',round);
      await action(second,'ready','result',round);
      assert.equal((await state(third)).readyForRound,2);
      await action(third,'ready','result',round);
      const next = await state(third);
      assert.equal(next.phase,'write');
      assert.equal(next.plotChapter.number,chapters[round]);
      assert.equal(next.story.split('\n\n').length,round+1);
      assert.ok(next.story.startsWith(story + '\n\n'));
      story = next.story;
    }
  }
  const final = await state(third);
  assert.equal(final.phase,'final');
  if (game==='plot') assert.equal(final.champion,initial.me.name);
  await verifyFinalTV(final);
  console.log('Verified '+game+' room through final standings, including a game-master handoff.');
}
console.log('Verified release '+version+' at '+origin);

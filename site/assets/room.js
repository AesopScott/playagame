'use strict';

(() => {
  const root = document.querySelector('#game');
  const query = new URLSearchParams(location.search);
  const definitions = {
    plot: ['Lost the Plot', 'Everyone gets a secret objective. Rewrite the story, vote for the funniest version, and carry it into the next round.'],
    admit: ['Admit It', 'A bizarre crime and a room full of suspects. Accuse a friend or confess, then vote for the funniest explanation and reveal the culprit.'],
    press: ['Not My President', 'A fictional crisis. Pick one of four presidential reactions, change one word, and vote for the funniest statement.']
  };
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const safe = value => String(value ?? '').replace(/[&<>"']/g, char => entities[char]);
  const dataGame = document.body.dataset.game;
  const roomKey = code => 'playagame-room-' + code;
  const remember = (code, token) => localStorage.setItem(roomKey(code), token);
  let code = query.get('room')?.toUpperCase() || '';
  let token = code ? localStorage.getItem(roomKey(code)) : '';
  let state;
  let displayed;
  let displayedManagement;
  let pending = false;
  let polling = false;
  let version = 0;
  let draft;

  const actionButton = (label, action, extra = '') => `<button class="button" type="button" data-control="${action}" ${extra}>${label}</button>`;
  const heading = (eyebrow, title, extra = '') =>
    `<header class="round-top"><div><p class="eyebrow">${eyebrow}</p><h1>${safe(title)}</h1></div>${extra}</header>`;
  const box = (title, body) => `<section class="panel stack"><h2>${title}</h2>${body}</section>`;

  function startPage() {
    const [title, description] = definitions[dataGame];
    return `<div class="setup-grid">
      <section class="setup-hero">
        <div class="setup-art art-${dataGame}"></div>
        <div class="setup-copy"><p class="eyebrow">3–12 players · Play on your phone</p>
          <h1>${title}</h1><p class="hero-description">${description}</p>
        </div>
      </section>
      <section class="panel">
        <h2>Start a room</h2>
        <p class="helper">You’ll join as the first player and become the game master. Share the room link to invite friends.</p>
        <form class="setup-form" data-room-form="create">
          <label class="field">Your name<input name="name" maxlength="24" required autocomplete="nickname" placeholder="Nickname"></label>
          <label class="field">Rounds<select name="rounds"><option>1</option><option>3</option><option selected>6</option></select></label>
          <button class="button" type="submit">Create room →</button>
        </form>
        <p class="helper"><a href="../../room/index.html">Joining a room?</a></p>
      </section>
    </div>`;
  }

  function joinPage() {
    return `${heading('PlayAGame.ai','Join a room')}
      <section class="panel join-panel">
        <form class="stack" data-room-form="join">
          <label class="field">Room code<input name="room" maxlength="5" required value="${safe(code)}"
            placeholder="Five characters" autocapitalize="characters" autocomplete="off"></label>
          <label class="field">Your name<input name="name" maxlength="24" required autocomplete="nickname" placeholder="Nickname"></label>
          <button class="button" type="submit">Join game →</button>
        </form>
      </section>`;
  }

  function scenePanel(s) {
    if (s.game === 'plot') {
      const title = s.phase === 'final' ? s.storyTitle : 'The story so far';
      const label = s.phase === 'final' ? 'Final story' : 'Lost the Plot';
      return `<aside class="brief"><p class="eyebrow">${label}</p><h2>${safe(title)}</h2><p class="story-line">${safe(s.story)}</p></aside>`;
    }
    const scene = s.scene;
    let extras;
    if (s.game === 'press') {
      extras = `<p class="president"><strong>${safe(scene.president)}</strong><span>${safe(scene.country)}</span></p>`;
    } else {
      extras = `<section class="evidence"><details>
        <summary>Read the clues</summary>
        ${scene.clues.map(([label, clue]) => `<p><strong>${safe(label)}.</strong> ${safe(clue)}</p>`).join('')}
        <table><caption>Suspect records</caption><thead><tr><th scope="col">Player</th>${scene.fields.map(field => `<th scope="col">${safe(field)}</th>`).join('')}</tr></thead>
          <tbody>${scene.dossiers.map(({name, values}) => `<tr><th scope="row">${safe(name)}</th>${values.map(value => `<td>${safe(value)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      </details></section>`;
    }
    return `<aside class="brief"><p class="eyebrow">${safe(scene.place)}</p><h2>${safe(scene.title)}</h2>
      <p class="report">${safe(scene.report)}</p>${extras}</aside>`;
  }

  function roster(s) {
    return `<ul class="room-roster">${s.players.map(player => `<li>${safe(player.name)}</li>`).join('')}</ul>`;
  }

  function lobby(s) {
    const invite = `<div class="room-code">${safe(s.code)}</div>
      <label class="field">Phone join link<input id="invite" readonly value="${safe(s.joinUrl)}"></label>
      <div class="row">${actionButton('Share invite', 'share')} <span id="copy-status" role="status"></span></div>`;
    return `${heading(safe(s.me.name) + ' · Lobby', s.title)}
      <div class="round-grid">
        ${box('Invite players', invite)}
        ${box('Players', roster(s) + `<p class="helper">${s.players.length} joined · 3 to start</p>`)}
      </div>`;
  }

  function management(s) {
    if (s.phase === 'final') return '';
    if (!s.canManage) {
      const master = s.players.find(player => player.id === s.masterId);
      return `<p class="helper">Game master · <strong>${safe(master.name)}</strong></p>`;
    }
    const controls = {
      lobby: actionButton('Start game →','advance',s.players.length < 3 ? 'disabled' : ''),
      write: actionButton('Open voting early','advance','data-min-ready'),
      vote: actionButton('Reveal votes early','advance'),
      result: actionButton(s.round === s.rounds ? 'Show final standings →' : 'Start next round →','advance')
    };
    const targets = s.players.filter(player => player.id !== s.me.id);
    const transfer = targets.length ? `<details class="master-transfer">
      <summary>Transfer game master</summary>
      <form class="stack" data-room-form="transfer">
        <label class="field">New game master<select name="player" required>
          <option value="">Choose a player</option>
          ${targets.map(player => `<option value="${safe(player.id)}">${safe(player.name)}</option>`).join('')}
        </select></label>
        <button class="button secondary" type="submit">Hand over controls</button>
      </form></details>` : '';
    const progress = ['write','vote'].includes(s.phase) ? '<p class="helper" data-progress></p>' : '';
    return `<details class="panel master-tools" ${['lobby','result'].includes(s.phase) ? 'open' : ''}>
      <summary>Game-master controls</summary>
      <div class="stack">${progress}<div>${controls[s.phase]}</div>${transfer}</div>
    </details>`;
  }

  function writing(s) {
    if (s.me.submitted) return box('Entry locked', '<p class="helper">Voting opens here when everyone has submitted or time runs out.</p><p class="room-count" data-progress></p>');
    const task = s.me.task ? `<p class="role-note"><strong>Private instruction.</strong> ${safe(s.me.task)}</p>` : '';
    if (s.game === 'plot') return `<section class="panel"><form class="stack" data-room-form="submit">
      <h2>Rewrite the story</h2>${task}
      <label class="field">Your version<textarea name="text" maxlength="1500" required>${safe(s.story)}</textarea></label>
      <button class="button" type="submit">Submit rewrite →</button></form></section>`;
    if (s.game === 'admit') return `<section class="panel"><form class="stack" data-room-form="submit">
      <h2>Who did it?</h2>${task}
      <fieldset><legend>Choose a suspect or confess</legend><div class="choice-list">
        ${s.players.map(player => `<label class="choice"><input type="radio" name="suspect" required value="${safe(player.id)}">
          <span>${player.id === s.me.id ? '<strong>Admit it. I did it.</strong>' : 'Accuse <strong>' + safe(player.name) + '</strong>'}</span>
        </label>`).join('')}
      </div></fieldset>
      <label class="field">Your funny explanation<textarea name="text" required maxlength="220" placeholder="${safe(s.scene.prompt)}"></textarea></label>
      <button class="button" type="submit">Lock in my story →</button></form></section>`;
    return `<section class="panel"><form class="stack" data-room-form="submit"><h2>You have the floor</h2>
      <fieldset><legend>Pick one of four reactions</legend><div class="choice-list">
        ${s.scene.reactions.map((line,index) => `<button type="button" class="reaction" data-control="pick-reaction"
          data-index="${index}" aria-pressed="false"><span class="letter">${String.fromCharCode(65+index)}</span><span>${safe(line)}</span></button>`).join('')}
      </div></fieldset>
      <div id="word-editor" class="stack"><p class="helper">Choose a reaction to edit one word.</p></div>
      <button class="button" type="submit" disabled>Submit statement →</button>
    </form></section>`;
  }

  const words = text => [...text.matchAll(/\p{L}+(?:[’'-]\p{L}+)*/gu)];
  const mark = (text,start,length) => safe(text.slice(0,start)) + '<mark>' + safe(text.slice(start,start+length)) + '</mark>' + safe(text.slice(start+length));

  function pressEditor() {
    const editor = root.querySelector('#word-editor');
    const line = state.scene.reactions[draft.reaction];
    const matches = words(line);
    const picked = matches[draft.word];
    editor.innerHTML = `<fieldset><legend>Tap the word to replace</legend><div class="room-words">
      ${matches.map((match,index) => `<button type="button" class="word" data-control="pick-word"
          data-index="${index}" aria-pressed="${draft.word === index}">${safe(match[0])}</button>`).join('')}
      </div></fieldset>${picked ? `<label class="field">Replace “${safe(picked[0])}” with
        <input name="replacement" type="text" placeholder="One word" maxlength="35" required autocomplete="off">
      </label><p class="preview" data-word-preview>${mark(line,picked.index,picked[0].length)}</p>` : ''}`;
    editor.closest('form').querySelector('[type="submit"]').disabled = !picked;
    if (picked) editor.querySelector('[name="replacement"]').focus();
  }

  function entryText(entry) {
    const line = entry.change ? mark(entry.text, entry.change[0], entry.change[1]) : safe(entry.text);
    return `${entry.label ? `<strong>${safe(entry.label)}</strong>` : ''}<span>${line}</span>`;
  }

  function voting(s) {
    if (s.me.voted) return box('Vote locked', '<p class="helper">The results will appear here when voting ends.</p><p class="room-count" data-progress></p>');
    const list = s.entries.map(entry => {
      if (entry.own) return '';
      const text = `<span class="letter">${entry.letter}</span><span class="ballot-line">${entryText(entry)}</span>`;
      return `<label class="choice">
        <input name="choice" type="radio" required value="${safe(entry.id)}">${text}</label>`;
    }).join('');
    return `<section class="panel"><form class="stack" data-room-form="vote">
      <h2>Which entry is funniest?</h2><p class="helper">Your entry is hidden on this ballot.</p>
      <div class="choice-list">${list}</div><button class="button" type="submit">Cast my vote →</button>
    </form></section>`;
  }

  function results(s) {
    const winner = s.entries.find(entry => entry.id === s.result.winner);
    const title = s.phase === 'final' ? 'Final standings' : winner ? safe(winner.author) + ' wins the round' : 'No winner this round';
    const clue = s.result.culprit ? `<div class="role-note"><strong>Who actually did it?</strong> ${safe(s.result.culprit)}.<br>${safe(s.scene.reveal)}</div>` : '';
    const score = `<table class="scores"><caption>Scoreboard</caption><thead><tr><th scope="col">Player</th><th scope="col">Comedy points</th>
      ${s.game === 'admit' ? '<th scope="col">Culprits found</th>' : ''}</tr></thead><tbody>
      ${[...s.players].sort((a,b) => b.points-a.points || b.deductions-a.deductions).map(player => `<tr><th scope="row">${safe(player.name)}</th>
        <td>${player.points}</td>${s.game === 'admit' ? `<td>${player.deductions}</td>` : ''}</tr>`).join('')}
    </tbody></table>`;
    const entries = s.phase === 'result' ? `<ol class="room-entries">${s.entries.map(entry => `<li class="room-result">
      <div class="entry-meta"><strong>${entry.letter} · ${safe(entry.author)}</strong><span>${entry.votes} ${entry.votes === 1 ? 'vote' : 'votes'}</span></div>
      <div class="ballot-line">${entryText(entry)}</div></li>`).join('')}</ol>` : '';
    const save = s.game === 'plot' && s.phase === 'final' ? actionButton('Save story','save') : '';
    return box(title, clue + entries + score + save);
  }

  function updateProgress(s) {
    const clock = root.querySelector('[data-clock]');
    if (clock && s.timeLeft !== null) clock.textContent = Math.floor(s.timeLeft/60) + ':' + String(s.timeLeft%60).padStart(2,'0');
    for (const progress of root.querySelectorAll('[data-progress]')) {
      progress.textContent = s.phase === 'write'
        ? s.ready + ' of ' + s.players.length + ' submitted'
        : s.voted + ' of ' + s.players.length + ' voted';
    }
    const advance = root.querySelector('[data-min-ready]');
    if (advance) advance.disabled = s.ready < 2 || pending;
  }

  function render(next) {
    state = next;
    document.body.dataset.game = next.game;
    const key = JSON.stringify([next.code,next.phase,next.round,next.me?.submitted,next.me?.voted,next.phase === 'lobby' && next.players]);
    if (displayed !== key) {
      displayed = key;
      draft = {reaction: null, word: null};
      if (next.phase === 'lobby') root.innerHTML = lobby(next);
      else {
        const status = {write: 'Writing', vote: 'Voting', result: 'Round reveal', final: 'Game over'}[next.phase];
        const countdown = next.timeLeft !== null ? '<strong class="room-clock" data-clock></strong>' : '';
        const label = safe(next.me.name) + ' · ' + status;
        const left = scenePanel(next);
        const right = next.phase === 'write' ? writing(next) : next.phase === 'vote' ? voting(next) : results(next);
        root.innerHTML = `${heading(label,next.title,`<p>Round ${next.round} of ${next.rounds} ${countdown}</p>`)}
          <div class="round-grid">${left}${right}</div>`;
      }
      root.querySelector('.round-top').insertAdjacentHTML('afterend','<div class="room-management" id="room-management"></div>');
      root.insertAdjacentHTML('beforeend','<p class="error room-error" id="room-error" role="alert" hidden></p>');
      displayedManagement = null;
      window.scrollTo(0,0);
    }
    const managementKey = JSON.stringify([next.masterId,next.phase,next.players.length]);
    if (managementKey !== displayedManagement) {
      displayedManagement = managementKey;
      const controls = root.querySelector('#room-management');
      controls.innerHTML = management(next);
      controls.hidden = !controls.hasChildNodes();
    }
    updateProgress(next);
  }

  function fresh() {
    root.innerHTML = (dataGame in definitions ? startPage() : joinPage()) +
      '<p class="error room-error" id="room-error" role="alert" hidden></p>';
  }

  function error(message) {
    const field = root.querySelector('#room-error');
    if (field) {
      field.textContent = message;
      field.hidden = !message;
    }
  }

  async function api(endpoint, data) {
    if (location.protocol === 'file:') throw new Error('Start the room server with python game.py, then open its game URL.');
    const headers = {Accept:'application/json'};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (data) headers['Content-Type'] = 'application/json';
    const response = await fetch(endpoint, {headers, cache:'no-store', ...(data ? {method:'POST',body:JSON.stringify(data)} : {})});
    const payload = await response.json().catch(() => null);
    if (!payload) throw new Error('The room server is unavailable. Open the game URL printed by game.py.');
    if (!response.ok) throw Object.assign(new Error(payload.error || 'The game could not complete this action.'), {status:response.status});
    return payload;
  }

  async function poll() {
    if (!token || polling || pending) return;
    polling = true;
    const currentVersion = version;
    try {
      const snapshot = await api('/api/state?room=' + encodeURIComponent(code));
      if (currentVersion === version) render(snapshot);
    } catch (problem) {
      if (currentVersion !== version) return;
      if ([401,404].includes(problem.status)) {
        localStorage.removeItem(roomKey(code));
        token = '';
        state = null;
        displayed = null;
        fresh();
        error(problem.message);
      } else {
        error('Reconnecting to the room server…');
      }
    } finally { polling = false; }
  }

  async function act(endpoint,data,control) {
    if (pending) return;
    pending = true;
    version += 1;
    control.disabled = true;
    error('');
    try {
      const result = await api('/api/' + endpoint,data);
      if (result.token) {
        code = result.state.code;
        token = result.token;
        remember(code,token);
        query.set('room',code);
        history.replaceState(null,'',location.pathname + '?' + query);
      }
      render(result.state);
    } catch(problem) {
      error(problem.message);
    } finally {
      control.disabled = false;
      pending = false;
      if (state) updateProgress(state);
    }
  }

  const actionData = (action, data = {}) => ({room:code, round:state.round, phase:state.phase, action, ...data});

  root.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target;
    const values = Object.fromEntries(new FormData(form));
    const button = form.querySelector('[type="submit"]');
    switch (form.dataset.roomForm) {
      case 'create': act('create',{game:dataGame,name:values.name,rounds:Number(values.rounds)},button); break;
      case 'join': act('join',values,button); break;
      case 'transfer': act('action', actionData('transfer', values), button); break;
      case 'vote': act('action', actionData('vote', values), button); break;
      case 'submit': act('action', actionData('submit', state.game === 'press' ? {...values,...draft} : values), button); break;
    }
  });

  root.addEventListener('click', async event => {
    const button = event.target.closest('[data-control]');
    if (!button) return;
    const index = Number(button.dataset.index);
    switch (button.dataset.control) {
      case 'advance':
        act('action', actionData('advance'), button);
        break;
      case 'pick-reaction':
        if (draft.reaction === index) break;
        draft = {reaction:index,word:null};
        root.querySelectorAll('[data-control="pick-reaction"]').forEach(option => option.setAttribute('aria-pressed',String(option === button)));
        pressEditor();
        break;
      case 'pick-word':
        if (draft.word !== index) {
          draft.word = index;
          pressEditor();
        } else root.querySelector('[name="replacement"]').focus();
        break;
      case 'share': {
        const input = root.querySelector('#invite');
        const status = root.querySelector('#copy-status');
        try {
          if (navigator.share) {
            await navigator.share({title: state.title + ' room',url:input.value});
          } else {
            await navigator.clipboard.writeText(input.value);
            status.textContent = 'Invite copied.';
          }
        } catch (problem) {
          if (problem.name === 'AbortError') break;
          input.focus();
          input.select();
          status.textContent = 'Copy the selected link to share it.';
        }
        break;
      }
      case 'save': {
        const text = state.storyTitle + '\n\nOriginal story\n' + state.originalStory + '\n\n' +
          state.history.map(item => 'Round ' + item.round + ' · ' + item.winner + '\n' + item.story).join('\n\n');
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([text],{type:'text/plain'}));
        link.download = 'lost-the-plot.txt';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href),1000);
        break;
      }
    }
  });

  root.addEventListener('input', event => {
    if (event.target.name !== 'replacement') return;
    const line = state.scene.reactions[draft.reaction];
    const word = words(line)[draft.word];
    const replacement = event.target.value.trim() || '…';
    root.querySelector('[data-word-preview]').innerHTML = mark(
      line.slice(0,word.index) + replacement + line.slice(word.index+word[0].length),
      word.index, replacement.length
    );
  });

  fresh();
  if (token) poll();
  setInterval(poll,900);
})();

'use strict';

import { reserveInvite, rotateInvite, showInvite } from './browser-session.mjs';

(() => {
  const root = document.querySelector('#game');
  const query = new URLSearchParams(location.search);
  const definitions = {
    plot: ['Lost the Plot', 'Change three words, read the responses aloud, then vote for the funniest and guess who wrote it.'],
    admit: ['Admit It', 'A bizarre crime and a room full of suspects. Accuse a friend or confess, then vote for the funniest explanation and reveal the culprit.'],
    press: ['Not My President', 'A fictional crisis. Pick one of four presidential reactions, change one word, and vote for the funniest statement.']
  };
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const safe = value => String(value ?? '').replace(/[&<>"']/g, char => entities[char]);
  const dataGame = document.body.dataset.game;
  const roomKey = code => 'playagame-room-' + code;
  const shortKey = code => 'playagame-invite-room-' + code;
  const short = query.get('invite') || '';
  const remember = (code, token) => localStorage.setItem(roomKey(code), token);
  let code = query.get('room')?.toUpperCase() || (short && localStorage.getItem(shortKey(short))) || '';
  let token = code ? localStorage.getItem(roomKey(code)) : '';
  let setupInvite;
  let setupTimer;
  let state;
  let displayed;
  let displayedManagement;
  let pending = false;
  let polling = false;
  let version = 0;
  let draft;
  let plotProgress;

  const actionButton = (label, action, extra = '') => `<button class="button" type="button" data-control="${action}" ${extra}>${label}</button>`;
  const heading = (eyebrow, title, extra = '') =>
    `<header class="round-top"><div><p class="eyebrow">${eyebrow}</p><h1>${safe(title)}</h1></div>${extra}</header>`;
  const box = (title, body) => `<section class="panel stack"><h2>${title}</h2>${body}</section>`;

  function startPage() {
    const [title, description] = definitions[dataGame];
    const rounds = dataGame === 'plot'
      ? '<p class="helper">5 rounds per plot</p><input type="hidden" name="rounds" value="5">'
      : '<label class="field">Rounds<select name="rounds"><option>1</option><option>3</option><option selected>6</option></select></label>';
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
          ${rounds}
          <button class="button" type="submit" disabled>Create room →</button>
        </form>
        <div class="setup-invite" data-setup-invite aria-live="polite"><p class="helper">Preparing your invite…</p></div>
        <p class="helper"><a href="../../room/index.html">Joining a room?</a></p>
      </section>
    </div>`;
  }

  function joinPage() {
    return `${heading('PlayAGame.ai','Join a room')}
      <section class="panel join-panel">
        <form class="stack" data-room-form="join">
          <label class="field">Room code<input name="room" maxlength="16" required value="${safe(short || code)}"
            placeholder="Three-digit code" autocapitalize="characters" autocomplete="off"></label>
          <label class="field">Your name<input name="name" maxlength="24" required autocomplete="nickname" placeholder="Nickname"></label>
          <button class="button" type="submit">Join game →</button>
        </form>
      </section>`;
  }

  function scenePanel(s) {
    if (s.game === 'plot') {
      const title = s.phase === 'final' ? s.storyTitle : 'Story';
      const parts = s.story.split('\n\n');
      const earlier = s.phase !== 'final' && parts.length > 1
        ? `<details class="plot-history"><summary>Earlier in the story</summary><p class="story-line">${safe(parts.slice(0,-1).join('\n\n'))}</p></details>` : '';
      const visible = earlier ? parts.at(-1) : s.story;
      return `<aside class="brief"><h2>${safe(title)}</h2><p class="story-line">${safe(visible)}</p>${earlier}</aside>`;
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
    const invite = '<div data-live-invite></div>';
    return `${heading(safe(s.me.name) + ' · Lobby', s.title)}
      <div class="round-grid">
        ${box('Invite players', invite)}
        ${box('Players', roster(s) + `<p class="helper">${s.players.length} joined · 3 to start</p>`)}
      </div>`;
  }

  function management(s) {
    if (s.phase === 'final' || (s.phase === 'read' && !s.reading.active)) return '';
    if (!s.canManage) {
      const master = s.players.find(player => player.id === s.masterId);
      return `<p class="helper">Game master · <strong>${safe(master.name)}</strong></p>`;
    }
    const next = s.next ?? (s.round === s.rounds ? 'final' : 'round');
    const nextLabel = {
      final: 'Show final standings →',
      round: 'Start next round →',
      'sudden-death': s.suddenDeath ? 'Play another tiebreaker →' : 'Start sudden death →'
    }[next];
    const controls = {
      lobby: actionButton('Start game →','advance',s.players.length < 3 ? 'disabled' : ''),
      write: s.plotReadAloud ? '' : actionButton('Open voting early','advance','data-min-ready'),
      vote: s.game === 'plot' ? '' : actionButton('Reveal votes early','advance'),
      result: s.plotReadAloud ? '' : actionButton(nextLabel,'advance')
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
      <div class="stack">${progress}${controls[s.phase] ?? ''}${transfer}</div>
    </details>`;
  }

  function writing(s) {
    if (s.me.submitted && s.plotReadAloud) return box('Response submitted',
      '<p class="helper">The reader starts when everyone has submitted.</p><p class="room-count" data-progress></p>');
    if (s.me.submitted) return box('Entry locked', '<p class="helper">Voting opens here when everyone has submitted or time runs out.</p><p class="room-count" data-progress></p>');
    const task = s.me.task ? `<p class="role-note"><strong>Private instruction.</strong> ${safe(s.me.task)}</p>` : '';
    if (s.game === 'plot' && s.me.plotDraft) return plotChoices(s.me);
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

  function plotSentence(draft) {
    return safe(draft.lead) + draft.edits.map((edit,index) => {
      const answer = plotProgress.answers[index];
      const word = answer?.choice === 'custom' ? answer.customWord : edit.options[answer?.choice];
      const text = safe(word || edit.target);
      return (index === plotProgress.step ? '<mark>' + text + '</mark>' : text) + safe(edit.after);
    }).join('');
  }

  function plotChoices(me) {
    const draft = me.plotDraft;
    const {step,answers} = plotProgress;
    if (step < 0) {
      return `<section class="panel stack" data-plot-panel>
        <h2 tabindex="-1">Mission <small>(Secret Objective)</small></h2>
        <p class="role-note">${safe(me.task)}</p>
        <h2>Response</h2><p class="preview plot-draft">${plotSentence(draft)}</p>
        ${state.plotReadAloud ? '<p class="helper">If your response is voted funniest, you get 1 bonus point for each word you enter yourself.</p>' : ''}
        ${actionButton('REWRITE','plot-rewrite')}
      </section>`;
    }
    const edit = draft.edits[step];
    const answer = answers[step];
    const ownWord = answer?.choice === 'custom';
    const lastWord = step === draft.edits.length - 1;
    return `<section class="panel" data-plot-panel><form class="stack" data-room-form="plot-step" data-plot-choices>
      <h2 tabindex="-1">Word ${step + 1} of ${draft.edits.length}</h2>
      <p class="role-note"><strong>Secret objective</strong><br>${safe(me.task)}</p>
      <p class="preview plot-draft" data-plot-preview>${plotSentence(draft)}</p>
      <fieldset><legend>Replace “${safe(edit.target)}”</legend><div class="choice-list">
        ${edit.options.map((word,index) => `<label class="choice plot-choice">
          <input type="radio" name="choice" value="${index}" required ${answer?.choice === String(index) ? 'checked' : ''}><span>${safe(word)}</span></label>`).join('')}
        <label class="choice plot-choice"><input type="radio" name="choice" value="custom" required ${ownWord ? 'checked' : ''}>
          <span>Use my own word</span></label>
      </div></fieldset>
      <label class="field" data-plot-custom ${ownWord ? '' : 'hidden'}>Your word<input name="customWord" type="text" maxlength="35"
        autocomplete="off" autocapitalize="off" placeholder="One word" value="${safe(answer?.customWord)}" ${ownWord ? 'required' : 'disabled'}></label>
      <div class="row">
        <button class="button secondary" type="button" data-control="plot-back">BACK</button>
        <button class="button" type="submit">${lastWord ? 'Submit twist' : 'Next word'} →</button>
      </div>
    </form></section>`;
  }

  function changePlotStep(step) {
    plotProgress.step = step;
    root.querySelector('[data-plot-panel]').outerHTML = plotChoices(state.me);
    root.querySelector('[data-plot-panel] h2').focus();
  }

  function choosePlotWord(values, button) {
    const {step,answers} = plotProgress;
    const {edits} = state.me.plotDraft;
    const customWord = (values.customWord || '').trim();
    const normalized = word => word.normalize('NFC').toLowerCase().replaceAll('’', "'");
    error('');
    if (values.choice === 'custom' && (!/^\p{L}[\p{L}\p{M}]*(?:[’'-]\p{L}[\p{L}\p{M}]*)*$/u.test(customWord) ||
        normalized(customWord) === normalized(edits[step].target))) {
      error('Enter one different word.');
      root.querySelector('[name="customWord"]').focus();
      return;
    }
    answers[step] = {choice:values.choice,customWord};
    if (step < edits.length - 1) changePlotStep(step + 1);
    else act('action',actionData('submit',{replacements:answers}),button);
  }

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
    let line;
    if (entry.changes) {
      let cursor = 0;
      line = entry.changes.map(([start,length]) => {
        const part = safe(entry.text.slice(cursor,start)) + '<mark>' + safe(entry.text.slice(start,start+length)) + '</mark>';
        cursor = start + length;
        return part;
      }).join('') + safe(entry.text.slice(cursor));
    } else {
      line = entry.change ? mark(entry.text,entry.change[0],entry.change[1]) : safe(entry.text);
    }
    return `${entry.label ? `<strong>${safe(entry.label)}</strong>` : ''}<span>${line}</span>`;
  }

  function voting(s) {
    if (s.me.voted) return box('Vote locked', '<p class="helper">The results will appear here when voting ends.</p><p class="room-count" data-progress></p>');
    if (s.plotReadAloud) return plotBallot(s);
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

  function reading(s) {
    const {index,count,text} = s.reading;
    return `<section class="panel stack" data-reader>
      <h2 tabindex="-1">Response ${index + 1} of ${count}</h2>
      <p class="helper">Read this response out loud.</p>
      <p class="story-line plot-draft">${safe(text)}</p>
      <div class="row">
        ${index ? '<button class="button secondary" type="button" data-control="read-back">BACK</button>' : ''}
        ${index + 1 < count ? actionButton('NEXT','read-next') : actionButton('VOTE','open-ballot')}
      </div>
    </section>`;
  }

  function plotBallot(s, picked) {
    if (picked) {
      const players = s.players.filter(player => player.id !== s.me.id);
      return `<section class="panel stack" data-plot-ballot>
        <h2 tabindex="-1">Who wrote it?</h2>
        <p class="story-line"><strong>Response ${picked.letter}</strong><br>${safe(picked.text)}</p>
        <div class="choice-list">${players.map(player => `<button class="button" type="button"
          data-control="plot-guess" data-choice="${safe(picked.id)}" data-player="${safe(player.id)}">${safe(player.name)}</button>`).join('')}</div>
        <div><button class="button secondary" type="button" data-control="plot-ballot-back">BACK</button></div>
      </section>`;
    }
    return `<section class="panel stack" data-plot-ballot>
      <h2 tabindex="-1">Which response is funniest?</h2>
      <ol class="room-entries">${s.entries.map(entry => `<li class="room-result">
        <strong>Response ${entry.letter}${entry.own ? ' · Your response' : ''}</strong>
        <p class="story-line">${safe(entry.text)}</p>
        <div>${actionButton('FUNNIEST','plot-funniest',`data-choice="${safe(entry.id)}" aria-label="FUNNIEST, response ${entry.letter}" ${entry.own ? 'disabled' : ''}`)}</div>
      </li>`).join('')}</ol>
    </section>`;
  }

  function showPlotBallot(choice) {
    const picked = state.entries.find(entry => entry.id === choice && !entry.own);
    root.querySelector('[data-plot-ballot]').outerHTML = plotBallot(state,picked);
    root.querySelector('[data-plot-ballot] h2').focus();
  }

  function results(s) {
    const winner = s.entries.find(entry => entry.id === s.result.winner);
    const title = s.phase === 'final' ? 'Final standings' : winner
      ? safe(winner.author) + (s.plotReadAloud ? ' wrote the funniest response' : ' wins the round') : 'No winner this round';
    const clue = s.result.culprit ? `<div class="role-note"><strong>Who actually did it?</strong> ${safe(s.result.culprit)}.<br>${safe(s.scene.reveal)}</div>` : '';
    const score = `<table class="scores"><caption>Scoreboard</caption><thead><tr><th scope="col">Player</th><th scope="col">${s.plotReadAloud ? 'Total points' : 'Comedy points'}</th>
      ${s.game === 'admit' ? '<th scope="col">Culprits found</th>' : ''}</tr></thead><tbody>
      ${[...s.players].sort((a,b) => b.points-a.points || b.deductions-a.deductions).map(player => `<tr><th scope="row">${safe(player.name)}</th>
        <td>${player.points}</td>${s.game === 'admit' ? `<td>${player.deductions}</td>` : ''}</tr>`).join('')}
    </tbody></table>`;
    const entries = s.phase === 'result' && !s.plotReadAloud ? `<ol class="room-entries">${s.entries.map(entry => `<li class="room-result">
      <div class="entry-meta"><strong>${entry.letter} · ${safe(entry.author)}</strong><span>${entry.votes} ${entry.votes === 1 ? 'vote' : 'votes'}</span></div>
      <div class="ballot-line">${entryText(entry)}</div></li>`).join('')}</ol>` : '';
    const save = s.game === 'plot' && s.phase === 'final' ? actionButton('Save story','save') : '';
    const again = s.phase === 'final' && dataGame in definitions ? actionButton('Create a new room','new-room') : '';
    const standings = s.champion
      ? `<p class="role-note"><strong>${safe(s.champion)} wins Lost the Plot!</strong></p>`
      : s.next === 'sudden-death' ? '<p class="role-note">First place is tied. Keep playing until someone takes the lead.</p>' : '';
    const roundPoints = s.result.points?.[s.me.id];
    const authorGuess = s.me.authorGuess;
    const myScore = s.players.find(player => player.id === s.me.id).points;
    const earned = roundPoints ? `<div class="role-note">
      ${s.phase === 'final' && winner ? `<p><strong>${safe(winner.author)}</strong> wrote the funniest response this round.</p>` : ''}
      <p><strong>Your score · ${myScore} ${myScore === 1 ? 'point' : 'points'}</strong><br>
        This round · ${roundPoints.funniest} from funniest votes · ${roundPoints.guess} from your guess
        ${roundPoints.writeInBonus ? ' · ' + roundPoints.writeInBonus + ' write-in bonus' : ''}</p>
      ${authorGuess ? `<p>${authorGuess.correct ? 'You got it! ' : ''}<strong>${safe(authorGuess.author)}</strong> wrote the response you picked.</p>` : ''}
    </div>` : '';
    const readyLabel = s.next === 'sudden-death' ? 'READY for SUDDEN DEATH' : 'READY for ROUND ' + (s.round + 1);
    const ready = s.plotReadAloud && s.phase === 'result' ? `<div class="stack">
      ${s.me.roundReady ? '<p>Waiting for the other players…</p>' : actionButton(readyLabel,'ready')}
      <p class="helper" data-round-ready></p>
    </div>` : '';
    return box(title, standings + earned + ready + clue + entries + score + save + again);
  }

  function updateProgress(s) {
    const clock = root.querySelector('[data-clock]');
    if (clock && s.timeLeft !== null) clock.textContent = Math.floor(s.timeLeft/60) + ':' + String(s.timeLeft%60).padStart(2,'0');
    for (const progress of root.querySelectorAll('[data-progress]')) {
      progress.textContent = s.phase === 'write'
        ? s.ready + ' of ' + s.players.length + ' submitted'
        : s.voted + ' of ' + s.players.length + ' voted';
    }
    const ready = root.querySelector('[data-round-ready]');
    if (ready) ready.textContent = s.readyForRound + ' of ' + s.players.length + ' ready';
    const advance = root.querySelector('[data-min-ready]');
    if (advance) advance.disabled = s.ready < 2 || pending;
  }

  function render(next) {
    clearTimeout(setupTimer);
    state = next;
    document.body.dataset.game = next.game;
    const key = JSON.stringify([next.code,next.phase,next.round,next.me?.submitted,next.me?.voted,next.me?.roundReady,next.reading?.index,next.phase === 'lobby' && next.players]);
    if (displayed !== key) {
      displayed = key;
      draft = {reaction: null, word: null};
      plotProgress = {step:-1,answers:[]};
      if (next.phase === 'lobby') {
        root.innerHTML = lobby(next);
        showInvite(root.querySelector('[data-live-invite]'),next.joinUrl,next.title + ' room');
      }
      else if (next.phase === 'read' && !next.reading.active) {
        root.innerHTML = '<header class="round-top plot-wait"><h1>LOST THE PLOT</h1></header>';
      }
      else {
        const status = {write: 'Writing', read: 'Read aloud', vote: 'Voting', result: 'Round reveal', final: 'Game over'}[next.phase];
        const countdown = next.timeLeft !== null ? '<strong class="room-clock" data-clock></strong>' : '';
        const label = safe(next.me.name) + ' · ' + status;
        const plotBallotPhase = next.plotReadAloud && (next.phase === 'read' || next.phase === 'vote');
        const left = plotBallotPhase ? '' : scenePanel(next);
        const right = next.phase === 'write' ? writing(next) : next.phase === 'read' ? reading(next) : next.phase === 'vote' ? voting(next) : results(next);
        const roundLabel = next.suddenDeath ? 'Sudden death' : 'Round ' + next.round + ' of ' + next.rounds;
        const plotTitle = next.plotReadAloud && next.phase !== 'final' ? (next.suddenDeath ? 'Sudden death' : 'Plot #' + next.round) : null;
        root.innerHTML = `${heading(label,plotTitle ?? next.title,plotTitle ? '' : `<p>${roundLabel} ${countdown}</p>`)}
          <div class="${plotBallotPhase ? 'plot-stage' : 'round-grid'}">${left}${right}</div>`;
      }
      const controls = '<div class="room-management" id="room-management"></div>';
      if (next.plotReadAloud) root.insertAdjacentHTML('beforeend',controls);
      else root.querySelector('.round-top').insertAdjacentHTML('afterend',controls);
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
    clearTimeout(setupTimer);
    root.innerHTML = (dataGame in definitions ? startPage() : joinPage()) +
      '<p class="error room-error" id="room-error" role="alert" hidden></p>';
    if (!token && dataGame in definitions) loadSetupInvite();
  }

  async function loadSetupInvite() {
    const panel = root.querySelector('[data-setup-invite]');
    if (!panel) return;
    const create = root.querySelector('[data-room-form="create"] button[type="submit"]');
    clearTimeout(setupTimer);
    setupInvite = null;
    create.disabled = true;
    panel.textContent = 'Preparing your invite…';
    try {
      const invite = await reserveInvite(dataGame);
      if (!panel.isConnected) return;
      setupInvite = invite;
      const saved = invite.started && localStorage.getItem(roomKey(invite.room));
      if (saved) {
        code = invite.room;
        token = saved;
        await poll();
        return;
      }
      showInvite(panel,invite.joinUrl,definitions[dataGame][0] + ' room');
      create.disabled = false;
      setupTimer = setTimeout(loadSetupInvite,Math.max(1000,invite.expiresAt-Date.now()-30000));
    } catch (problem) {
      if (!panel.isConnected) return;
      panel.textContent = problem.message + ' ';
      panel.insertAdjacentHTML('beforeend',actionButton('Retry invite','retry-invite'));
    }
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
    const response = await fetch(endpoint, {headers, cache:'no-store',signal:AbortSignal.timeout(10000), ...(data ? {method:'POST',body:JSON.stringify(data)} : {})});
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
        const publicCode = new URL(result.state.joinUrl).pathname.match(/^\/([1-9]\d{2})$/)?.[1];
        if (publicCode) localStorage.setItem(shortKey(publicCode),code);
        if (!short) query.set('room',code);
        history.replaceState(null,'',location.pathname + '?' + query);
      }
      render(result.state);
    } catch(problem) {
      error(problem.message);
      if (endpoint === 'create' && problem.status === 409) loadSetupInvite();
    } finally {
      if (endpoint !== 'create' || setupInvite) control.disabled = false;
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
      case 'create':
        if (setupInvite) act('create',{game:dataGame,name:values.name,rounds:Number(values.rounds),session:setupInvite.proof,short:setupInvite.short},button);
        break;
      case 'join': act('join',values,button); break;
      case 'transfer': act('action', actionData('transfer', values), button); break;
      case 'vote': act('action', actionData('vote', values), button); break;
      case 'plot-step': choosePlotWord(values,button); break;
      case 'submit': act('action', actionData('submit', state.game === 'press' ? {...values,...draft} : values), button); break;
    }
  });

  root.addEventListener('click', async event => {
    const button = event.target.closest('[data-control]');
    if (!button) return;
    const index = Number(button.dataset.index);
    switch (button.dataset.control) {
      case 'plot-back':
        error('');
        changePlotStep(plotProgress.step - 1);
        break;
      case 'plot-rewrite':
        changePlotStep(0);
        break;
      case 'read-next':
      case 'read-back':
      case 'open-ballot':
        await act('action',actionData(button.dataset.control,{response:state.reading.index}),button);
        if (!button.isConnected) root.querySelector('[data-reader] h2, [data-plot-ballot] h2')?.focus();
        break;
      case 'plot-funniest':
        showPlotBallot(button.dataset.choice);
        break;
      case 'plot-ballot-back':
        showPlotBallot();
        break;
      case 'plot-guess':
        act('action',actionData('vote',{choice:button.dataset.choice,guess:button.dataset.player}),button);
        break;
      case 'advance':
        act('action', actionData('advance'), button);
        break;
      case 'ready':
        act('action',actionData('ready'),button);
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
      case 'retry-invite':
        loadSetupInvite();
        break;
      case 'new-room':
        rotateInvite(dataGame);
        version += 1;
        token = '';
        code = '';
        displayed = null;
        state = null;
        query.delete('room');
        history.replaceState(null,'',location.pathname);
        fresh();
        break;
      case 'save': {
        const text = state.storyTitle + '\n\nOriginal story\n' + state.originalStory + '\n\n' +
          state.history.map(item => {
            const label = item.round > state.rounds ? 'Sudden death ' + (item.round - state.rounds) : 'Round ' + item.round;
            return label + ' · ' + item.winner + '\n' + item.story;
          }).join('\n\n');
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
    const form = event.target.form;
    if (form?.hasAttribute('data-plot-choices')) {
      const draft = state.me.plotDraft;
      const choice = form.elements.choice.value;
      const custom = form.elements.customWord;
      const ownWord = choice === 'custom';
      form.querySelector('[data-plot-custom]').hidden = !ownWord;
      custom.disabled = !ownWord;
      custom.required = ownWord;
      plotProgress.answers[plotProgress.step] = {choice,customWord:custom.value.trim()};
      form.querySelector('[data-plot-preview]').innerHTML = plotSentence(draft);
      error('');
      return;
    }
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

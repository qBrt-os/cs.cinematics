{
  const status = $('matchStatus');
  const list = $('matchList');
  const board = $('matchBoard');
  for (const tab of [$('localTab'), $('valveTab')]) {
    tab.onclick = () => {
      const valve = tab === $('valveTab');
      $('localDemosPanel').hidden = valve;
      $('downloads').hidden = !valve;
      $('localTab').setAttribute('aria-pressed', !valve);
      $('valveTab').setAttribute('aria-pressed', valve);
    };
  }
  let currentMatch;
  let selectedPlayer;

  function item(tag, text) {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }

  function showRounds(player) {
    $('roundPlayer').textContent = (player.name || player.id) + ' · Round performance';
    const chart = $('roundChart');
    const half = currentMatch.players.length === 4 ? 8 : 12;
    chart.replaceChildren();
    player.performance.forEach(({ kills, deaths, mvps }, i) => {
      const column = document.createElement('div');
      if (i === half || (i >= 24 && i % 3 === 0)) column.className = 'half';
      column.setAttribute('role', 'listitem');
      column.setAttribute('aria-label', 'Round ' + (i + 1) + ' · ' + kills + (kills === 1 ? ' kill' : ' kills') +
        (deaths ? ' · Died' : ' · Survived') + (mvps ? ' · MVP' : ''));
      const stack = document.createElement('span');
      if (mvps) {
        const star = item('b', '★');
        star.className = 'mvp';
        stack.append(star);
      }
      for (let k = 0; k < Math.min(kills, 5); k++) stack.append(document.createElement('i'));
      const death = item('b', deaths ? '×' : '');
      death.className = 'death';
      column.append(stack, death, String(i + 1));
      chart.append(column);
    });
  }

  function scoreboard(match) {
    board.replaceChildren();
    selectedPlayer ||= match.players.find(p => p.self) || match.players[0];
    ['CT', 'T'].forEach((team, index) => {
      const table = document.createElement('table');
      const head = table.insertRow();
      const title = item('th', match.scores[index] + '  ·  ' + team);
      title.className = index ? 't' : 'ct';
      head.append(title);
      for (const stat of ['K', 'A', 'D', '+/−', 'MVP', 'Score']) head.append(item('th', stat));
      for (const p of match.players.filter(p => p.team === index).sort((a,b) => b.kills - a.kills)) {
        const row = table.insertRow();
        const name = row.insertCell();
        row.tabIndex = 0;
        row.setAttribute('aria-selected', p === selectedPlayer);
        row.onclick = event => {
          if (event.target.closest('a')) return;
          board.querySelector('[aria-selected=true]')?.setAttribute('aria-selected', false);
          row.setAttribute('aria-selected', true);
          selectedPlayer = p;
          showRounds(p);
        };
        row.onkeydown = event => {
          if (event.target !== row || !['Enter', ' '].includes(event.key)) return;
          event.preventDefault();
          row.click();
        };
        const link = item('a', p.name || p.id);
        const avatar = item('span', p.name ? Array.from(p.name)[0] : '?');
        avatar.className = 'avatar';
        avatar.setAttribute('aria-hidden', 'true');
        if (p.avatar) {
          const image = new Image(24, 24);
          image.alt = '';
          image.referrerPolicy = 'no-referrer';
          image.onload = () => avatar.replaceChildren(image);
          image.src = p.avatar;
        }
        link.prepend(avatar);
        link.href = 'https://steamcommunity.com/profiles/' + p.id;
        link.target = '_blank';
        link.rel = 'noreferrer';
        link.title = 'Open profile for ' + (p.name || p.id);
        name.append(link);
        const diff = p.kills - p.deaths;
        for (const n of [p.kills, p.assists, p.deaths, diff > 0 ? '+' + diff : diff, p.mvps, p.score]) {
          row.insertCell().textContent = n ?? '–';
        }
      }
      board.append(table);
    });
    if (selectedPlayer) showRounds(selectedPlayer);
  }

  function actions(match) {
    $('downloadDemo').hidden = !!match.path || !match.file;
    $('showReplay').hidden = $('importReplay').hidden = !match.path;
    $('matchTitle').textContent = match.map + '  ·  ' + match.scores.join(' – ');
    $('matchMeta').textContent = match.file ? '' : 'Valve has no recording for this match.';
  }

  async function selectMatch(match, card) {
    currentMatch = match;
    selectedPlayer = null;
    list.querySelector('[aria-current]')?.removeAttribute('aria-current');
    card.setAttribute('aria-current', 'true');
    status.textContent = '';
    actions(match);
    scoreboard(match);
    if (match.profilesLoaded) return;
    try {
      const profiles = await post('/api/matches/profiles', { id: match.id });
      match.players.forEach((p, i) => Object.assign(p, profiles[i]));
      match.profilesLoaded = true;
      if (currentMatch === match) scoreboard(match);
    } catch (error) {
      if (currentMatch === match) status.textContent = error.message;
    }
  }

  function renderHistory(matches) {
    currentMatch = null;
    $('matchBrowser').hidden = !matches.length;
    list.replaceChildren();
    for (const match of matches) {
      const card = document.createElement('button');
      card.className = 'secondary';
      const team = match.players.find(p => p.self)?.team;
      const diff = match.scores[team] - match.scores[1 - team];
      const result = diff > 0 ? 'Victory' : diff < 0 ? 'Defeat' : 'Draw';
      const date = match.date ? new Date(match.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
      const time = match.duration ? ' · ' + Math.round(match.duration / 60) + ' min' : '';
      const outcome = item('small', result + (match.path ? ' · Downloaded' : ''));
      outcome.className = result.toLowerCase();
      card.append(demoPreview(match.map), item('strong', match.map + ' · ' + match.scores.join('–')),
        item('small', date + time), outcome);
      card.onclick = () => selectMatch(match, card);
      list.append(card);
    }
    list.firstChild?.click();
  }

  function lock(busy) {
    $('refreshValve').disabled = $('downloadDemo').disabled = busy;
    list.inert = busy;
  }

  $('refreshValve').onclick = async () => {
    lock(true);
    status.textContent = 'Waiting for Steam…';
    try {
      const { matches } = await post('/api/matches/valve', {});
      status.textContent = matches.length ? '' : 'No recent CS2 matches found.';
      list.scrollTo(0, 0);
      renderHistory(matches);
    } catch (error) { status.textContent = error.message; }
    finally { lock(false); }
  };
  $('replayFolder').onclick = () => post('/api/matches/folder', {}).catch(error => message(error.message));
  $('showReplay').onclick = () => post('/api/matches/folder', { id: currentMatch.id }).catch(error => message(error.message));
  $('importReplay').onclick = () => selectLibraryDemo(currentMatch.path, true);

  $('downloadDemo').onclick = async () => {
    const match = currentMatch;
    const transfer = $('transfer');
    const progress = transfer.querySelector('progress');
    const label = transfer.querySelector('small');
    const controller = new AbortController();
    transfer.querySelector('button').onclick = () => controller.abort();
    label.textContent = 'Connecting…';
    status.textContent = '';
    progress.removeAttribute('value');
    transfer.hidden = false;
    $('downloadDemo').hidden = true;
    lock(true);
    try {
      const response = await fetch('/api/matches/download', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: match.id }), signal: controller.signal,
      });
      if (!response.ok) throw new Error((await response.json()).error);
      let pending = '';
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        const lines = (pending + chunk).split('\n');
        pending = lines.pop();
        for (const line of lines) {
          const { path, bytes, total, error } = JSON.parse(line);
          if (error) throw new Error(error);
          if (path) {
            match.path = path;
            list.querySelector('[aria-current] small:last-child').textContent += ' · Downloaded';
            await changeDemo('', refreshDemoLibrary);
            return;
          }
          if (total) {
            progress.max = total;
            progress.value = bytes;
          }
          label.textContent = Math.round(bytes / 1e6) + ' MB' + (total ? ' / ' + Math.round(total / 1e6) + ' MB' : '');
        }
      }
      throw new Error('Download interrupted. Try again.');
    } catch (error) {
      status.textContent = controller.signal.aborted ? 'Download cancelled.' : error.message;
    } finally {
      lock(false);
      transfer.hidden = true;
      actions(match);
    }
  };
}

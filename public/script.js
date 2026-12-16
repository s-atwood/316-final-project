// Setup

const $ = (id) => document.getElementById(id);

let token = null;
let profile = null;
let catalog = null;
let socket = null;
let socketReady = false;
let lastReply = 0;
let pingTimer = null;
let watchTimer = null;

let phase = 'none'; // 'none' | 'starting' | 'waiting' | 'playing' | 'over'
let mode = 'computer'; // 'computer' or 'pvp'
let lastGameId = null;
let currentView = null;
let pendingWild = null;
let messages = []; // game updates waiting to be shown (so animations stay in order)
let showing = false;

// ------------------
// Talking to server
// ------------------

// Send a request to the server and get the answer back.
async function api(url, body) {
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ token: token }, body)),
    });
  } catch (err) {
    throw new Error('Could not reach the server. Check your internet connection.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Something went wrong.');
    error.status = response.status;
    throw error;
  }
  return data;
}

// Show an error. If our login stopped working, go back to the login page.
function showError(err) {
  alert(err.message);
  if (err.status === 401 && token) {
    forgetLogin();
  }
}

// ---------
// Screens
// ---------

function showScreen(name) {
  document.querySelectorAll('.screen').forEach((s) => { s.hidden = true; });
  $('screen-' + name).hidden = false;
  // the top bar (Main Menu & Logout) is hidden on the login and create account screens
  $('topbar').hidden = (name === 'login' || name === 'create');
}

function updateWho() {
  $('who').textContent = profile.username + ' | ' + profile.coins + ' coins | ' + profile.wins + ' wins';
}

async function refreshProfile() {
  const data = await api('/api/me', {});
  profile = data.profile;
  updateWho();
}

// ------------------------------
// Login, Create Account, Logout
// ------------------------------

// "Remember username" uses  browser's localStorage
function saveSetting(key, value) {
  try { localStorage.setItem(key, value); } catch (err) { /* ignore */ }
}
function loadSetting(key) {
  try { return localStorage.getItem(key); } catch (err) { return null; }
}
function removeSetting(key) {
  try { localStorage.removeItem(key); } catch (err) { /* ignore */ }
}

// Fill in the login boxes. Password field is always empty.
function fillLoginBoxes() {
  const remember = loadSetting('remember') === 'yes';
  $('remember').checked = remember;
  $('login-username').value = remember ? (loadSetting('savedUsername') || '') : '';
  $('login-password').value = '';
}

$('remember').addEventListener('change', () => {
  if ($('remember').checked) {
    saveSetting('remember', 'yes');
    saveSetting('savedUsername', $('login-username').value);
  } else {
    saveSetting('remember', 'no');
    removeSetting('savedUsername'); // unchecked: stop storing the username
  }
});
$('login-username').addEventListener('input', () => {
  if ($('remember').checked) saveSetting('savedUsername', $('login-username').value);
});

// Called after a successful login or account creation.
async function enterSite(data) {
  token = data.token;
  profile = data.profile;
  try {
    const res = await fetch('/api/catalog');
    catalog = (await res.json()).catalog;
  } catch (err) {
    catalog = { cardBack: [], table: [] };
  }
  updateWho();
  showScreen('menu');
}

// Forget everything about the logged in user and show the login page.
function forgetLogin() {
  closeSocket();
  token = null;
  profile = null;
  phase = 'none';
  hideOverlay();
  fillLoginBoxes();
  showScreen('login');
}

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault(); // stops the page from reloading
  const username = $('login-username').value.trim();
  const password = $('login-password').value;
  if (username === '' || password === '') {
    alert('Please enter your username and password.');
    return;
  }
  try {
    await enterSite(await api('/api/login', { username: username, password: password }));
  } catch (err) {
    alert(err.message); // "Username or password is incorrect."
  }
});

$('btn-to-create').addEventListener('click', () => {
  $('create-username').value = '';
  $('create-password').value = '';
  document.querySelectorAll('input[name="startBack"]').forEach((r) => { r.checked = false; });
  showScreen('create');
});
$('btn-back-login').addEventListener('click', () => {
  fillLoginBoxes();
  showScreen('login');
});

$('create-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const username = $('create-username').value.trim();
  const password = $('create-password').value;
  const chosen = document.querySelector('input[name="startBack"]:checked');
  if (username === '' || password === '' || !chosen) {
    alert('Please enter a username, a password and pick a starter card back.');
    return;
  }
  try {
    await enterSite(await api('/api/signup', { username: username, password: password, startBack: chosen.value }));
  } catch (err) {
    alert(err.message);
  }
});

$('btn-logout').addEventListener('click', async () => {
  if ((phase === 'playing' || phase === 'waiting') &&
    !confirm('Logging out during a game counts as a forfeit and a loss. Log out anyway?')) {
    return;
  }
  try {
    await api('/api/logout', {});
  } catch (err) {
    // the server could not be reached, so we are NOT logged out
    alert('Could not log out, so you are still logged in. ' + err.message);
    return;
  }
  forgetLogin();
});

// ----------------------------
// Main menu and the menu pages
// ----------------------------

async function showMenu() {
  showScreen('menu');
  try { await refreshProfile(); } catch (err) { showError(err); }
}

// The "Main Menu" button in the top bar.
$('btn-menu').addEventListener('click', async () => {
  if (phase === 'playing') {
    if (!confirm('Leaving this game counts as a forfeit and a loss. Leave anyway?')) return;
    sendToServer({ type: 'forfeit' });
    await new Promise((resolve) => setTimeout(resolve, 300)); // let the server save the loss
  } else if (phase === 'waiting' || phase === 'starting') {
    sendToServer({ type: 'cancel' });
  }
  phase = 'none';
  messages = [];
  hideOverlay();
  $('picker').hidden = true;
  showMenu();
});

// every "Back" / "Close" button on the pages goes to the main menu
document.querySelectorAll('button.back').forEach((b) => b.addEventListener('click', showMenu));

$('go-computer').addEventListener('click', () => startBattle('computer'));
$('go-pvp').addEventListener('click', () => startBattle('pvp'));

// Leaderboard
$('go-leaderboard').addEventListener('click', async () => {
  try {
    const data = await api('/api/leaderboard', {});
    let html = '<tr><th>Rank</th><th>Username</th><th>Wins</th></tr>';
    for (const row of data.rows) {
      const me = row.username === profile.username ? ' class="me"' : '';
      html += '<tr' + me + '><td>' + row.rank + '</td><td>' + row.username + '</td><td>' + row.wins + '</td></tr>';
    }
    $('lb-table').innerHTML = html;
    showScreen('leaderboard');
  } catch (err) { showError(err); }
});

// Account details 
function nameOf(slot, id) {
  const item = catalog[slot].find((i) => i.id === id);
  return item ? item.name : 'Default';
}

$('go-account').addEventListener('click', async () => {
  try {
    await refreshProfile();
    const rows = [
      ['Username', profile.username],
      ['Wins', profile.wins],
      ['Losses', profile.losses],
      ['Leaderboard rank', '#' + profile.rank],
      ['Coins', profile.coins],
      ['Starter card back', nameOf('cardBack', profile.startBack)],
      ['Card back in use', profile.equipped.cardBack ? nameOf('cardBack', profile.equipped.cardBack) : 'Default (off)'],
      ['Table background in use', profile.equipped.table ? nameOf('table', profile.equipped.table) : 'Default (off)'],
    ];
    $('account-table').innerHTML = rows.map((r) => '<tr><th>' + r[0] + '</th><td>' + r[1] + '</td></tr>').join('');
    showScreen('account');
  } catch (err) { showError(err); }
});

// A small picture of an item (used in the store and the inventory).
function sampleHTML(slot, id) {
  if (slot === 'cardBack') return '<div class="card back back-' + id + '">UNO</div>';
  return '<div class="table-sample table-' + id + '"></div>';
}
const SLOT_TITLES = { cardBack: 'Card Backs', table: 'Table Backgrounds' };

// Store
function drawStore() {
  $('store-coins').textContent = 'Your coins: ' + profile.coins + '  (you earn 50 coins for every win)';
  let html = '';
  for (const slot of ['cardBack', 'table']) {
    html += '<h2>' + SLOT_TITLES[slot] + '</h2><div class="shop-grid">';
    for (const item of catalog[slot]) {
      const owned = profile.owned[slot].includes(item.id);
      html += '<div class="item">' + sampleHTML(slot, item.id) +
        '<p>' + item.name + '</p><p>' + item.price + ' coins</p>' +
        (owned
          ? '<button disabled>Owned</button>'
          : '<button class="buy" data-slot="' + slot + '" data-id="' + item.id + '">Buy</button>') +
        '</div>';
    }
    html += '</div>';
  }
  $('store-body').innerHTML = html;
  document.querySelectorAll('#store-body .buy').forEach((b) => {
    b.addEventListener('click', () => buy(b.dataset.slot, b.dataset.id));
  });
}

async function buy(slot, id) {
  try {
    const data = await api('/api/buy', { slot: slot, id: id });
    profile = data.profile;
    updateWho();
    drawStore(); // the coin balance updates right away
  } catch (err) {
    showError(err); // "Not enough coins" shows up as an alert
  }
}

$('go-store').addEventListener('click', async () => {
  try {
    await refreshProfile();
    drawStore();
    showScreen('store');
  } catch (err) { showError(err); }
});

// Inventory 
function drawInventory() {
  let html = '';
  for (const slot of ['cardBack', 'table']) {
    html += '<h2>' + SLOT_TITLES[slot] + '</h2><div class="shop-grid">';
    for (const item of catalog[slot]) {
      const owned = profile.owned[slot].includes(item.id);
      const on = profile.equipped[slot] === item.id;
      let button;
      if (!owned) button = '<button disabled>Locked</button>';
      else if (on) button = '<button class="toggle" data-slot="' + slot + '" data-id="' + item.id + '" data-on="1">Turn Off</button>';
      else button = '<button class="toggle" data-slot="' + slot + '" data-id="' + item.id + '" data-on="0">Turn On</button>';
      html += '<div class="item' + (owned ? '' : ' locked') + '">' + sampleHTML(slot, item.id) +
        '<p>' + item.name + '</p><p>' + (on ? 'ON' : owned ? 'off' : 'not owned') + '</p>' + button + '</div>';
    }
    html += '</div>';
  }
  $('inventory-body').innerHTML = html;
  document.querySelectorAll('#inventory-body .toggle').forEach((b) => {
    b.addEventListener('click', () => toggleItem(b.dataset.slot, b.dataset.id, b.dataset.on === '1'));
  });
}

async function toggleItem(slot, id, isOn) {
  try {
    // turning an item off sets the slot to null
    const data = await api('/api/equip', { slot: slot, id: isOn ? null : id });
    profile = data.profile;
    drawInventory();
  } catch (err) { showError(err); }
}

$('go-inventory').addEventListener('click', async () => {
  try {
    await refreshProfile();
    drawInventory();
    showScreen('inventory');
  } catch (err) { showError(err); }
});

// ---------------------------
// Game connection (websocket)
// ---------------------------

function sendToServer(message) {
  if (socket && socket.readyState === 1) socket.send(JSON.stringify(message));
}

function closeSocket() {
  clearInterval(pingTimer);
  clearInterval(watchTimer);
  if (socket) {
    socket.onclose = null;
    socket.close();
  }
  socket = null;
  socketReady = false;
}

// Open the connection (if it is not open already) and log in on it.
function connectSocket() {
  return new Promise((resolve, reject) => {
    if (socket && socketReady && socket.readyState === 1) {
      resolve();
      return;
    }
    closeSocket();
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    const mine = new WebSocket(protocol + '://' + location.host);
    socket = mine;

    mine.onopen = () => mine.send(JSON.stringify({ type: 'hello', token: token }));
    mine.onerror = () => reject(new Error('Could not connect to the game server.'));
    mine.onmessage = (event) => {
      lastReply = Date.now();
      const msg = JSON.parse(event.data);
      if (msg.type === 'ready') {
        socketReady = true;
        // every 2 seconds we say hello to the server. If it stops answering, we know we lost connection.
        pingTimer = setInterval(() => sendToServer({ type: 'ping' }), 2000);
        watchTimer = setInterval(() => {
          if (Date.now() - lastReply > 7000) connectionLost();
        }, 1000);
        resolve();
      } else {
        handleServerMessage(msg);
      }
    };
    mine.onclose = () => {
      if (mine !== socket) return;
      if (!socketReady) reject(new Error('Could not connect to the game server.'));
      else connectionLost();
    };
  });
}

// Our own internet connection broke. The game is cancelled with no win or loss.
function connectionLost() {
  closeSocket();
  if (phase === 'playing' || phase === 'waiting' || phase === 'starting') {
    phase = 'over';
    messages = [];
    showOverlay('Connection lost',
      'Your connection to the game server was lost, so the game was cancelled. ' +
      'No win or loss was recorded and you are still logged in.',
      [['Main Menu', () => $('btn-menu').click()]]);
  }
}

async function startBattle(which) {
  try {
    await connectSocket();
  } catch (err) {
    alert(err.message);
    return;
  }
  mode = which;
  phase = 'starting';
  lastGameId = null;
  currentView = null;
  messages = [];
  $('my-hand').innerHTML = '';
  $('opp-hand').innerHTML = '';
  $('discard-pile').className = 'card';
  $('discard-pile').textContent = '';
  $('turn-banner').textContent = '';
  $('game-msg').textContent = '';
  applyLook();
  showScreen('game');
  sendToServer({ type: which });
}

function handleServerMessage(msg) {
  if (msg.type === 'waiting') {
    phase = 'waiting';
    showOverlay('Looking for an opponent...', 'Waiting for another player to choose PvP Battle.',
      [['Cancel', () => $('btn-menu').click()]]);
  } else if (msg.type === 'state') {
    if (phase === 'none') return; // we already left this game
    messages.push(msg);
    showNextMessage();
  } else if (msg.type === 'cancelled') {
    messages = [];
    phase = 'over';
    showOverlay('Game cancelled', msg.message, [['Main Menu', () => $('btn-menu').click()]]);
  } else if (msg.type === 'error') {
    if (msg.fatal) {
      alert(msg.message);
      phase = 'none';
      showMenu();
    } else {
      $('game-msg').textContent = msg.message;
    }
  }
}

// ------------------
// Drawing the game
// ------------------

function cardText(card) {
  const labels = { skip: 'Skip', reverse: 'Rev', draw2: '+2', wild: 'Wild', wild4: '+4' };
  return labels[card.value] || card.value;
}

// Use the card back and table background the player turned on in the Inventory.
function backClass() {
  return profile.equipped.cardBack ? ' back-' + profile.equipped.cardBack : '';
}
function applyLook() {
  const table = $('game-table');
  table.className = profile.equipped.table ? 'table-' + profile.equipped.table : '';
  $('draw-pile').className = 'card back' + backClass();
}

function showOverlay(title, text, buttons) {
  $('overlay-title').textContent = title;
  $('overlay-text').textContent = text;
  $('overlay-buttons').innerHTML = '';
  for (const [label, action] of buttons) {
    const b = document.createElement('button');
    b.textContent = label;
    b.addEventListener('click', action);
    $('overlay-buttons').appendChild(b);
  }
  $('overlay').hidden = false;
}
function hideOverlay() {
  $('overlay').hidden = true;
}

// Show the game updates one at a time, so animations never overlap.
async function showNextMessage() {
  if (showing) return;
  showing = true;
  while (messages.length > 0) {
    await showState(messages.shift());
  }
  showing = false;
}

function drawHands(view, options) {
  const mine = $('my-hand');
  mine.innerHTML = '';
  view.yourHand.forEach((card, i) => {
    const div = document.createElement('div');
    div.className = 'card ' + card.color + (card.playable ? ' playable' : '') + (options.deal ? ' dealt' : '');
    div.textContent = cardText(card);
    if (options.deal) div.style.animationDelay = (i * 0.08) + 's';
    if (options.hideIds && options.hideIds.includes(card.id)) div.style.visibility = 'hidden';
    div.addEventListener('click', () => clickCard(card));
    mine.appendChild(div);
  });

  const theirs = $('opp-hand');
  theirs.innerHTML = '';
  for (let i = 0; i < view.oppCount; i++) {
    const div = document.createElement('div');
    div.className = 'card back' + backClass() + (options.deal ? ' dealt' : '');
    div.textContent = 'UNO';
    if (options.deal) div.style.animationDelay = (i * 0.08) + 's';
    theirs.appendChild(div);
  }
  $('opp-count').textContent = view.oppCount;
}

function drawMiddle(view) {
  $('discard-pile').className = 'card ' + view.top.color;
  $('discard-pile').textContent = cardText(view.top);
  $('draw-count').textContent = view.drawCount;
  $('color-swatch').className = 'swatch ' + view.color;
  $('color-name').textContent = view.color;
}

function drawBanner(view) {
  const banner = $('turn-banner');
  if (view.over) {
    banner.textContent = '';
    banner.className = '';
  } else if (view.yourTurn) {
    banner.textContent = view.canDraw ? 'Your turn - nothing to play, draw a card!' : 'Your turn!';
    banner.className = 'mine';
  } else {
    banner.textContent = view.oppName + ' is thinking...';
    banner.className = '';
  }
  $('btn-draw').disabled = !view.canDraw;
}

async function showState(view) {
  hideOverlay();
  currentView = view;
  $('opp-name').textContent = view.oppName;

  // the very first update of a game: deal the cards
  if (view.gameId !== lastGameId) {
    lastGameId = view.gameId;
    phase = 'playing';
    drawHands(view, { deal: true });
    drawMiddle(view);
    drawBanner(view);
    $('game-msg').textContent = view.message;
    await wait(900);
    drawHands(view, {});
    return;
  }

  // work out which of our cards just arrived (they stay hidden until they fly in)
  const hideIds = [];
  for (const e of view.events) {
    if (e.action === 'draw' && e.who === 'you') hideIds.push(...e.ids);
  }
  drawHands(view, { hideIds: hideIds });
  $('game-msg').textContent = view.message;
  drawBanner(view);

  // animations
  for (const e of view.events) {
    if (e.action === 'play') {
      const from = e.who === 'you' ? $('my-hand') : $('opp-hand');
      await flyCard(from, $('discard-pile'), cardText(e.card), e.card.color);
    } else if (e.action === 'draw') {
      const to = e.who === 'you' ? $('my-hand') : $('opp-hand');
      await flyCard($('draw-pile'), to, 'UNO', 'back' + backClass());
    } else if (e.action === 'uno') {
      $('game-msg').textContent = view.message;
    }
  }
  drawHands(view, {});
  drawMiddle(view);

  if (view.over) finishGame(view);
}

function finishGame(view) {
  phase = 'over';
  let title;
  let text;
  if (view.youWon) {
    title = 'You win!';
    text = 'You earned ' + view.reward + ' coins.';
    if (view.reason === 'forfeit') text = 'Your opponent left the game. ' + text;
  } else {
    title = 'You lose';
    text = view.oppName + ' won this game.';
  }
  showOverlay(title, text, [
    ['Play Again', () => { hideOverlay(); startBattle(mode); }],
    ['Main Menu', () => $('btn-menu').click()],
  ]);
  refreshProfile().catch(() => { });
}

// Clicking in the game

function clickCard(card) {
  if (phase !== 'playing' || !currentView) return;
  if (!currentView.yourTurn) {
    $('game-msg').textContent = 'Wait for your turn.';
    return;
  }
  if (!card.playable) {
    $('game-msg').textContent = card.value === 'wild4'
      ? 'Wild Draw Four only works if you have no card of the current color.'
      : "You can't play that card right now.";
    return;
  }
  if (card.color === 'wild') {
    pendingWild = card.id;       // ask which color first
    $('picker').hidden = false;
  } else {
    sendToServer({ type: 'play', cardId: card.id });
  }
}

document.querySelectorAll('#picker .pick').forEach((b) => {
  b.addEventListener('click', () => {
    $('picker').hidden = true;
    sendToServer({ type: 'play', cardId: pendingWild, color: b.dataset.color });
  });
});
$('picker-cancel').addEventListener('click', () => { $('picker').hidden = true; });

$('btn-draw').addEventListener('click', () => {
  if (phase === 'playing') sendToServer({ type: 'draw' });
});

// ---------------------------------------------------------------------
// Animation - a card that flies from one spot on the screen to another
// ---------------------------------------------------------------------

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function flyCard(fromElement, toElement, text, className) {
  return new Promise((resolve) => {
    const from = fromElement.getBoundingClientRect();
    const to = toElement.getBoundingClientRect();

    // make a copy of a card and put it where the flight starts
    const card = document.createElement('div');
    card.className = 'card flying ' + className;
    card.textContent = text;
    card.style.left = (from.left + from.width / 2 - 35) + 'px';
    card.style.top = (from.top + from.height / 2 - 50) + 'px';
    document.body.appendChild(card);

    // next frame: move it. 
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const dx = (to.left + to.width / 2) - (from.left + from.width / 2);
        const dy = (to.top + to.height / 2) - (from.top + from.height / 2);
        card.style.transform = 'translate(' + dx + 'px, ' + dy + 'px)';
      });
    });

    setTimeout(() => {
      card.remove();
      resolve();
    }, 550);
  });
}

// ----------------------------
// Start - show the login page
// ----------------------------

fillLoginBoxes();
showScreen('login');

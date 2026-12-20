/* -------------------------------------------------
   Ludo – game logic (plain JS, no frameworks)
   ------------------------------------------------- */

/* -----------------------------------------------------------------
   Board configuration
   The board is a 15×15 grid. Only the cells that belong to the
   official Ludo track are marked as “path”. Home zones and start
   squares are also defined.
   ----------------------------------------------------------------- */

const BOARD_SIZE = 15;

// Helper: convert (row, col) → index in the grid
const idx = (r, c) => r * BOARD_SIZE + c;

// Store DOM cells for quick access
const cells = [];

// Track order – clockwise from red start (index in board)
const TRACK = [];

// Player data
const players = {
    red:    { colour: 'red',    startIdx: 0,   homeIdx: [ idx(1,1), idx(1,2), idx(2,1), idx(2,2) ], tokens: [] },
    green:  { colour: 'green',  startIdx: 13,  homeIdx: [ idx(1,12), idx(1,13), idx(2,12), idx(2,13) ], tokens: [] },
    yellow: { colour: 'yellow', startIdx: 26,  homeIdx: [ idx(12,1), idx(12,2), idx(13,1), idx(13,2) ], tokens: [] },
    blue:   { colour: 'blue',   startIdx: 39,  homeIdx: [ idx(12,12), idx(12,13), idx(13,12), idx(13,13) ], tokens: [] }
};

/* -----------------------------------------------------------------
   1️⃣ Build the board DOM – create 225 cells and add appropriate
   classes (home, start, path, safe)
   ----------------------------------------------------------------- */
function buildBoard() {
    const board = document.getElementById('board');

    for (let r = 0; r < BOARD_SIZE; r++) {
        for (let c = 0; c < BOARD_SIZE; c++) {
            const cell = document.createElement('div');
            cell.classList.add('cell');
            const i = idx(r, c);
            cell.dataset.index = i;               // for later lookup
            cells[i] = cell;                       // store reference
            board.appendChild(cell);
        }
    }

    // ---- Home zones (2×2 blocks) ----
    // Red (top‑left)
    [idx(0,0), idx(0,1), idx(1,0), idx(1,1)].forEach(i => cells[i].classList.add('home-red'));
    // Green (top‑right)
    [idx(0,13), idx(0,14), idx(1,13), idx(1,14)].forEach(i => cells[i].classList.add('home-green'));
    // Yellow (bottom‑left)
    [idx(13,0), idx(13,1), idx(14,0), idx(14,1)].forEach(i => cells[i].classList.add('home-yellow'));
    // Blue (bottom‑right)
    [idx(13,13), idx(13,14), idx(14,13), idx(14,14)].forEach(i => cells[i].classList.add('home-blue'));

    // ---- Start squares (where tokens first appear on the track) ----
    cells[idx(6,0)].classList.add('start-red');
    cells[idx(0,8)].classList.add('start-green');
    cells[idx(8,14)].classList.add('start-yellow');
    cells[idx(14,6)].classList.add('start-blue');

    // ---- Path (the 52 squares that form the main loop) ----
    // The path is easier to define manually (clockwise)
    const pathCoords = [
        // Red side (down)
        [6,0],[7,0],[8,0],[9,0],[10,0],[11,0],
        // Turn right
        [12,1],[12,2],[12,3],[12,4],[12,5],
        // Green side (up)
        [14,6],[13,6],[12,6],[11,6],[10,6],[9,6],
        // Turn left
        [8,7],[8,8],[8,9],
        // Yellow side (down)
        [8,10],[9,10],[10,10],[11,10],[12,10],[13,10],[14,10],
        // Turn left
        [13,11],[13,12],[13,13],[13,14],
        // Blue side (up)
        [12,13],[11,13],[10,13],[9,13],[8,13],[7,13],[6,13],
        // Turn right
        [5,12],[5,11],[5,10],[5,9],[5,8],
        // Back to red start
        [4,7],[3,7],[2,7],[1,7],[0,7],
        // Finish the loop (right side)
        [0,6],[1,6],[2,6],[3,6],[4,6],[5,6]
    ];

    pathCoords.forEach(coord => {
        const i = idx(coord[0], coord[1]);
        cells[i].classList.add('path');
        TRACK.push(i);
    });

    // ---- Safe squares (the 8 stars) ----
    const safeIndices = [
        idx(6,0), idx(0,8), idx(8,14), idx(14,6),
        idx(6,14), idx(14,8), idx(8,0), idx(0,6)
    ];
    safeIndices.forEach(i => cells[i].classList.add('safe'));
}

/* -----------------------------------------------------------------
   2️⃣ Create tokens (4 per player) and place them in their homes
   ----------------------------------------------------------------- */
function createTokens() {
    Object.values(players).forEach(p => {
        for (let i = 0; i < 4; i++) {
            const token = document.createElement('div');
            token.classList.add('token', p.colour);
            token.dataset.player = p.colour;
            token.dataset.id = i;               // token id 0‑3
            token.dataset.pos = -1;             // -1 = in home
            // Place into a random home cell for visual variety
            const homeCellIdx = p.homeIdx[i];
            cells[homeCellIdx].appendChild(token);
            p.tokens.push(token);
        }
    });
}

/* -----------------------------------------------------------------
   3️⃣ Dice handling
   ----------------------------------------------------------------- */
const diceBtn   = document.getElementById('diceBtn');
const diceResult = document.getElementById('diceResult');

let currentPlayer = 'red';   // start with red (you can rotate later)

diceBtn.addEventListener('click', () => {
    const roll = Math.floor(Math.random()*6) + 1;
    diceResult.textContent = roll;
    handleRoll(roll);
});

/* -----------------------------------------------------------------
   4️⃣ Move logic (very simple – always moves the first token that
   can legally move). No blocking, no capturing, no safe‑zone rules.
   The goal is to demonstrate a functional Ludo‑like board.
   ----------------------------------------------------------------- */
function handleRoll(roll) {
    const player = players[currentPlayer];
    // Find a token that can move
    let tokenToMove = null;

    // Priority: tokens already on track > tokens in home (need a 6)
    for (const token of player.tokens) {
        const pos = parseInt(token.dataset.pos);
        if (pos >= 0) {                 // already on track
            tokenToMove = token;
            break;
        }
    }
    if (!tokenToMove && roll === 6) {
        // bring first home token onto start square
        tokenToMove = player.tokens.find(t => parseInt(t.dataset.pos) === -1);
        if (tokenToMove) {
            tokenToMove.dataset.pos = player.startIdx;
            moveToken(tokenToMove, player.startIdx);
            // extra turn on rolling a 6 (common Ludo rule)
            return;
        }
    }
    if (!tokenToMove) {
        // nothing can move – pass turn
        nextTurn();
        return;
    }

    // Normal move
    const oldPos = parseInt(tokenToMove.dataset.pos);
    const newPosIdx = (oldPos + roll) % TRACK.length; // wrap around
    tokenToMove.dataset.pos = newPosIdx;
    moveToken(tokenToMove, TRACK[newPosIdx]);
    // After move, give next player a turn
    setTimeout(nextTurn, 400);
}

/* -----------------------------------------------------------------
   5️⃣ Visual movement (translate token to the centre of target cell)
   ----------------------------------------------------------------- */
function moveToken(token, cellIdx) {
    const targetCell = cells[cellIdx];
    const cellRect = targetCell.getBoundingClientRect();
    const boardRect = document.getElementById('board').getBoundingClientRect();

    // Compute offset relative to board (so we can use transform)
    const offsetX = cellRect.left - boardRect.left;
    const offsetY = cellRect.top - boardRect.top;

    token.style.transform = `translate(${offsetX}px, ${offsetY}px)`;
    token.classList.add('move');
}

/* -----------------------------------------------------------------
   6️⃣ Turn rotation
   ----------------------------------------------------------------- */
function nextTurn() {
    const order = ['red','green','yellow','blue'];
    const currentIdx = order.indexOf(currentPlayer);
    currentPlayer = order[(currentIdx + 1) % order.length];
    diceResult.textContent = '—';
}

/* -----------------------------------------------------------------
   7️⃣ Initialise everything
   ----------------------------------------------------------------- */
function init() {
    buildBoard();
    createTokens();
}
init();
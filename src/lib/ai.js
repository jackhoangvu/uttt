import { applyMove, cloneState, getLegalMoves } from "./game.js";

const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

const PLAYERS = ["X", "O"];
const CENTER = 4;
const CELL_CORNERS = [0, 2, 6, 8];
const BOARD_CORNERS = [0, 2, 6, 8];
const TT_MAX = 500000;
const killers = Array.from({ length: 24 }, () => [null, null]);

const randItem = (items) => items[Math.floor(Math.random() * items.length)];
const opponentOf = (player) => (player === "X" ? "O" : "X");
const nowStamp = (state, depth = 0) => (state.updatedAt ?? Date.now()) + depth + 1;

function createSeededRand(seed = 0x9e3779b9) {
  let value = seed >>> 0;
  return () => {
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    return value >>> 0;
  };
}

const nextRand32 = createSeededRand();

const ZOBRIST = (() => {
  const cells = [];
  for (let board = 0; board < 9; board += 1) {
    cells[board] = [];
    for (let cell = 0; cell < 9; cell += 1) {
      cells[board][cell] = {
        X: [nextRand32(), nextRand32()],
        O: [nextRand32(), nextRand32()],
      };
    }
  }
  const forced = Array.from({ length: 10 }, () => [nextRand32(), nextRand32()]);
  const turn = {
    X: [nextRand32(), nextRand32()],
    O: [nextRand32(), nextRand32()],
  };
  return { cells, forced, turn };
})();

const TT = new Map();

function movesEqual(a, b) {
  return !!a && !!b && a.board === b.board && a.cell === b.cell;
}

function ttStore(hash, depth, score, flag, move) {
  if (TT.size >= TT_MAX) TT.clear();
  TT.set(hash, { depth, score, flag, move });
}

function ttLookup(hash) {
  return TT.get(hash);
}

function xorPair(target, pair) {
  target[0] ^= pair[0];
  target[1] ^= pair[1];
}

function computeHash(state) {
  const hash = [0, 0];
  for (let board = 0; board < 9; board += 1) {
    for (let cell = 0; cell < 9; cell += 1) {
      const value = state.boards[board].cells[cell];
      if (value) xorPair(hash, ZOBRIST.cells[board][cell][value]);
    }
  }
  xorPair(hash, ZOBRIST.forced[state.forcedBoard ?? 9]);
  xorPair(hash, ZOBRIST.turn[state.currentPlayer]);
  return `${hash[0]}:${hash[1]}`;
}

function updateHash(hash, state, move, player, nextState) {
  const target = hash.split(":").map(Number);
  xorPair(target, ZOBRIST.cells[move.board][move.cell][player]);
  xorPair(target, ZOBRIST.forced[state.forcedBoard ?? 9]);
  xorPair(target, ZOBRIST.forced[nextState.forcedBoard ?? 9]);
  xorPair(target, ZOBRIST.turn[player]);
  xorPair(target, ZOBRIST.turn[nextState.currentPlayer]);
  return `${target[0]}:${target[1]}`;
}

function getMacro(state) {
  return state.boards.map((board) =>
    board.winner === "X" || board.winner === "O" ? board.winner : null,
  );
}

function countPieces(cells, player) {
  return cells.reduce((count, value) => count + (value === player ? 1 : 0), 0);
}

function isWinningPlacement(cells, cell, player) {
  if (cells[cell]) return false;
  for (const line of LINES) {
    if (!line.includes(cell)) continue;
    let valid = true;
    for (const index of line) {
      if (index === cell) continue;
      if (cells[index] !== player) {
        valid = false;
        break;
      }
    }
    if (valid) return true;
  }
  return false;
}

function countImmediateWins(target, player) {
  const cells = Array.isArray(target) ? target : target?.cells;
  if (!cells || (!Array.isArray(target) && target?.winner)) return 0;
  let wins = 0;
  for (let cell = 0; cell < 9; cell += 1) {
    if (isWinningPlacement(cells, cell, player)) wins += 1;
  }
  return wins;
}

function countLines(cells, player) {
  const opp = opponentOf(player);
  let score = 0;
  for (const line of LINES) {
    let mine = 0;
    let theirs = 0;
    let empty = 0;
    for (const index of line) {
      const value = cells[index];
      if (value === player) mine += 1;
      else if (value === opp) theirs += 1;
      else empty += 1;
    }
    if (theirs > 0) continue;
    if (mine === 2 && empty === 1) score += 3;
    else if (mine === 1 && empty === 2) score += 1;
  }
  return score;
}

function countForks(cells, player) {
  const opp = opponentOf(player);
  let forks = 0;
  for (let cell = 0; cell < 9; cell += 1) {
    if (cells[cell]) continue;
    const next = cells.slice();
    next[cell] = player;
    let threats = 0;
    for (const line of LINES) {
      let mine = 0;
      let theirs = 0;
      let empty = 0;
      for (const index of line) {
        const value = next[index];
        if (value === player) mine += 1;
        else if (value === opp) theirs += 1;
        else empty += 1;
      }
      if (mine === 2 && theirs === 0 && empty === 1) threats += 1;
    }
    if (threats >= 2) forks += 1;
  }
  return forks;
}

function getImmediateWinningMoves(state, player) {
  const legal = getLegalMoves(state);
  return legal.filter((move) =>
    isWinningPlacement(state.boards[move.board].cells, move.cell, player),
  );
}

function createsBoardWin(state, move, player) {
  const board = state.boards[move.board];
  if (!board || board.winner || board.cells[move.cell]) return false;
  return isWinningPlacement(board.cells, move.cell, player);
}

function createsMetaWin(state, move, player) {
  if (!createsBoardWin(state, move, player)) return false;
  const macro = getMacro(state);
  macro[move.board] = player;
  return LINES.some((line) => line.every((index) => macro[index] === player));
}

function blocksImmediateLoss(state, move, player) {
  const opponent = opponentOf(player);
  return isWinningPlacement(state.boards[move.board].cells, move.cell, opponent);
}

function movesToFreeChoice(state, move) {
  const targetBoard = state.boards[move.cell];
  return !targetBoard || Boolean(targetBoard.winner);
}

function evaluate(state, player) {
  const opp = opponentOf(player);
  if (state.winner === player) return 100000;
  if (state.winner && state.winner !== "D") return -100000;
  if (state.winner === "D") return 0;

  let score = 0;
  const macro = getMacro(state);

  score += countLines(macro, player) * 80;
  score -= countLines(macro, opp) * 80;
  score += countForks(macro, player) * 60;
  score -= countForks(macro, opp) * 60;
  if (macro[CENTER] === player) score += 15;
  if (macro[CENTER] === opp) score -= 15;
  for (const index of BOARD_CORNERS) {
    if (macro[index] === player) score += 8;
    if (macro[index] === opp) score -= 8;
  }

  for (let boardIndex = 0; boardIndex < 9; boardIndex += 1) {
    const board = state.boards[boardIndex];
    if (board.winner === player) {
      score += 25;
      continue;
    }
    if (board.winner && board.winner !== "D") {
      score -= 25;
      continue;
    }
    if (board.winner === "D") continue;

    score += countLines(board.cells, player) * 8;
    score -= countLines(board.cells, opp) * 8;
    score += countForks(board.cells, player) * 12;
    score -= countForks(board.cells, opp) * 12;
    if (board.cells[CENTER] === player) score += 6;
    if (board.cells[CENTER] === opp) score -= 6;
    for (const cell of CELL_CORNERS) {
      if (board.cells[cell] === player) score += 3;
      if (board.cells[cell] === opp) score -= 3;
    }

    const boardControl = countPieces(board.cells, player) - countPieces(board.cells, opp);
    if (boardIndex === state.forcedBoard) score += boardControl * 2;
  }

  if (state.forcedBoard !== null) {
    const forced = state.boards[state.forcedBoard];
    if (forced && !forced.winner) {
      const oppWins = countImmediateWins(forced, opp);
      const myWins = countImmediateWins(forced, player);
      if (oppWins > 0) score -= 20 * oppWins;
      if (myWins > 0) score += 12 * myWins;
      if (forced.cells[CENTER] === player) score += 4;
      if (forced.cells[CENTER] === opp) score -= 4;
    }
  } else {
    const openBoards = state.boards.filter((board) => !board.winner).length;
    score += openBoards * 1.5;
  }

  if (state.currentPlayer === player) score += 2;
  else score -= 2;

  return score;
}

function moveHeuristic(state, move, player, depth, ttMove) {
  let score = 0;

  if (movesEqual(move, ttMove)) score += 300000;
  if (createsMetaWin(state, move, player)) score += 200000;
  else if (createsBoardWin(state, move, player)) score += 90000;
  if (blocksImmediateLoss(state, move, player)) score += 70000;
  if (movesEqual(move, killers[depth]?.[0])) score += 35000;
  else if (movesEqual(move, killers[depth]?.[1])) score += 18000;
  if (move.cell === CENTER) score += 600;
  if (CELL_CORNERS.includes(move.cell)) score += 300;
  if (move.board === CENTER) score += 120;
  if (BOARD_CORNERS.includes(move.board)) score += 60;
  if (movesToFreeChoice(state, move)) score += 500;

  const target = state.boards[move.cell];
  if (target && !target.winner) {
    score += countLines(target.cells, player) * 40;
    score -= countImmediateWins(target, opponentOf(player)) * 55;
  }

  return score;
}

function orderMoves(state, moves, player, depth, ttMove = null) {
  return moves
    .map((move) => ({
      move,
      score: moveHeuristic(state, move, player, depth, ttMove),
    }))
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.move);
}

function simulateMove(state, move, depth = 0) {
  const next = cloneState(state);
  applyMove(next, move, {
    player: state.currentPlayer,
    validate: false,
    now: nowStamp(state, depth),
  });
  return next;
}

function storeKiller(depth, move) {
  if (!killers[depth]) return;
  if (!movesEqual(killers[depth][0], move)) {
    killers[depth][1] = killers[depth][0];
    killers[depth][0] = move;
  }
}

function minimax(state, depth, alpha, beta, maximizing, rootPlayer, ctx, hash, ply = 0) {
  if (ctx.nodes++ % 512 === 0 && ctx.shouldAbort()) {
    ctx.aborted = true;
    return { score: evaluate(state, rootPlayer), move: null, aborted: true };
  }

  const alphaOrig = alpha;
  const betaOrig = beta;
  const ttEntry = ttLookup(hash);
  if (ttEntry && ttEntry.depth >= depth) {
    if (ttEntry.flag === "exact") {
      return { score: ttEntry.score, move: ttEntry.move };
    }
    if (ttEntry.flag === "lower") alpha = Math.max(alpha, ttEntry.score);
    if (ttEntry.flag === "upper") beta = Math.min(beta, ttEntry.score);
    if (alpha >= beta) {
      return { score: ttEntry.score, move: ttEntry.move };
    }
  }

  if (depth === 0 || state.winner) {
    return { score: evaluate(state, rootPlayer), move: null };
  }

  const legal = getLegalMoves(state);
  if (!legal.length) {
    return { score: evaluate(state, rootPlayer), move: null };
  }

  const moves = orderMoves(
    state,
    legal,
    state.currentPlayer,
    ply,
    ttEntry?.move ?? null,
  );
  let bestMove = ttEntry?.move ?? moves[0];

  if (maximizing) {
    let value = -Infinity;
    for (let index = 0; index < moves.length; index += 1) {
      const move = moves[index];
      const tactical =
        createsMetaWin(state, move, state.currentPlayer) ||
        createsBoardWin(state, move, state.currentPlayer) ||
        blocksImmediateLoss(state, move, state.currentPlayer);
      const next = simulateMove(state, move, depth + index);
      const nextHash = updateHash(hash, state, move, state.currentPlayer, next);

      let result;
      if (index >= 4 && depth >= 3 && !tactical) {
        result = minimax(
          next,
          depth - 2,
          alpha,
          Math.min(beta, alpha + 1),
          false,
          rootPlayer,
          ctx,
          nextHash,
          ply + 1,
        );
        if (result.aborted) return result;
        if (result.score > alpha) {
          result = minimax(
            next,
            depth - 1,
            alpha,
            beta,
            false,
            rootPlayer,
            ctx,
            nextHash,
            ply + 1,
          );
        }
      } else {
        result = minimax(
          next,
          depth - 1,
          alpha,
          beta,
          false,
          rootPlayer,
          ctx,
          nextHash,
          ply + 1,
        );
      }

      if (result.aborted) return result;
      if (result.score > value) {
        value = result.score;
        bestMove = move;
      }
      alpha = Math.max(alpha, value);
      if (alpha >= beta) {
        storeKiller(ply, move);
        break;
      }
    }

    const flag =
      value <= alphaOrig ? "upper" : value >= betaOrig ? "lower" : "exact";
    ttStore(hash, depth, value, flag, bestMove);
    return { score: value, move: bestMove };
  }

  let value = Infinity;
  for (let index = 0; index < moves.length; index += 1) {
    const move = moves[index];
    const tactical =
      createsMetaWin(state, move, state.currentPlayer) ||
      createsBoardWin(state, move, state.currentPlayer) ||
      blocksImmediateLoss(state, move, state.currentPlayer);
    const next = simulateMove(state, move, depth + index);
    const nextHash = updateHash(hash, state, move, state.currentPlayer, next);

    let result;
    if (index >= 4 && depth >= 3 && !tactical) {
      result = minimax(
        next,
        depth - 2,
        Math.max(alpha, beta - 1),
        beta,
        true,
        rootPlayer,
        ctx,
        nextHash,
        ply + 1,
      );
      if (result.aborted) return result;
      if (result.score < beta) {
        result = minimax(
          next,
          depth - 1,
          alpha,
          beta,
          true,
          rootPlayer,
          ctx,
          nextHash,
          ply + 1,
        );
      }
    } else {
      result = minimax(
        next,
        depth - 1,
        alpha,
        beta,
        true,
        rootPlayer,
        ctx,
        nextHash,
        ply + 1,
      );
    }

    if (result.aborted) return result;
    if (result.score < value) {
      value = result.score;
      bestMove = move;
    }
    beta = Math.min(beta, value);
    if (alpha >= beta) {
      storeKiller(ply, move);
      break;
    }
  }

  const flag =
    value <= alphaOrig ? "upper" : value >= betaOrig ? "lower" : "exact";
  ttStore(hash, depth, value, flag, bestMove);
  return { score: value, move: bestMove };
}

const OPENING_BOOK = {
  null: 4,
  "4:4": 0,
  "4:0": 4,
  "4:2": 4,
  "4:6": 4,
  "4:8": 4,
  "0:4": 4,
  "2:4": 4,
  "6:4": 4,
  "8:4": 4,
  "4:1": 0,
  "4:3": 0,
  "4:5": 2,
  "4:7": 6,
  "0:0": 4,
  "0:2": 4,
  "0:6": 4,
  "0:8": 4,
  "2:0": 4,
  "2:2": 4,
  "2:6": 4,
  "2:8": 4,
  "6:0": 4,
  "6:2": 4,
  "6:6": 4,
  "6:8": 4,
  "8:0": 4,
  "8:2": 4,
  "8:6": 4,
  "8:8": 4,
};

function getOpeningMove(state) {
  if (state.moveCount > 6) return null;
  const key = state.lastMove
    ? `${state.lastMove.board}:${state.lastMove.cell}`
    : "null";
  const preferredCell = OPENING_BOOK[key];
  if (preferredCell === undefined) return null;

  const candidateBoards =
    state.forcedBoard !== null
      ? [state.forcedBoard]
      : [CENTER, ...BOARD_CORNERS, 1, 3, 5, 7];

  for (const board of candidateBoards) {
    const target = state.boards[board];
    if (!target || target.winner) continue;
    if (!target.cells[preferredCell]) {
      return { board, cell: preferredCell };
    }
  }

  return null;
}

function chooseEasyMove(state) {
  const legal = getLegalMoves(state);
  if (!legal.length) return null;
  const player = state.currentPlayer;
  const wins = getImmediateWinningMoves(state, player);
  if (wins.length && Math.random() < 0.3) return randItem(wins);
  const blocks = getImmediateWinningMoves(state, opponentOf(player));
  if (blocks.length && Math.random() < 0.2) {
    const blockSet = new Set(blocks.map((move) => `${move.board}:${move.cell}`));
    const legalBlocks = legal.filter((move) => blockSet.has(`${move.board}:${move.cell}`));
    if (legalBlocks.length) return randItem(legalBlocks);
  }
  return randItem(legal);
}

function chooseMediumMove(state) {
  const legal = getLegalMoves(state);
  if (!legal.length) return null;
  const player = state.currentPlayer;
  const wins = getImmediateWinningMoves(state, player);
  if (wins.length) return randItem(wins);

  const blocks = getImmediateWinningMoves(state, opponentOf(player));
  if (blocks.length) {
    const blockSet = new Set(blocks.map((move) => `${move.board}:${move.cell}`));
    const legalBlocks = legal.filter((move) => blockSet.has(`${move.board}:${move.cell}`));
    if (legalBlocks.length) return randItem(legalBlocks);
  }

  const ordered = orderMoves(state, legal, player, 0);
  return randItem(ordered.slice(0, Math.min(4, ordered.length)));
}

function searchWithBudget(state, { maxDepth, deadline, aspiration = false }) {
  const legal = getLegalMoves(state);
  if (!legal.length) return null;

  let bestMove = legal[0];
  let prevScore = 0;
  const rootHash = computeHash(state);

  for (let depth = 2; depth <= maxDepth; depth += 1) {
    const runSearch = (alpha, beta) =>
      minimax(
        state,
        depth,
        alpha,
        beta,
        true,
        state.currentPlayer,
        {
          nodes: 0,
          aborted: false,
          shouldAbort: () => Date.now() >= deadline,
        },
        rootHash,
        0,
      );

    let alpha = -Infinity;
    let beta = Infinity;
    if (aspiration && depth > 2) {
      alpha = prevScore - 40;
      beta = prevScore + 40;
    }

    let result = runSearch(alpha, beta);
    if (result.aborted) break;

    if (aspiration && (result.score <= alpha || result.score >= beta)) {
      result = runSearch(-Infinity, Infinity);
      if (result.aborted) break;
    }

    if (result.move) {
      bestMove = result.move;
      prevScore = result.score;
    }
    if (Date.now() >= deadline) break;
  }

  return bestMove;
}

function resetSearchTables() {
  TT.clear();
  for (const entry of killers) {
    entry[0] = null;
    entry[1] = null;
  }
}

function chooseHardMove(state) {
  resetSearchTables();
  const legal = getLegalMoves(state);
  if (!legal.length) return null;
  const deadline = Date.now() + 90;
  return searchWithBudget(state, { maxDepth: 7, deadline, aspiration: false }) ?? legal[0];
}

function chooseMasterMove(state) {
  resetSearchTables();
  const legal = getLegalMoves(state);
  if (!legal.length) return null;

  const book = getOpeningMove(state);
  if (book) return book;

  const deadline = Date.now() + 200;
  return searchWithBudget(state, { maxDepth: 12, deadline, aspiration: true }) ?? legal[0];
}

export function getBotThinkingCells(state, difficulty = "medium") {
  if (!state || (difficulty !== "hard" && difficulty !== "master")) return [];
  const legal = getLegalMoves(state);
  if (!legal.length) return [];

  resetSearchTables();
  const hash = computeHash(state);
  const ordered = orderMoves(state, legal, state.currentPlayer, 0).slice(0, 15);
  const ctx = {
    nodes: 0,
    aborted: false,
    shouldAbort: () => false,
  };

  const scored = ordered.map((move) => {
    const next = simulateMove(state, move, 1);
    const nextHash = updateHash(hash, state, move, state.currentPlayer, next);
    const result = minimax(
      next,
      2,
      -Infinity,
      Infinity,
      false,
      state.currentPlayer,
      ctx,
      nextHash,
      1,
    );
    return { ...move, score: result.score };
  });

  return scored.sort((a, b) => b.score - a.score).slice(0, 3);
}

export function chooseBotMove(state, difficulty = "medium") {
  if (!state) return null;
  const legal = getLegalMoves(state);
  if (!legal.length) return null;

  if (difficulty === "easy") return chooseEasyMove(state);
  if (difficulty === "hard") return chooseHardMove(state);
  if (difficulty === "master") return chooseMasterMove(state);
  return chooseMediumMove(state);
}

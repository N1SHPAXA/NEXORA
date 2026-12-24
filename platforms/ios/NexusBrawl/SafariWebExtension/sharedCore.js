var NexusBrawlSharedCore = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // shared/brawlCore.ts
  var brawlCore_exports = {};
  __export(brawlCore_exports, {
    CHESS_TIME_CONTROLS: () => CHESS_TIME_CONTROLS,
    NO_TIME_CONTROL: () => NO_TIME_CONTROL,
    OFFICIAL_NEXUS_BOT_SPECS: () => OFFICIAL_NEXUS_BOT_SPECS,
    PIECE_VALUES: () => PIECE_VALUES,
    TIMED_CHESS_CONTROLS: () => TIMED_CHESS_CONTROLS,
    applyMove: () => applyMove,
    buildPgn: () => buildPgn,
    cloneChessState: () => cloneChessState,
    coordToSquare: () => coordToSquare,
    createInitialChessState: () => createInitialChessState,
    evaluateTerminalState: () => evaluateTerminalState,
    fenToState: () => fenToState,
    findKing: () => findKing,
    findLegalMove: () => findLegalMove,
    generateLegalMoves: () => generateLegalMoves,
    getCapturedAndMaterial: () => getCapturedAndMaterial,
    getOfficialBotSpecById: () => getOfficialBotSpecById,
    getPositionKey: () => getPositionKey,
    getTimeControlPreset: () => getTimeControlPreset,
    isInCheck: () => isInCheck,
    isInsufficientMaterial: () => isInsufficientMaterial,
    isSquareAttacked: () => isSquareAttacked,
    mapBotStyleToPersonality: () => mapBotStyleToPersonality,
    moveToUci: () => moveToUci,
    parsePgn: () => parsePgn,
    parseUciMove: () => parseUciMove,
    squareToCoord: () => squareToCoord,
    stateToFen: () => stateToFen,
    toAlgebraic: () => toAlgebraic,
    validateChessPosition: () => validateChessPosition,
    visualGridToFen: () => visualGridToFen
  });

  // shared/chessRules.ts
  var TIMED_CHESS_CONTROLS = [
    { id: "1+0", label: "1+0", category: "bullet", initialSec: 60, incrementSec: 0 },
    { id: "2+1", label: "2+1", category: "bullet", initialSec: 120, incrementSec: 1 },
    { id: "3+0", label: "3+0", category: "blitz", initialSec: 180, incrementSec: 0 },
    { id: "3+2", label: "3+2", category: "blitz", initialSec: 180, incrementSec: 2 },
    { id: "5+0", label: "5+0", category: "blitz", initialSec: 300, incrementSec: 0 },
    { id: "5+3", label: "5+3", category: "blitz", initialSec: 300, incrementSec: 3 },
    { id: "10+0", label: "10+0", category: "rapid", initialSec: 600, incrementSec: 0 },
    { id: "10+5", label: "10+5", category: "rapid", initialSec: 600, incrementSec: 5 },
    { id: "15+10", label: "15+10", category: "rapid", initialSec: 900, incrementSec: 10 },
    { id: "30+0", label: "30+0", category: "classical", initialSec: 1800, incrementSec: 0 }
  ];
  var NO_TIME_CONTROL = {
    id: "untimed",
    label: "No Time",
    category: "untimed",
    initialSec: 0,
    incrementSec: 0,
    untimed: true
  };
  var CHESS_TIME_CONTROLS = [
    ...TIMED_CHESS_CONTROLS,
    NO_TIME_CONTROL
  ];
  function getTimeControlPreset(id) {
    return CHESS_TIME_CONTROLS.find((t) => t.id === id) || TIMED_CHESS_CONTROLS[4];
  }
  var PIECE_VALUES = {
    p: 100,
    n: 320,
    b: 335,
    r: 500,
    q: 900,
    k: 2e4
  };
  var FILES = "abcdefgh";
  function squareToCoord(sq) {
    if (!/^[a-h][1-8]$/.test(sq)) return null;
    const fc = FILES.indexOf(sq[0]);
    const fr = 8 - Number(sq[1]);
    return [fr, fc];
  }
  function coordToSquare(r, c) {
    return `${FILES[c]}${8 - r}`;
  }
  function moveToUci(m) {
    return `${coordToSquare(m.fr, m.fc)}${coordToSquare(m.tr, m.tc)}${m.promo || ""}`;
  }
  function createInitialChessState() {
    const back = ["r", "n", "b", "q", "k", "b", "n", "r"];
    const board = Array.from({ length: 8 }, () => Array(8).fill(null));
    for (let c = 0; c < 8; c++) {
      board[0][c] = { color: "b", type: back[c] };
      board[1][c] = { color: "b", type: "p" };
      board[6][c] = { color: "w", type: "p" };
      board[7][c] = { color: "w", type: back[c] };
    }
    return {
      board,
      turn: "w",
      castling: { wK: true, wQ: true, bK: true, bQ: true },
      epSquare: null,
      halfmove: 0,
      fullmove: 1
    };
  }
  function cloneChessState(st) {
    return {
      board: st.board.map((row) => row.map((cell) => cell ? { ...cell } : null)),
      turn: st.turn,
      castling: { ...st.castling },
      epSquare: st.epSquare ? [st.epSquare[0], st.epSquare[1]] : null,
      halfmove: st.halfmove,
      fullmove: st.fullmove
    };
  }
  function stateToFen(st) {
    const rows = [];
    for (let r = 0; r < 8; r++) {
      let rowStr = "";
      let empty = 0;
      for (let c = 0; c < 8; c++) {
        const p = st.board[r][c];
        if (!p) {
          empty += 1;
        } else {
          if (empty > 0) {
            rowStr += String(empty);
            empty = 0;
          }
          rowStr += p.color === "w" ? p.type.toUpperCase() : p.type;
        }
      }
      if (empty > 0) rowStr += String(empty);
      rows.push(rowStr);
    }
    const cast = (st.castling.wK ? "K" : "") + (st.castling.wQ ? "Q" : "") + (st.castling.bK ? "k" : "") + (st.castling.bQ ? "q" : "") || "-";
    const ep = st.epSquare ? coordToSquare(st.epSquare[0], st.epSquare[1]) : "-";
    return `${rows.join("/")} ${st.turn} ${cast} ${ep} ${st.halfmove} ${st.fullmove}`;
  }
  function fenToState(fen) {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 4) return null;
    const [boardStr, turnStr, castStr, epStr, halfStr, fullStr] = parts;
    const rows = boardStr.split("/");
    if (rows.length !== 8) return null;
    const board = Array.from({ length: 8 }, () => Array(8).fill(null));
    for (let r = 0; r < 8; r++) {
      let c = 0;
      for (const ch of rows[r]) {
        if (/[1-8]/.test(ch)) {
          c += Number(ch);
        } else {
          const lower = ch.toLowerCase();
          if (!["p", "n", "b", "r", "q", "k"].includes(lower) || c >= 8) return null;
          board[r][c] = {
            color: ch === ch.toUpperCase() ? "w" : "b",
            type: lower
          };
          c += 1;
        }
      }
      if (c !== 8) return null;
    }
    const turn = turnStr === "b" ? "b" : "w";
    const castling = {
      wK: castStr.includes("K"),
      wQ: castStr.includes("Q"),
      bK: castStr.includes("k"),
      bQ: castStr.includes("q")
    };
    const epSquare = epStr !== "-" ? squareToCoord(epStr) : null;
    const halfmove = Math.max(0, Number.parseInt(halfStr || "0", 10) || 0);
    const fullmove = Math.max(1, Number.parseInt(fullStr || "1", 10) || 1);
    return { board, turn, castling, epSquare, halfmove, fullmove };
  }
  function isSquareAttacked(board, r, c, byColor) {
    const pawnDir = byColor === "w" ? 1 : -1;
    for (const dc of [-1, 1]) {
      const pr = r + pawnDir;
      const pc = c + dc;
      if (pr >= 0 && pr < 8 && pc >= 0 && pc < 8) {
        const p = board[pr][pc];
        if (p && p.color === byColor && p.type === "p") return true;
      }
    }
    const knightSteps = [
      [-2, -1],
      [-2, 1],
      [-1, -2],
      [-1, 2],
      [1, -2],
      [1, 2],
      [2, -1],
      [2, 1]
    ];
    for (const [dr, dc] of knightSteps) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = board[nr][nc];
        if (p && p.color === byColor && p.type === "n") return true;
      }
    }
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const kr = r + dr;
        const kc = c + dc;
        if (kr >= 0 && kr < 8 && kc >= 0 && kc < 8) {
          const p = board[kr][kc];
          if (p && p.color === byColor && p.type === "k") return true;
        }
      }
    }
    const rookDirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (const [dr, dc] of rookDirs) {
      let nr = r + dr;
      let nc = c + dc;
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = board[nr][nc];
        if (p) {
          if (p.color === byColor && (p.type === "r" || p.type === "q")) return true;
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
    const bishopDirs = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
    for (const [dr, dc] of bishopDirs) {
      let nr = r + dr;
      let nc = c + dc;
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = board[nr][nc];
        if (p) {
          if (p.color === byColor && (p.type === "b" || p.type === "q")) return true;
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
    return false;
  }
  function findKing(board, color) {
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (p && p.color === color && p.type === "k") return [r, c];
      }
    }
    return null;
  }
  function isInCheck(board, color) {
    const k = findKing(board, color);
    if (!k) return false;
    return isSquareAttacked(board, k[0], k[1], color === "w" ? "b" : "w");
  }
  function applyMove(st, m) {
    const next = cloneChessState(st);
    const piece = next.board[m.fr][m.fc];
    const captured = next.board[m.tr][m.tc];
    next.board[m.fr][m.fc] = null;
    if (m.enPassant) {
      next.board[m.fr][m.tc] = null;
    }
    next.board[m.tr][m.tc] = m.promo ? { color: piece.color, type: m.promo } : piece;
    if (m.castle === "K") {
      next.board[m.fr][5] = next.board[m.fr][7];
      next.board[m.fr][7] = null;
    } else if (m.castle === "Q") {
      next.board[m.fr][3] = next.board[m.fr][0];
      next.board[m.fr][0] = null;
    }
    if (piece.type === "k") {
      if (piece.color === "w") {
        next.castling.wK = false;
        next.castling.wQ = false;
      } else {
        next.castling.bK = false;
        next.castling.bQ = false;
      }
    }
    if (piece.type === "r") {
      if (m.fr === 7 && m.fc === 0) next.castling.wQ = false;
      if (m.fr === 7 && m.fc === 7) next.castling.wK = false;
      if (m.fr === 0 && m.fc === 0) next.castling.bQ = false;
      if (m.fr === 0 && m.fc === 7) next.castling.bK = false;
    }
    if (captured?.type === "r") {
      if (m.tr === 7 && m.tc === 0) next.castling.wQ = false;
      if (m.tr === 7 && m.tc === 7) next.castling.wK = false;
      if (m.tr === 0 && m.tc === 0) next.castling.bQ = false;
      if (m.tr === 0 && m.tc === 7) next.castling.bK = false;
    }
    if (piece.type === "p" && Math.abs(m.tr - m.fr) === 2) {
      next.epSquare = [(m.fr + m.tr) / 2, m.fc];
    } else {
      next.epSquare = null;
    }
    next.halfmove = piece.type === "p" || captured || m.enPassant ? 0 : st.halfmove + 1;
    if (st.turn === "b") next.fullmove = st.fullmove + 1;
    next.turn = st.turn === "w" ? "b" : "w";
    return next;
  }
  var PROMOS = ["q", "r", "b", "n"];
  function generateLegalMoves(st) {
    const pseudo = [];
    const color = st.turn;
    const opp = color === "w" ? "b" : "w";
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = st.board[r][c];
        if (!p || p.color !== color) continue;
        if (p.type === "p") {
          const dir = color === "w" ? -1 : 1;
          const startRow = color === "w" ? 6 : 1;
          const promoRow = color === "w" ? 0 : 7;
          const r1 = r + dir;
          if (r1 >= 0 && r1 < 8 && !st.board[r1][c]) {
            if (r1 === promoRow) {
              for (const promo of PROMOS) {
                pseudo.push({ fr: r, fc: c, tr: r1, tc: c, promo });
              }
            } else {
              pseudo.push({ fr: r, fc: c, tr: r1, tc: c });
              const r2 = r + dir * 2;
              if (r === startRow && !st.board[r2][c]) {
                pseudo.push({ fr: r, fc: c, tr: r2, tc: c });
              }
            }
          }
          for (const dc of [-1, 1]) {
            const nc = c + dc;
            if (nc < 0 || nc >= 8 || r1 < 0 || r1 >= 8) continue;
            const target = st.board[r1][nc];
            if (target && target.color === opp) {
              if (r1 === promoRow) {
                for (const promo of PROMOS) {
                  pseudo.push({ fr: r, fc: c, tr: r1, tc: nc, promo });
                }
              } else {
                pseudo.push({ fr: r, fc: c, tr: r1, tc: nc });
              }
            } else if (st.epSquare && st.epSquare[0] === r1 && st.epSquare[1] === nc) {
              pseudo.push({ fr: r, fc: c, tr: r1, tc: nc, enPassant: true });
            }
          }
        } else if (p.type === "n") {
          for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
            const nr = r + dr;
            const nc = c + dc;
            if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
              const t = st.board[nr][nc];
              if (!t || t.color === opp) pseudo.push({ fr: r, fc: c, tr: nr, tc: nc });
            }
          }
        } else if (p.type === "b" || p.type === "r" || p.type === "q") {
          const dirs = [];
          if (p.type === "b" || p.type === "q") dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
          if (p.type === "r" || p.type === "q") dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
          for (const [dr, dc] of dirs) {
            let nr = r + dr;
            let nc = c + dc;
            while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
              const t = st.board[nr][nc];
              if (!t) {
                pseudo.push({ fr: r, fc: c, tr: nr, tc: nc });
              } else {
                if (t.color === opp) pseudo.push({ fr: r, fc: c, tr: nr, tc: nc });
                break;
              }
              nr += dr;
              nc += dc;
            }
          }
        } else if (p.type === "k") {
          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              if (dr === 0 && dc === 0) continue;
              const nr = r + dr;
              const nc = c + dc;
              if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
                const t = st.board[nr][nc];
                if (!t || t.color === opp) pseudo.push({ fr: r, fc: c, tr: nr, tc: nc });
              }
            }
          }
          if (!isInCheck(st.board, color)) {
            const homeRow = color === "w" ? 7 : 0;
            if (r === homeRow && c === 4) {
              const canK = color === "w" ? st.castling.wK : st.castling.bK;
              const canQ = color === "w" ? st.castling.wQ : st.castling.bQ;
              if (canK && !st.board[homeRow][5] && !st.board[homeRow][6] && st.board[homeRow][7]?.type === "r" && st.board[homeRow][7]?.color === color && !isSquareAttacked(st.board, homeRow, 5, opp) && !isSquareAttacked(st.board, homeRow, 6, opp)) {
                pseudo.push({ fr: homeRow, fc: 4, tr: homeRow, tc: 6, castle: "K" });
              }
              if (canQ && !st.board[homeRow][1] && !st.board[homeRow][2] && !st.board[homeRow][3] && st.board[homeRow][0]?.type === "r" && st.board[homeRow][0]?.color === color && !isSquareAttacked(st.board, homeRow, 3, opp) && !isSquareAttacked(st.board, homeRow, 2, opp)) {
                pseudo.push({ fr: homeRow, fc: 4, tr: homeRow, tc: 2, castle: "Q" });
              }
            }
          }
        }
      }
    }
    return pseudo.filter((m) => {
      const next = applyMove(st, m);
      return !isInCheck(next.board, color);
    });
  }
  function parseUciMove(st, uci) {
    const clean = uci.trim().toLowerCase();
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(clean)) return null;
    const from = squareToCoord(clean.slice(0, 2));
    const to = squareToCoord(clean.slice(2, 4));
    const promo = clean[4];
    if (!from || !to) return null;
    const legal = generateLegalMoves(st);
    return legal.find(
      (m) => m.fr === from[0] && m.fc === from[1] && m.tr === to[0] && m.tc === to[1] && (m.promo || "") === (promo || "")
    ) || null;
  }
  function findLegalMove(st, candidate) {
    const legal = generateLegalMoves(st);
    return legal.find(
      (m) => m.fr === candidate.fr && m.fc === candidate.fc && m.tr === candidate.tr && m.tc === candidate.tc && (m.promo || "") === (candidate.promo || "")
    ) || null;
  }
  function getPositionKey(st) {
    const rows = [];
    for (let r = 0; r < 8; r++) {
      let rowStr = "";
      let empty = 0;
      for (let c = 0; c < 8; c++) {
        const p = st.board[r][c];
        if (!p) {
          empty += 1;
        } else {
          if (empty > 0) {
            rowStr += String(empty);
            empty = 0;
          }
          rowStr += p.color === "w" ? p.type.toUpperCase() : p.type;
        }
      }
      if (empty > 0) rowStr += String(empty);
      rows.push(rowStr);
    }
    const cast = (st.castling.wK ? "K" : "") + (st.castling.wQ ? "Q" : "") + (st.castling.bK ? "k" : "") + (st.castling.bQ ? "q" : "") || "-";
    let ep = "-";
    if (st.epSquare) {
      const [er, ec] = st.epSquare;
      const pawnRow = st.turn === "w" ? er + 1 : er - 1;
      const canEpCapture = ec > 0 && st.board[pawnRow]?.[ec - 1]?.color === st.turn && st.board[pawnRow]?.[ec - 1]?.type === "p" || ec < 7 && st.board[pawnRow]?.[ec + 1]?.color === st.turn && st.board[pawnRow]?.[ec + 1]?.type === "p";
      if (canEpCapture) {
        ep = `${FILES[ec]}${8 - er}`;
      }
    }
    return `${rows.join("/")} ${st.turn} ${cast} ${ep}`;
  }
  function isInsufficientMaterial(board) {
    const wMinors = [];
    const bMinors = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (!p || p.type === "k") continue;
        if (p.type === "p" || p.type === "r" || p.type === "q") return false;
        const entry = { type: p.type, sqColor: (r + c) % 2 };
        if (p.color === "w") wMinors.push(entry);
        else bMinors.push(entry);
      }
    }
    const total = wMinors.length + bMinors.length;
    if (total <= 1) return true;
    if (wMinors.length === 1 && bMinors.length === 1 && wMinors[0].type === "b" && bMinors[0].type === "b" && wMinors[0].sqColor === bMinors[0].sqColor) {
      return true;
    }
    return false;
  }
  function evaluateTerminalState(st, posCounts) {
    const legal = generateLegalMoves(st);
    const inCheck = isInCheck(st.board, st.turn);
    if (legal.length === 0) {
      if (inCheck) {
        const winner = st.turn === "w" ? "b" : "w";
        return {
          over: true,
          termination: "checkmate",
          winnerColor: winner,
          result: winner === "w" ? "1-0" : "0-1",
          label: `Checkmate \u2014 ${winner === "w" ? "White" : "Black"} wins`
        };
      }
      return {
        over: true,
        termination: "stalemate",
        winnerColor: null,
        result: "1/2-1/2",
        label: "Draw by Stalemate"
      };
    }
    if (isInsufficientMaterial(st.board)) {
      return {
        over: true,
        termination: "insufficient_material",
        winnerColor: null,
        result: "1/2-1/2",
        label: "Draw \u2014 Insufficient Material"
      };
    }
    const key = getPositionKey(st);
    if ((posCounts[key] || 0) >= 3) {
      return {
        over: true,
        termination: "threefold",
        winnerColor: null,
        result: "1/2-1/2",
        label: "Draw \u2014 Threefold Repetition"
      };
    }
    if (st.halfmove >= 100) {
      return {
        over: true,
        termination: "fifty_move",
        winnerColor: null,
        result: "1/2-1/2",
        label: "Draw \u2014 50-Move Rule"
      };
    }
    return {
      over: false,
      termination: null,
      winnerColor: null,
      result: null,
      label: null
    };
  }
  function getCapturedAndMaterial(board) {
    const starting = { q: 1, r: 2, b: 2, n: 2, p: 8 };
    const wCount = { q: 0, r: 0, b: 0, n: 0, p: 0 };
    const bCount = { q: 0, r: 0, b: 0, n: 0, p: 0 };
    let wScore = 0;
    let bScore = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (!p || p.type === "k") continue;
        if (p.color === "w") {
          wCount[p.type] += 1;
          wScore += PIECE_VALUES[p.type];
        } else {
          bCount[p.type] += 1;
          bScore += PIECE_VALUES[p.type];
        }
      }
    }
    const order = ["q", "r", "b", "n", "p"];
    const capturedByWhite = [];
    const capturedByBlack = [];
    for (const t of order) {
      for (let i = 0; i < Math.max(0, starting[t] - bCount[t]); i++) capturedByWhite.push(t);
      for (let i = 0; i < Math.max(0, starting[t] - wCount[t]); i++) capturedByBlack.push(t);
    }
    return {
      capturedByWhite,
      capturedByBlack,
      whiteAdvantage: Math.round((wScore - bScore) / 100)
    };
  }
  function toAlgebraic(st, m, next) {
    const oppMoves = generateLegalMoves(next);
    const inChk = isInCheck(next.board, next.turn);
    const suffix = oppMoves.length === 0 && inChk ? "#" : inChk ? "+" : "";
    if (m.castle === "K") return `O-O${suffix}`;
    if (m.castle === "Q") return `O-O-O${suffix}`;
    const piece = st.board[m.fr][m.fc];
    const capture = Boolean(st.board[m.tr][m.tc] || m.enPassant);
    let disambig = "";
    if (piece.type !== "p") {
      const peers = generateLegalMoves(st).filter(
        (other) => other.tr === m.tr && other.tc === m.tc && (other.fr !== m.fr || other.fc !== m.fc) && st.board[other.fr][other.fc]?.type === piece.type && st.board[other.fr][other.fc]?.color === piece.color
      );
      if (peers.length > 0) {
        const sameFile = peers.some((p) => p.fc === m.fc);
        const sameRank = peers.some((p) => p.fr === m.fr);
        if (!sameFile) disambig = FILES[m.fc];
        else if (!sameRank) disambig = String(8 - m.fr);
        else disambig = `${FILES[m.fc]}${8 - m.fr}`;
      }
    }
    const pChar = piece.type === "p" ? capture ? FILES[m.fc] : "" : piece.type.toUpperCase();
    const dest = `${FILES[m.tc]}${8 - m.tr}`;
    const promo = m.promo ? `=${m.promo.toUpperCase()}` : "";
    return `${pChar}${disambig}${capture ? "x" : ""}${dest}${promo}${suffix}`;
  }
  function buildPgn(params) {
    const dateStr = (params.dateIso || (/* @__PURE__ */ new Date()).toISOString()).slice(0, 10).replace(/-/g, ".");
    const headers = [
      `[Event "${params.event || "NEXORA \u2014 CHESS VOID"}"]`,
      `[Site "NEXORA"]`,
      `[Date "${dateStr}"]`,
      `[White "${params.whiteName.replace(/"/g, "")}"]`,
      `[Black "${params.blackName.replace(/"/g, "")}"]`,
      `[Result "${params.result}"]`,
      params.timeControl ? `[TimeControl "${params.timeControl}"]` : null,
      params.initialFen ? `[SetUp "1"]` : null,
      params.initialFen ? `[FEN "${params.initialFen}"]` : null
    ].filter(Boolean);
    const pairs = [];
    for (let i = 0; i < params.movesSan.length; i += 2) {
      const moveNum = Math.floor(i / 2) + 1;
      const w = params.movesSan[i];
      const b = params.movesSan[i + 1];
      pairs.push(b ? `${moveNum}. ${w} ${b}` : `${moveNum}. ${w}`);
    }
    pairs.push(params.result);
    return `${headers.join("\n")}

${pairs.join(" ")}`;
  }
  function normalizeSanToken(raw) {
    return raw.replace(/[+#!?]+$/g, "").replace(/0-0-0/g, "O-O-O").replace(/0-0/g, "O-O");
  }
  function parsePgn(pgnText) {
    const headers = {};
    const lines = pgnText.split(/\r?\n/);
    const moveLines = [];
    for (const line of lines) {
      const trimmed = line.trim();
      const headerMatch = trimmed.match(/^\[([A-Za-z0-9_]+)\s+"(.*)"\]$/);
      if (headerMatch) {
        headers[headerMatch[1]] = headerMatch[2];
      } else if (trimmed.length > 0) {
        moveLines.push(trimmed);
      }
    }
    const startFen = headers.FEN && fenToState(headers.FEN) ? headers.FEN : "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    const initialState = fenToState(startFen) || createInitialChessState();
    let body = moveLines.join(" ");
    body = body.replace(/\{[^}]*\}/g, " ");
    let prevLen = -1;
    while (body.length !== prevLen) {
      prevLen = body.length;
      body = body.replace(/\([^()]*\)/g, " ");
    }
    body = body.replace(/\$\d+/g, " ");
    const rawTokens = body.split(/\s+/).map((t) => t.trim()).filter(Boolean).filter((t) => !/^\d+\.+$/.test(t)).filter((t) => !["1-0", "0-1", "1/2-1/2", "*"].includes(t)).map((t) => t.replace(/^\d+\.+/, ""));
    const plies = [];
    let cursor = initialState;
    for (const tok of rawTokens) {
      if (!tok) continue;
      const cleanTarget = normalizeSanToken(tok);
      const legal = generateLegalMoves(cursor);
      let matchedMove = null;
      let matchedSan = "";
      let matchedNext = null;
      for (const m of legal) {
        const next = applyMove(cursor, m);
        const san = toAlgebraic(cursor, m, next);
        if (san === tok || normalizeSanToken(san) === cleanTarget) {
          matchedMove = m;
          matchedSan = san;
          matchedNext = next;
          break;
        }
      }
      if (!matchedMove || !matchedNext) {
        return {
          headers,
          startFen,
          initialState,
          plies,
          error: `Could not parse move "${tok}" at ply ${plies.length + 1}.`
        };
      }
      plies.push({
        ply: plies.length + 1,
        san: matchedSan,
        uci: moveToUci(matchedMove),
        move: matchedMove,
        stateBefore: cursor,
        stateAfter: matchedNext,
        fenAfter: stateToFen(matchedNext)
      });
      cursor = matchedNext;
    }
    return {
      headers,
      startFen,
      initialState,
      plies
    };
  }

  // shared/chessBotCatalog.ts
  var OFFICIAL_NEXUS_BOT_SPECS = [
    { id: "bot_rookie_400", name: "THE ROOKIE", title: "Lv.1", rating: 400, tier: "Beginner", style: "Casual", skillLevel: 0, limitStrengthElo: 1320, moveTimeMs: 120, maxDepth: 1, blunderRate: 0.45, contempt: 0 },
    { id: "bot_brie_520", name: "Brie Spark", rating: 520, tier: "Beginner", style: "Aggressive", skillLevel: 0, limitStrengthElo: 1320, moveTimeMs: 140, maxDepth: 1, blunderRate: 0.38, contempt: 10 },
    { id: "bot_milo_620", name: "Milo Drift", rating: 620, tier: "Beginner", style: "Tactical", skillLevel: 1, limitStrengthElo: 1320, moveTimeMs: 150, maxDepth: 2, blunderRate: 0.31, contempt: 15 },
    { id: "bot_tara_700", name: "Tara Bloom", rating: 700, tier: "Beginner", style: "Solid", skillLevel: 1, limitStrengthElo: 1320, moveTimeMs: 165, maxDepth: 2, blunderRate: 0.25, contempt: 0 },
    { id: "bot_oscar_800", name: "Oscar Shield", rating: 800, tier: "Casual", style: "Solid", skillLevel: 2, limitStrengthElo: 1320, moveTimeMs: 185, maxDepth: 2, blunderRate: 0.2, contempt: 5 },
    { id: "bot_nyx_900", name: "Nyx Ember", rating: 900, tier: "Casual", style: "Gambiteer", skillLevel: 2, limitStrengthElo: 1320, moveTimeMs: 200, maxDepth: 3, blunderRate: 0.16, contempt: 20 },
    { id: "bot_knox_1000", name: "Knox Bastion", rating: 1e3, tier: "Casual", style: "Positional", skillLevel: 3, limitStrengthElo: 1320, moveTimeMs: 220, maxDepth: 3, blunderRate: 0.12, contempt: 0 },
    { id: "bot_tactician_1150", name: "THE TACTICIAN", rating: 1150, tier: "Intermediate", style: "Tactical", skillLevel: 4, limitStrengthElo: 1320, moveTimeMs: 240, maxDepth: 4, blunderRate: 0.08, contempt: 15 },
    { id: "bot_vera_1280", name: "Vera Vale", rating: 1280, tier: "Intermediate", style: "Endgame Mastery", skillLevel: 5, limitStrengthElo: 1320, moveTimeMs: 255, maxDepth: 5, blunderRate: 0.03, contempt: -10 },
    { id: "bot_ryder_1400", name: "Ryder Storm", rating: 1400, tier: "Intermediate", style: "Aggressive", skillLevel: 6, limitStrengthElo: 1400, moveTimeMs: 280, maxDepth: 7, blunderRate: 0, contempt: 20 },
    { id: "bot_iris_1520", name: "Iris Solis", rating: 1520, tier: "Advanced", style: "Positional", skillLevel: 8, limitStrengthElo: 1520, moveTimeMs: 300, maxDepth: 8, blunderRate: 0, contempt: 0 },
    { id: "bot_dante_1660", name: "Dante Vex", rating: 1660, tier: "Advanced", style: "Gambiteer", skillLevel: 10, limitStrengthElo: 1660, moveTimeMs: 330, maxDepth: 9, blunderRate: 0, contempt: 25 },
    { id: "bot_strategist_1800", name: "THE STRATEGIST", rating: 1800, tier: "Advanced", style: "Solid", skillLevel: 12, limitStrengthElo: 1800, moveTimeMs: 360, maxDepth: 11, blunderRate: 0, contempt: 0 },
    { id: "bot_hunter_1950", name: "THE HUNTER", rating: 1950, tier: "Expert", style: "Aggressive", skillLevel: 13, limitStrengthElo: 1950, moveTimeMs: 390, maxDepth: 12, blunderRate: 0, contempt: 18 },
    { id: "bot_orion_2060", name: "Orion Flux", rating: 2060, tier: "Expert", style: "Hypermodern", skillLevel: 14, limitStrengthElo: 2060, moveTimeMs: 420, maxDepth: 12, blunderRate: 0, contempt: 10 },
    { id: "bot_korsakov_2200", name: "V. Korsakov", title: "NM", rating: 2200, tier: "Expert", style: "Positional", skillLevel: 15, limitStrengthElo: 2200, moveTimeMs: 460, maxDepth: 13, blunderRate: 0, contempt: 5 },
    { id: "bot_aria_2340", name: "Aria Chen", title: "FM", rating: 2340, tier: "Master", style: "Tactical", skillLevel: 16, limitStrengthElo: 2340, moveTimeMs: 500, maxDepth: 13, blunderRate: 0, contempt: 15 },
    { id: "bot_viktor_2460", name: "Viktor Novak", title: "IM", rating: 2460, tier: "Master", style: "Aggressive", skillLevel: 17, limitStrengthElo: 2460, moveTimeMs: 540, maxDepth: 14, blunderRate: 0, contempt: 20 },
    { id: "bot_elena_2600", name: "Elena Vance", title: "GM", rating: 2600, tier: "Master", style: "Endgame Mastery", skillLevel: 18, limitStrengthElo: 2600, moveTimeMs: 590, maxDepth: 14, blunderRate: 0, contempt: 5 },
    { id: "bot_grandmaster_2760", name: "THE GRANDMASTER", title: "GM", rating: 2760, tier: "Grandmaster", style: "Solid", skillLevel: 19, limitStrengthElo: 2760, moveTimeMs: 680, maxDepth: 15, blunderRate: 0, contempt: 10 },
    { id: "bot_chronos_2950", name: "Chronos Engine", title: "GM", rating: 2950, tier: "Grandmaster", style: "Tactical", skillLevel: 20, limitStrengthElo: 2950, moveTimeMs: 800, maxDepth: 16, blunderRate: 0, contempt: 15 },
    { id: "bot_aegis_3120", name: "Aegis Sentinel", title: "ELITE", rating: 3120, tier: "Elite", style: "Solid", skillLevel: 20, limitStrengthElo: 3120, moveTimeMs: 920, maxDepth: 17, blunderRate: 0, contempt: 15 },
    { id: "bot_nexus_prime_3200", name: "NEXORA PRIME", title: "VOID", rating: 3200, tier: "Elite", style: "Hypermodern", skillLevel: 20, limitStrengthElo: 3200, moveTimeMs: 1100, maxDepth: 18, blunderRate: 0, contempt: 20 },
    { id: "bot_void_king_3500", name: "THE VOID KING", title: "FINAL BOSS", rating: 3500, tier: "FINAL BOSS", style: "Omniscient", isFinalBoss: true, skillLevel: 20, limitStrengthElo: 3500, moveTimeMs: 1650, maxDepth: 22, blunderRate: 0, contempt: 25 },
    { id: "bot_infinit", name: "\u221E INFINIT", title: "ULTIMATE", rating: 0, tier: "ULTIMATE", style: "Omniscient", isInfinit: true, isUnrated: true, skillLevel: 20, limitStrengthElo: 3500, moveTimeMs: 3e3, maxDepth: 0, blunderRate: 0, contempt: 0 }
  ];
  function getOfficialBotSpecById(id) {
    if (id) {
      const found = OFFICIAL_NEXUS_BOT_SPECS.find((b) => b.id === id);
      if (found) return found;
    }
    return OFFICIAL_NEXUS_BOT_SPECS.find((b) => b.id === "bot_strategist_1800");
  }
  function mapBotStyleToPersonality(style) {
    switch (style) {
      case "Aggressive":
      case "Gambiteer":
        return "aggressive";
      case "Tactical":
        return "tactical";
      case "Positional":
      case "Hypermodern":
        return "positional";
      case "Solid":
        return "defensive";
      case "Endgame Mastery":
        return "endgame_specialist";
      default:
        return "balanced";
    }
  }

  // src/engine/fenValidator.ts
  var PIECE_TO_FEN = {
    p: "p",
    n: "n",
    b: "b",
    r: "r",
    q: "q",
    k: "k"
  };
  function visualGridToFen(visualGrid, orientation, turn = "w") {
    if (!Array.isArray(visualGrid) || visualGrid.length !== 8) return null;
    const whiteGrid = Array.from({ length: 8 }, () => Array(8).fill(null));
    for (let vr = 0; vr < 8; vr++) {
      if (!Array.isArray(visualGrid[vr]) || visualGrid[vr].length !== 8) return null;
      for (let vc = 0; vc < 8; vc++) {
        const r = orientation === "w" ? vr : 7 - vr;
        const c = orientation === "w" ? vc : 7 - vc;
        whiteGrid[r][c] = visualGrid[vr][vc];
      }
    }
    const ranks = [];
    for (let r = 0; r < 8; r++) {
      let empty = 0;
      let rankStr = "";
      for (let c = 0; c < 8; c++) {
        const piece = whiteGrid[r][c];
        if (!piece) {
          empty += 1;
        } else {
          if (empty > 0) {
            rankStr += String(empty);
            empty = 0;
          }
          const ch = PIECE_TO_FEN[piece.type];
          rankStr += piece.color === "w" ? ch.toUpperCase() : ch;
        }
      }
      if (empty > 0) rankStr += String(empty);
      ranks.push(rankStr);
    }
    let castling = "";
    const wk = whiteGrid[7][4];
    const bk = whiteGrid[0][4];
    if (wk?.color === "w" && wk.type === "k") {
      if (whiteGrid[7][7]?.color === "w" && whiteGrid[7][7]?.type === "r") castling += "K";
      if (whiteGrid[7][0]?.color === "w" && whiteGrid[7][0]?.type === "r") castling += "Q";
    }
    if (bk?.color === "b" && bk.type === "k") {
      if (whiteGrid[0][7]?.color === "b" && whiteGrid[0][7]?.type === "r") castling += "k";
      if (whiteGrid[0][0]?.color === "b" && whiteGrid[0][0]?.type === "r") castling += "q";
    }
    if (!castling) castling = "-";
    return `${ranks.join("/")} ${turn} ${castling} - 0 1`;
  }
  function validateChessPosition(fen) {
    const trimmed = fen.trim();
    const state = fenToState(trimmed);
    if (!state) {
      return {
        valid: false,
        fen: trimmed,
        state: null,
        legalMovesCount: 0,
        reason: "Unrecognized board notation or malformed square layout."
      };
    }
    let wKings = 0;
    let bKings = 0;
    let wKingPos = null;
    let bKingPos = null;
    let wPieces = 0;
    let bPieces = 0;
    let wPawns = 0;
    let bPawns = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = state.board[r][c];
        if (!p) continue;
        if (p.color === "w") wPieces += 1;
        else bPieces += 1;
        if (p.type === "k") {
          if (p.color === "w") {
            wKings += 1;
            wKingPos = [r, c];
          } else {
            bKings += 1;
            bKingPos = [r, c];
          }
        } else if (p.type === "p") {
          if (r === 0 || r === 7) {
            return {
              valid: false,
              fen: trimmed,
              state: null,
              legalMovesCount: 0,
              reason: "Invalid pawn detected on promotion rank (1st or 8th rank)."
            };
          }
          if (p.color === "w") wPawns += 1;
          else bPawns += 1;
        }
      }
    }
    if (wKings !== 1 || bKings !== 1 || !wKingPos || !bKingPos) {
      return {
        valid: false,
        fen: trimmed,
        state: null,
        legalMovesCount: 0,
        reason: "Board requires exactly one White king and one Black king."
      };
    }
    if (Math.abs(wKingPos[0] - bKingPos[0]) <= 1 && Math.abs(wKingPos[1] - bKingPos[1]) <= 1) {
      return {
        valid: false,
        fen: trimmed,
        state: null,
        legalMovesCount: 0,
        reason: "Kings cannot occupy adjacent squares."
      };
    }
    if (wPieces > 16 || bPieces > 16 || wPawns > 8 || bPawns > 8) {
      return {
        valid: false,
        fen: trimmed,
        state: null,
        legalMovesCount: 0,
        reason: "Recognized piece count exceeds standard chess limits."
      };
    }
    const opp = state.turn === "w" ? "b" : "w";
    if (isInCheck(state.board, opp)) {
      return {
        valid: false,
        fen: trimmed,
        state: null,
        legalMovesCount: 0,
        reason: "Side not to move is illegally in check; verify active turn or clearer view."
      };
    }
    const legal = generateLegalMoves(state);
    return {
      valid: true,
      fen: trimmed,
      state,
      legalMovesCount: legal.length,
      reason: null
    };
  }
  return __toCommonJS(brawlCore_exports);
})();

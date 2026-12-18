//! The bot: iterative-deepening negamax with alpha-beta pruning, a quiescence search over
//! captures, a small transposition table and a piece-square-table evaluation.
//!
//! Difficulty is a level 1–5 that sets the depth, the time budget and how much noise is added
//! to the root move scores (so low levels make human-looking mistakes instead of random moves).

use shakmaty::zobrist::{Zobrist64, ZobristHash};
use shakmaty::{Board, Chess, Color, EnPassantMode, Move, Position, Role, Square};
use std::collections::HashMap;
use std::time::{Duration, Instant};

pub const MATE: i32 = 100_000;
const INF: i32 = 1_000_000;

/// What a level means for the search.
#[derive(Debug, Clone, Copy)]
pub struct Level {
    pub max_depth: u32,
    pub time: Duration,
    /// Max random centipawns added to each root move's score.
    pub noise: i32,
}

pub fn level(n: u8) -> Level {
    match n.clamp(1, 5) {
        1 => Level { max_depth: 1, time: Duration::from_millis(300), noise: 250 },
        2 => Level { max_depth: 2, time: Duration::from_millis(500), noise: 90 },
        3 => Level { max_depth: 3, time: Duration::from_millis(800), noise: 30 },
        4 => Level { max_depth: 5, time: Duration::from_millis(1500), noise: 8 },
        _ => Level { max_depth: 64, time: Duration::from_millis(3000), noise: 0 },
    }
}

/// The result of a search.
#[derive(Debug, Clone)]
pub struct SearchResult {
    pub best: Move,
    pub score: i32,
    pub depth: u32,
    pub nodes: u64,
}

/// Small xorshift RNG (no dependency needed for a bit of noise).
pub struct Rng(u64);

impl Rng {
    pub fn seeded() -> Self {
        let t = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0x9E37_79B9_7F4A_7C15);
        Rng(t | 1)
    }
    #[cfg(test)]
    pub fn fixed(seed: u64) -> Self {
        Rng(seed | 1)
    }
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }
    /// Uniform in -n..=n.
    pub fn spread(&mut self, n: i32) -> i32 {
        if n <= 0 {
            return 0;
        }
        (self.next() % (2 * n as u64 + 1)) as i32 - n
    }
}

#[derive(Clone, Copy)]
enum Bound {
    Exact,
    Lower,
    Upper,
}

#[derive(Clone, Copy)]
struct TtEntry {
    depth: u32,
    score: i32,
    bound: Bound,
    best: Option<(Square, Square)>,
}

struct Searcher<'a> {
    deadline: Instant,
    stopped: bool,
    nodes: u64,
    tt: HashMap<u64, TtEntry>,
    /// Hashes of the game so far plus the current search path (repetition = draw).
    path: Vec<u64>,
    cancel: &'a dyn Fn() -> bool,
}

fn hash(pos: &Chess) -> u64 {
    let h: Zobrist64 = pos.zobrist_hash(EnPassantMode::Legal);
    h.0
}

/// Pick a move for the side to move. `history` holds the Zobrist hashes of earlier positions
/// of the game (for repetition). `cancel` is polled during the search; when it returns true
/// the search stops early. Returns None when there is no legal move.
pub fn search(
    pos: &Chess,
    lvl: Level,
    history: &[u64],
    rng: &mut Rng,
    cancel: &dyn Fn() -> bool,
) -> Option<SearchResult> {
    let mut root_moves: Vec<Move> = pos.legal_moves().into_iter().collect();
    if root_moves.is_empty() {
        return None;
    }
    let start = Instant::now();
    let mut s = Searcher {
        deadline: start + lvl.time,
        stopped: false,
        nodes: 0,
        tt: HashMap::new(),
        path: history.to_vec(),
        cancel,
    };
    // One noise value per root move, fixed for the whole search so it is consistent.
    let noise: Vec<i32> = root_moves.iter().map(|_| rng.spread(lvl.noise)).collect();
    let mut noise_of: HashMap<(Square, Square, Option<Role>), i32> = HashMap::new();
    for (m, n) in root_moves.iter().zip(&noise) {
        noise_of.insert(key(m), *n);
    }

    order(pos, &mut root_moves, None);
    let mut best = root_moves[0].clone();
    let mut best_score = -INF;
    let mut done_depth = 0;

    for depth in 1..=lvl.max_depth {
        let mut alpha = -INF;
        let mut iter_best: Option<(Move, i32)> = None;
        let mut scored: Vec<(Move, i32)> = Vec::with_capacity(root_moves.len());
        for m in &root_moves {
            let mut child = pos.clone();
            child.play_unchecked(m);
            s.path.push(hash(&child));
            // Full window when adding noise (scores must be exact to compare), else PVS-lite.
            let score = if lvl.noise > 0 {
                -s.negamax(&child, depth - 1, 1, -INF, INF)
            } else {
                -s.negamax(&child, depth - 1, 1, -INF, -alpha)
            };
            s.path.pop();
            if s.stopped {
                break;
            }
            let noisy = score + noise_of.get(&key(m)).copied().unwrap_or(0);
            scored.push((m.clone(), score));
            if iter_best.as_ref().map_or(true, |(_, b)| noisy > *b) {
                iter_best = Some((m.clone(), noisy));
            }
            if score > alpha {
                alpha = score;
            }
        }
        if s.stopped && scored.len() < root_moves.len() {
            // Partial iteration: the previous best is searched first, so a move that beats it
            // here is trustworthy.
            if let Some((m, sc)) = iter_best {
                if sc > best_score || done_depth == 0 {
                    best = m;
                    best_score = sc;
                }
            }
            break;
        }
        if let Some((m, sc)) = iter_best {
            best = m;
            best_score = sc;
            done_depth = depth;
        }
        // Next iteration searches the best moves first.
        scored.sort_by(|a, b| b.1.cmp(&a.1));
        root_moves = scored.into_iter().map(|(m, _)| m).collect();
        if let Some(pos_best) = root_moves.iter().position(|m| key(m) == key(&best)) {
            let m = root_moves.remove(pos_best);
            root_moves.insert(0, m);
        }
        // A found mate won't get better; and stop early if half the time is gone.
        if best_score.abs() > MATE - 1000 || start.elapsed() * 2 > lvl.time {
            break;
        }
    }

    Some(SearchResult { best, score: best_score, depth: done_depth.max(1), nodes: s.nodes })
}

fn key(m: &Move) -> (Square, Square, Option<Role>) {
    (m.from().unwrap_or(m.to()), m.to(), m.promotion())
}

impl Searcher<'_> {
    fn check_time(&mut self) {
        if self.nodes & 2047 == 0 && (Instant::now() >= self.deadline || (self.cancel)()) {
            self.stopped = true;
        }
    }

    fn negamax(&mut self, pos: &Chess, depth: u32, ply: i32, mut alpha: i32, beta: i32) -> i32 {
        self.nodes += 1;
        self.check_time();
        if self.stopped {
            return 0;
        }

        let h = *self.path.last().unwrap_or(&0);
        // Repetition (twice on the path counts: the bot avoids shuffling) or fifty-move rule.
        if ply > 0 {
            let earlier = &self.path[..self.path.len().saturating_sub(1)];
            if earlier.contains(&h) || pos.halfmoves() >= 100 {
                return 0;
            }
        }

        let moves = pos.legal_moves();
        if moves.is_empty() {
            return if pos.is_check() { -(MATE - ply) } else { 0 };
        }
        if pos.is_insufficient_material() {
            return 0;
        }
        if depth == 0 {
            return self.quiesce(pos, alpha, beta, 0);
        }

        let orig_alpha = alpha;
        let mut tt_move = None;
        if let Some(e) = self.tt.get(&h).copied() {
            tt_move = e.best;
            if e.depth >= depth {
                match e.bound {
                    Bound::Exact => return e.score,
                    Bound::Lower if e.score >= beta => return e.score,
                    Bound::Upper if e.score <= alpha => return e.score,
                    _ => {}
                }
            }
        }

        let mut moves: Vec<Move> = moves.into_iter().collect();
        order(pos, &mut moves, tt_move);
        // Check extension: don't stop the search right after a check.
        let ext = if pos.is_check() { 1 } else { 0 };

        let mut best = -INF;
        let mut best_move = None;
        for m in &moves {
            let mut child = pos.clone();
            child.play_unchecked(m);
            self.path.push(hash(&child));
            let score = -self.negamax(&child, depth - 1 + ext, ply + 1, -beta, -alpha);
            self.path.pop();
            if self.stopped {
                return 0;
            }
            if score > best {
                best = score;
                best_move = Some((m.from().unwrap_or(m.to()), m.to()));
            }
            if score > alpha {
                alpha = score;
            }
            if alpha >= beta {
                break;
            }
        }

        let bound = if best <= orig_alpha {
            Bound::Upper
        } else if best >= beta {
            Bound::Lower
        } else {
            Bound::Exact
        };
        if self.tt.len() < 2_000_000 {
            self.tt.insert(h, TtEntry { depth, score: best, bound, best: best_move });
        }
        best
    }

    fn quiesce(&mut self, pos: &Chess, mut alpha: i32, beta: i32, qply: u32) -> i32 {
        self.nodes += 1;
        self.check_time();
        if self.stopped {
            return 0;
        }
        let stand = evaluate(pos);
        if stand >= beta {
            return stand;
        }
        if stand > alpha {
            alpha = stand;
        }
        if qply > 8 {
            return stand;
        }
        let mut caps: Vec<Move> = pos.capture_moves().into_iter().collect();
        order(pos, &mut caps, None);
        for m in &caps {
            let mut child = pos.clone();
            child.play_unchecked(m);
            let score = -self.quiesce(&child, -beta, -alpha, qply + 1);
            if self.stopped {
                return 0;
            }
            if score >= beta {
                return score;
            }
            if score > alpha {
                alpha = score;
            }
        }
        alpha
    }
}

/// Move ordering: the transposition-table move, then captures by MVV-LVA, then promotions.
fn order(pos: &Chess, moves: &mut [Move], tt_move: Option<(Square, Square)>) {
    let _ = pos;
    moves.sort_by_cached_key(|m| {
        let mut s = 0i32;
        if let Some(t) = tt_move {
            if m.from() == Some(t.0) && m.to() == t.1 {
                s += 1_000_000;
            }
        }
        if let Some(victim) = m.capture() {
            s += 10_000 + value(victim) * 10 - value(m.role()) / 10;
        }
        if let Some(p) = m.promotion() {
            s += 9_000 + value(p);
        }
        -s
    });
}

pub fn value(role: Role) -> i32 {
    match role {
        Role::Pawn => 100,
        Role::Knight => 320,
        Role::Bishop => 330,
        Role::Rook => 500,
        Role::Queen => 900,
        Role::King => 0,
    }
}

// Piece-square tables from White's point of view, a8 first (rank 8 at the top as written),
// i.e. index = (7 - rank) * 8 + file. Values in centipawns.
#[rustfmt::skip]
const PAWN: [i32; 64] = [
     0,  0,  0,  0,  0,  0,  0,  0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
     5,  5, 10, 25, 25, 10,  5,  5,
     0,  0,  0, 20, 20,  0,  0,  0,
     5, -5,-10,  0,  0,-10, -5,  5,
     5, 10, 10,-20,-20, 10, 10,  5,
     0,  0,  0,  0,  0,  0,  0,  0,
];
#[rustfmt::skip]
const KNIGHT: [i32; 64] = [
    -50,-40,-30,-30,-30,-30,-40,-50,
    -40,-20,  0,  0,  0,  0,-20,-40,
    -30,  0, 10, 15, 15, 10,  0,-30,
    -30,  5, 15, 20, 20, 15,  5,-30,
    -30,  0, 15, 20, 20, 15,  0,-30,
    -30,  5, 10, 15, 15, 10,  5,-30,
    -40,-20,  0,  5,  5,  0,-20,-40,
    -50,-40,-30,-30,-30,-30,-40,-50,
];
#[rustfmt::skip]
const BISHOP: [i32; 64] = [
    -20,-10,-10,-10,-10,-10,-10,-20,
    -10,  0,  0,  0,  0,  0,  0,-10,
    -10,  0,  5, 10, 10,  5,  0,-10,
    -10,  5,  5, 10, 10,  5,  5,-10,
    -10,  0, 10, 10, 10, 10,  0,-10,
    -10, 10, 10, 10, 10, 10, 10,-10,
    -10,  5,  0,  0,  0,  0,  5,-10,
    -20,-10,-10,-10,-10,-10,-10,-20,
];
#[rustfmt::skip]
const ROOK: [i32; 64] = [
     0,  0,  0,  0,  0,  0,  0,  0,
     5, 10, 10, 10, 10, 10, 10,  5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
     0,  0,  0,  5,  5,  0,  0,  0,
];
#[rustfmt::skip]
const QUEEN: [i32; 64] = [
    -20,-10,-10, -5, -5,-10,-10,-20,
    -10,  0,  0,  0,  0,  0,  0,-10,
    -10,  0,  5,  5,  5,  5,  0,-10,
     -5,  0,  5,  5,  5,  5,  0, -5,
      0,  0,  5,  5,  5,  5,  0, -5,
    -10,  5,  5,  5,  5,  5,  0,-10,
    -10,  0,  5,  0,  0,  0,  0,-10,
    -20,-10,-10, -5, -5,-10,-10,-20,
];
#[rustfmt::skip]
const KING_MID: [i32; 64] = [
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -20,-30,-30,-40,-40,-30,-30,-20,
    -10,-20,-20,-20,-20,-20,-20,-10,
     20, 20,  0,  0,  0,  0, 20, 20,
     20, 30, 10,  0,  0, 10, 30, 20,
];
#[rustfmt::skip]
const KING_END: [i32; 64] = [
    -50,-40,-30,-20,-20,-30,-40,-50,
    -30,-20,-10,  0,  0,-10,-20,-30,
    -30,-10, 20, 30, 30, 20,-10,-30,
    -30,-10, 30, 40, 40, 30,-10,-30,
    -30,-10, 30, 40, 40, 30,-10,-30,
    -30,-10, 20, 30, 30, 20,-10,-30,
    -30,-30,  0,  0,  0,  0,-30,-30,
    -50,-30,-30,-30,-30,-30,-30,-50,
];

fn pst(role: Role, sq: Square, color: Color, endgame: bool) -> i32 {
    let file = u32::from(sq.file()) as usize;
    let rank = u32::from(sq.rank()) as usize;
    // Mirror for Black so both sides read the table from their own side.
    let r = if color == Color::White { rank } else { 7 - rank };
    let idx = (7 - r) * 8 + file;
    match role {
        Role::Pawn => PAWN[idx],
        Role::Knight => KNIGHT[idx],
        Role::Bishop => BISHOP[idx],
        Role::Rook => ROOK[idx],
        Role::Queen => QUEEN[idx],
        Role::King => {
            if endgame {
                KING_END[idx]
            } else {
                KING_MID[idx]
            }
        }
    }
}

fn is_endgame(board: &Board) -> bool {
    let queens = board.queens().count();
    let minors_rooks = (board.knights() | board.bishops() | board.rooks()).count();
    queens == 0 || (queens <= 2 && minors_rooks <= 2)
}

/// Static evaluation in centipawns from the side to move's point of view.
pub fn evaluate(pos: &Chess) -> i32 {
    let board = pos.board();
    let endgame = is_endgame(board);
    let mut score = 0;
    for (sq, piece) in board.clone() {
        let v = value(piece.role) + pst(piece.role, sq, piece.color, endgame);
        score += if piece.color == Color::White { v } else { -v };
    }
    // Bishop pair.
    if (board.bishops() & board.white()).count() >= 2 {
        score += 30;
    }
    if (board.bishops() & board.black()).count() >= 2 {
        score -= 30;
    }
    if pos.turn() == Color::White {
        score
    } else {
        -score
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use shakmaty::fen::Fen;
    use shakmaty::uci::UciMove;
    use shakmaty::CastlingMode;

    fn pos(fen: &str) -> Chess {
        Fen::from_ascii(fen.as_bytes()).unwrap().into_position(CastlingMode::Standard).unwrap()
    }

    fn best(fen: &str, lvl: u8) -> String {
        let p = pos(fen);
        let r = search(&p, level(lvl), &[], &mut Rng::fixed(7), &|| false).unwrap();
        UciMove::from_standard(&r.best).to_string()
    }

    #[test]
    fn start_position_eval_is_even() {
        assert_eq!(evaluate(&Chess::default()), 0);
    }

    #[test]
    fn finds_mate_in_one() {
        // Back-rank mate: Ra8#.
        assert_eq!(best("6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1", 5), "a1a8");
    }

    #[test]
    fn finds_mate_in_two() {
        // Rook roller: 1. Ra7 K moves 2. Rb8#.
        let p = pos("6k1/8/8/8/8/8/R7/1R4K1 w - - 0 1");
        let r = search(&p, level(5), &[], &mut Rng::fixed(1), &|| false).unwrap();
        assert!(r.score > MATE - 10, "score {} should be a short mate", r.score);
    }

    #[test]
    fn takes_a_hanging_queen() {
        assert_eq!(best("4k3/8/8/3q4/8/8/3R4/4K3 w - - 0 1", 4), "d2d5");
    }

    #[test]
    fn avoids_losing_the_queen() {
        // Black to move; the queen on d4 is attacked by the pawn on e3 — it must move away.
        let p = pos("4k3/8/8/8/3q4/4P3/8/4K3 b - - 0 1");
        let r = search(&p, level(4), &[], &mut Rng::fixed(3), &|| false).unwrap();
        assert_eq!(r.best.from(), Some(Square::D4));
    }

    #[test]
    fn every_level_returns_a_legal_move_fast() {
        for l in 1..=5 {
            let t = Instant::now();
            let p = Chess::default();
            let r = search(&p, level(l), &[], &mut Rng::seeded(), &|| false).unwrap();
            assert!(p.is_legal(&r.best));
            assert!(t.elapsed() < level(l).time + Duration::from_millis(500));
        }
    }

    #[test]
    fn cancel_stops_the_search() {
        let p = Chess::default();
        let t = Instant::now();
        let r = search(&p, level(5), &[], &mut Rng::fixed(1), &|| true);
        assert!(r.is_some());
        assert!(t.elapsed() < Duration::from_millis(500));
    }

    #[test]
    fn no_move_when_mated() {
        let p = pos("R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1");
        assert!(search(&p, level(3), &[], &mut Rng::fixed(1), &|| false).is_none());
    }
}

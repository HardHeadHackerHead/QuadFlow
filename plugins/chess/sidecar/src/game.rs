//! One game of chess: the start position, the moves played, who the player is and the level.
//! Everything the tile shows comes from `Game::view()`; the game is saved as `Game::save()`
//! (start FEN + UCI moves) in the plugin's storage and replayed on load.

use crate::engine::{self, Rng};
use quadflow_sidecar::{json, Value};
use shakmaty::fen::Fen;
use shakmaty::san::{San, SanPlus};
use shakmaty::uci::UciMove;
use shakmaty::zobrist::{Zobrist64, ZobristHash};
use shakmaty::{CastlingMode, Chess, Color, EnPassantMode, Move, Position, Role, Square};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Checkmate,
    Stalemate,
    Insufficient,
    Threefold,
    Fifty,
    Resigned,
}

impl Outcome {
    fn as_str(self) -> &'static str {
        match self {
            Outcome::Checkmate => "checkmate",
            Outcome::Stalemate => "stalemate",
            Outcome::Insufficient => "insufficient",
            Outcome::Threefold => "threefold",
            Outcome::Fifty => "fifty",
            Outcome::Resigned => "resigned",
        }
    }
}

/** Who plays against the person: the built-in bot, or a coding agent through `quadflow chess`. */
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Opponent {
    Bot,
    Agent,
}

impl Opponent {
    pub fn parse(s: &str) -> Opponent {
        if s == "agent" {
            Opponent::Agent
        } else {
            Opponent::Bot
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Opponent::Bot => "bot",
            Opponent::Agent => "agent",
        }
    }
}

/// One chat line between the person and an agent opponent.
#[derive(Debug, Clone)]
pub struct ChatMsg {
    /// "agent" or "you" (the person)
    pub from: String,
    pub text: String,
    /// How many moves had been played when it was said.
    pub ply: usize,
}

pub const CHAT_KEEP: usize = 60;
pub const CHAT_MAX_LEN: usize = 400;

#[derive(Debug, Clone)]
pub struct Played {
    pub uci: String,
    pub san: String,
    pub from: Square,
    pub to: Square,
}

#[derive(Debug, Clone)]
pub struct Game {
    pub start: Chess,
    pub start_fen: Option<String>,
    pub pos: Chess,
    pub moves: Vec<Played>,
    /// Zobrist hash of every position so far, the start included.
    pub hashes: Vec<u64>,
    pub player: Color,
    pub level: u8,
    pub resigned: bool,
    /// Which side resigned (the person, or an agent opponent).
    pub resigned_by: Option<Color>,
    pub opponent: Opponent,
    /// The agent that joined, as it called itself (`quadflow chess join --name`).
    pub agent_name: Option<String>,
    /// The agent's provider (`claude-code`, `codex`, …) for its picture.
    pub agent_provider: Option<String>,
    pub chat: Vec<ChatMsg>,
    /// How many of `chat` the agent has been shown (it hears the person's new lines once).
    pub agent_read: usize,
    /// The saved opponent (profiles.rs) an agent plays as.
    pub opponent_id: Option<String>,
    /// The finished game was counted in the opponent's record.
    pub recorded: bool,
    /// Things the agent should hear about besides moves ("the person took back a move").
    pub events: Vec<String>,
    pub agent_events_read: usize,
    /// The agent was told how the game ended (so `wait` then waits for the next game).
    pub agent_told_over: bool,
    /// Counts games (a new game = a new number), so a waiting agent notices a rematch.
    pub game_no: u64,
    /// Bumped on every change: a bot search started on an older generation is thrown away.
    pub generation: u64,
}

fn hash(pos: &Chess) -> u64 {
    let h: Zobrist64 = pos.zobrist_hash(EnPassantMode::Legal);
    h.0
}

fn color_str(c: Color) -> &'static str {
    if c == Color::White {
        "white"
    } else {
        "black"
    }
}

pub fn parse_color(s: &str, rng: &mut Rng) -> Color {
    match s {
        "black" => Color::Black,
        "random" => {
            if rng.spread(1) >= 0 {
                Color::White
            } else {
                Color::Black
            }
        }
        _ => Color::White,
    }
}

fn piece_code(color: Color, role: Role) -> String {
    let c = if color == Color::White { 'w' } else { 'b' };
    format!("{c}{}", role.upper_char())
}

impl Game {
    pub fn new(player: Color, level: u8) -> Self {
        Self::from_position(Chess::default(), None, player, level)
    }

    fn from_position(start: Chess, start_fen: Option<String>, player: Color, level: u8) -> Self {
        let h = hash(&start);
        Game {
            pos: start.clone(),
            start,
            start_fen,
            moves: Vec::new(),
            hashes: vec![h],
            player,
            level: level.clamp(1, 5),
            resigned: false,
            resigned_by: None,
            opponent: Opponent::Bot,
            agent_name: None,
            agent_provider: None,
            chat: Vec::new(),
            agent_read: 0,
            opponent_id: None,
            recorded: false,
            events: Vec::new(),
            agent_events_read: 0,
            agent_told_over: false,
            game_no: 0,
            generation: 0,
        }
    }

    pub fn from_fen(fen: &str, player: Color, level: u8) -> Result<Self, String> {
        let pos: Chess = Fen::from_ascii(fen.trim().as_bytes())
            .map_err(|e| format!("bad FEN: {e}"))?
            .into_position(CastlingMode::Standard)
            .map_err(|e| format!("illegal position: {e}"))?;
        Ok(Self::from_position(pos, Some(fen.trim().to_string()), player, level))
    }

    pub fn outcome(&self) -> Option<Outcome> {
        if self.resigned {
            return Some(Outcome::Resigned);
        }
        if self.pos.is_checkmate() {
            return Some(Outcome::Checkmate);
        }
        if self.pos.is_stalemate() {
            return Some(Outcome::Stalemate);
        }
        if self.pos.is_insufficient_material() {
            return Some(Outcome::Insufficient);
        }
        let now = *self.hashes.last().unwrap_or(&0);
        if self.hashes.iter().filter(|h| **h == now).count() >= 3 {
            return Some(Outcome::Threefold);
        }
        if self.pos.halfmoves() >= 100 {
            return Some(Outcome::Fifty);
        }
        None
    }

    pub fn bot_to_move(&self) -> bool {
        self.opponent == Opponent::Bot && self.outcome().is_none() && self.pos.turn() != self.player
    }

    pub fn agent_to_move(&self) -> bool {
        self.opponent == Opponent::Agent && self.outcome().is_none() && self.pos.turn() != self.player
    }

    /// Resign for `side`.
    pub fn resign(&mut self, side: Color) {
        if self.outcome().is_none() {
            self.resigned = true;
            self.resigned_by = Some(side);
            self.generation += 1;
        }
    }

    /// Play a move written in SAN (Nf3, exd5, O-O, e8=Q) or UCI (g1f3, e7e8q).
    pub fn play_text(&mut self, text: &str) -> Result<String, String> {
        if self.outcome().is_some() {
            return Err("the game is over".into());
        }
        let t = text.trim().trim_end_matches(['+', '#', '!', '?']);
        let t = if t == "0-0" { "O-O" } else if t == "0-0-0" { "O-O-O" } else { t };
        let as_uci = t.len() >= 4
            && t.len() <= 5
            && t.as_bytes()[0].is_ascii_lowercase()
            && t.as_bytes()[1].is_ascii_digit()
            && t.as_bytes()[2].is_ascii_lowercase()
            && t.as_bytes()[3].is_ascii_digit();
        let m = if as_uci {
            let u: UciMove = t.parse().map_err(|_| format!("not a move: {text}"))?;
            u.to_move(&self.pos).map_err(|_| format!("illegal move: {text}"))?
        } else {
            let san: San = t.parse().map_err(|_| format!("not a move: {text} (use SAN like Nf3 or UCI like g1f3)"))?;
            san.to_move(&self.pos).map_err(|e| format!("illegal or ambiguous move {text}: {e}"))?
        };
        self.play(&m);
        Ok(self.moves.last().map(|p| p.san.clone()).unwrap_or_default())
    }

    /// Add a chat line (trimmed, capped, oldest lines dropped).
    pub fn say(&mut self, from: &str, text: &str) -> Result<(), String> {
        let text: String = text.trim().chars().filter(|c| !c.is_control()).take(CHAT_MAX_LEN).collect();
        if text.is_empty() {
            return Err("nothing to say".into());
        }
        self.chat.push(ChatMsg { from: from.into(), text, ply: self.moves.len() });
        if self.chat.len() > CHAT_KEEP {
            let drop = self.chat.len() - CHAT_KEEP;
            self.chat.drain(..drop);
            self.agent_read = self.agent_read.saturating_sub(drop);
        }
        if from == "agent" {
            // The agent has obviously seen everything up to its own line.
            self.agent_read = self.chat.len();
        }
        self.generation += 1;
        Ok(())
    }

    /// Something for the agent to hear about (kept short; the oldest are dropped).
    pub fn event(&mut self, text: impl Into<String>) {
        self.events.push(text.into());
        if self.events.len() > 30 {
            self.events.remove(0);
            self.agent_events_read = self.agent_events_read.saturating_sub(1);
        }
    }

    pub fn unread_events(&self) -> Vec<String> {
        self.events.iter().skip(self.agent_events_read).cloned().collect()
    }

    /// The person's lines the agent has not been shown yet.
    pub fn unread_for_agent(&self) -> Vec<String> {
        self.chat.iter().skip(self.agent_read).filter(|m| m.from == "you").map(|m| m.text.clone()).collect()
    }

    /// The board as text, White at the bottom (for agents).
    pub fn ascii(&self) -> String {
        let b = self.pos.board();
        let mut out = String::new();
        for rank in (0..8).rev() {
            out.push_str(&format!("{} ", rank + 1));
            for file in 0..8 {
                let sq = Square::from_coords(shakmaty::File::new(file), shakmaty::Rank::new(rank));
                let c = b.piece_at(sq).map(|p| p.char()).unwrap_or('.');
                out.push(' ');
                out.push(c);
            }
            out.push('\n');
        }
        out.push_str("   a b c d e f g h\n");
        out
    }

    /// Legal moves in SAN.
    pub fn legal_san(&self) -> Vec<String> {
        self.pos.legal_moves().iter().map(|m| San::from_move(&self.pos, m).to_string()).collect()
    }

    /// Play a move given in UCI (e2e4, e7e8q). Promotion without a piece defaults to a queen.
    pub fn play_uci(&mut self, uci: &str) -> Result<(), String> {
        if self.outcome().is_some() {
            return Err("the game is over".into());
        }
        let mut u: UciMove = uci.parse().map_err(|_| format!("not a move: {uci}"))?;
        if let UciMove::Normal { from, to, promotion: None } = u {
            let promo = self.pos.legal_moves().iter().any(|m| {
                m.from() == Some(from) && m.to() == to && m.promotion().is_some()
            });
            if promo {
                u = UciMove::Normal { from, to, promotion: Some(Role::Queen) };
            }
        }
        let m = u.to_move(&self.pos).map_err(|_| format!("illegal move: {uci}"))?;
        self.play(&m);
        Ok(())
    }

    pub fn play(&mut self, m: &Move) {
        let uci = UciMove::from_standard(m).to_string();
        let san = SanPlus::from_move(self.pos.clone(), m).to_string();
        let from = m.from().unwrap_or(m.to());
        // Castling: shakmaty's move goes king → rook; show king → destination square.
        let to = match m {
            Move::Castle { king, rook } => {
                let file = if rook.file() > king.file() { shakmaty::File::G } else { shakmaty::File::C };
                Square::from_coords(file, king.rank())
            }
            _ => m.to(),
        };
        self.pos.play_unchecked(m);
        self.hashes.push(hash(&self.pos));
        self.moves.push(Played { uci, san, from, to });
        self.generation += 1;
    }

    /// Take back the player's last move (and the bot's reply after it). Returns false when
    /// there is nothing of the player's to take back.
    pub fn undo(&mut self) -> bool {
        let n = self.moves.len();
        if n == 0 {
            return false;
        }
        // How many plies back until it is the player's turn again, at least one player move.
        let mut target = n;
        loop {
            if target == 0 {
                return false;
            }
            target -= 1;
            let turn_then = self.turn_at(target);
            if turn_then == self.player {
                break;
            }
        }
        let keep: Vec<String> = self.moves[..target].iter().map(|p| p.uci.clone()).collect();
        let gen = self.generation;
        self.resigned = false;
        self.resigned_by = None;
        self.agent_told_over = false;
        self.replay(&keep).expect("replaying our own moves");
        self.generation = gen + 1;
        true
    }

    pub fn turn_at(&self, ply: usize) -> Color {
        let first = self.start.turn();
        if ply % 2 == 0 {
            first
        } else {
            !first
        }
    }

    fn replay(&mut self, ucis: &[String]) -> Result<(), String> {
        self.pos = self.start.clone();
        self.moves.clear();
        self.hashes = vec![hash(&self.pos)];
        for u in ucis {
            let parsed: UciMove = u.parse().map_err(|_| format!("bad saved move {u}"))?;
            let m = parsed.to_move(&self.pos).map_err(|_| format!("illegal saved move {u}"))?;
            self.play(&m);
        }
        Ok(())
    }

    pub fn save(&self) -> Value {
        json!({
            "startFen": self.start_fen,
            "moves": self.moves.iter().map(|p| p.uci.clone()).collect::<Vec<_>>(),
            "player": color_str(self.player),
            "level": self.level,
            "resigned": self.resigned,
            "resignedBy": self.resigned_by.map(color_str),
            "opponent": self.opponent.as_str(),
            "agentName": self.agent_name,
            "agentProvider": self.agent_provider,
            "agentRead": self.agent_read,
            "opponentId": self.opponent_id,
            "recorded": self.recorded,
            "events": self.events,
            "agentEventsRead": self.agent_events_read,
            "agentToldOver": self.agent_told_over,
            "gameNo": self.game_no,
            "chat": self.chat.iter().map(|m| json!({ "from": m.from, "text": m.text, "ply": m.ply })).collect::<Vec<_>>(),
        })
    }

    pub fn load(v: &Value) -> Option<Game> {
        let player = if v.get("player")?.as_str()? == "black" { Color::Black } else { Color::White };
        let level = v.get("level").and_then(Value::as_u64).unwrap_or(3) as u8;
        let mut g = match v.get("startFen").and_then(Value::as_str) {
            Some(f) => Game::from_fen(f, player, level).ok()?,
            None => Game::new(player, level),
        };
        let moves: Vec<String> = v
            .get("moves")?
            .as_array()?
            .iter()
            .filter_map(|m| m.as_str().map(String::from))
            .collect();
        g.replay(&moves).ok()?;
        g.resigned = v.get("resigned").and_then(Value::as_bool).unwrap_or(false);
        g.resigned_by = match v.get("resignedBy").and_then(Value::as_str) {
            Some("white") => Some(Color::White),
            Some("black") => Some(Color::Black),
            _ if g.resigned => Some(player),
            _ => None,
        };
        g.opponent = Opponent::parse(v.get("opponent").and_then(Value::as_str).unwrap_or("bot"));
        g.agent_name = v.get("agentName").and_then(Value::as_str).map(String::from);
        g.agent_provider = v.get("agentProvider").and_then(Value::as_str).map(String::from);
        g.chat = v
            .get("chat")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(|m| {
                        Some(ChatMsg {
                            from: m.get("from")?.as_str()?.to_string(),
                            text: m.get("text")?.as_str()?.to_string(),
                            ply: m.get("ply").and_then(Value::as_u64).unwrap_or(0) as usize,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        g.agent_read = (v.get("agentRead").and_then(Value::as_u64).unwrap_or(0) as usize).min(g.chat.len());
        g.opponent_id = v.get("opponentId").and_then(Value::as_str).map(String::from);
        g.recorded = v.get("recorded").and_then(Value::as_bool).unwrap_or(false);
        g.events = v
            .get("events")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(|e| e.as_str().map(String::from)).collect())
            .unwrap_or_default();
        g.agent_events_read = (v.get("agentEventsRead").and_then(Value::as_u64).unwrap_or(0) as usize).min(g.events.len());
        g.agent_told_over = v.get("agentToldOver").and_then(Value::as_bool).unwrap_or(false);
        g.game_no = v.get("gameNo").and_then(Value::as_u64).unwrap_or(0);
        Some(g)
    }

    pub fn fen(&self) -> String {
        Fen::from_position(self.pos.clone(), EnPassantMode::Legal).to_string()
    }

    /// The position after `ply` moves (0 = the start), for looking back through the game.
    /// Changes nothing.
    pub fn snapshot(&self, ply: usize) -> Value {
        let ply = ply.min(self.moves.len());
        let mut pos = self.start.clone();
        for p in &self.moves[..ply] {
            let u: UciMove = p.uci.parse().expect("our own move");
            let m = u.to_move(&pos).expect("our own move is legal");
            pos.play_unchecked(&m);
        }
        let board: Vec<Value> = pos
            .board()
            .clone()
            .into_iter()
            .map(|(sq, pc)| json!({ "square": sq.to_string(), "piece": piece_code(pc.color, pc.role) }))
            .collect();
        let check = if pos.is_check() { pos.board().king_of(pos.turn()).map(|s| s.to_string()) } else { None };
        let last = ply.checked_sub(1).map(|i| &self.moves[i]);
        json!({
            "ply": ply,
            "board": board,
            "lastMove": last.map(|p| json!({ "from": p.from.to_string(), "to": p.to.to_string() })),
            "san": last.map(|p| p.san.clone()),
            "check": check,
        })
    }

    pub fn view(&self, thinking: bool) -> Value {
        let board: Vec<Value> = self
            .pos
            .board()
            .clone()
            .into_iter()
            .map(|(sq, p)| json!({ "square": sq.to_string(), "piece": piece_code(p.color, p.role) }))
            .collect();

        let legal: Vec<Value> = if self.outcome().is_none() && self.pos.turn() == self.player {
            self.pos
                .legal_moves()
                .iter()
                .map(|m| {
                    let from = m.from().unwrap_or(m.to());
                    let to = match m {
                        Move::Castle { king, rook } => {
                            let file = if rook.file() > king.file() {
                                shakmaty::File::G
                            } else {
                                shakmaty::File::C
                            };
                            Square::from_coords(file, king.rank())
                        }
                        _ => m.to(),
                    };
                    json!({
                        "from": from.to_string(),
                        "to": to.to_string(),
                        "uci": UciMove::from_standard(m).to_string(),
                        "promotion": m.promotion().map(|r| r.char().to_string()),
                    })
                })
                .collect()
        } else {
            Vec::new()
        };

        let check = if self.pos.is_check() {
            self.pos.board().king_of(self.pos.turn()).map(|s| s.to_string())
        } else {
            None
        };

        let outcome = self.outcome();
        let winner = match outcome {
            Some(Outcome::Checkmate) => Some(color_str(!self.pos.turn())),
            Some(Outcome::Resigned) => Some(color_str(!self.resigned_by.unwrap_or(self.player))),
            _ => None,
        };

        // Captured pieces: what is missing from the starting set (only meaningful from the
        // standard start; good enough for a custom FEN too).
        let mut captured = json!({ "white": [], "black": [] });
        for color in [Color::White, Color::Black] {
            let mut lost = Vec::new();
            for (role, n) in [(Role::Queen, 1), (Role::Rook, 2), (Role::Bishop, 2), (Role::Knight, 2), (Role::Pawn, 8)] {
                let have = (self.pos.board().by_role(role) & self.pos.board().by_color(color)).count();
                for _ in have..n {
                    lost.push(piece_code(color, role));
                }
            }
            captured[color_str(color)] = json!(lost);
        }

        let material = {
            let b = self.pos.board();
            let side = |c: Color| -> i32 {
                [Role::Pawn, Role::Knight, Role::Bishop, Role::Rook, Role::Queen]
                    .iter()
                    .map(|r| (b.by_role(*r) & b.by_color(c)).count() as i32 * engine::value(*r) / 100)
                    .sum()
            };
            side(Color::White) - side(Color::Black)
        };

        json!({
            "fen": self.fen(),
            "turn": color_str(self.pos.turn()),
            "player": color_str(self.player),
            "level": self.level,
            "board": board,
            "legal": legal,
            "history": self.moves.iter().map(|p| json!({ "san": p.san, "uci": p.uci })).collect::<Vec<_>>(),
            "lastMove": self.moves.last().map(|p| json!({ "from": p.from.to_string(), "to": p.to.to_string() })),
            "check": check,
            "status": outcome.map(Outcome::as_str).unwrap_or("playing"),
            "winner": winner,
            "thinking": thinking,
            "opponent": self.opponent.as_str(),
            "agentName": self.agent_name,
            "agentProvider": self.agent_provider,
            "chat": self.chat.iter().rev().take(20).rev().map(|m| json!({ "from": m.from, "text": m.text, "ply": m.ply })).collect::<Vec<_>>(),
            "captured": captured,
            "material": material,
            "canUndo": self.moves.iter().enumerate().any(|(i, _)| self.turn_at(i) == self.player),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plays_and_undoes() {
        let mut g = Game::new(Color::White, 3);
        g.play_uci("e2e4").unwrap();
        g.play_uci("e7e5").unwrap();
        assert_eq!(g.moves.len(), 2);
        assert!(g.undo());
        assert_eq!(g.moves.len(), 0);
        assert!(!g.undo());
    }

    #[test]
    fn rejects_illegal_moves() {
        let mut g = Game::new(Color::White, 3);
        assert!(g.play_uci("e2e5").is_err());
        assert!(g.play_uci("zz").is_err());
    }

    #[test]
    fn fools_mate_is_checkmate() {
        let mut g = Game::new(Color::White, 3);
        for m in ["f2f3", "e7e5", "g2g4", "d8h4"] {
            g.play_uci(m).unwrap();
        }
        assert_eq!(g.outcome(), Some(Outcome::Checkmate));
        let v = g.view(false);
        assert_eq!(v["winner"], "black");
        assert_eq!(v["check"], "e1");
        assert_eq!(v["history"][3]["san"], "Qh4#");
    }

    #[test]
    fn promotion_defaults_to_queen() {
        let mut g = Game::from_fen("8/P6k/8/8/8/8/8/K7 w - - 0 1", Color::White, 3).unwrap();
        g.play_uci("a7a8").unwrap();
        assert_eq!(g.moves[0].san, "a8=Q");
    }

    #[test]
    fn castling_shows_king_destination() {
        let mut g = Game::from_fen("4k3/8/8/8/8/8/8/4K2R w K - 0 1", Color::White, 3).unwrap();
        let v = g.view(false);
        let castle = v["legal"].as_array().unwrap().iter().find(|m| m["uci"] == "e1g1").cloned();
        assert!(castle.is_some(), "legal moves: {}", v["legal"]);
        assert_eq!(castle.unwrap()["to"], "g1");
        g.play_uci("e1g1").unwrap();
        assert_eq!(g.moves[0].san, "O-O");
    }

    #[test]
    fn save_and_load_round_trip() {
        let mut g = Game::new(Color::Black, 4);
        for m in ["d2d4", "g8f6", "c2c4"] {
            g.play_uci(m).unwrap();
        }
        let l = Game::load(&g.save()).unwrap();
        assert_eq!(l.fen(), g.fen());
        assert_eq!(l.player, Color::Black);
        assert_eq!(l.level, 4);
        assert_eq!(l.moves.len(), 3);
    }

    #[test]
    fn snapshots_show_earlier_positions() {
        let mut g = Game::new(Color::White, 3);
        for m in ["e2e4", "e7e5", "g1f3"] {
            g.play_uci(m).unwrap();
        }
        let s0 = g.snapshot(0);
        assert_eq!(s0["board"].as_array().unwrap().len(), 32);
        assert!(s0["lastMove"].is_null());
        let s2 = g.snapshot(2);
        assert_eq!(s2["san"], "e5");
        assert_eq!(s2["lastMove"]["to"], "e5");
        assert!(s2["board"].as_array().unwrap().iter().any(|p| p["square"] == "g1" && p["piece"] == "wN"));
        assert_eq!(g.snapshot(99)["ply"], 3);
        assert_eq!(g.moves.len(), 3, "snapshots change nothing");
    }

    #[test]
    fn plays_san_and_uci_text() {
        let mut g = Game::new(Color::White, 3);
        assert_eq!(g.play_text("e4").unwrap(), "e4");
        assert_eq!(g.play_text("e7e5").unwrap(), "e5");
        assert_eq!(g.play_text("Nf3").unwrap(), "Nf3");
        assert_eq!(g.play_text("Nc6+").unwrap(), "Nc6");
        assert!(g.play_text("Qxf7").is_err());
        assert!(g.play_text("hello").is_err());
        g.play_text("Bc4").unwrap();
        g.play_text("Nf6").unwrap();
        assert_eq!(g.play_text("0-0").unwrap(), "O-O");
    }

    #[test]
    fn agent_opponent_and_resign() {
        let mut g = Game::new(Color::White, 3);
        g.opponent = Opponent::Agent;
        assert!(!g.agent_to_move());
        g.play_text("d4").unwrap();
        assert!(g.agent_to_move());
        assert!(!g.bot_to_move());
        g.resign(Color::Black);
        assert_eq!(g.view(false)["winner"], "white");
        let l = Game::load(&g.save()).unwrap();
        assert_eq!(l.opponent, Opponent::Agent);
        assert_eq!(l.resigned_by, Some(Color::Black));
    }

    #[test]
    fn chat_keeps_order_and_tracks_what_the_agent_read() {
        let mut g = Game::new(Color::White, 3);
        g.say("you", "good luck!").unwrap();
        assert_eq!(g.unread_for_agent(), vec!["good luck!"]);
        g.say("agent", "  you too  ").unwrap();
        assert!(g.unread_for_agent().is_empty());
        assert_eq!(g.chat[1].text, "you too");
        assert!(g.say("you", "   ").is_err());
        for i in 0..70 {
            g.say("you", &format!("m{i}")).unwrap();
        }
        assert_eq!(g.chat.len(), CHAT_KEEP);
        assert_eq!(g.unread_for_agent().len(), CHAT_KEEP);
        let l = Game::load(&g.save()).unwrap();
        assert_eq!(l.chat.len(), CHAT_KEEP);
        assert_eq!(l.unread_for_agent().len(), CHAT_KEEP);
        assert_eq!(g.view(false)["chat"].as_array().unwrap().len(), 20);
    }

    #[test]
    fn ascii_board() {
        let g = Game::new(Color::White, 3);
        let a = g.ascii();
        assert!(a.starts_with("8  r n b q k b n r"), "{a}");
        assert!(a.contains("1  R N B Q K B N R"));
    }

    #[test]
    fn threefold_repetition() {
        let mut g = Game::new(Color::White, 3);
        for _ in 0..2 {
            for m in ["g1f3", "g8f6", "f3g1", "f6g8"] {
                g.play_uci(m).unwrap();
            }
        }
        assert_eq!(g.outcome(), Some(Outcome::Threefold));
    }

    #[test]
    fn undo_as_black_goes_back_to_blacks_turn() {
        let mut g = Game::new(Color::Black, 3);
        g.play_uci("e2e4").unwrap(); // bot
        g.play_uci("e7e5").unwrap(); // player
        g.play_uci("g1f3").unwrap(); // bot
        assert!(g.undo());
        assert_eq!(g.moves.len(), 1);
        assert_eq!(g.pos.turn(), Color::Black);
    }
}

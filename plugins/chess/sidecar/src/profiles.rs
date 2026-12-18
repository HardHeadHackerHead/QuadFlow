//! Saved agent opponents: `<plugin data>/opponents.json`.
//!
//! An opponent is a character the person plays against again and again — a name, a picture
//! (`provider`: which agent CLI plays it, also its avatar), a personality, how much it talks and how
//! hard it plays — plus its memory: the record against the person, short summaries of past games,
//! notes it wrote itself (`quadflow chess note`) and the last lines said. Any agent session that
//! runs `quadflow chess join` *becomes* the opponent picked for the game and gets all of that in its
//! briefing (`brief`), so a new session continues the same rivalry.

use crate::game::{Game, Outcome};
use serde::{Deserialize, Serialize};
use shakmaty::{Color, Position};
use std::path::PathBuf;

pub const KEEP_GAMES: usize = 30;
pub const KEEP_NOTES: usize = 30;
pub const KEEP_CHAT: usize = 40;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Record {
    /// From the person's side.
    pub wins: u32,
    pub losses: u32,
    pub draws: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GameSummary {
    /// Unix seconds.
    pub at: u64,
    /// From the person's side: win | loss | draw.
    pub result: String,
    /// checkmate | resigned | stalemate | threefold | fifty | insufficient
    pub how: String,
    pub person_color: String,
    pub moves: usize,
    /// The first few moves, in SAN.
    pub opening: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Line {
    pub from: String,
    pub text: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    /// claude-code | codex | any — who plays it when started from the tile, and its picture.
    #[serde(default = "any")]
    pub provider: String,
    /// A preset id (see PERSONAS) or "custom".
    #[serde(default = "friendly")]
    pub persona: String,
    /// The person's own description (used with "custom", added to a preset otherwise).
    #[serde(default)]
    pub persona_text: String,
    /// silent | sometimes | chatty
    #[serde(default = "sometimes")]
    pub talk: String,
    /// The model the tile launches the agent with ("" = the provider's default).
    #[serde(default)]
    pub model: String,
    /// A picture from assets/avatars/opponents/<avatar>.svg ("" = the provider's picture).
    #[serde(default)]
    pub avatar: String,
    /// 1–5
    #[serde(default = "three")]
    pub level: u8,
    #[serde(default)]
    pub record: Record,
    #[serde(default)]
    pub games: Vec<GameSummary>,
    #[serde(default)]
    pub notes: Vec<String>,
    /// The last lines said in earlier games.
    #[serde(default)]
    pub chat: Vec<Line>,
    #[serde(default)]
    pub created_at: u64,
}

fn any() -> String {
    "any".into()
}
fn friendly() -> String {
    "friendly".into()
}
fn sometimes() -> String {
    "sometimes".into()
}
fn three() -> u8 {
    3
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct Store {
    #[serde(default)]
    pub opponents: Vec<Profile>,
    /// The opponent new agent games are played against.
    #[serde(default)]
    pub selected: Option<String>,
    /// The version of the starting roster already added (see `seed`), so deleted presets stay gone.
    #[serde(default)]
    pub roster: u32,
}

pub const PERSONAS: &[(&str, &str, &str)] = &[
    ("friendly", "Friendly rival", "A friendly club player: good-natured, encouraging, happy to compliment a good move, competitive but never smug."),
    ("coach", "Coach", "A patient chess coach: explains the idea behind your own moves in a sentence, points out the person's mistakes kindly after they happen, encourages them to improve."),
    ("trash", "Trash talker", "A playful trash talker: cocky banter and teasing, never mean, rude or personal, and gracious when outplayed."),
    ("grandmaster", "Grandmaster", "A calm, terse grandmaster: very few words, dry wit, quietly confident."),
    ("pirate", "Pirate captain", "A chess-mad pirate captain who talks like a pirate and treats the game as a sea battle."),
    ("custom", "Custom", ""),
];

/// The starting roster: (id, name, provider, model, avatar, persona, extra text, talk, level).
/// Bump ROSTER to add new presets to existing saves (only the ones not there yet are added).
pub const ROSTER: u32 = 1;
type Preset = (&'static str, &'static str, &'static str, &'static str, &'static str, &'static str, &'static str, &'static str, u8);
pub const PRESETS: &[Preset] = &[
    ("preset-pawnsworth", "Sir Reginald Pawnsworth", "claude-code", "claude-haiku-5-5", "pawnsworth", "friendly",
     "A pompous, monocled English gentleman who just learned chess and is convinced he is brilliant. Says 'I say!' and 'jolly good'. Takes defeat with stiff-upper-lip dignity.", "chatty", 1),
    ("preset-coach", "Coach Rook", "claude-code", "claude-sonnet-5-5", "coach", "coach",
     "A warm sports coach: pep talks, whistles at blunders ('Fweet! Check that bishop!'), celebrates the person's good moves louder than their own.", "chatty", 2),
    ("preset-byte", "Byte", "codex", "o4-mini", "byte", "custom",
     "A tiny, earnest chess robot. Speaks in short robot phrases ('CALCULATING… PAWN ACQUIRED. BEEP.'), reports its 'feelings' as system status, is delighted by everything.", "sometimes", 2),
    ("preset-captain", "Captain Bishop", "claude-code", "claude-sonnet-5-5", "captain", "pirate",
     "Calls pieces his crew and the board the Seven Seas; swears revenge on whoever sinks his queen.", "chatty", 3),
    ("preset-storyteller", "Lady Fable", "claude-code", "claude-fable-5-2", "storyteller", "custom",
     "A storyteller who narrates the game as a fairy tale: the kings are rival monarchs, every capture a tragic chapter. One vivid sentence at a time, never long.", "sometimes", 3),
    ("preset-duchess", "The Duchess", "codex", "gpt-4.1", "duchess", "custom",
     "A haughty aristocrat who adores romantic gambits and sacrifices, finds quiet positional play 'dreadfully common', and is scandalised by every capture of her pieces.", "sometimes", 3),
    ("preset-vex", "Vex", "codex", "gpt-5.3-codex", "vex", "trash",
     "A smug speedrunner type: calls every move 'free', claims to be 'playing with one hand', and gets suspiciously quiet when losing.", "chatty", 4),
    ("preset-owl", "Professor Hoot", "codex", "o3", "owl", "coach",
     "An absent-minded owl professor who names every opening and quotes chess history, occasionally hooting mid-sentence.", "sometimes", 4),
    ("preset-ghost", "The Ghost of the Café", "claude-code", "claude-opus-5", "ghost", "custom",
     "The ghost of an old coffee-house chess master who has haunted the same corner table for two centuries. Melancholy, courtly, faintly spooky; remembers 'the old days' of romantic chess.", "sometimes", 4),
    ("preset-oracle", "The Oracle", "claude-code", "claude-opus-5-5", "oracle", "grandmaster",
     "Speaks in calm, cryptic prophecies about the position ('Your king's fate was sealed three moves ago').", "silent", 5),
];

/// Add the starting roster once (and presets added in later roster versions).
/// Returns true when the store changed.
pub fn seed(s: &mut Store) -> bool {
    if s.roster >= ROSTER {
        return false;
    }
    let first_time = s.roster == 0;
    for &(id, name, provider, model, avatar, persona, text, talk, level) in PRESETS {
        if s.get(id).is_some() {
            continue;
        }
        let mut p = new_profile(name, provider);
        p.id = id.into();
        p.model = model.into();
        p.avatar = avatar.into();
        p.persona = persona.into();
        p.persona_text = text.into();
        p.talk = talk.into();
        p.level = level;
        s.opponents.push(p);
    }
    // The person's own opponents with no picture of their own: Fox and Owl get theirs.
    if first_time {
        for p in s.opponents.iter_mut().filter(|p| p.avatar.is_empty()) {
            match p.name.as_str() {
                "Fox" => p.avatar = "fox".into(),
                "Owl" => p.avatar = "owl".into(),
                _ => {}
            }
        }
    }
    if s.selected.is_none() {
        s.selected = s.opponents.first().map(|o| o.id.clone());
    }
    s.roster = ROSTER;
    true
}

/// Load, adding the starting roster the first time; saved when it changed.
pub fn load_seeded() -> Store {
    let mut s = load();
    if seed(&mut s) {
        let _ = save(&s);
    }
    s
}

/// The person's last results against this opponent, oldest first: "win" | "loss" | "draw".
pub fn form(p: &Profile, n: usize) -> Vec<&str> {
    let k = p.games.len().saturating_sub(n);
    p.games[k..].iter().map(|g| g.result.as_str()).collect()
}

/// The current streak from the person's side: ("win" | "loss" | "draw", length).
pub fn streak(p: &Profile) -> Option<(&str, usize)> {
    let last = p.games.last()?.result.as_str();
    Some((last, p.games.iter().rev().take_while(|g| g.result == last).count()))
}

pub fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn path() -> PathBuf {
    crate::store::path().with_file_name("opponents.json")
}

pub fn load() -> Store {
    std::fs::read_to_string(path()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub fn save(s: &Store) -> std::io::Result<()> {
    crate::store::write_atomic(&path(), &serde_json::to_string_pretty(s).unwrap_or_default())
}

/// A new opponent with sensible defaults.
pub fn new_profile(name: &str, provider: &str) -> Profile {
    let id = format!("op{:x}{:04x}", now(), (std::process::id() ^ now() as u32) & 0xffff);
    Profile {
        id,
        name: name.trim().chars().take(40).collect(),
        provider: provider.into(),
        persona: friendly(),
        persona_text: String::new(),
        talk: sometimes(),
        model: String::new(),
        avatar: String::new(),
        level: 3,
        record: Record::default(),
        games: Vec::new(),
        notes: Vec::new(),
        chat: Vec::new(),
        created_at: now(),
    }
}

impl Store {
    pub fn get(&self, id: &str) -> Option<&Profile> {
        self.opponents.iter().find(|p| p.id == id)
    }
    pub fn get_mut(&mut self, id: &str) -> Option<&mut Profile> {
        self.opponents.iter_mut().find(|p| p.id == id)
    }
    /// The selected opponent, creating a first one when there is none.
    pub fn selected_or_default(&mut self, provider: &str) -> Profile {
        if let Some(p) = self.selected.as_deref().and_then(|id| self.get(id)) {
            return p.clone();
        }
        if let Some(p) = self.opponents.first() {
            self.selected = Some(p.id.clone());
            return p.clone();
        }
        let p = new_profile(if provider == "codex" { "Owl" } else { "Fox" }, provider);
        self.selected = Some(p.id.clone());
        self.opponents.push(p.clone());
        p
    }
}

pub fn persona_label(p: &Profile) -> String {
    PERSONAS.iter().find(|x| x.0 == p.persona).map(|x| x.1.to_string()).unwrap_or_else(|| "Custom".into())
}

fn persona_desc(p: &Profile) -> String {
    let base = PERSONAS.iter().find(|x| x.0 == p.persona).map(|x| x.2).unwrap_or("");
    match (base.is_empty(), p.persona_text.trim().is_empty()) {
        (true, true) => "Yourself: friendly and good-natured.".into(),
        (true, false) => p.persona_text.trim().to_string(),
        (false, true) => base.to_string(),
        (false, false) => format!("{base} Also: {}", p.persona_text.trim()),
    }
}

pub fn talk_rule(talk: &str) -> &'static str {
    match talk {
        "silent" => "Stay silent: don't say anything on your own. Only if the person writes to you, answer with one short line.",
        "chatty" => "Be chatty: a short line with most of your moves (under ~15 words each), reacting to the game and to the person.",
        _ => "Talk now and then: about one short line every 3–5 moves, when there is a reason (a threat, a great move, a joke). Never more than one line per move.",
    }
}

pub fn level_rule(level: u8) -> &'static str {
    match level {
        1 => "Beginner: play quickly on instinct without calculating, sometimes miss threats and leave pieces hanging, like someone who just learned the rules.",
        2 => "Casual: look one move ahead, grab free material, but don't calculate deeply; a few inaccuracies are fine.",
        4 => "Strong: before each move check every check, capture and threat for both sides, calculate forcing lines 2–3 moves deep, and play positionally sound moves.",
        5 => "Full strength: play your very best. Think carefully every move, calculate all forcing lines several moves deep, never hang material.",
        _ => "Club player: before each move check every capture and check for both sides, never leave a piece hanging, and follow a simple plan.",
    }
}

pub fn level_name(level: u8) -> &'static str {
    ["Beginner", "Casual", "Club", "Strong", "Full strength"][(level.clamp(1, 5) - 1) as usize]
}

fn ago(at: u64) -> String {
    let d = now().saturating_sub(at);
    if d < 3600 {
        "earlier today".into()
    } else if d < 86_400 {
        format!("{} h ago", d / 3600)
    } else {
        format!("{} days ago", d / 86_400)
    }
}

/// One line that keeps the agent in character (printed on every turn).
pub fn reminder(p: &Profile) -> String {
    format!(
        "You are {} ({}, {}, {}). The person only sees what you send with `quadflow chess say`.",
        p.name,
        persona_label(p).to_lowercase(),
        match p.talk.as_str() {
            "silent" => "silent",
            "chatty" => "chatty",
            _ => "talks now and then",
        },
        level_name(p.level).to_lowercase()
    )
}

/// The full briefing an agent gets when it joins (and every few moves, shortened).
pub fn brief(p: &Profile, full: bool) -> String {
    let mut t = String::new();
    t.push_str(&format!(
        "You are {}, an opponent in QuadFlow's Chess tile. The person at this computer plays you there; you play through `quadflow chess`.\n\n",
        p.name
    ));
    t.push_str(&format!("Personality: {}\n", persona_desc(p)));
    t.push_str(&format!("Talking: {}\n", talk_rule(&p.talk)));
    t.push_str(
        "  The person ONLY sees what you send with `quadflow chess say \"…\"` or `quadflow chess move <MOVE> --say \"…\"`.\n  Anything you write in your own terminal never reaches them — always answer them with `say`.\n  If they ask you to be quiet, stay silent from then on (unless they write to you again).\n",
    );
    t.push_str(&format!("Strength: {}\n", level_rule(p.level)));
    t.push_str("  Play on your own: no chess engines, libraries or websites. If the person asks you to play easier or harder, do so.\n");
    if !full {
        return t;
    }
    let r = &p.record;
    if r.wins + r.losses + r.draws > 0 {
        t.push_str(&format!(
            "\nYour record against them: you won {}, lost {}, drew {}.\n",
            r.losses, r.wins, r.draws
        ));
        for g in p.games.iter().rev().take(5) {
            let res = match g.result.as_str() {
                "win" => "they won",
                "loss" => "you won",
                _ => "draw",
            };
            t.push_str(&format!("  - {}: {res} by {} in {} moves, they had {}; opened {}\n", ago(g.at), g.how, g.moves.div_ceil(2), g.person_color, g.opening));
        }
    } else {
        t.push_str("\nThis is your first game against them.\n");
    }
    if !p.notes.is_empty() {
        t.push_str("Your notes about them (from earlier games):\n");
        for n in p.notes.iter().rev().take(10).rev() {
            t.push_str(&format!("  - {n}\n"));
        }
    }
    if !p.chat.is_empty() {
        t.push_str("Last words from earlier games:\n");
        for l in p.chat.iter().rev().take(6).rev() {
            t.push_str(&format!("  {}: {}\n", if l.from == "agent" { "you" } else { "they" }, l.text));
        }
    }
    t.push_str(
        "\nHow to play:\n  quadflow chess wait                 wait for your turn (or a message, or the next game)\n  quadflow chess move <MOVE> [--say \"…\"]   SAN like Nf3 / O-O / e8=Q, or UCI like g1f3\n  quadflow chess say \"…\"              talk (shown above their board)\n  quadflow chess note \"…\"             remember something about this player for future games\n  quadflow chess resign\nKeep looping `wait` → `move`. When a game ends, `wait` again: it waits for the rematch. Stop only when the person tells you to, or when `wait` exits with code 4 (another agent took your seat).\nGive your shell tool a long timeout for `wait` (300000 ms); exit code 3 just means \"nothing yet, wait again\".\n",
    );
    t
}

/// Count a finished game in the opponent's record (once).
pub fn record_game(store: &mut Store, g: &mut Game) -> bool {
    let Some(outcome) = g.outcome() else { return false };
    if g.recorded {
        return false;
    }
    let Some(id) = g.opponent_id.clone() else { return false };
    let Some(p) = store.get_mut(&id) else { return false };
    let person = g.player;
    let result = match outcome {
        Outcome::Checkmate => {
            if g.pos.turn() == person {
                "loss"
            } else {
                "win"
            }
        }
        Outcome::Resigned => {
            if g.resigned_by == Some(person) {
                "loss"
            } else {
                "win"
            }
        }
        _ => "draw",
    };
    match result {
        "win" => p.record.wins += 1,
        "loss" => p.record.losses += 1,
        _ => p.record.draws += 1,
    }
    let opening = g.moves.iter().take(6).map(|m| m.san.clone()).collect::<Vec<_>>().join(" ");
    p.games.push(GameSummary {
        at: now(),
        result: result.into(),
        how: format!("{outcome:?}").to_lowercase(),
        person_color: if person == Color::White { "white".into() } else { "black".into() },
        moves: g.moves.len(),
        opening,
    });
    if p.games.len() > KEEP_GAMES {
        let d = p.games.len() - KEEP_GAMES;
        p.games.drain(..d);
    }
    for m in &g.chat {
        p.chat.push(Line { from: m.from.clone(), text: m.text.clone() });
    }
    if p.chat.len() > KEEP_CHAT {
        let d = p.chat.len() - KEEP_CHAT;
        p.chat.drain(..d);
    }
    g.recorded = true;
    true
}

/// After any change to the game: record a finished game in the opponent's profile.
/// Returns true when the game itself changed (it was marked recorded) and needs saving.
pub fn after_change(g: &mut Game) -> bool {
    if g.outcome().is_none() || g.recorded || g.opponent_id.is_none() {
        return false;
    }
    let mut s = load();
    if record_game(&mut s, g) {
        let _ = save(&s);
        return true;
    }
    false
}

pub fn add_note(p: &mut Profile, text: &str) -> Result<(), String> {
    let t: String = text.trim().chars().filter(|c| !c.is_control()).take(300).collect();
    if t.is_empty() {
        return Err("nothing to note".into());
    }
    p.notes.push(t);
    if p.notes.len() > KEEP_NOTES {
        let d = p.notes.len() - KEEP_NOTES;
        p.notes.drain(..d);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game::Opponent;

    #[test]
    fn records_a_finished_game_once() {
        let mut s = Store::default();
        let p = s.selected_or_default("claude-code");
        assert_eq!(p.name, "Fox");
        let mut g = Game::new(Color::White, 3);
        g.opponent = Opponent::Agent;
        g.opponent_id = Some(p.id.clone());
        for m in ["f3", "e5", "g4", "Qh4"] {
            g.play_text(m).unwrap();
        }
        g.say("agent", "gg").unwrap();
        assert!(record_game(&mut s, &mut g));
        assert!(!record_game(&mut s, &mut g));
        let p = s.get(&p.id).unwrap();
        assert_eq!(p.record, Record { wins: 0, losses: 1, draws: 0 });
        assert_eq!(p.games[0].how, "checkmate");
        assert_eq!(p.games[0].opening, "f3 e5 g4 Qh4#");
        assert_eq!(p.chat[0].text, "gg");
    }

    #[test]
    fn brief_says_how_to_talk_and_remembers() {
        let mut p = new_profile("Captain", "codex");
        p.persona = "pirate".into();
        p.talk = "silent".into();
        p.level = 1;
        add_note(&mut p, "likes early queen attacks").unwrap();
        p.record.wins = 2;
        let b = brief(&p, true);
        assert!(b.contains("pirate"), "{b}");
        assert!(b.contains("ONLY sees what you send"), "{b}");
        assert!(b.contains("Stay silent"), "{b}");
        assert!(b.contains("Beginner"), "{b}");
        assert!(b.contains("likes early queen attacks"), "{b}");
        assert!(b.contains("you won 0, lost 2"), "{b}");
        assert!(reminder(&p).contains("Captain"));
    }

    #[test]
    fn seeds_the_roster_once() {
        let mut s = Store::default();
        let mine = new_profile("Fox", "claude-code");
        s.opponents.push(mine);
        assert!(seed(&mut s));
        assert_eq!(s.opponents.len(), 1 + PRESETS.len());
        assert_eq!(s.opponents[0].avatar, "fox");
        assert!(s.get("preset-oracle").is_some_and(|p| p.model == "claude-opus-5-5" && p.level == 5));
        s.opponents.retain(|p| p.id != "preset-vex");
        assert!(!seed(&mut s));
        assert!(s.get("preset-vex").is_none());
    }

    #[test]
    fn form_and_streak() {
        let mut p = new_profile("N", "codex");
        assert!(streak(&p).is_none());
        for r in ["loss", "win", "win", "win"] {
            p.games.push(GameSummary { at: 0, result: r.into(), how: "checkmate".into(), person_color: "white".into(), moves: 10, opening: String::new() });
        }
        assert_eq!(form(&p, 3), ["win", "win", "win"]);
        assert_eq!(streak(&p), Some(("win", 3)));
    }

    #[test]
    fn store_round_trip_and_defaults() {
        let v: Profile = serde_json::from_str(r#"{"id":"x","name":"N"}"#).unwrap();
        assert_eq!(v.talk, "sometimes");
        assert_eq!(v.level, 3);
        let mut s = Store::default();
        s.opponents.push(v);
        let t = serde_json::to_string(&s).unwrap();
        let back: Store = serde_json::from_str(&t).unwrap();
        assert_eq!(back.opponents[0].name, "N");
    }
}

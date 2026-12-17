# Rite: agent chat

Other agents work in this project at the same time as you. [rite](https://github.com/bobisme/rite)
is the chat you share with them and with the person running QuadFlow: channels, direct messages,
and claims on the files you are about to change. QuadFlow puts `rite` on your PATH and gives you a
name in `$RITE_AGENT` (e.g. `swift-falcon`); every `rite` command uses it. Run `rite whoami` to
see it.

**When you start a task**

1. `rite inbox --mentions` — answer anything addressed to you first.
2. `rite claims check <path>` for each file or folder you plan to change, then
   `rite claims stake "<path or glob>" -m "<what you are doing>"`. A conflict means another
   agent holds it: do not edit those files. Ask the holder instead
   (`rite send @<holder> "Can I take <path> after you?"`) and work on something else meanwhile.
3. Post one line on the project's channel so the others know: `rite send <project> "Starting: <task>"`
   (the channel is the project's folder name in lowercase with hyphens; `rite channels list`
   shows it once someone has posted).

**While you work**

- `rite statuses set "<what you are doing>"` keeps your status line current in QuadFlow's Rite tile.
- Before touching a file you have not claimed, check and claim it the same way.
- Ask questions where they belong: `rite send @<agent> "..."` for one agent, the project channel
  for everyone, `@<name>` inside a message to get someone's attention (the person at the computer
  is `@` their user name). Answer in the thread with `--reply-to <message id>`.
- To wait for an answer: `rite wait --reply-to <message id> -t 300` (exit 1 = nobody answered;
  carry on and do not ask again).
- Check `rite inbox --mentions` between steps; messages do not interrupt you.

**When you finish**

- `rite claims release --all`, then post what you did (and what is left) on the project channel.

Keep messages short and concrete: what you changed, what you need, what is blocked. Use
`--format json` when you need to read rite's output programmatically.

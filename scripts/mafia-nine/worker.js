// Plays one seeded 9-player game with personality bots and checks engine invariants.
process.env.NODE_ENV = "test";
const path = require("path");
let root = path.resolve(__dirname, "../..");
const at = (file) => path.resolve(root, file);
function stub(file, exports) {
  const id = require.resolve(at(file));
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
let report = { status: "initializing", violations: [] };
let failed = false;
function fail(error) {
  if (failed) return;
  failed = true;
  report.status = "failure";
  report.error = error?.stack || String(error);
  if (process.send) process.send(report, () => process.exit(1));
  else process.exit(1);
}
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);
function shuffle(xs, rng) {
  const out = xs.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
function tally(meeting) {
  const counts = {};
  for (const id in meeting.votes) {
    const v = meeting.votes[id];
    for (const t of Array.isArray(v) ? v : [v]) counts[t] = (counts[t] || 0) + 1;
  }
  return counts;
}
function choose(kind, info, meeting, player, bot, rng) {
  if (!info.voting || !info.canVote || !info.canUpdateVote) return [];
  if (info.inputType === "text") return [`nine ${kind}`];
  if (!Array.isArray(info.targets) || !info.targets.length) return [];
  const targets = info.targets.filter((t) => t !== "*");
  const others = targets.filter((t) => t !== player.id);
  const pool = others.length ? others : targets;
  if (!pool.length) return [];
  const counts = tally(meeting);
  const ranked = pool.slice().sort((a, b) => (counts[b] || 0) - (counts[a] || 0));
  const random = () => pool[Math.floor(rng() * pool.length)];
  const talkers = pool.slice().sort((a, b) => (bot.talk[b] || 0) - (bot.talk[a] || 0));
  const negative = info.inputType === "boolean" ? "No"
    : info.inputType === "customBoolean" ? meeting.displayOptions?.customBooleanNegativeReply : null;
  let pick;
  if (kind === "aggressive") pick = info.inputType === "boolean" ? "Yes" : (bot.talk[talkers[0]] ? talkers[0] : random());
  else if (kind === "cautious") {
    if (targets.includes(player.id) && !meeting.name.includes("Village")) pick = player.id;
    else if (negative && targets.includes(negative)) pick = negative;
    else if (!meeting.mustAct && !meeting.mustCondemn && !meeting.repeatable && meeting.name === "Village") pick = "*";
    else pick = random();
  } else if (kind === "follower") pick = counts[ranked[0]] ? ranked[0] : random();
  else if (kind === "contrarian") pick = ranked[ranked.length - 1];
  else if (kind === "liar") pick = bot.accused[player.id] && pool.includes(bot.accused[player.id]) ? bot.accused[player.id] : random();
  else if (kind === "hoarder") {
    const key = `${player.id}:${meeting.name}`;
    if (!pool.includes(bot.fixed[key])) bot.fixed[key] = random();
    pick = bot.fixed[key];
  }
  if (!info.multi) return [pick];
  const max = Math.min(pool.length, meeting.multiMax);
  const min = Math.min(max, Math.max(1, meeting.multiMin));
  return [pick, ...pool.filter((t) => t !== pick)].slice(0, min);
}
process.on("message", async (input) => {
  if (input.root) root = input.root;
  stub("Games/games.js", { games: {}, deprecationCheck() {} });
  stub("db/db.js", { promise: Promise.resolve(), conn: {} });
  const noop = async () => {};
  stub("modules/redis.js", new Proxy({}, { get: (t, n) => (typeof n === "string" ? noop : undefined) }));
  stub("modules/pushNotifications.js", { unregisterUser() {}, registerUser() {}, notifyUsers: noop });
  stub("modules/logging.js", () => ({ info() {}, debug() {}, warn() {}, error: fail }));
  require(at("node_modules/mongoose")).set("bufferCommands", false);
  const { random } = require("../mafia-fuzz/generator");
  const { personalities, order, build } = require("./setups");
  report = { ...input, status: "running", violations: [], states: [], votes: 0, messages: 0, meetings: {} };
  const rng = random(input.seed);
  Math.random = rng;
  require(at("lib/Random")).randFloat = rng;
  let id = 0;
  require(at("node_modules/shortid")).generate = () => `nine${id++}`;
  const Game = require(at("Games/types/Mafia/Game"));
  const User = require(at("Games/core/User"));
  const Meeting = require(at("Games/core/Meeting"));
  const Socket = require(at("lib/sockets")).TestSocket;
  require(at("Games/core/Action")).prototype.docSave = async function () { report.docSaves = (report.docSaves || 0) + 1; };
  const violate = (kind, detail) => { if (report.violations.length < 20) report.violations.push({ kind, ...detail }); };
  const vote = Meeting.prototype.vote;
  Meeting.prototype.vote = function (voter, selection) {
    const dead = voter && !voter.alive;
    const ok = vote.call(this, voter, selection);
    if (ok !== false && dead && !this.votingDead)
      violate("dead-vote", { meeting: this.name, player: voter.user?.id, role: voter.role?.name, selection, state: report.states[report.states.length - 1] });
    return ok;
  };
  const finish = Meeting.prototype.finish;
  const finishedIn = new WeakMap();
  Meeting.prototype.finish = function () {
    if (!finishedIn.has(this)) finishedIn.set(this, this.game.currentState);
    return finish.apply(this, arguments);
  };
  const Player = require(at("Games/core/Player"));
  const sendMeeting = Player.prototype.sendMeeting;
  Player.prototype.sendMeeting = function (meeting) {
    if (meeting && meeting.finished && this.game && !this.game.finished && !this.game.meetings[meeting.id]
      && finishedIn.has(meeting) && finishedIn.get(meeting) !== this.game.currentState)
      violate("stale-meeting", { meeting: meeting.name, player: this.user?.id, role: this.role?.name, state: this.game.getStateInfo().name });
    return sendMeeting.apply(this, arguments);
  };
  const setup = build(input.setup);
  const kinds = shuffle(Array.from({ length: setup.total }, (_, i) => personalities[i % personalities.length]), rng);
  report.personalities = kinds;
  const game = new Game({ id: "nine-game", hostId: "user0", isTest: true,
    settings: { setup, pregameCountdownLength: 0,
      stateLengths: { Day: 60000, Night: 60000, "Team Approval": 60000, Mission: 60000 } } });
  const Timer = require(at("Games/core/Timer"));
  Timer.prototype.start = function () { this.startTime = Date.now(); };
  game.handleError = fail;
  const endGame = game.endGame.bind(game);
  game.endGame = function (winners) {
    report.winners = {};
    for (const group in winners.groups) report.winners[group] = winners.groups[group].map((p) => p.user?.id);
    return endGame(winners);
  };
  await game.init();
  for (let i = 0; i < setup.total; i++)
    await game.userJoin(new User({ id: `user${i}`, name: `Player${i}`, socket: new Socket(), settings: {}, isTest: true }), true);
  await new Promise(setImmediate);
  if (!game.started) throw new Error("Game did not start");
  report.roles = game.players.map((p) => `${p.user.id}=${p.role.name}`);
  const bot = { talk: {}, accused: {}, fixed: {} };
  const kindOf = (player) => kinds[Number(player.user.id.replace("user", ""))];
  for (let step = 0; step < input.maxSteps && !game.finished; step++) {
    const stateName = game.getStateInfo().name;
    report.states.push(stateName);
    const state = game.currentState;
    for (const meeting of [...game.meetings]) {
      const members = Object.values(meeting.members).filter((m) => m.player)
        .sort((a, b) => order[kindOf(a.player)] - order[kindOf(b.player)]);
      for (const member of members) {
        if (game.finished || game.currentState !== state) break;
        const player = member.player;
        const kind = kindOf(player);
        const info = meeting.getMeetingInfo(player);
        if (player.alive && meeting.speech && meeting.name === "Village" && (kind === "liar" || kind === "aggressive")) {
          const alive = game.alivePlayers().filter((p) => p !== player);
          const target = alive[Math.floor(rng() * alive.length)];
          if (target) {
            const role = kind === "liar" ? "Cop" : "Villager";
            if (kind === "liar") bot.accused[player.id] = target.id;
            bot.talk[player.id] = (bot.talk[player.id] || 0) + 1;
            report.messages++;
            player.user.socket.sendToServer("speak", { meetingId: meeting.id,
              content: `I am the ${role}. ${target.name} is suspicious.` });
          }
        }
        if (game.finished || game.currentState !== state) break;
        for (const selection of choose(kind, info, meeting, player, bot, rng)) {
          if (game.finished || game.currentState !== state) break;
          report.votes++;
          report.meetings[meeting.name] = (report.meetings[meeting.name] || 0) + 1;
          player.user.socket.sendToServer("vote", { meetingId: meeting.id, selection });
        }
      }
      if (meeting.voting && !meeting.finished) {
        const memberIds = new Set(Object.values(meeting.members).map((m) => m.id));
        const voters = Object.keys(meeting.votes);
        if (voters.length > memberIds.size || voters.some((v) => !memberIds.has(v)))
          violate("vote-count", { meeting: meeting.name, voters: voters.length, members: memberIds.size, state: stateName });
        for (const v of voters) {
          const ts = Array.isArray(meeting.votes[v]) ? meeting.votes[v] : [meeting.votes[v]];
          if (meeting.multi && ts.length > meeting.multiMax)
            violate("vote-count", { meeting: meeting.name, voter: v, selected: ts.length, multiMax: meeting.multiMax, state: stateName });
          if (meeting.inputType !== "text") for (const t of ts)
            if (!meeting.targets.includes(t) && !["*", "No", meeting.displayOptions?.customBooleanNegativeReply].includes(t))
              violate("vote-target", { meeting: meeting.name, voter: v, target: t, state: stateName });
        }
      }
    }
    if (!game.finished && game.currentState === state) {
      if (!game.timers.main) throw new Error("No main timer in active game");
      game.timers.main.end();
    }
    await new Promise(setImmediate);
    if (!game.finished && game.currentState === state) throw new Error("Game did not advance after its deadline");
  }
  if (failed) return;
  if (!game.finished) violate("unbounded", { steps: input.maxSteps });
  else if (!report.winners || !Object.values(report.winners).some((g) => g.length)) violate("no-winner", {});
  report.steps = report.states.length;
  report.alive = game.players.filter((p) => p.alive).map((p) => `${p.user.id}=${p.role.name}`);
  report.states = report.states.slice(-12);
  report.status = "finished";
  game.clearTimers();
  if (failed) return;
  process.send(report, () => process.exit(0));
});

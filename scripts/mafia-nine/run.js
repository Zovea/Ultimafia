// CLI: plays seeded 9-player personality games and prints JSON counts plus replayable failures.
process.env.NODE_ENV = "test";
const fs = require("fs");
const path = require("path");
const { runCase } = require("../mafia-fuzz/run");
const { setups, personalities } = require("./setups");
async function main() {
  const args = process.argv.slice(2);
  const options = { seed: 1, games: 50, steps: 120, timeout: 20000, jobs: 4, setup: "", root: path.resolve(__dirname, "../.."), output: "" };
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].replace(/^--/, "");
    if (!(key in options) || args[i + 1] == null) throw new Error(`Unknown or incomplete option: ${args[i]}`);
    options[key] = ["setup", "root", "output"].includes(key) ? args[i + 1] : Number(args[i + 1]);
  }
  for (const key of ["seed", "games", "steps", "timeout", "jobs"])
    if (!Number.isSafeInteger(options[key]) || options[key] < (key === "seed" ? 0 : 1)) throw new Error(`Invalid --${key}`);
  const names = options.setup ? options.setup.split(",") : Object.keys(setups);
  for (const name of names) if (!setups[name]) throw new Error(`Unknown setup ${name}`);
  const root = path.resolve(options.root);
  const worker = path.join(__dirname, "worker.js");
  const inputs = Array.from({ length: options.games }, (_, i) => {
    const seed = (options.seed + i) >>> 0;
    return { seed, setup: names[seed % names.length], maxSteps: options.steps, root };
  });
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(options.jobs, inputs.length) }, async () => {
    while (next < inputs.length) {
      const input = inputs[next++];
      results.push(await runCase(input, options.timeout, worker));
    }
  }));
  results.sort((a, b) => a.seed - b.seed);
  const summary = { root, head: null, games: results.length, status: {}, bySetup: {}, byPersonality: {}, winners: {}, avgSteps: 0, votes: 0, messages: 0, docSaves: 0, meetings: {}, failures: [] };
  try { summary.head = require("child_process").execSync("git rev-parse HEAD", { cwd: root }).toString().trim(); } catch (e) { summary.head = null; }
  for (const p of personalities) summary.byPersonality[p] = { seats: 0, wins: 0 };
  let steps = 0;
  for (const r of results) {
    if (r.status === "finished" && r.violations?.length) r.status = "violation";
    summary.status[r.status] = (summary.status[r.status] || 0) + 1;
    const s = summary.bySetup[r.setup] || (summary.bySetup[r.setup] = { games: 0, finished: 0, violation: 0, failure: 0, winners: {} });
    s.games++;
    s[r.status] = (s[r.status] || 0) + 1;
    steps += r.steps || 0;
    summary.votes += r.votes || 0;
    summary.messages += r.messages || 0;
    summary.docSaves += r.docSaves || 0;
    for (const m in r.meetings || {}) summary.meetings[m] = (summary.meetings[m] || 0) + r.meetings[m];
    const won = new Set();
    for (const group in r.winners || {}) {
      s.winners[group] = (s.winners[group] || 0) + 1;
      summary.winners[group] = (summary.winners[group] || 0) + 1;
      for (const u of r.winners[group]) won.add(u);
    }
    (r.personalities || []).forEach((p, i) => {
      summary.byPersonality[p].seats++;
      if (won.has(`user${i}`)) summary.byPersonality[p].wins++;
    });
    if (r.status !== "finished")
      summary.failures.push({ seed: r.seed, setup: r.setup, status: r.status,
        error: r.error ? r.error.split("\n").slice(0, 4).join("\n") : undefined, violations: r.violations,
        roles: r.roles, alive: r.alive, personalities: r.personalities, lastStates: r.states,
        replay: `NODE_ENV=test node scripts/mafia-nine/run.js --seed ${r.seed} --games 1 --setup ${r.setup} --root ${root}` });
  }
  summary.avgSteps = results.length ? Number((steps / results.length).toFixed(2)) : 0;
  const json = JSON.stringify(summary, null, 2);
  if (options.output) fs.writeFileSync(options.output, json + "\n");
  console.log(json);
  process.exitCode = summary.failures.length ? 1 : 0;
}
main().catch((error) => { console.error(error); process.exitCode = 2; });

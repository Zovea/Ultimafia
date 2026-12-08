// Runs modules/chat.js in a child process to check who may start DMs and the group chat size cap.
const chai = require("chai"),
  expect = chai.expect;
const path = require("path");
const { spawn } = require("child_process");
const WebSocket = require("ws");
const db = require("../db/db");
const redis = require("../modules/redis");
const models = require("../db/models");
const { stringifyMessage, parseMessage } = require("../lib/sockets");

const PORT = 3800 + Math.floor(Math.random() * 90);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function client(userId) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
  const events = [];
  const c = {
    events,
    send: (e, d) => ws.send(stringifyMessage(e, d)),
    close: () => ws.terminate(),
    async waitFor(name, pred = () => true, ms = 4000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const hit = events.find(([e, d]) => e === name && pred(d));
        if (hit) return hit[1];
        await sleep(25);
      }
      throw new Error(`no ${name} for ${userId}`);
    },
    clear: () => events.splice(0),
    async say(text) {
      await sleep(600);
      c.send("sendMessage", text);
    },
  };
  c.ready = new Promise((resolve) => {
    ws.on("message", async (raw) => {
      raw = raw.toString();
      if (raw === "p") return ws.send("p");
      const [e, d] = parseMessage(raw);
      events.push([e, d]);
      if (e === "connected") c.send("auth", await redis.createAuthToken(userId));
      if (e === "chatInfo") resolve(d);
    });
  });
  return c;
}

describe("Chat server DM privacy and group size", function () {
  this.timeout(30000);
  let proc;
  const crowd = Array.from({ length: 25 }, (_, i) => `prX${i}`);
  const ids = ["prA", "prFriend", "prStranger", "prOpen", "prMod", "prAdmin", ...crowd];
  const groups = [];

  before(async function () {
    await db.promise;
    await redis.client.flushdbAsync();
    await models.User.deleteMany({ id: { $in: ids } });
    await models.ChatChannel.deleteMany({ memberIds: { $in: ids } });
    await models.Friend.deleteMany({ userId: { $in: ids } });
    for (const id of ids) {
      await models.User.create({
        id, name: "N" + id, deleted: false, joined: Date.now(), blockedUsers: [],
        settings: { allowAllDMs: id === "prOpen" || id.startsWith("prX") },
      });
      await redis.cacheUserInfo(id, true);
    }
    await models.Friend.create({ userId: "prFriend", friendId: "prA" });
    await models.Friend.create({ userId: "prA", friendId: "prFriend" });
    for (const [name, userId] of [["Mod", "prMod"], ["Admin", "prAdmin"]]) {
      let group = await models.Group.findOne({ name });
      if (!group) {
        group = await models.Group.create({ name, rank: name === "Admin" ? 10 : 5 });
        groups.push(group._id);
      }
      const u = await models.User.findOne({ id: userId }).select("_id");
      await models.InGroup.create({ user: u._id, group: group._id });
    }
    proc = spawn(process.execPath, [path.join(__dirname, "../modules/chat.js")], {
      env: { ...process.env, CHAT_PORT: String(PORT), SOCKET_PING_INTERVAL: "60000", SERVER_SOCKET_PING_INTERVAL: "60000" },
      stdio: "ignore",
    });
    for (let i = 0; i < 60; i++) {
      await sleep(100);
      const ok = await new Promise((res) => {
        const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
        ws.on("open", () => { ws.terminate(); res(true); });
        ws.on("error", () => res(false));
      });
      if (ok) return;
    }
    throw new Error("chat server did not start");
  });

  after(async function () {
    if (proc) proc.kill("SIGKILL");
    const users = await models.User.find({ id: { $in: ids } }).select("_id");
    await models.InGroup.deleteMany({ user: { $in: users.map((u) => u._id) } });
    await models.Group.deleteMany({ _id: { $in: groups } });
    await models.User.deleteMany({ id: { $in: ids } });
    await models.ChatChannel.deleteMany({ memberIds: { $in: ids } });
    await models.ChannelOpen.deleteMany({ user: { $in: ids } });
    await models.Friend.deleteMany({ userId: { $in: ids } });
    await models.ChatMessage.deleteMany({ senderId: { $in: ids } });
  });

  it("lets friends start a DM and records who created it", async function () {
    const a = client("prA");
    await a.ready;
    a.send("newDMChannel", ["prFriend"]);
    const info = await a.waitFor("newDirectChannel");
    expect(info.channel.creatorId).to.equal("prA");
    a.close();
  });

  it("refuses a DM from a non-friend by default", async function () {
    const s = client("prStranger");
    await s.ready;
    s.send("newDMChannel", ["prA"]);
    expect(await s.waitFor("error")).to.equal("NprA only accepts DMs from friends.");
    expect(s.events.some(([e]) => e === "newDirectChannel")).to.equal(false);
    s.close();
  });

  it("allows anyone when the recipient turns on Allow DMs from Anyone", async function () {
    const s = client("prStranger");
    await s.ready;
    s.send("newDMChannel", ["prOpen"]);
    const info = await s.waitFor("newDirectChannel");
    s.send("getChannel", info.channel.id);
    await s.waitFor("channel");
    await s.say("hi open");
    await s.waitFor("message", (m) => m.content === "hi open");
    s.close();
  });

  it("lets a moderator DM anyone and the user reply", async function () {
    const m = client("prMod"), s = client("prStranger");
    await Promise.all([m.ready, s.ready]);
    m.send("newDMChannel", ["prStranger"]);
    const info = await m.waitFor("newDirectChannel");
    s.send("getChannel", info.channel.id);
    await s.waitFor("channel");
    await s.say("reply to mod");
    await s.waitFor("message", (msg) => msg.content === "reply to mod");
    m.close(); s.close();
  });

  it("caps a non-admin group chat at 25 members", async function () {
    const s = client("prStranger");
    await s.ready;
    s.send("newDMChannel", crowd);
    expect(await s.waitFor("error")).to.equal("Group chats can have at most 25 members.");
    s.send("newDMChannel", crowd.slice(0, 24));
    const info = await s.waitFor("newDirectChannel");
    expect(info.channel.members).to.have.lengthOf(25);
    s.close();
  });

  it("lets an admin make a larger group chat", async function () {
    const ad = client("prAdmin");
    await ad.ready;
    ad.send("newDMChannel", crowd);
    const info = await ad.waitFor("newDirectChannel");
    expect(info.channel.members).to.have.lengthOf(26);
    expect(info.channel.creatorId).to.equal("prAdmin");
    ad.close();
  });
});

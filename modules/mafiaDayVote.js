const { MafiaDayVote } = require("../db/models");

const initial = { enabled: false, percent: 67, seconds: 90, cancelOpposing: false };

async function read() {
  return (await MafiaDayVote.findById("site").select("-_id -__v").lean()) || { ...initial };
}

function valid(rule) {
  return rule && typeof rule.enabled === "boolean" &&
    typeof rule.cancelOpposing === "boolean" &&
    Number.isInteger(rule.percent) && rule.percent >= 1 && rule.percent <= 100 &&
    Number.isInteger(rule.seconds) && rule.seconds >= 1 && rule.seconds <= 600;
}

async function save({ enabled, percent, seconds, cancelOpposing }) {
  const rule = { enabled, percent, seconds, cancelOpposing };
  await MafiaDayVote.updateOne({ _id: "site" }, { $set: rule }, { upsert: true });
  return rule;
}

module.exports = { read, valid, save };

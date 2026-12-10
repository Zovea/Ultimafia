// Fixed 9-player setups and bot personalities for the nine-player regression harness.
const setups = {
  vanilla: { Villager: 7, Mafioso: 2 },
  classic: { Villager: 4, Cop: 1, Doctor: 1, Vigilante: 1, Mafioso: 1, Godfather: 1 },
  killer: { Villager: 4, Cop: 1, Doctor: 1, Mafioso: 2, "Serial Killer": 1 },
  fool: { Villager: 4, Cop: 1, Doctor: 1, Mafioso: 1, Hooker: 1, Fool: 1 },
  paralyzer: { Villager: 5, Cop: 1, Doctor: 1, Mafioso: 1, Paralyzer: 1 },
  guarded: { Villager: 3, Cop: 1, Doctor: 1, Bodyguard: 1, Mafioso: 1, Godfather: 1, Survivor: 1 },
  arson: { Villager: 4, Detective: 1, Medic: 1, Mafioso: 1, Janitor: 1, Arsonist: 1 },
};
const personalities = ["aggressive", "cautious", "follower", "contrarian", "liar", "hoarder"];
const order = { aggressive: 0, liar: 1, hoarder: 2, cautious: 3, contrarian: 4, follower: 5 };
function build(name) {
  const roles = setups[name];
  const total = Object.values(roles).reduce((a, b) => a + b, 0);
  return { total, roles: [roles], numMissions: 5, firstTeamSize: 2, lastTeamSize: 3, teamFailLimit: 5 };
}
module.exports = { setups, personalities, order, build };

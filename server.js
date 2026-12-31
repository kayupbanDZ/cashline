const express = require("express");
const TelegramBot = require("node-telegram-bot-api");

const app = express();
const bot = new TelegramBot(process.env.TOKEN, { polling: true });

const PICKS = {
  date: "31 décembre 2026",
  sur: [
    { pick: "Man United gagne", cote: 1.53, why: "2 blanchissages de suite" },
    { pick: "Arsenal gagne chez Fulham", cote: 1.57, why: "Le leader contre un adversaire à 6,75" }
  ],
  equilibre: [
    { pick: "St. Brown 5,5 réceptions", cote: 1.79, why: "9/10 dans ses 10 derniers" }
  ],
  risque: [
    { pick: "Chicago gagne à Boston", cote: 5.24, why: "62% de l'argent réel — mise réduite" }
  ]
};

function formatPicks(p) {
  return "💰 CA$HLINE — PICKS DU JOUR 💰\n📅 " + p.date + "\n\n" +
    p.sur.map(x => "✅ PARI SÛR : " + x.pick + " — " + x.cote + "\n(" + x.why + ")").join("\n") + "\n\n" +
    p.equilibre.map(x => "⚖️ ÉQUILIBRÉ : " + x.pick + " — " + x.cote + "\n(" + x.why + ")").join("\n") + "\n\n" +
    p.risque.map(x => "⚠️ RISQUÉ (mise réduite) : " + x.pick + " — " + x.cote + "\n(" + x.why + ")").join("\n") +
    "\n\n💼 2% du bankroll par pari, max 5%.\nAucun pick garanti. 18+";
}

app.get("/api/picks", (req, res) => res.json(PICKS));

app.post("/api/envoyer", async (req, res) => {
  await bot.sendMessage(process.env.CANAL, formatPicks(PICKS));
  res.json({ ok: true });
});

bot.on("message", (msg) => {
  if (msg.chat.type !== "private") return;
  const t = msg.text.toLowerCase();
  if (t.includes("pick") || t.includes("pari")) {
    bot.sendMessage(msg.chat.id, formatPicks(PICKS));
  } else if (t.includes("curry") || t.includes("blessure")) {
    bot.sendMessage(msg.chat.id, "🏀 Curry : day-to-day (genou). Houston ML renforcé.");
  } else {
    bot.sendMessage(msg.chat.id, "💰 Bienvenue au Ca$hLine !\nÉcris 'pick' pour les picks du jour.");
  }
});

bot.sendMessage(process.env.CANAL, formatPicks(PICKS))
  .then(() => console.log("✅ Picks envoyés dans le canal !"))
  .catch(e => console.log("⚠️ Erreur :", e.message));

app.listen(process.env.PORT || 3000, () => console.log("🌐 API en ligne"));

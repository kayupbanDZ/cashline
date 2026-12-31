const express = require("express");
const TelegramBot = require("node-telegram-bot-api");

const app = express();
app.use(express.static("public"));
const bot = new TelegramBot(process.env.TOKEN, { polling: true });

// ===== LE MOTEUR — les données des bots =====
const GAMES = [
  { sport:"Basketball", heure:"19h", match:"Detroit Pistons vs New Orleans Pelicans", injNiveau:2, paris:[
    { label:"Detroit gagne", cote:1.27, q:"bon", t:"Detroit à domicile, cote sûre — Cunningham out réduit la marge mais le favori tient." },
    { label:"New Orleans gagne", cote:3.95, q:"mauv", t:"Extérieur contre un Top 3 de l'Est — la cote ne justifie pas le risque." } ] },
  { sport:"Basketball", heure:"20h", match:"Boston Celtics vs Chicago Bulls", injNiveau:0, paris:[
    { label:"Boston gagne", cote:1.18, q:"bon", t:"13 victoires de suite — la forme la plus chaude de la ligue." },
    { label:"Chicago gagne", cote:5.24, q:"risq", t:"19% de chances, MAIS 62% de l'argent réel des gros joueurs — signal de valeur. Mise réduite ou passe." } ] },
  { sport:"Basketball", heure:"22h", match:"Houston Rockets vs Golden State Warriors", injNiveau:2, paris:[
    { label:"Houston gagne", cote:1.35, q:"bon", t:"Curry out (genou) — Houston est devenu net favori." },
    { label:"Golden State gagne", cote:3.34, q:"mauv", t:"Sans Curry, Golden State perd son moteur. Déconseillé." } ] },
  { sport:"Hockey", heure:"16h", match:"Washington Capitals vs NY Islanders", injNiveau:0, paris:[
    { label:"Washington gagne", cote:1.74, q:"bon", t:"4 victoires de suite, alignements complets." },
    { label:"Islanders gagne", cote:2.22, q:"risq", t:"Possible mais rien ne justifie une mise pleine." } ] },
  { sport:"Hockey", heure:"19h30", match:"Edmonton Oilers vs Boston Bruins", injNiveau:0, paris:[
    { label:"Edmonton gagne", cote:1.74, q:"bon", t:"McDavid : 17 matchs de suite avec point, 12 victoires en 14 matchs." },
    { label:"Boston gagne", cote:2.15, q:"mauv", t:"Boston a fini 2-5 dans ses 7 derniers." } ] },
  { sport:"Football", heure:"13h", match:"Chicago Bears vs Detroit Lions", injNiveau:0, paris:[
    { label:"Bears gagnent", cote:1.62, q:"bon", t:"Match le plus serré de la semaine — le ML à domicile est le plus sûr." },
    { label:"Lions gagnent", cote:2.35, q:"risq", t:"Possible, mais l'avantage terrain penche pour Chicago." } ] },
  { sport:"Soccer", heure:"14h30", match:"Manchester United vs Sunderland", injNiveau:0, paris:[
    { label:"Man United gagne", cote:1.53, q:"bon", t:"LE pick le plus fiable du jour : deux blanchissages de suite." },
    { label:"Sunderland gagne", cote:5.25, q:"mauv", t:"Extérieur contre United qui doit gagner — refuse." } ] },
  { sport:"Soccer", heure:"19h30", match:"Fulham vs Arsenal", injNiveau:0, paris:[
    { label:"Arsenal gagne", cote:1.57, q:"bon", t:"Le leader chez un adversaire à 6,75 — écart de niveau clair." },
    { label:"Fulham gagne", cote:6.75, q:"mauv", t:"Contre le leader : refuse." } ] }
];

const BLESSURES = [
  "🏀 Curry (GSW) : OUT, day-to-day — Houston ML renforcé",
  "🏀 Cunningham (DET) : OUT — Detroit −9,5 → −8,5",
  "🏀 Barnes et Kawhi (TOR) : OUT",
  "⚽ Aucune absence majeure en Premier League — vérifier les compositions 1h avant"
];

// ===== LES OUTILS =====
function picksDuJour() {
  const sur = [], risq = [];
  GAMES.forEach(g => g.paris.forEach(p => {
    if (p.q === "bon") sur.push(p);
    else if (p.q === "risq") risq.push(p);
  }));
  return { sur: sur.slice(0, 2), equilibre: sur.slice(2, 3), risque: risq.slice(0, 1) };
}

function formatPicks() {
  const p = picksDuJour();
  let t = "💰 CA$HLINE — PICKS DU JOUR 💰\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n\n";
  p.sur.forEach(x => t += "✅ PARI SÛR : " + x.label + " — " + x.cote.toFixed(2) + "\n(" + x.t + ")\n\n");
  p.risque.forEach(x => t += "⚠️ RISQUÉ (mise réduite) : " + x.label + " — " + x.cote.toFixed(2) + "\n(" + x.t + ")\n\n");
  t += "💼 2% du bankroll par pari, max 5%.\nAucun pick garanti. 18+";
  return t;
}

function verdictPour(texte) {
  const t = texte.toLowerCase();
  const resultats = [];
  GAMES.forEach(g => g.paris.forEach(p => {
    if (t.includes(p.label.toLowerCase().split(" ")[0])) {
      resultats.push("🔮 VERDICT pour « " + p.label + " » (" + g.sport + ", cote " + p.cote.toFixed(2) + ") :\n" +
        (p.q === "bon" ? "✅ BON PARI — " : p.q === "risq" ? "⚠️ PARI RISQUÉ — " : "❌ MAUVAIS PARI — ") + p.t);
    }
  }));
  return resultats.length ? resultats.join("\n\n") : null;
}

// ===== L'API — ton site peut tout demander =====
app.get("/api/picks", (req, res) => res.json(picksDuJour()));
app.get("/api/games", (req, res) => res.json(GAMES));
app.get("/api/blessures", (req, res) => res.json(BLESSURES));
app.get("/api/verdict", (req, res) => {
  const v = verdictPour(req.query.q || "");
  res.json({ verdict: v || "Aucun verdict pour cette recherche" });
});
app.post("/api/envoyer", async (req, res) => {
  await bot.sendMessage(process.env.CANAL, formatPicks());
  res.json({ ok: true });
});

// ===== LE MESSAGER — Telegram =====
bot.sendMessage(process.env.CANAL, formatPicks())
  .then(() => console.log("✅ Picks envoyés dans le canal !"))
  .catch(e => console.log("⚠️ Erreur canal :", e.message));

bot.on("message", (msg) => {
  if (msg.chat.type !== "private") return;
  const t = msg.text.toLowerCase();
  if (t.includes("pick") || t.includes("pari") || t.includes("start")) {
    bot.sendMessage(msg.chat.id, formatPicks());
  } else if (t.includes("blessure") || t.includes("curry") || t.includes("out")) {
    bot.sendMessage(msg.chat.id, "🏥 BLESSURES DU JOUR :\n\n" + BLESSURES.join("\n"));
  } else {
    const v = verdictPour(t);
    if (v) bot.sendMessage(msg.chat.id, v);
    else bot.sendMessage(msg.chat.id, "💰 Bienvenue au Ca$hLine !\n\nÉcris 'pick' pour les picks du jour.\nÉcris le nom d'une équipe (ex: Boston) pour son verdict.\nÉcris 'blessure' pour les blessures du jour.");
  }
});

app.listen(process.env.PORT || 3000, () => console.log("🌐 API en ligne"));

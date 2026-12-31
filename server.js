const express = require("express");
const TelegramBot = require("node-telegram-bot-api");
const cron = require("node-cron");
const fs = require("fs");

const app = express();
app.use(express.static("public"));
const bot = new TelegramBot(process.env.TOKEN, { polling: true });
const CANAL = process.env.CANAL;
const CANAL_VIP = process.env.CANAL_VIP || CANAL;
const ODDS_KEY = process.env.ODDS_API_KEY || "";
const SITE_URL = process.env.SITE_URL || "";

// ===== LE MOTEUR AUTO — les données vivantes =====
let GAMES = [];
let dernierCatalogue = [];
let STATS = { gagnes: 0, perdus: 0, historique: [] };
try { STATS = JSON.parse(fs.readFileSync("stats.json", "utf8")); } catch(e) {}
function sauverStats() { try { fs.writeFileSync("stats.json", JSON.stringify(STATS)); } catch(e) {} }

const LIGUES = [
  { sport:"Basketball", espn:"https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard", odds:"basketball_nba" },
  { sport:"Hockey", espn:"https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard", odds:"icehockey_nhl" },
  { sport:"Football", espn:"https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard", odds:"americanfootball_nfl" },
  { sport:"Soccer", espn:"https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard", odds:"soccer_epl" }
];

// Le verdict automatique selon la cote — le coeur de l'algorithme
function verdictAuto(cote, favori, sport) {
  const prob = Math.round(100 / cote);
  if (cote <= 1.6) return { q:"bon", t:`Le marché voit un favori clair (cote ${cote.toFixed(2)} — environ ${prob}% de probabilité implicite). Cote courte = risque faible : le pari le plus solide de ce match. Mise : 2% du bankroll.` };
  if (cote <= 3.0) return { q:"risq", t:`Un match équilibré selon le marché (cote ${cote.toFixed(2)} — environ ${prob}% de probabilité implicite). Les deux côtés ont de la valeur possible : mise réduite de 1%, surveille les news d'avant-match.` };
  return { q:"mauv", t:`Le marché voit cet underdog à environ ${prob}% de chances (cote ${cote.toFixed(2)}). Mathématiquement, ce pari perd plus souvent qu'il ne gagne — à réserver aux chasseurs de value qui voient quelque chose que le marché ne voit pas.` };
}

// Charge les matchs du jour depuis ESPN (gratuit, sans clé)
async function chargerMatchs() {
  const games = [];
  for (const l of LIGUES) {
    try {
      const r = await fetch(l.espn);
      const d = await r.json();
      const events = (d.events || []).slice(0, 5);
      for (const ev of events) {
        const comp = ev.competitions[0];
        const home = comp.competitors.find(c => c.homeAway === "home");
        const away = comp.competitors.find(c => c.homeAway === "away");
        if (!home || !away) continue;
        const heure = new Date(ev.date).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit", timeZone: "America/Toronto" });
        games.push({
          sport: l.sport, heure, match: home.team.displayName + " vs " + away.team.displayName,
          paris: [
            { label: home.team.displayName + " gagne", cote: null, q: null, t: "" },
            (l.sport === "Soccer" ? { label: "Match nul", cote: null, q: null, t: "" } : null),
            { label: away.team.displayName + " gagne", cote: null, q: null, t: "" }
          ].filter(Boolean)
        });
      }
    } catch(e) { console.log("ESPN " + l.sport + " indisponible :", e.message); }
  }
  return games;
}

// Charge les vraies cotes depuis The Odds API (gratuit avec ta clé)
async function chargerCotes() {
  if (!ODDS_KEY) return {};
  const cotes = {};
  for (const l of LIGUES) {
    try {
      const r = await fetch("https://api.the-odds-api.com/v4/sports/" + l.odds + "/odds/?apiKey=" + ODDS_KEY + "&regions=us&markets=h2h&format=decimal");
      if (!r.ok) continue;
      const d = await r.json();
      (d || []).forEach(ev => {
        const bk = (ev.bookmakers || []).find(b => b.key === "draftkings") || (ev.bookmakers || [])[0];
        if (!bk) return;
        const mk = (bk.markets || []).find(m => m.key === "h2h");
        if (!mk) return;
        mk.outcomes.forEach(o => { cotes[o.name.toLowerCase()] = o.price; });
      });
    } catch(e) { console.log("Odds " + l.sport + " indisponible :", e.message); }
  }
  return cotes;
}

// La grande mise à jour — tout se rafraîchit automatiquement
letdernier: {}
let miseAJour = null;
async function rafraichirTout() {
  try {
    console.log("🔄 Mise à jour des données...");
    const nouveaux = await chargerMatchs();
    if (nouveaux.length) GAMES = nouveaux;
    const cotes = await chargerCotes();
    GAMES.forEach(g => g.paris.forEach(p => {
      const nom = p.label.replace(" gagne", "").replace(" gagnent", "").toLowerCase();
      const c = cotes[nom];
      if (c) {
        p.cote = c;
        const v = verdictAuto(c);
        p.q = v.q; p.t = v.t;
      } else {
        p.cote = p.cote || null;
        p.q = p.q || "risq";
        p.t = p.t || "Cote en cours de publication chez les bookmakers — vérifie sur ton bookmaker avant de miser.";
      }
    }));
    miseAJour = new Date();
    console.log("✅ Données à jour : " + GAMES.length + " matchs · " + new Date().toLocaleTimeString("fr-CA"));
  } catch(e) { console.log("Erreur mise à jour :", e.message); }
}

// ===== LES OUTILS =====
let MULTIS = [];

function genererMultis() {
  const bons = GAMES.flatMap(g => g.paris.filter(p => p.q === "bon").map(p => ({ ...p, match: g.match, sport: g.sport })));
  const mauvais = GAMES.flatMap(g => g.paris.filter(p => p.q === "mauv").map(p => ({ ...p, match: g.match, sport: g.sport })));
  bons.sort((a, b) => a.cote - b.cote);
  const multis = [];
  if (bons.length >= 2) {
    multis.push({ nom:"Multi sécurisé — les favoris les plus solides",
      legs: bons.slice(0, Math.min(3, bons.length)).map(p => ({ label: p.match + " — " + p.label, cote: p.cote })),
      note:"Les favoris les plus clairs du marché aujourd'hui." });
  }
  if (mauvais.length >= 2) {
    multis.push({ nom:"Multi risqué — le rêve à grosse cote",
      legs: mauvais.slice(0, Math.min(3, mauvais.length)).map(p => ({ label: p.match + " — " + p.label, cote: p.cote })),
      note:"Le billet de loterie du jour — mise minimale." });
  }
  MULTIS = multis;
}

async function sendLong(chatId, texte) {
  const LIMITE = 3800;
  let reste = texte;
  while (reste.length > 0) {
    let morceau = reste.slice(0, LIMITE);
    if (reste.length > LIMITE) {
      const coupe = morceau.lastIndexOf("\n\n");
      if (coupe > 1000) morceau = morceau.slice(0, coupe);
    }
    try { await bot.sendMessage(chatId, morceau); } catch(e) { console.log("Erreur envoi:", e.message); }
    reste = reste.slice(morceau.length).trim();
  }
}

function formatNews() {
  return "📰 VÉRIFICATION DES NEWS — " + new Date().toLocaleString("fr-CA") + "\n\n" +
    "Les matchs du jour sont chargés automatiquement depuis les marchés.\n" +
    "Écris 'catalogue' pour voir tous les paris du jour.";
}

function formatSelection(legs) {
  return "💰 CA$HLINE — PICKS DU JOUR 💰\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n\n" +
    legs.map((l, i) => (i + 1) + ". " + l.label + " — cote " + (l.cote ? l.cote.toFixed(2) : "?")).join("\n") +
    "\n\n💼 2% du bankroll par pari, max 5%.\nAucun pick garanti. 18+";
}

function formatPicks() {
  const top = GAMES.flatMap(g => g.paris).filter(p => p.q === "bon").sort((a, b) => a.cote - b.cote)[0];
  const sur = GAMES.flatMap(g => g.paris).filter(p => p.q === "bon" && p !== top);
  const risq = GAMES.flatMap(g => g.paris).filter(p => p.q === "risq");

  let t = "💰👑 CA$HLINE VIP — ANALYSE DU JOUR 💰👑\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n";
  t += "📊 Données en direct · mises à jour automatiquement\n\n";

  t += "🏆 BET DE LA JOURNÉE\n━━━━━━━━━━━━━\n";
  if (top) t += "🔥 " + top.label + " — cote " + top.cote.toFixed(2) + "\n📖 " + top.t + "\n";

  t += "\n✅ SAFE BETS — LES PARIS SÛRS\n━━━━━━━━━━━━━\n";
  sur.forEach((p, i) => t += (i + 1) + ". " + p.label + " — cote " + p.cote.toFixed(2) + "\n📖 " + p.t + "\n\n");

  t += "⚠️ RISKY BETS — LES MATCHS SERRÉS\n━━━━━━━━━━━━━\n";
  risq.slice(0, 4).forEach((p, i) => t += (i + 1) + ". " + p.label + " — cote " + p.cote.toFixed(2) + "\n📖 " + p.t + "\n\n");

  t += "🎲 MULTIS DU CLUB\n━━━━━━━━━━━━━\n";
  MULTIS.forEach(m => {
    const cote = m.legs.reduce((a, b) => a * b.cote, 1);
    const prob = m.legs.reduce((a, b) => a / b.cote, 1) * 100;
    t += "🎲 " + m.nom + "\n" + m.legs.map(l => "• " + l.label + " (" + l.cote.toFixed(2) + ")").join("\n") +
      "\n➡️ Cote : " + cote.toFixed(2) + " · " + prob.toFixed(1) + "% que tout passe\n" + m.note + "\n\n";
  });

  t += "💼 RÈGLES DE BANKROLL\n━━━━━━━━━━━━━\n2% par pari sûr, 1% sur les risqués, JAMAIS plus de 5% au total.\n\nAucun pick n'est garanti — mais chaque pick est expliqué. 18+ · Misez responsable.";
  return t;
}

function formatBilanAuto() {
  const total = STATS.gagnes + STATS.perdus;
  const taux = total ? Math.round(STATS.gagnes / total * 100) : 0;
  return "🌙 CA$HLINE — C'EST TOUT POUR AUJOURD'HUI\n━━━━━━━━━━━━━\n\n📈 Bilan du club : ✅ " + STATS.gagnes + " · ❌ " + STATS.perdus + " · 🎯 " + taux + "%\n\n💪 Demain 9h : nouvelle analyse automatique.\n💼 2% par pari · jamais 5%+\n🧊 Décisions à froid · 📈 le long terme compte\n\nMerci d'être dans le club 💰\n18+ · Misez responsable";
}

function verdictPour(texte) {
  const t = texte.toLowerCase();
  const r = [];
  GAMES.forEach(g => g.paris.forEach(p => {
    const mots = p.label.toLowerCase().split(" ")[0];
    if (mots.length > 2 && t.includes(mots)) {
      r.push("🔮 VERDICT — " + p.label + " (" + g.sport + ", cote " + (p.cote ? p.cote.toFixed(2) : "?") + ")\n" +
        (p.q === "bon" ? "✅ BON PARI — " : p.q === "risq" ? "⚠️ PARI RISQUÉ — " : "❌ MAUVAIS PARI — ") + p.t);
    }
  }));
  return r.length ? r.join("\n\n") : null;
}

// ===== L'API =====
app.get("/api/games", (req, res) => res.json(GAMES));
app.get("/api/multis", (req, res) => res.json(MULTIS));
app.get("/api/stats", (req, res) => res.json(STATS));
app.get("/api/catalogue", (req, res) => res.json(dernierCatalogue));
app.get("/api/verdict", (req, res) => { const v = verdictPour(req.query.q || ""); res.json({ verdict: v || "Aucun verdict" }); });
app.post("/api/envoyer", async (req, res) => {
  await sendLong(CANAL_VIP, formatPicks());
  res.json({ ok: true });
});

// ===== LES AUTOMATISMES =====
cron.schedule("0 9 * * *", async () => {
  console.log("⏰ Routine du matin : mise à jour + picks");
  await rafraichirTout(); genererMultis();
  await sendLong(CANAL_VIP, formatPicks());
}, { timezone: "America/Toronto" });

cron.schedule("0 * * * *", async () => {
  await rafraichirTout(); genererMultis();   // tout reste à l'heure, chaque heure
}, { timezone: "America/Toronto" });

cron.schedule("30 22 * * *", () => {
  sendLong(CANAL_VIP, formatBilanAuto());
  sendLong(CANAL, formatBilanAuto());
}, { timezone: "America/Toronto" });

if (SITE_URL) setInterval(() => fetch(SITE_URL).catch(() => {}), 600000);

// ===== LE MESSAGER =====
bot.on("message", (msg) => {
  try {
    if (msg.chat.type !== "private") return;
    const t = msg.text;

    if (t.toLowerCase() === "/start") {
      bot.sendMessage(msg.chat.id, "💰 Bienvenue au CA$HLINE — L'avantage en direct\n\n🏆 Le bet de la journée 9h — expliqué\n✅ Safe bets, risky bets, multis du club\n📊 Données des marchés en direct\n🌙 Le bilan du soir 22h30\n\n💼 2% par pari · jamais 5%+\nÉcris 'pick' pour les picks. 18+");
      return;
    }

    if (t.toLowerCase().startsWith("#gagne")) {
      STATS.gagnes++; STATS.historique.unshift({ date: new Date().toLocaleDateString("fr-CA"), r: "gagné" }); sauverStats();
      const tot = STATS.gagnes + STATS.perdus;
      bot.sendMessage(msg.chat.id, "✅ Enregistré ! Bilan : " + STATS.gagnes + "-" + STATS.perdus + " (" + Math.round(STATS.gagnes/tot*100) + "%)");
    } else if (t.toLowerCase().startsWith("#perdu")) {
      STATS.perdus++; STATS.historique.unshift({ date: new Date().toLocaleDateString("fr-CA"), r: "perdu" }); sauverStats();
      const tot = STATS.gagnes + STATS.perdus;
      bot.sendMessage(msg.chat.id, "❌ Enregistré. Bilan : " + STATS.gagnes + "-" + STATS.perdus + " (" + Math.round(STATS.gagnes/tot*100) + "%)");
    } else if (t.toLowerCase().startsWith("#stats")) {
      sendLong(msg.chat.id, "📊 BILAN DU CLUB\n\n✅ " + STATS.gagnes + " gagnés\n❌ " + STATS.perdus + " perdus\n🎯 " + (STATS.gagnes + STATS.perdus ? Math.round(STATS.gagnes/(STATS.gagnes+STATS.perdus)*100) : 0) + "%\n\n" + STATS.historique.slice(0, 10).map(h => h.date + " : " + h.r).join("\n"));
    } else if (t.toLowerCase().startsWith("#alerte ")) {
      sendLong(CANAL_VIP, "🚨 ALERTE VIP 🚨\n\n" + t.replace(/^#alerte /i, "").trim());
      bot.sendMessage(msg.chat.id, "✅ Alerte publiée dans le VIP.");
    } else if (t.toLowerCase().startsWith("#social ")) {
      sendLong(CANAL_VIP, "📱 SIGNAL SOCIAL\n\n" + t.replace(/^#social /i, "").trim());
      bot.sendMessage(msg.chat.id, "✅ Signal social publié dans le VIP.");
    } else if (t.toLowerCase().startsWith("#collecte ")) {
      const n = t.replace(/^#collecte /i, "").trim().split(/[\s-:]+/).map(Number).filter(x => !isNaN(x));
      if (n.length < 4) { bot.sendMessage(msg.chat.id, "Format: #collecte monScore adverse tempsÉcoulé tempsTotal"); return; }
      const diff = n[0] - n[1], pct = n[2] / n[3];
      let sig;
      if (diff <= 0) sig = "GARDE — tu perds ou c'est égal; collecter récupère un peu au lieu de rien.";
      else if (pct >= 0.75 && diff >= 1) sig = "RETIRE MAINTENANT ✅ — 75% du match écoulé, avance de " + diff + ". Verrouille le gain.";
      else if (pct >= 0.6 && diff >= 2) sig = "RETIRE MAINTENANT ✅ — avance de " + diff + " à " + Math.round(pct*100) + "%. Attendre expose au retour.";
      else if (pct < 0.5) sig = "GARDE — trop tôt (" + Math.round(pct*100) + "% du match).";
      else sig = "GARDE — avance pas assez confortable. Surveille 15 minutes.";
      bot.sendMessage(msg.chat.id, "📡 SIGNAL DE COLLECTE\n\n" + sig);
    } else if (t.toLowerCase().startsWith("#bilan")) {
      sendLong(CANAL_VIP, formatBilanAuto()); sendLong(CANAL, formatBilanAuto());
      bot.sendMessage(msg.chat.id, "✅ Bilans publiés.");
    } else if (t.toLowerCase().startsWith("#vip")) {
      sendLong(CANAL_VIP, formatPicks());
      bot.sendMessage(msg.chat.id, "✅ Analyse complète publiée dans le VIP.");
    } else if (t.toLowerCase().startsWith("#news")) {
      sendLong(CANAL_VIP, formatNews());
      bot.sendMessage(msg.chat.id, "✅ News publiées dans le VIP.");
    } else if (t.toLowerCase().includes("catalogue")) {
      sendLong(msg.chat.id, catalogueComplet());
    } else {
      const v = verdictPour(t);
      if (v) sendLong(msg.chat.id, v);
      else bot.sendMessage(msg.chat.id, "💰 Ca$hLine\n\n📋 'catalogue' — les paris du jour (données en direct)\n#vip — publie l'analyse dans le VIP\n🚨 '#alerte' · 📡 '#collecte 3 1 48 60'\n✅ '#gagne' / '#perdu' · 📊 '#stats'\n🔮 Une équipe (ex: Lakers) — son verdict");
    }
  } catch (e) { console.log("Erreur message:", e.message); }
});

// ===== DÉMARRAGE =====
(async () => {
  await rafraichirTout(); genererMultis();
  await sendLong(CANAL_VIP, formatPicks());
  console.log("🤖 Ca$hLine en ligne — données en direct, mise à jour chaque heure");
})();
app.listen(process.env.PORT || 3000, () => console.log("🌐 API en ligne"));

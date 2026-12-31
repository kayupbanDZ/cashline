const express = require("express");
const TelegramBot = require("node-telegram-bot-api");
const cron = require("node-cron");
const fs = require("fs");

const app = express();
app.use(express.static("public"));
const bot = new TelegramBot(process.env.TOKEN, { polling: true });
const CANAL = process.env.CANAL;

// ===== LE MOTEUR =====
const GAMES = [
  { sport:"Basketball", heure:"19h", match:"Detroit vs New Orleans", paris:[
    { label:"Detroit gagne", cote:1.27, q:"bon", t:"Avantage du terrain pis l'absence de Cunningham. Historique 2 ans : Detroit a gagné 3 des 4 derniers face-à-face." },
    { label:"New Orleans gagne", cote:3.95, q:"mauv", t:"Extérieur contre un Top 3 de l'Est — l'historique de 3 ans ne laisse aucune value." } ] },
  { sport:"Basketball", heure:"20h", match:"Boston vs Chicago", paris:[
    { label:"Boston gagne", cote:1.18, q:"bon", t:"13 victoires de suite, décembre parfait. Quand la forme d'hier, de la semaine pis de l'année s'alignent — c'est le pick le plus solide." },
    { label:"Chicago gagne", cote:5.24, q:"risq", t:"11% des billets mais 62% de l'argent réel — les sharp contre le public, ça sent la value. Mise réduite." } ] },
  { sport:"Basketball", heure:"22h", match:"Houston vs Golden State", paris:[
    { label:"Houston gagne", cote:1.35, q:"bon", t:"Curry OUT change tout. Historique : Houston a gagné 2 des 3 derniers face-à-face. La blessure pis la tendance pointent ensemble." },
    { label:"Golden State gagne", cote:3.34, q:"mauv", t:"Sans Curry, le moteur disparaît — même l'historique favorable ne compense pas." } ] },
  { sport:"Hockey", heure:"16h", match:"Washington vs NY Islanders", paris:[
    { label:"Washington gagne", cote:1.74, q:"bon", t:"4 victoires de suite, retour de 4 buts hier. Sur un face-à-face historique serré, la forme actuelle tranche." } ] },
  { sport:"Hockey", heure:"19h30", match:"Edmonton vs Boston", paris:[
    { label:"Edmonton gagne", cote:1.74, q:"bon", t:"McDavid : 18 matchs de suite avec un point. 12 victoires en 14. L'étoile la plus chaude de la ligue." } ] },
  { sport:"Football", heure:"13h", match:"Bears vs Lions", paris:[
    { label:"Bears gagnent", cote:1.62, q:"bon", t:"Match de division à enjeu, à domicile. Sur 2 ans, le local gagne 3 fois sur 4 dans ce duel." } ] },
  { sport:"Soccer", heure:"14h30", match:"Man United vs Sunderland", top:true, paris:[
    { label:"Man United gagne", cote:1.53, q:"bon", t:"Favori clair (−163), deux clean sheets, obligation de résultat pour le titre. Historique 3 ans : une seule défaite dans ce duel. Long terme, semaine pis hier s'alignent." },
    { label:"Sunderland gagne", cote:5.25, q:"mauv", t:"1 victoire en 6 face-à-face — aucune value." } ] },
  { sport:"Soccer", heure:"19h30", match:"Fulham vs Arsenal", paris:[
    { label:"Arsenal gagne", cote:1.57, q:"bon", t:"Le leader chez un adversaire à 6,75. Hier : 2-1 avec remontée. Possession pis défense nº1 — encore." } ] }
];

const PROPS = [
  { joueur:"Derik Queen (NOP)", prop:"3,5 rebonds ou plus", cote:1.26, t:"10/10 dans ses 10 derniers — 94,1% cette saison." },
  { joueur:"Matas Buzelis (CHI)", prop:"9,5 points ou plus", cote:1.26, t:"10/10 récents, 87,5% cette saison." },
  { joueur:"Amon-Ra St. Brown (DET)", prop:"5,5 réceptions", cote:1.79, t:"9/10 récents, 81,8% cette saison. Cible nº1." },
  { joueur:"Bukayo Saka", prop:"1 tir au but ou plus", cote:1.42, t:"9/10 récents, 85,7% cette saison." }
];

const NEWS = [
  { s:"🏀 BLESSURE", n:"Curry OUT (genou, day-to-day) — n'a pas voyagé. Kerr : retour proche.", i:"Houston devient net favori ce soir." },
  { s:"🏀 MOUVEMENT D'ARGENT", n:"Chicago : 11% des billets mais 62% de l'argent réel.", i:"Le genre d'écart qui précède une surprise." },
  { s:"⚽ RÉSULTATS D'HIER", n:"Man United 2-0 · Arsenal 2-1 · Chelsea 4-0 · Liverpool 5-2 — 4/4.", i:"La ligue la plus prévisible." },
  { s:"🏒 RÉSULTATS D'HIER", n:"Oilers 4-1 Bruins · Capitals 4-2 Islanders.", i:"Formes confirmées." }
];

const SOCIAL = [
  { s:"𝕏 Twitter/X", n:"Anthony Slater (insider) : Curry officiellement OUT — IRM sans gravité.", i:"La source première, avant les sites officiels." },
  { s:"🎤 Interview", n:"Steve Kerr : « On est encouragés — ce n'est pas long terme. »", i:"Un entraîneur qui minimise = absence courte." },
  { s:"📱 Instagram", n:"Podziemski dévoile le message de Curry au vestiaire — moral au beau fixe.", i:"Une équipe qui croit, pas une équipe qui panique." }
];

const MULTIS = [
  { nom:"Multi sécurisé — les 3 plus solides", note:"Trois favoris en forme, confirmés par l'historique. ~22% que tout passe.",
    legs:["Man United gagne","Washington gagne","Edmonton gagne"] },
  { nom:"Multi soccer — la ligue la plus prévisible", note:"Man United et Arsenal : 4/4 hier. ~42% — le meilleur ratio.",
    legs:["Man United gagne","Arsenal gagne"] },
  { nom:"Multi props — les stats les plus fiables", note:"Queen 10/10, St. Brown 9/10, Saka 9/10. ~31%.",
    legs:["Derik Queen","Amon-Ra St. Brown","Bukayo Saka"] },
  { nom:"Multi risqué — le rêve à grosse cote", note:"Trois underdogs : ~2%, cote ~44x. Mise minimale.",
    legs:["Chicago gagne","Golden State gagne","Lions gagnent"] }
];

// ===== PERSISTANCE — les stats survivent aux redémarrages =====
const FICHIER_STATS = "stats.json";
let STATS = { gagnes: 0, perdus: 0, historique: [] };
try { STATS = JSON.parse(fs.readFileSync(FICHIER_STATS, "utf8")); } catch(e) { /* premier démarrage */ }
function sauverStats() { try { fs.writeFileSync(FICHIER_STATS, JSON.stringify(STATS)); } catch(e) {} }

// ===== LES OUTILS =====
let dernierCatalogue = [];

function legParLabel(rech) {
  for (const g of GAMES) for (const p of g.paris)
    if (p.label === rech) return { label: g.match + " — " + p.label, cote: p.cote };
  for (const p of PROPS)
    if (p.prop.includes(rech) || p.joueur.includes(rech)) return { label: p.joueur + " — " + p.prop, cote: p.cote };
  return null;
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

function catalogueComplet() {
  let t = "📋 CATALOGUE COMPLET — TOUS LES PARIS DU JOUR\n";
  let n = 0;
  dernierCatalogue = [];
  let sportActuel = "";
  GAMES.forEach(g => {
    if (g.sport !== sportActuel) { sportActuel = g.sport; t += "\n— " + sportActuel.toUpperCase() + " —\n"; }
    g.paris.forEach(p => {
      n++;
      dernierCatalogue.push({ label: g.match + " — " + p.label, cote: p.cote });
      t += n + ". " + p.label + " — " + p.cote.toFixed(2) + (p.q === "bon" ? " ✅" : p.q === "risq" ? " ⚠️" : " ❌") + "\n";
    });
  });
  t += "\nÉcris cl: 2 5 9 pour publier tes numéros dans le canal.";
  return t;
}

function formatNews() {
  return "📰 ACTUALITÉS CA$HLINE — " + new Date().toLocaleDateString("fr-CA") + "\n\n" +
    NEWS.map(n => n.s + "\n" + n.n + "\n→ " + n.i + "\n").join("\n") +
    "\n📱 VEILLÉ SOCIALE\n━━━━━━━━━━━━━\n" +
    SOCIAL.map(s => s.s + "\n" + s.n + "\n→ " + s.i + "\n").join("\n");
}

function formatSelection(legs) {
  return "💰 CA$HLINE — PICKS DU JOUR 💰\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n\n" +
    legs.map((l, i) => (i + 1) + ". " + l.label + " — cote " + l.cote.toFixed(2)).join("\n") +
    "\n\n💼 2% du bankroll par pari, max 5%.\nAucun pick garanti. 18+";
}

function formatPicks() {
  const top = GAMES.flatMap(g => g.paris).find(p => p.top);
  const sur = GAMES.flatMap(g => g.paris).filter(p => p.q === "bon" && !p.top);
  const risq = GAMES.flatMap(g => g.paris).filter(p => p.q === "risq");

  let t = "💰 CA$HLINE — ANALYSE DU JOUR 💰\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n";
  t += "📊 Basé sur : historique 3 ans · forme de la semaine · résultats d'hier · veillé sociale\n\n";

  t += "🏆 BET DE LA JOURNÉE\n━━━━━━━━━━━━━\n";
  if (top) t += "🔥 " + top.label + " — cote " + top.cote.toFixed(2) + "\n📖 " + top.t + "\n💰 Mise suggérée : 2% du bankroll\n";

  t += "\n✅ SAFE BETS — LES PARIS SÛRS\n━━━━━━━━━━━━━\n";
  sur.forEach((p, i) => t += (i + 1) + ". " + p.label + " — cote " + p.cote.toFixed(2) + "\n📖 " + p.t + "\n💰 Mise : 2% du bankroll\n\n");

  t += "⚠️ RISKY BET — POUR LES CHASSEURS DE VALUE\n━━━━━━━━━━━━━\n";
  risq.forEach((p, i) => t += (i + 1) + ". " + p.label + " — cote " + p.cote.toFixed(2) + "\n📖 " + p.t + "\n💰 Mise : 1% MAXIMUM\n\n");

  t += "🎲 MULTIS DU CLUB — PRÊTS À JOUER\n━━━━━━━━━━━━━\n";
  MULTIS.forEach(m => {
    const legs = m.legs.map(l => legParLabel(l)).filter(Boolean);
    if (legs.length < 2) return;
    const cote = legs.reduce((a, b) => a * b.cote, 1);
    const prob = legs.reduce((a, b) => a / b.cote, 1) * 100;
    t += "🎲 " + m.nom + "\n" + legs.map(l => "• " + l.label + " (" + l.cote.toFixed(2) + ")").join("\n") +
      "\n➡️ Cote combinée : " + cote.toFixed(2) + " · " + prob.toFixed(1) + "% que tout passe · 10 $ misés = " + (10 * cote).toFixed(2) + " $\n" + m.note + "\n\n";
  });

  t += "📰 ACTUALITÉS QUI COMPTENT\n━━━━━━━━━━━━━\n";
  NEWS.forEach(n => t += n.s + " — " + n.n + "\n→ " + n.i + "\n\n");

  t += "📱 LA VEILLÉ SOCIALE\n━━━━━━━━━━━━━\n";
  SOCIAL.forEach(s => t += s.s + " — " + s.n + "\n→ " + s.i + "\n\n");

  t += "💼 RÈGLES DE BANKROLL\n━━━━━━━━━━━━━\n2% par pari sûr, 1% sur les risqués, JAMAIS plus de 5% au total.\n\nAucun pick n'est garanti — mais chaque pick est expliqué. 18+ · Misez responsable.";
  return t;
}

function formatBilanAuto() {
  const total = STATS.gagnes + STATS.perdus;
  const taux = total ? Math.round(STATS.gagnes / total * 100) : 0;
  return "🌙 CA$HLINE — C'EST TOUT POUR AUJOURD'HUI\n━━━━━━━━━━━━━\n\n" +
    "📈 Le bilan du club à ce jour :\n" +
    "✅ " + STATS.gagnes + " gagnés · ❌ " + STATS.perdus + " perdus · 🎯 " + taux + "% de réussite\n\n" +
    "💪 Demain matin 9h : nouvelle analyse — même moteur, nouveaux picks.\n\n" +
    "💼 2% par pari · 1% sur les risqués · jamais 5%+\n" +
    "🧊 Les décisions se prennent à froid\n" +
    "📈 C'est le long terme qui compte\n\n" +
    "Merci d'être dans le club 💰\n18+ · Misez responsable";
}

function verdictPour(texte) {
  const t = texte.toLowerCase();
  const r = [];
  GAMES.forEach(g => g.paris.forEach(p => {
    if (t.includes(p.label.toLowerCase().split(" ")[0])) {
      r.push("🔮 VERDICT — " + p.label + " (" + g.sport + ", cote " + p.cote.toFixed(2) + ")\n" +
        (p.q === "bon" ? "✅ BON PARI — " : p.q === "risq" ? "⚠️ PARI RISQUÉ — " : "❌ MAUVAIS PARI — ") + p.t);
    }
  }));
  return r.length ? r.join("\n\n") : null;
}

// ===== L'API =====
app.get("/api/games", (req, res) => res.json(GAMES));
app.get("/api/props", (req, res) => res.json(PROPS));
app.get("/api/news", (req, res) => res.json(NEWS));
app.get("/api/social", (req, res) => res.json(SOCIAL));
app.get("/api/multis", (req, res) => res.json(MULTIS));
app.get("/api/stats", (req, res) => res.json(STATS));
app.get("/api/catalogue", (req, res) => res.json(dernierCatalogue));
app.post("/api/envoyer", async (req, res) => {
  await sendLong(CANAL, formatPicks());
  res.json({ ok: true });
});

// ===== LES AUTOMATISMES — le 90% =====
// ⏰ Picks automatiques chaque jour à 9h (heure du Québec)
cron.schedule("0 9 * * *", () => {
  console.log("⏰ Envoi automatique du matin");
  sendLong(CANAL, formatPicks());
}, { timezone: "America/Toronto" });

// 🌙 Bilan automatique chaque soir à 22h30
cron.schedule("30 22 * * *", () => {
  console.log("🌙 Bilan automatique du soir");
  sendLong(CANAL, formatBilanAuto());
}, { timezone: "America/Toronto" });

// 📰 Digest de news chaque heure (pendant que le bot est éveillé)
cron.schedule("0 * * * *", () => {
  sendLong(CANAL, "📰 VÉRIFICATION DES NEWS — " + new Date().toLocaleTimeString("fr-CA") + "\n\n" + formatNews());
}, { timezone: "America/Toronto" });

// 💓 Anti-veille : le serveur se ping lui-même chaque 10 minutes
if (process.env.SITE_URL) {
  setInterval(() => {
    fetch(process.env.SITE_URL).catch(() => {});
  }, 600000);
}

// ===== LE MESSAGER =====
sendLong(CANAL, formatPicks())
  .then(() => console.log("✅ Picks envoyés dans le canal !"))
  .catch(e => console.log("⚠️ Erreur canal :", e.message));

bot.on("message", (msg) => {
  try {
    if (msg.chat.type !== "private") return;
    const t = msg.text;

    // Accueil des nouveaux abonnés
    if (t.toLowerCase() === "/start") {
      bot.sendMessage(msg.chat.id, "💰 Bienvenue au CA$HLINE — L'avantage en direct\n\n" +
        "Ce que tu reçois chaque jour :\n🏆 Le bet de la journée 9h — expliqué\n✅ Les safe bets pis les risqués, justifiés\n🎲 Les multis du club, calculés\n🚨 Les alertes blessures en temps réel\n🌙 Le bilan du soir 22h30\n\n💼 Les règles : 2% par pari, jamais 5%+\n🧊 Décisions à froid, jamais dans l'action\n📈 Le long terme compte, pas une soirée\n\nÉcris 'pick' en tout temps pour les picks. 18+");
      return;
    }

    // Les commandes du patron
    if (t.toLowerCase().startsWith("#gagne")) {
      STATS.gagnes++; STATS.historique.unshift({ date: new Date().toLocaleDateString("fr-CA"), resultat: "gagne" });
      sauverStats();
      const tot = STATS.gagnes + STATS.perdus;
      bot.sendMessage(msg.chat.id, "✅ Enregistré ! Bilan du club : " + STATS.gagnes + " gagnés, " + STATS.perdus + " perdus — " + (tot ? Math.round(STATS.gagnes/tot*100) : 0) + "%");
    } else if (t.toLowerCase().startsWith("#perdu")) {
      STATS.perdus++; STATS.historique.unshift({ date: new Date().toLocaleDateString("fr-CA"), resultat: "perdu" });
      sauverStats();
      const tot = STATS.gagnes + STATS.perdus;
      bot.sendMessage(msg.chat.id, "❌ Enregistré. Bilan du club : " + STATS.gagnes + " gagnés, " + STATS.perdus + " perdus — " + (tot ? Math.round(STATS.gagnes/tot*100) : 0) + "%");
    } else if (t.toLowerCase().startsWith("#stats")) {
      sendLong(msg.chat.id, "📊 BILAN DU CLUB — tout est journalisé\n\n✅ " + STATS.gagnes + " gagnés\n❌ " + STATS.perdus + " perdus\n🎯 " + (STATS.gagnes + STATS.perdus ? Math.round(STATS.gagnes/(STATS.gagnes+STATS.perdus)*100) : 0) + "% de réussite\n\nDerniers résultats :\n" + STATS.historique.slice(0, 10).map(h => h.date + " : " + h.resultat).join("\n"));
    } else if (t.toLowerCase().startsWith("#alerte ")) {
      const a = t.replace(/^#alerte /i, "").trim();
      sendLong(CANAL, "🚨 ALERTE CA$HLINE 🚨\n\n" + a + "\n\n— L'équipe Ca$hLine");
      bot.sendMessage(msg.chat.id, "✅ Alerte publiée dans le canal.");
    } else if (t.toLowerCase().startsWith("#social ")) {
      const a = t.replace(/^#social /i, "").trim();
      sendLong(CANAL, "📱 SIGNAL SOCIAL — vu sur les réseaux\n\n" + a + "\n\n— La veillé Ca$hLine");
      bot.sendMessage(msg.chat.id, "✅ Signal social publié dans le canal.");
    } else if (t.toLowerCase().startsWith("#collecte ")) {
      const n = t.replace(/^#collecte /i, "").trim().split(/[\s-:]+/).map(Number).filter(x => !isNaN(x));
      if (n.length < 4) { bot.sendMessage(msg.chat.id, "Format: #collecte monScore scoreAdverse tempsÉcoulé tempsTotal\nEx: #collecte 3 1 48 60"); return; }
      const diff = n[0] - n[1], pct = n[2] / n[3];
      let sig;
      if (diff <= 0) sig = "GARDE — tu perds ou c'est égal; collecter récupère un peu au lieu de rien.";
      else if (pct >= 0.75 && diff >= 1) sig = "RETIRE MAINTENANT ✅ — 75% du match écoulé, avance de " + diff + ". Verrouille le gain.";
      else if (pct >= 0.6 && diff >= 2) sig = "RETIRE MAINTENANT ✅ — avance de " + diff + " à " + Math.round(pct*100) + "%. Attendre expose au retour (leçon Capitals : 4 buts en 3e).";
      else if (pct < 0.5) sig = "GARDE — trop tôt (" + Math.round(pct*100) + "%). Mener tôt ne veut rien dire.";
      else sig = "GARDE — avance de " + diff + " à " + Math.round(pct*100) + "% pas assez confortable. Surveille 15 minutes.";
      bot.sendMessage(msg.chat.id, "📡 SIGNAL DE COLLECTE\n\n" + sig + "\n\n💡 Copie pis envoie à ton monde.");
    } else if (t.toLowerCase().startsWith("#bilan")) {
      sendLong(CANAL, formatBilanAuto());
      bot.sendMessage(msg.chat.id, "✅ Le bilan du soir est publié.");
    } else if (t.toLowerCase().startsWith("#news")) {
      sendLong(CANAL, formatNews());
      bot.sendMessage(msg.chat.id, "✅ Les actualités sont publiées dans le canal.");
    } else if (t.toLowerCase().startsWith("#tout")) {
      sendLong(CANAL, catalogueComplet());
      bot.sendMessage(msg.chat.id, "✅ Le catalogue complet est publié.");
    } else if (t.toLowerCase().startsWith("cl:")) {
      const nums = t.toLowerCase().replace("cl:", "").trim().split(/[\s,]+/).map(Number).filter(n => n >= 1 && n <= dernierCatalogue.length);
      if (!nums.length) { bot.sendMessage(msg.chat.id, "Écris par exemple: cl: 2 5 9"); return; }
      const legs = nums.map(n => dernierCatalogue[n - 1]).filter(Boolean);
      sendLong(CANAL, formatSelection(legs));
      bot.sendMessage(msg.chat.id, "✅ Publié dans le canal :\n" + legs.map(l => "• " + l.label + " (" + l.cote.toFixed(2) + ")").join("\n"));
    } else if (t.toLowerCase().includes("catalogue")) {
      sendLong(msg.chat.id, catalogueComplet());
    } else if (t.toLowerCase().includes("news") || t.toLowerCase().includes("blessure") || t.toLowerCase().includes("actualité") || t.toLowerCase().includes("social")) {
      sendLong(msg.chat.id, formatNews());
    } else {
      const v = verdictPour(t);
      if (v) sendLong(msg.chat.id, v);
      else bot.sendMessage(msg.chat.id, "💰 Ca$hLine\n\n📋 'catalogue' — tous les paris numérotés\n🔢 'cl: 2 5 9' — publie TES choix\n🚨 '#alerte message' — alerte instantanée\n📱 '#social message' — signal des réseaux\n📡 '#collecte 3 1 48 60' — retire maintenant?\n✅ '#gagne' / '#perdu' — journalise tes résultats\n📊 '#stats' — le bilan du club\n🌙 '#bilan' — le message de fin de journée\n📰 'news' — les actualités\n🔮 Une équipe (ex: Boston) — son verdict");
    }
  } catch (e) {
    console.log("Erreur message:", e.message);
  }
});

app.listen(process.env.PORT || 3000, () => console.log("🌐 API en ligne"));

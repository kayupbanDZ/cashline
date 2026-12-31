const express = require("express");
const TelegramBot = require("node-telegram-bot-api");

const app = express();
app.use(express.static("public"));
const bot = new TelegramBot(process.env.TOKEN, { polling: true });

// ===== LE MOTEUR — tous les paris du jour =====
const GAMES = [
  { sport:"Basketball", heure:"19h", match:"Detroit vs New Orleans", paris:[
    { label:"Detroit gagne", cote:1.27, q:"bon", t:"Avantage du terrain, et l'absence de Cunningham chez l'adversaire réduit la puissance offensive de New Orleans. Le favori tient." } ] },
  { sport:"Basketball", heure:"20h", match:"Boston vs Chicago", paris:[
    { label:"Boston gagne", cote:1.18, q:"bon", t:"La forme la plus chaude de la ligue : 13 victoires de suite, série parfaite en décembre. La dynamique est entièrement du côté de Boston." },
    { label:"Chicago gagne", cote:5.24, q:"risq", t:"Le signal qui intéresse les sharp : seulement 11% des billets, mais 62% de l'argent réel. Quand les gros parieurs misent contre le public, ça sent la value. 19% de chances — mise réduite obligatoire." } ] },
  { sport:"Basketball", heure:"22h", match:"Houston vs Golden State", paris:[
    { label:"Houston gagne", cote:1.35, q:"bon", t:"Impact de blessure majeur : Curry OUT change tout l'équilibre de l'équipe. Houston devient net favori sur cette ligne." } ] },
  { sport:"Hockey", heure:"16h", match:"Washington vs NY Islanders", paris:[
    { label:"Washington gagne", cote:1.74, q:"bon", t:"4 victoires de suite, alignement complet, et un retour de 4 buts hier soir comme preuve de caractère. La forme parle." } ] },
  { sport:"Hockey", heure:"19h30", match:"Edmonton vs Boston", paris:[
    { label:"Edmonton gagne", cote:1.74, q:"bon", t:"McDavid sur une séquence de 18 matchs avec au moins un point — 12 victoires en 14 matchs. L'étoile la plus chaude de la ligue." } ] },
  { sport:"Football", heure:"13h", match:"Bears vs Lions", paris:[
    { label:"Bears gagnent", cote:1.62, q:"bon", t:"Le plus petit écart de la semaine 17 : match de division à enjeu, à domicile. Sur le moneyline, l'avantage du terrain pèse." } ] },
  { sport:"Soccer", heure:"14h30", match:"Man United vs Sunderland", top:true, paris:[
    { label:"Man United gagne", cote:1.53, q:"bon", t:"Le pick le plus fiable du board : favori clair à domicile (−163), deux clean sheets de suite, et une obligation de résultat pour la course au titre. La cote paie un favori solide — exactement ce qu'on cherche en pari sûr." },
    { label:"Sunderland gagne", cote:5.25, q:"mauv", t:"Extérieur contre une équipe qui doit gagner — le marché ne laisse aucune valeur ici." } ] },
  { sport:"Soccer", heure:"19h30", match:"Fulham vs Arsenal", paris:[
    { label:"Arsenal gagne", cote:1.57, q:"bon", t:"Le leader chez un adversaire coté 6,75 : l'écart de niveau sur le marché dit tout. Arsenal contrôle la possession et défend mieux que tout le monde." } ] }
];

// ===== LES PROPS =====
const PROPS = [
  { joueur:"Derik Queen (NOP)", prop:"3,5 rebonds ou plus", cote:1.26, t:"10/10 dans ses 10 derniers matchs — a dépassé cette ligne CHAQUE fois. 94,1% cette saison." },
  { joueur:"Matas Buzelis (CHI)", prop:"9,5 points ou plus", cote:1.26, t:"10/10 récents, 87,5% cette saison." },
  { joueur:"Amon-Ra St. Brown (DET)", prop:"5,5 réceptions", cote:1.79, t:"9/10 récents, 81,8% cette saison. Cible nº1, et Chicago défend mal les receveurs intérieurs." },
  { joueur:"Bukayo Saka", prop:"1 tir au but ou plus", cote:1.42, t:"9/10 récents, 85,7% cette saison. Arsenal domine la possession — Saka va tirer." }
];

// ===== LES ACTUALITÉS =====
const NEWS = [
  { s:"🏀 BLESSURE", n:"Curry OUT (genou, day-to-day) — n'a pas voyagé avec l'équipe. Kerr se montre encourageant : retour proche.", i:"Conséquence directe : Houston devient net favori ce soir." },
  { s:"🏀 BLESSURE", n:"Cunningham et Collins OUT pour Detroit — la ligne a bougé de −9,5 à −8,5.", i:"Le pari sûr sur Detroit tient malgré l'absence." },
  { s:"🏀 MOUVEMENT D'ARGENT", n:"Chicago : 11% des billets mais 62% de l'argent réel — les sharp misent contre le public.", i:"C'est le genre d'écart qui précède une surprise." },
  { s:"⚽ RÉSULTATS D'HIER", n:"Man United 2-0 Sunderland · Fulham 1-2 Arsenal · Ipswich 0-4 Chelsea · Aston Villa 2-5 Liverpool.", i:"La Premier League a été la ligue la plus prévisible : 4/4 pour nos favoris." },
  { s:"🏒 RÉSULTATS D'HIER", n:"Oilers 4-1 Bruins (série de McDavid : 18 matchs) · Capitals 4-2 Islanders (retour de 4 buts).", i:"La forme de Washington et d'Edmonton confirmée." },
  { s:"🏀 RÉSULTAT D'HIER", n:"Boston 115-100 Chicago — 13e victoire de suite, mois de décembre parfait.", i:"La dynamique de Boston reste la plus forte du basketball." }
];

// ===== LES MULTIS DU CLUB =====
const MULTIS = [
  { nom:"Multi sécurisé — les 3 plus solides", note:"Le multi le plus prudent du club : trois favoris en pleine forme. ~22% que tout passe — c'est la réalité des multis, même les sûrs.",
    legs:["Man United gagne","Washington gagne","Edmonton gagne"] },
  { nom:"Multi soccer — la ligue la plus prévisible", note:"Manchester United et Arsenal : la Premier League a fait 4/4 hier. ~42% que tout passe — le meilleur ratio du club.",
    legs:["Man United gagne","Arsenal gagne"] },
  { nom:"Multi props — les stats les plus fiables", note:"Queen 10/10, St. Brown 9/10, Saka 9/10 : les trois meilleures stats de joueurs du jour. ~31% que tout passe.",
    legs:["Derik Queen","Amon-Ra St. Brown","Bukayo Saka"] },
  { nom:"Multi risqué — le rêve à grosse cote", note:"Trois underdogs : ~2% de chances, cote ~44x. Le billet de loterie du club — pour le fun, mise minimale.",
    legs:["Chicago gagne","Golden State gagne","Lions gagnent"] }
];

// ===== LES OUTILS =====
let dernierCatalogue = [];

function legParLabel(rech) {
  for (const g of GAMES) for (const p of g.paris)
    if (p.label === rech) return { label: g.match + " — " + p.label, cote: p.cote };
  for (const p of PROPS)
    if (p.prop.includes(rech) || p.joueur.includes(rech)) return { label: p.joueur + " — " + p.prop, cote: p.cote };
  return null;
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
  t += "\n✅ bon · ⚠️ risqué · ❌ déconseillé\nÉcris cl: 2 5 9 pour publier tes numéros dans le canal.";
  return t;
}

function formatNews() {
  return "📰 ACTUALITÉS CA$HLINE — " + new Date().toLocaleDateString("fr-CA") + "\n\n" +
    NEWS.map(n => n.s + "\n" + n.n + "\n→ " + n.i + "\n").join("\n");
}

function formatSelection(legs) {
  return "💰 CA$HLINE — PICKS DU JOUR 💰\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n\n" +
    legs.map((l, i) => (i + 1) + ". " + l.label + " — cote " + l.cote.toFixed(2)).join("\n") +
    "\n\n💼 2% du bankroll par pari, max 5%.\nAucun pick garanti. 18+";
}

// ===== LE MESSAGE DU JOUR =====
function formatPicks() {
  const top = GAMES.flatMap(g => g.paris).find(p => p.top);
  const sur = GAMES.flatMap(g => g.paris).filter(p => p.q === "bon" && !p.top);
  const risq = GAMES.flatMap(g => g.paris).filter(p => p.q === "risq");

  let t = "💰 CA$HLINE — ANALYSE DU JOUR 💰\n📅 " + new Date().toLocaleDateString("fr-CA") + "\n\n";

  t += "🏆 BET DE LA JOURNÉE\n━━━━━━━━━━━━━\n";
  if (top) t += "🔥 " + top.label + " — cote " + top.cote.toFixed(2) + "\n📖 " + top.t + "\n💰 Mise suggérée : 2% du bankroll\n";

  t += "\n✅ SAFE BETS — LES PARIS SÛRS\n━━━━━━━━━━━━━\n";
  sur.forEach((p, i) => t += (i + 1) + ". " + p.label + " — cote " + p.cote.toFixed(2) + "\n📖 " + p.t + "\n💰 Mise : 2% du bankroll\n\n");

  t += "⚠️ RISKY BET — POUR LES CHASSEURS DE VALUE\n━━━━━━━━━━━━━\n";
  risq.forEach((p, i) => t += (i + 1) + ". " + p.label + " — cote " + p.cote.toFixed(2) + "\n📖 " + p.t + "\n💰 Mise : 1% du bankroll MAXIMUM\n\n");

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

  t += "💼 RÈGLES DE BANKROLL\n━━━━━━━━━━━━━\n2% du bankroll par pari sûr, 1% sur les risqués, JAMAIS plus de 5% au total.\n\nAucun pick n'est garanti — mais chaque pick est expliqué. 18+ · Misez responsable.";
  return t;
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
app.get("/api/multis", (req, res) => res.json(MULTIS));
app.get("/api/catalogue", (req, res) => res.json(dernierCatalogue));
app.post("/api/envoyer", async (req, res) => {
  await bot.sendMessage(process.env.CANAL, formatPicks());
  res.json({ ok: true });
});

// ===== LE MESSAGER =====
bot.sendMessage(process.env.CANAL, formatPicks())
  .then(() => console.log("✅ Picks envoyés dans le canal !"))
  .catch(e => console.log("⚠️ Erreur canal :", e.message));

bot.on("message", (msg) => {
  if (msg.chat.type !== "private") return;
  const t = msg.text.toLowerCase();
  if (t.includes("catalogue") || t.includes("tout") || t.includes("start")) {
    bot.sendMessage(msg.chat.id, catalogueComplet());
  } else if (t.startsWith("#news")) {
    bot.sendMessage(process.env.CANAL, formatNews());
    bot.sendMessage(msg.chat.id, "✅ Les actualités sont publiées dans le canal.");
  } else if (t.startsWith("#tout")) {
    bot.sendMessage(process.env.CANAL, catalogueComplet());
    bot.sendMessage(msg.chat.id, "✅ Le catalogue complet est publié dans le canal.");
  } else if (t.startsWith("cl:")) {
    const nums = t.replace("cl:", "").trim().split(/[\s,]+/).map(Number).filter(n => n >= 1 && n <= dernierCatalogue.length);
    if (!nums.length) bot.sendMessage(msg.chat.id, "Écris par exemple: cl: 2 5 9");
    else {
      const legs = nums.map(n => dernierCatalogue[n - 1]).filter(Boolean);
      bot.sendMessage(process.env.CANAL, formatSelection(legs));
      bot.sendMessage(msg.chat.id, "✅ Publié dans le canal :\n" + legs.map(l => "• " + l.label + " (" + l.cote.toFixed(2) + ")").join("\n"));
    }
  } else if (t.includes("news") || t.includes("blessure") || t.includes("actualité")) {
    bot.sendMessage(msg.chat.id, formatNews());
  } else {
    const v = verdictPour(t);
    if (v) bot.sendMessage(msg.chat.id, v);
    else bot.sendMessage(msg.chat.id, "💰 Bienvenue au Ca$hLine !\n\nÉcris 'catalogue' — tous les paris numérotés\nÉcris 'cl: 2 5 9' — publie TES choix dans le canal\nÉcris '#news' — publie les actualités dans le canal\nÉcris 'news' — les actualités en privé\nÉcris une équipe (ex: Boston) — son verdict");
  }
});

app.listen(process.env.PORT || 3000, () => console.log("🌐 API en ligne"));

function rendreZone() {
  tabs();
  document.getElementById("zone").innerHTML = GAMES
    .filter(g => vue === "Tous" || g.sport === vue)
    .map((g, gi) => {
      const choix = g.paris.filter(p => p.q === "bon").sort((a, b) => (a.cote||9) - (b.cote||9))[0] || g.paris[0];
      const pi = g.paris.indexOf(choix);
      return '<div class="game"><div class="ghead" onclick="tog(' + gi + ')">' +
        '<div class="gtime">' + g.heure + ' · ' + g.sport + '</div>' +
        '<div class="gname">' + g.match + '</div>' +
        '<div class="reco">✅ LE CHOIX DU BOT : ' + choix.label + ' (' + fc(choix.cote) + ')</div></div>' +
        '<div class="body2" id="g' + gi + '">' +
        '<div class="bet reco" onclick="ajouter(' + gi + ',' + pi + ')">' +
        '<span class="l">Parier : ' + choix.label + '</span><span class="cote">' + fc(choix.cote) + '</span></div>' +
        '<div style="font-size:12px;color:#8b949e;padding:6px 2px">' + choix.t + '</div></div></div>';
    }).join("") || '<div class="card">Aucun match aujourd\'hui.</div>';
}

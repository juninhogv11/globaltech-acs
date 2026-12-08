#!/usr/bin/env bash
# 002 — GenieACS: cwmp.maxCommitIterations 32 -> 64 (rodadas de comandos por ciclo de sessão).
# A WAN PPPoE (wan_pppoe) cria 6 objetos na mesma sessão das outras rotinas e passava de 32 -> too_many_commits em todos
# os canais (visto na B558 em 08/12/2026). Sessões normais terminam bem antes: só muda a sessão que hoje falharia.
# Valor já maior ou igual a 64 (alguém ajustou na UI do GenieACS): não mexe.
set -euo pipefail
[ "${ACS:-0}" = 1 ] || { echo "002: servidor sem ACS, nada a fazer"; exit 0; }
GENV=/opt/genieacs/genieacs.env
URL=$(grep -m1 '^GENIEACS_MONGODB_CONNECTION_URL=' "$GENV" 2>/dev/null | cut -d= -f2- | tr -d ' "\r' || true)
URL=${URL:-mongodb://127.0.0.1/genieacs}
MOD="$(npm root -g 2>/dev/null)/genieacs"
[ -d "$MOD/node_modules/mongodb" ] || MOD=/usr/local/lib/node_modules/genieacs
[ -d "$MOD/node_modules/mongodb" ] || { echo "002: não achei o GenieACS (módulo mongodb)"; exit 1; }
mkdir -p "$BK_MIGRACAO"
cd "$MOD"
URL="$URL" BK="$BK_MIGRACAO/002-maxCommitIterations.json" node -e '
const { MongoClient } = require("mongodb");
(async () => {
  const c = await MongoClient.connect(process.env.URL);
  try {
    const db = c.db(), cfg = db.collection("config"), id = "cwmp.maxCommitIterations";
    const antes = await cfg.findOne({ _id: id });
    require("fs").writeFileSync(process.env.BK, JSON.stringify({ antes }) + "\n");
    if (antes && Number(antes.value) >= 64) return console.log("002: " + id + " já é " + antes.value + ", nada a fazer");
    await cfg.updateOne({ _id: id }, { $set: { value: "64" } }, { upsert: true });
    // força o GenieACS a recarregar a configuração
    await db.collection("cache").deleteMany({ _id: "cwmp-local-cache-hash" });
    console.log("002: " + id + " = 64 (antes: " + (antes ? antes.value : "padrão 32") + ")");
  } finally { await c.close(); }
})().catch((e) => { console.error("002: " + e.message); process.exit(1); });
'

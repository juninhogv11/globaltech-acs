"use strict";
// Cliente Telnet mínimo para ler OLTs (login + comandos de leitura), sem dependências.
// Recusa todas as opções Telnet negociadas, trata paginação (--More--) e espera o prompt.
const net = require("net");

const IAC = 255, DONT = 254, DO = 253, WONT = 252, WILL = 251, SB = 250, SE = 240;
const LOGIN_RE = /(user ?name|login|usuario|user)\s*:\s*$/i;
const PASS_RE = /pass ?word\s*:\s*$/i;
// Fim de prompt com 1 ou 2 símbolos (Nokia ISAM: "typ:isadmin>#")
const PROMPT_RE = /[\w\-.:()\/@\[\] ]{1,60}[>#$%]{1,2}\s*$/;
const MORE_RE = /(-+ ?more ?-+|--more--|press any key|<--- more --->|\[more\]|---- more ----|-+ ?more \( ?press 'q' to (break|quit) ?\) ?-+)[^\n]*$/i;
const FALHA_RE = /(login incorrect|authentication failed|invalid (user|password|login)|access denied|bad password|login failed|% ?authentication)/i;

class Sessao {
  constructor(host, port, timeout = 15000) {
    this.host = host; this.port = port; this.timeout = timeout;
    this.buf = ""; this.waiters = [];
  }
  conectar() {
    return new Promise((resolve, reject) => {
      this.sock = net.createConnection({ host: this.host, port: this.port, timeout: this.timeout }, resolve);
      this.sock.on("timeout", () => this.sock.destroy(new Error(`Telnet sem resposta de ${this.host}:${this.port}`)));
      this.sock.on("error", (e) => { reject(e); this._acordar(e); });
      this.sock.on("close", () => this._acordar(new Error("conexão Telnet fechada pela OLT")));
      this.sock.on("data", (d) => this._dados(d));
    });
  }
  _dados(d) {
    const out = [];
    for (let i = 0; i < d.length; i++) {
      if (d[i] !== IAC) { out.push(d[i]); continue; }
      const cmd = d[i + 1];
      if (cmd === IAC) { out.push(IAC); i++; continue; }
      if (cmd === DO || cmd === DONT || cmd === WILL || cmd === WONT) {
        const opt = d[i + 2];
        // Aceita só eco e supressão de go-ahead do lado da OLT; recusa o resto
        if (cmd === DO) this.sock.write(Buffer.from([IAC, WONT, opt]));
        else if (cmd === WILL) this.sock.write(Buffer.from([IAC, opt === 1 || opt === 3 ? DO : DONT, opt]));
        i += 2; continue;
      }
      if (cmd === SB) { while (i < d.length && !(d[i] === IAC && d[i + 1] === SE)) i++; i++; continue; }
      i++;
    }
    // Sequência ANSI partida entre dois pacotes: o pedaço final espera o próximo. "ESC[nC" (avança o cursor) separa
    // colunas na V-SOL GPON: vira espaço; as outras sequências saem.
    let t = (this.ansi || "") + Buffer.from(out).toString("latin1");
    this.ansi = (t.match(/\x1b(\[[0-9;?]*)?$/) || [""])[0];
    if (this.ansi) t = t.slice(0, -this.ansi.length);
    this.buf += t.replace(/\r/g, "").replace(/\x1b\[\d*C/g, " ").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
    if (MORE_RE.test(this.buf.slice(-120))) { this.buf = this.buf.replace(MORE_RE, ""); this.sock.write(" "); }
    // Huawei: comando com parâmetros opcionais pergunta "{ <cr>|ontid<U><0,255> }:" -> Enter aceita como está
    else if (/\{ ?<cr>[^{}\n]*\}:\s*$/.test(this.buf.slice(-200))) { this.buf = this.buf.replace(/[^\n]*\{ ?<cr>[^{}\n]*\}:\s*$/, ""); this.sock.write("\r\n"); }
    this._acordar();
  }
  _acordar(err) {
    for (const w of this.waiters.splice(0)) w(err);
  }
  // Para comando que pode ficar muito tempo mudo ("save" da FiberHome): sem isto a conexão cai após "timeout" ms de silêncio
  silencioMax(ms) { this.sock.setTimeout(ms); }
  // Espera o texto acumulado casar com a regex; devolve tudo o que chegou
  esperar(re, ms = this.timeout) {
    return new Promise((resolve, reject) => {
      const fim = Date.now() + ms;
      const checar = (err) => {
        if (re.test(this.buf)) { const t = this.buf; this.buf = ""; return resolve(t); }
        if (err) return reject(err);
        if (Date.now() > fim) return reject(new Error(`tempo esgotado esperando resposta da OLT (último texto: "${this.buf.slice(-80).trim()}")`));
        this.waiters.push(checar);
        setTimeout(() => this._acordar(), Math.min(1000, fim - Date.now() + 10));
      };
      checar();
    });
  }
  enviar(txt) { this.sock.write(txt + "\r\n"); }
  fechar() { try { this.sock.end(); this.sock.destroy(); } catch {} }
}

// Faz login; devolve a sessão aberta e o prompt
async function login(host, port, usuario, senha, timeout = 15000) {
  const s = new Sessao(host, port, timeout);
  let banner, t;
  // Qualquer falha antes do prompt fecha a conexão: sessão pendurada ocupa vaga de Telnet na OLT
  try {
    await s.conectar();
    banner = await s.esperar(new RegExp(`${LOGIN_RE.source}|${PASS_RE.source}`, "i"));
    if (!PASS_RE.test(banner)) {
      s.enviar(usuario);
      await s.esperar(PASS_RE);
    }
    s.enviar(senha);
    t = await s.esperar(new RegExp(`${PROMPT_RE.source}|${FALHA_RE.source}|${LOGIN_RE.source}`, "i"));
  } catch (e) { s.fechar(); throw e; }
  if (FALHA_RE.test(t) || LOGIN_RE.test(t.trim().split("\n").pop())) { s.fechar(); throw new Error("usuário ou senha recusados pela OLT"); }
  // Nome da OLT no prompt (ex.: "ZXAN#", "OLT(config)#", "typ:isadmin>#"): base para reconhecer o fim das respostas
  const prompt = aprenderPrompt(s, t);
  return { sessao: s, prompt, banner: banner.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 3).join(" ") };
}

// Aprende o prompt a partir da última linha recebida (base para reconhecer o fim das respostas)
function aprenderPrompt(s, t) {
  const prompt = t.trim().split("\n").pop().trim();
  const base = prompt.replace(/[>#$%]+\s*$/, "").replace(/\(.*$/, "");
  s.promptRe = new RegExp(base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[^\\n]{0,40}[>#$%]{1,2}\\s*$");
  return prompt;
}

// Modo privilegiado (V-SOL/FiberHome: prompt ">" pede "enable" e a senha admin). Se não pedir senha, segue.
// O nome no prompt pode mudar (FiberHome AN5516: "User>" -> "Admin#"): espera qualquer prompt e aprende o novo.
async function enable(sessao, senhaAdmin) {
  sessao.enviar("enable");
  const t = await sessao.esperar(new RegExp(`${PASS_RE.source}|${PROMPT_RE.source}`, "i"), 10000);
  let r = t;
  if (PASS_RE.test(t)) {
    sessao.enviar(senhaAdmin || "");
    r = await sessao.esperar(new RegExp(`${PROMPT_RE.source}|${FALHA_RE.source}|${PASS_RE.source}`, "i"), 10000);
    if (FALHA_RE.test(r) || PASS_RE.test(r)) throw new Error("senha admin (enable) recusada pela OLT");
  }
  return aprenderPrompt(sessao, r);
}

// Executa comandos e devolve a saída de cada um (sem o eco do comando e sem o prompt final)
async function executar(sessao, comandos, ms = 30000) {
  const saidas = [];
  for (const c of comandos) {
    sessao.enviar(c);
    const t = await sessao.esperar(sessao.promptRe || PROMPT_RE, ms);
    const linhas = t.split("\n");
    if (linhas.length && linhas[0].includes(c.trim())) linhas.shift();
    linhas.pop();
    saidas.push({ comando: c, saida: linhas.join("\n") });
  }
  return saidas;
}

module.exports = { login, enable, executar };

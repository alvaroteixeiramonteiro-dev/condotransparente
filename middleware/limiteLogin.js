// Limits failed login attempts (protection against password guessing / brute force).
//
// Two counters, both kept in memory (like the sessions, they are lost when the server restarts):
//   - per IP + email: LOGIN_MAX_FALHAS failures (default 5)  -> that email is blocked from that IP
//   - per IP:         LOGIN_MAX_FALHAS_IP failures (default 50) -> that IP is blocked
// within a window of LOGIN_JANELA_MIN minutes (default 15). A successful login clears the IP + email counter.
// While blocked, even the correct password is refused, and the blocked attempts do not extend the block.
// The key includes the IP, so someone else cannot lock a user out of their own account from another address.
const MAX_FALHAS = parseInt(process.env.LOGIN_MAX_FALHAS, 10) || 5;
const MAX_FALHAS_IP = parseInt(process.env.LOGIN_MAX_FALHAS_IP, 10) || 50;
const JANELA_MS = (parseInt(process.env.LOGIN_JANELA_MIN, 10) || 15) * 60 * 1000;
const MAX_ENTRADAS = 10000; // memory cap: never keep more counters than this

const contadores = new Map(); // key -> { falhas, desde }  ("desde" = when the window started)

function chaveEmail(req, email) { return `${req.ip}|${String(email).toLowerCase()}`; }
function chaveIp(req) { return `ip|${req.ip}`; }

// Returns the live counter of a key (a counter whose window is over is removed)
function obter(chave) {
    const c = contadores.get(chave);
    if (c && Date.now() - c.desde >= JANELA_MS) { contadores.delete(chave); return undefined; }
    return c;
}

function somar(chave) {
    const c = obter(chave);
    if (c) { c.falhas++; return; }
    if (contadores.size >= MAX_ENTRADAS) contadores.delete(contadores.keys().next().value); // drop the oldest
    contadores.set(chave, { falhas: 1, desde: Date.now() });
}

// Seconds left of the block, or 0 when the login may be tried
function segundosDeBloqueio(req, email) {
    let restante = 0;
    for (const [chave, max] of [[chaveEmail(req, email), MAX_FALHAS], [chaveIp(req), MAX_FALHAS_IP]]) {
        const c = obter(chave);
        if (c && c.falhas >= max) restante = Math.max(restante, Math.ceil((c.desde + JANELA_MS - Date.now()) / 1000));
    }
    return restante;
}

function registarFalha(req, email) { somar(chaveEmail(req, email)); somar(chaveIp(req)); }
function registarSucesso(req, email) { contadores.delete(chaveEmail(req, email)); }

// Old counters are removed from time to time (unref: this timer never keeps the server alive)
setInterval(() => { for (const chave of [...contadores.keys()]) obter(chave); }, 5 * 60 * 1000).unref();

module.exports = { segundosDeBloqueio, registarFalha, registarSucesso, MAX_FALHAS, JANELA_MS };
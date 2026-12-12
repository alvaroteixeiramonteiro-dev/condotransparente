#!/usr/bin/env node
// CondoTransparente - final security and load tests.
//
// It only talks to the running application over HTTP (it never reads the .env file and never opens the
// database), so it can be run against any copy of the application. No dependencies: Node 18+ (global fetch).
//
//   1. start the application:        node app.js
//   2. in another terminal:          node testes/testes-finais.js
//
// Options:
//   --base http://localhost:3000     address of the application
//   --so seguranca | carga           run only one part (default: both)
//   --vus 20                         virtual users of the load tests (default 20)
//   --duracao 8                      seconds of each load scenario (default 8)
//   --p95 800                        maximum acceptable 95th percentile, in ms (default 800)
//   --demo / --admin / --marta / --rui   "email:password" of the demo accounts, if they are not the ones of the demo script
//   --limpar                         only remove the test data a previous (interrupted) run may have left
//
// All the data created by the tests starts with "ZZ-TESTE" (or uses the e-mails zz.teste.*@exemplo.pt) and is removed at the end.
// At the end a report is written to "relatorio-testes-finais.txt" in the current folder.
'use strict';
const fs = require('fs');
const os = require('os');
const { performance } = require('perf_hooks');

// ---------------------------------------------------------------- options
const argumentos = process.argv.slice(2);
const opcao = (nome, padrao) => { const i = argumentos.indexOf('--' + nome); return i >= 0 && argumentos[i + 1] !== undefined ? argumentos[i + 1] : padrao; };
const BASE = opcao('base', 'http://localhost:3000').replace(/\/+$/, '');
const SO = opcao('so', 'tudo');
const VUS = Math.max(1, parseInt(opcao('vus', '20'), 10));
const DURACAO_S = Math.max(2, parseInt(opcao('duracao', '8'), 10));
const LIMITE_P95 = parseInt(opcao('p95', '800'), 10);
const SO_LIMPAR = argumentos.includes('--limpar');
const par = (texto, padrao) => { const [email, ...resto] = (texto || padrao).split(':'); return { email, password: resto.join(':') }; };
const CONTAS = {
    demo: par(opcao('demo'), 'demo@condotransparente.pt:Demo1234'),
    admin: par(opcao('admin'), 'admin@condotransparente.pt:Admin1234'),
    marta: par(opcao('marta'), 'condomino@condotransparente.pt:Demo1234'),
    rui: par(opcao('rui'), 'rui@condotransparente.pt:Demo1234'),
};
const PASSWORD_TESTE = 'ZzTeste#2026';
const EMAIL_A = 'zz.teste.a@exemplo.pt';
const EMAIL_B = 'zz.teste.b@exemplo.pt';
const EMAIL_VIZINHO = 'zz.teste.vizinho@exemplo.pt';
const PREFIXO = 'ZZ-TESTE';

// ---------------------------------------------------------------- results
const resultados = []; // { grupo, estado: 'OK'|'FALHA'|'AVISO'|'INFO'|'SALTADO', texto, detalhe }
let grupoAtual = '';
const linhasRelatorio = [];
function escrever(texto = '') { console.log(texto); linhasRelatorio.push(texto); }
function grupo(nome) { grupoAtual = nome; escrever(`\n== ${nome}`); }
function registar(estado, texto, detalhe = '') {
    resultados.push({ grupo: grupoAtual, estado, texto, detalhe });
    escrever(`  [${estado}] ${texto}${detalhe && estado !== 'OK' ? '  -> ' + detalhe : ''}`);
}
const verificar = (texto, condicao, detalhe = '') => registar(condicao ? 'OK' : 'FALHA', texto, condicao ? '' : String(detalhe).slice(0, 300));
const aviso = (texto, detalhe = '') => registar('AVISO', texto, detalhe);
const info = (texto, detalhe = '') => registar('INFO', texto, detalhe);
const saltar = (texto, motivo) => registar('SALTADO', texto, motivo);

// ---------------------------------------------------------------- HTTP client with its own cookie jar
class Sessao {
    constructor(nome) { this.nome = nome; this.cookies = new Map(); this.token = null; this.autenticada = false; this.ultimaResposta = null; }
    cabecalhoCookie() { return [...this.cookies].map(([n, v]) => `${n}=${v}`).join('; '); }
    guardarCookies(resposta) {
        for (const sc of resposta.headers.getSetCookie()) {
            const [parte, ...atributos] = sc.split(';');
            const i = parte.indexOf('=');
            const nome = parte.slice(0, i).trim();
            const valor = parte.slice(i + 1).trim();
            const expirado = atributos.some(a => /^\s*max-age=0\s*$/i.test(a)) || atributos.some(a => /^\s*expires=/i.test(a) && new Date(a.split('=')[1]) < new Date());
            if (expirado) this.cookies.delete(nome); else this.cookies.set(nome, valor);
        }
    }
    // Makes one request and returns { estado, cabecalhos, texto, destino, ms }. Redirects are NOT followed.
    async pedir(metodo, caminho, { corpo, cabecalhos = {} } = {}) {
        const inicio = performance.now();
        const resposta = await fetch(BASE + caminho, {
            method: metodo, redirect: 'manual', body: corpo, signal: AbortSignal.timeout(30000),
            headers: { ...(this.cookies.size ? { cookie: this.cabecalhoCookie() } : {}), ...cabecalhos },
        });
        const texto = await resposta.text();
        const ms = performance.now() - inicio;
        this.guardarCookies(resposta);
        const token = /name="_csrf" value="([0-9a-f]+)"/.exec(texto);
        if (token) this.token = token[1];
        return { estado: resposta.status, cabecalhos: resposta.headers, texto, destino: resposta.headers.get('location'), ms };
    }
    get(caminho, extra) { return this.pedir('GET', caminho, extra); }
    // POST of a form. opcoes.token: undefined = send the session's token (fetched when unknown), null = send none,
    // a text = send exactly that one. A field with an array value is sent several times.
    async post(caminho, campos = {}, opcoes = {}) {
        let token = opcoes.token;
        if (token === undefined) {
            if (!this.token) await this.get(this.autenticada ? '/' : '/login');
            token = this.token;
        }
        const dados = new URLSearchParams();
        for (const [chave, valor] of Object.entries(campos)) {
            if (Array.isArray(valor)) valor.forEach(v => dados.append(chave, v)); else dados.append(chave, valor);
        }
        if (token) dados.append('_csrf', token);
        return this.pedir('POST', caminho + (opcoes.consulta || ''), {
            corpo: opcoes.corpoBruto !== undefined ? opcoes.corpoBruto : dados.toString(),
            cabecalhos: { 'content-type': 'application/x-www-form-urlencoded', ...(opcoes.cabecalhos || {}) },
        });
    }
    async entrar(email, password) {
        await this.get('/login');
        const r = await this.post('/login', { email, password });
        this.ultimaResposta = r;
        this.autenticada = r.estado === 302;
        if (this.autenticada) { this.token = null; await this.get('/'); }
        return this.autenticada;
    }
    async sair() { const r = await this.post('/logout'); this.autenticada = false; this.token = null; return r; }
}

// ---------------------------------------------------------------- helpers to read pages
const linhasDeTabela = html => html.split(/<tr[\s>]/).slice(1);
function idNaLinha(html, texto, regexId) {
    for (const linha of linhasDeTabela(html)) {
        if (linha.includes(texto)) { const m = regexId.exec(linha); if (m) return m[1]; }
    }
    return null;
}
function opcoesDoSelect(html, id) {
    const bloco = new RegExp(`<select id="${id}"[^>]*>([\\s\\S]*?)</select>`).exec(html);
    if (!bloco) return [];
    return [...bloco[1].matchAll(/<option value="([^"]*)"[^>]*>\s*([^<]*?)\s*<\/option>/g)].map(m => ({ valor: m[1], texto: m[2] }));
}
const semStack = texto => !/node_modules|\bat (Object|Function|Layer|Route|async)\b|ER_[A-Z_]{3,}|SQLITE_|You have an error in your SQL|ReferenceError|TypeError|SyntaxError/.test(texto);
const escapado = (html, perigoso) => !html.includes(perigoso);

// ---------------------------------------------------------------- session setup
const S = {}; // sessions by name
async function entrarContas() {
    for (const nome of Object.keys(CONTAS)) {
        S[nome] = new Sessao(nome);
        const ok = await S[nome].entrar(CONTAS[nome].email, CONTAS[nome].password);
        if (!ok && S[nome].ultimaResposta && S[nome].ultimaResposta.estado === 429) {
            console.error('\nA aplicação está a bloquear este computador por tentativas de login falhadas (limite de tentativas, provavelmente de uma execução anterior destes testes).\nReinicie a aplicação (node app.js) ou espere 15 minutos, e volte a correr os testes.');
            process.exit(2);
        }
        if (!ok) aviso(`Não foi possível entrar com a conta "${nome}" (${CONTAS[nome].email})`, 'Os testes que precisam dela serão saltados. Use --' + nome + ' email:password se a password for outra.');
    }
    S.anonimo = new Sessao('anonimo');
}
const tem = (...nomes) => nomes.every(n => S[n] && S[n].autenticada);

// Removes accounts and data left by a previous run
async function limpar(contasTeste = false) {
    // Logging in to accounts that do not exist counts as failed attempts, so this is only done at the start
    for (const email of contasTeste ? [EMAIL_A, EMAIL_B] : []) {
        const s = new Sessao('limpeza');
        if (await s.entrar(email, PASSWORD_TESTE)) await s.post('/conta/apagar', { password: PASSWORD_TESTE });
    }
    if (!tem('demo')) return;
    // the test occurrences and events of the demo administrator
    for (let tentativa = 0; tentativa < 30; tentativa++) {
        const lista = await S.demo.get('/ocorrencias?q=' + encodeURIComponent(PREFIXO));
        const id = idNaLinha(lista.texto, PREFIXO, /\/ocorrencias\/(\d+)"/);
        if (!id) break;
        await S.demo.post(`/ocorrencias/${id}/apagar`);
    }
    for (let tentativa = 0; tentativa < 60; tentativa++) {
        const lista = await S.demo.get('/eventos');
        const id = idNaLinha(lista.texto, PREFIXO, /\/eventos\/(\d+)\/editar/) || idNaLinha(lista.texto, 'ZZ&lt;', /\/eventos\/(\d+)\/editar/);
        if (!id) break;
        await S.demo.post(`/eventos/${id}/apagar`);
    }
    // the neighbour resident
    const residentes = await S.demo.get('/condominos');
    const idVizinho = idNaLinha(residentes.texto, EMAIL_VIZINHO, /\/condominos\/(\d+)\/editar/);
    if (idVizinho) await S.demo.post(`/condominos/${idVizinho}/apagar`);
}

// ================================================================ SECURITY
const PAGINAS = [
    // [path, expected for: anonimo, residente (marta/rui), demo (condominium admin), admin (software admin)]
    ['/',                                  200, 200, 200, 200],
    ['/login',                             200, 200, 200, 200],
    ['/registo',                           200, 200, 200, 200],
    ['/privacidade',                       200, 200, 200, 200],
    ['/conta',                             302, 200, 200, 200],
    ['/condominios',                       302, 403, 200, 403],
    ['/condominios/novo',                  302, 403, 200, 403],
    ['/ocorrencias',                       302, 403, 200, 403],
    ['/ocorrencias/novo',                  302, 403, 200, 403],
    ['/eventos',                           302, 403, 200, 403],
    ['/eventos/novo',                      302, 403, 200, 403],
    ['/condominos',                        302, 403, 200, 403],
    ['/condominos/novo',                   302, 403, 200, 403],
    ['/admin/utilizadores',                302, 403, 403, 200],
    ['/admin/utilizadores/novo',           302, 403, 403, 200],
    ['/meu-condominio/ocorrencias',        302, 200, 403, 403],
    ['/meu-condominio/ocorrencias/nova',   302, 200, 403, 403],
    ['/meu-condominio/eventos',            302, 200, 403, 403],
    ['/logout',                            404, 404, 404, 404],
    ['/nao-existe',                        404, 404, 404, 404],
];

async function testarAcessos() {
    grupo('A. Controlo de acessos (que perfil abre que página)');
    const perfis = [['anónimo', 'anonimo', 1], ['condómino (Marta)', 'marta', 2], ['condómino (Rui)', 'rui', 2], ['administrador de condomínio', 'demo', 3], ['administrador do software', 'admin', 4]];
    for (const [rotulo, chave, coluna] of perfis) {
        if (chave !== 'anonimo' && !tem(chave)) { saltar(`Páginas como ${rotulo}`, 'conta indisponível'); continue; }
        const erros = [];
        for (const linha of PAGINAS) {
            const r = await S[chave].get(linha[0]);
            const esperado = linha[coluna];
            if (r.estado !== esperado) erros.push(`${linha[0]} deu ${r.estado}, esperado ${esperado}`);
            else if (esperado === 302 && !/\/login/.test(r.destino || '')) erros.push(`${linha[0]} redireciona para ${r.destino}, esperado /login`);
        }
        verificar(`${rotulo}: as ${PAGINAS.length} páginas dão o estado esperado`, erros.length === 0, erros.join('; '));
    }
}

// The POST routes of the application (routes/*.js), with an example id where there is one
const ROTAS_POST = [
    '/registo', '/login', '/logout', '/conta/apagar',
    '/condominios/novo', '/condominios/1/editar', '/condominios/1/apagar',
    '/ocorrencias/novo', '/ocorrencias/1/editar', '/ocorrencias/1/estado', '/ocorrencias/1/apagar',
    '/eventos/novo', '/eventos/1/editar', '/eventos/1/apagar',
    '/condominos/novo', '/condominos/1/editar', '/condominos/1/apagar',
    '/meu-condominio/ocorrencias/nova',
    '/admin/utilizadores/novo', '/admin/utilizadores/1/editar', '/admin/utilizadores/1/apagar',
];

async function testarCsrf() {
    grupo('B. Proteção CSRF (pedidos forjados, sem o token secreto)');
    for (const chave of ['anonimo', 'marta', 'rui', 'demo', 'admin']) {
        if (chave !== 'anonimo' && !tem(chave)) { saltar(`Pedidos forjados como ${chave}`, 'conta indisponível'); continue; }
        const s = S[chave];
        const falhas = [];
        for (const rota of ROTAS_POST) {
            for (const [nome, opcoes] of [['sem token', { token: null }], ['token errado', { token: '0'.repeat(64) }], ['token só no endereço', { token: null, consulta: '?_csrf=' + (s.token || 'a'.repeat(64)) }]]) {
                const r = await s.post(rota, { titulo: 'ZZ-TESTE forjado', nome: 'ZZ-TESTE', email: 'forjado@exemplo.pt', password: 'ZzForjado1', dia: '2031-01-01' }, opcoes);
                if (r.estado !== 403) falhas.push(`${rota} (${nome}) -> ${r.estado}`);
            }
        }
        verificar(`${chave}: ${ROTAS_POST.length * 3} pedidos POST forjados recusados com 403`, falhas.length === 0, falhas.slice(0, 4).join('; '));
    }
    if (tem('demo')) {
        const s = S.demo; await s.get('/');
        const antes = (await s.get('/eventos')).texto;
        let r = await s.post('/eventos/novo', { titulo: PREFIXO + ' origem', dia: '2031-02-02' }, { cabecalhos: { origin: 'http://site-malicioso.example' } });
        verificar('Token certo mas cabeçalho Origin de outro site: recusado (403)', r.estado === 403, r.estado);
        r = await s.post('/eventos/novo', { titulo: PREFIXO + ' origem', dia: '2031-02-02' }, { cabecalhos: { origin: 'null' } });
        verificar('Token certo mas Origin "null": recusado (403)', r.estado === 403, r.estado);
        const depois = (await s.get('/eventos')).texto;
        verificar('Nada foi criado pelos pedidos recusados', !depois.includes(PREFIXO + ' origem') && antes.length > 0);
        r = await s.get('/logout');
        verificar('GET /logout não termina a sessão (o «Sair» é um POST com token)', r.estado === 404 && (await s.get('/')).estado === 200);
        r = await s.post('/logout', {}, { token: null });
        verificar('POST /logout sem token é recusado e a sessão continua ativa', r.estado === 403 && (await s.get('/ocorrencias')).estado === 200);
    }
}

async function testarIsolamento() {
    grupo('C. Isolamento entre administradores e entre condomínios');
    // --- two throw-away administrators
    const A = new Sessao('A'), B = new Sessao('B');
    for (const [s, email, nome] of [[A, EMAIL_A, 'ZZ Teste A'], [B, EMAIL_B, 'ZZ Teste B']]) {
        await s.get('/registo');
        // the extra field "papel" tries to make the new account an administrator of the software (mass assignment)
        await s.post('/registo', { nome, email, password: PASSWORD_TESTE, consentimento: 'on', papel: 'admin_software', id_utilizador: '1' });
        await s.entrar(email, PASSWORD_TESTE);
    }
    verificar('Duas contas de teste (administradores de condomínio) criadas e com sessão', A.autenticada && B.autenticada);
    if (!A.autenticada || !B.autenticada) { saltar('Isolamento entre administradores', 'as contas de teste não foram criadas'); return; }
    let r = await A.get('/admin/utilizadores');
    verificar('Registo com o campo extra papel=admin_software não dá privilégios (403 na gestão de utilizadores)', r.estado === 403, r.estado);

    // --- A creates a condominium, an occurrence and an event
    await A.post('/condominios/novo', { nome: PREFIXO + ' Predio A', morada: 'Rua dos Testes 1, Maia' });
    const lista = await A.get('/condominios');
    const idCond = idNaLinha(lista.texto, PREFIXO + ' Predio A', /\/condominios\/(\d+)\/editar/);
    verificar('A criou um condomínio', !!idCond);
    if (!idCond) return;
    await A.post('/ocorrencias/novo', { id_condominio: idCond, titulo: PREFIXO + ' ocorrencia A', descricao: 'segredo-de-A', prioridade: 'Média', estado: 'Pendente' });
    const idOc = idNaLinha((await A.get('/ocorrencias')).texto, PREFIXO + ' ocorrencia A', /\/ocorrencias\/(\d+)"/);
    await A.post('/eventos/novo', { titulo: PREFIXO + ' evento A', dia: '2031-03-03', descricao: 'segredo-de-A' });
    const idEv = idNaLinha((await A.get('/eventos')).texto, PREFIXO + ' evento A', /\/eventos\/(\d+)\/editar/);
    verificar('A criou uma ocorrência e um evento', !!idOc && !!idEv);

    // --- B and the demo administrator try to reach A's data
    for (const [rotulo, intruso] of [['B', B], ['o administrador demo', tem('demo') ? S.demo : null]]) {
        if (!intruso) { saltar(`${rotulo} tenta abrir os dados de A`, 'conta indisponível'); continue; }
        const alvos = [`/condominios/${idCond}/editar`, `/ocorrencias/${idOc}`, `/ocorrencias/${idOc}/editar`, `/eventos/${idEv}/editar`];
        const erros = [];
        for (const alvo of alvos) {
            const resp = await intruso.get(alvo);
            if (resp.estado === 200 || /ZZ-TESTE|segredo-de-A/.test(resp.texto)) erros.push(`${alvo} -> ${resp.estado}`);
        }
        verificar(`${rotulo} não consegue abrir (GET) o condomínio, a ocorrência nem o evento de A`, erros.length === 0, erros.join('; '));
        const listas = (await intruso.get('/condominios')).texto + (await intruso.get('/ocorrencias')).texto + (await intruso.get('/eventos')).texto;
        verificar(`As listas de ${rotulo} não mostram nada de A`, !listas.includes(PREFIXO + ' Predio A') && !listas.includes(PREFIXO + ' ocorrencia A') && !listas.includes(PREFIXO + ' evento A'));
        // writes with a valid token
        await intruso.post(`/condominios/${idCond}/editar`, { nome: 'HACKED', morada: 'HACKED HACKED' });
        await intruso.post(`/ocorrencias/${idOc}/editar`, { id_condominio: idCond, titulo: 'HACKED', descricao: '', prioridade: 'Alta', estado: 'Resolvida' });
        await intruso.post(`/ocorrencias/${idOc}/estado`, { estado: 'Resolvida' });
        await intruso.post(`/eventos/${idEv}/editar`, { titulo: 'HACKED', dia: '2031-03-03' });
        await intruso.post(`/ocorrencias/${idOc}/apagar`); await intruso.post(`/eventos/${idEv}/apagar`); await intruso.post(`/condominios/${idCond}/apagar`);
        const novas = await intruso.post('/ocorrencias/novo', { id_condominio: idCond, titulo: PREFIXO + ' intruso', descricao: '', prioridade: 'Média', estado: 'Pendente' });
        const aposA = (await A.get('/condominios')).texto + (await A.get('/ocorrencias')).texto + (await A.get('/eventos')).texto;
        verificar(`Depois de ${rotulo} tentar editar, mudar o estado e apagar, os dados de A estão intactos`,
            aposA.includes(PREFIXO + ' Predio A') && aposA.includes(PREFIXO + ' ocorrencia A') && aposA.includes(PREFIXO + ' evento A') && !aposA.includes('HACKED'));
        verificar(`${rotulo} não consegue criar uma ocorrência no condomínio de A (id forjado)`, !aposA.includes(PREFIXO + ' intruso') && novas.estado !== 302, 'estado ' + novas.estado);
    }

    // --- clean up A and B (deleting the account removes its data)
    for (const [s, nome] of [[A, 'A'], [B, 'B']]) {
        const apagada = await s.post('/conta/apagar', { password: 'errada-de-proposito' });
        const ainda = (await s.get('/conta')).estado === 200;
        verificar(`Conta ${nome}: password errada não apaga a conta`, ainda, apagada.estado);
        await s.post('/conta/apagar', { password: PASSWORD_TESTE });
    }
    const depois = new Sessao('depois');
    verificar('As contas de teste foram apagadas (já não entram)', !(await depois.entrar(EMAIL_A, PASSWORD_TESTE)) && !(await new Sessao('x').entrar(EMAIL_B, PASSWORD_TESTE)));
}

async function testarCondominos() {
    grupo('D. Condóminos: isolamento por condomínio e privacidade');
    if (!tem('demo', 'marta', 'rui')) { saltar('Testes de condóminos', 'faltam as contas demo, marta ou rui'); return; }
    const nomeCond = async s => (/<p class="subtitulo">([^<]+)<\/p>/.exec((await s.get('/meu-condominio/ocorrencias')).texto) || [])[1];
    const condMarta = await nomeCond(S.marta), condRui = await nomeCond(S.rui);
    if (!condMarta || !condRui || condMarta === condRui) { saltar('Isolamento entre condomínios', `Marta e Rui estão no mesmo condomínio (${condMarta}/${condRui}) ou não têm condomínio`); return; }
    const formOc = await S.demo.get('/ocorrencias/novo');
    const opcoes = opcoesDoSelect(formOc.texto, 'id_condominio');
    const idMarta = (opcoes.find(o => o.texto === condMarta) || {}).valor, idRui = (opcoes.find(o => o.texto === condRui) || {}).valor;
    if (!idMarta || !idRui) { saltar('Isolamento entre condomínios', 'o administrador demo não gere os dois condomínios'); return; }

    // --- occurrences: one in each condominium, created by the administrator
    for (const [id, nome] of [[idMarta, 'M'], [idRui, 'R']]) await S.demo.post('/ocorrencias/novo', { id_condominio: id, titulo: `${PREFIXO} ocorrencia ${nome}`, descricao: 'x', prioridade: 'Baixa', estado: 'Pendente' });
    const listaRui = await S.rui.get(`/meu-condominio/ocorrencias?q=${PREFIXO}`);
    const idOcRui = (/\/meu-condominio\/ocorrencias\/(\d+)"/.exec(listaRui.texto) || [])[1];
    const listaMarta = await S.marta.get(`/meu-condominio/ocorrencias?q=${PREFIXO}`);
    verificar('Cada condómino vê a ocorrência do seu condomínio e não a do outro', listaMarta.texto.includes(PREFIXO + ' ocorrencia M') && !listaMarta.texto.includes(PREFIXO + ' ocorrencia R') && listaRui.texto.includes(PREFIXO + ' ocorrencia R') && !listaRui.texto.includes(PREFIXO + ' ocorrencia M'));
    if (idOcRui) {
        const r = await S.marta.get('/meu-condominio/ocorrencias/' + idOcRui);
        verificar('A Marta não consegue abrir a ocorrência de um condomínio que não é o dela (mudando o número)', r.estado === 302 && !r.texto.includes(PREFIXO));
    }

    // --- events: one for everybody and one only for Rui's condominium
    await S.demo.post('/eventos/novo', { titulo: PREFIXO + ' evento todos', dia: '2031-04-04', visivel: '1', id_condominio: '' });
    await S.demo.post('/eventos/novo', { titulo: PREFIXO + ' evento so Rui', dia: '2031-04-05', visivel: '1', id_condominio: idRui });
    await S.demo.post('/eventos/novo', { titulo: PREFIXO + ' evento privado', dia: '2031-04-06' });
    const evM = (await S.marta.get('/meu-condominio/eventos')).texto, evR = (await S.rui.get('/meu-condominio/eventos')).texto;
    verificar('Eventos: os dois veem o «para todos»; só o Rui vê o «só Rui»; ninguém vê o privado',
        evM.includes('evento todos') && evR.includes('evento todos') && !evM.includes('evento so Rui') && evR.includes('evento so Rui') && !evM.includes('evento privado') && !evR.includes('evento privado'));
    const painelM = (await S.marta.get('/')).texto;
    verificar('O painel da Marta não mostra o evento privado nem o do Rui', !painelM.includes('evento so Rui') && !painelM.includes('evento privado'));
    // the id of an event is not even sent to residents
    verificar('As páginas de eventos do condómino não expõem ids nem ligações de edição', !/\/eventos\/\d+/.test(evM) && !evM.includes('/editar'));

    // --- a resident who reports: neighbour of Marta
    const criado = await S.demo.post('/condominos/novo', { nome: 'ZZ Vizinho Teste', email: EMAIL_VIZINHO, id_condominio: idMarta, fracao: 'ZZ 9', password: PASSWORD_TESTE, consentimento: 'on' });
    const vizinho = new Sessao('vizinho');
    const entrou = await vizinho.entrar(EMAIL_VIZINHO, PASSWORD_TESTE);
    verificar('O administrador criou um condómino de teste (vizinho da Marta) e ele entra', criado.estado === 302 && entrou, criado.estado);
    if (entrou) {
        // forged condominium, priority, state and reporter in the form
        await vizinho.post('/meu-condominio/ocorrencias/nova', { titulo: PREFIXO + ' reporte vizinho', descricao: '', id_condominio: idRui, prioridade: 'Alta', estado: 'Resolvida', reportada_por: '1' });
        const meus = (await vizinho.get('/meu-condominio/ocorrencias?minhas=1')).texto;
        const doRui = (await S.rui.get(`/meu-condominio/ocorrencias?q=${PREFIXO}`)).texto;
        const doAdmin = await S.demo.get(`/ocorrencias?q=${encodeURIComponent(PREFIXO + ' reporte')}`);
        verificar('O reporte vai para o condomínio do próprio morador (o id_condominio forjado é ignorado)', meus.includes('reporte vizinho') && !doRui.includes('reporte vizinho'));
        verificar('Estado e prioridade forjados são ignorados (fica Pendente / Média)', /reporte vizinho[\s\S]{0,600}Média/.test(doAdmin.texto) && /reporte vizinho[\s\S]{0,900}Pendente/.test(doAdmin.texto));
        const nomeMarta = (/Olá, ([^!<]+)!/.exec((await S.marta.get('/')).texto) || [])[1] || 'Marta';
        const paraMarta = (await S.marta.get(`/meu-condominio/ocorrencias?q=reporte`)).texto;
        const idRep = (/\/meu-condominio\/ocorrencias\/(\d+)">[^<]*reporte vizinho/.exec(paraMarta) || [])[1];
        const detalhe = idRep ? (await S.marta.get('/meu-condominio/ocorrencias/' + idRep)).texto : '';
        verificar('A Marta vê o reporte do vizinho, mas não quem o fez (nem o nome, nem o email, nem o id)', paraMarta.includes('reporte vizinho') && !/ZZ Vizinho|zz\.teste\.vizinho/.test(paraMarta + detalhe) && !detalhe.includes('Reportada por'));
        // the neighbour is a resident: none of the administrator pages are open
        const r = await vizinho.get('/ocorrencias');
        verificar('Um condómino não abre as páginas do administrador (403)', r.estado === 403);
        const esc = await vizinho.post('/ocorrencias/novo', { id_condominio: idMarta, titulo: PREFIXO + ' escalada', prioridade: 'Alta', estado: 'Pendente' });
        verificar('Um condómino não consegue criar ocorrências como administrador (403)', esc.estado === 403);
        // the limit of 5 reports per hour
        let ultimo = 0;
        for (let i = 1; i <= 6; i++) ultimo = (await vizinho.post('/meu-condominio/ocorrencias/nova', { titulo: `${PREFIXO} lote ${i}`, descricao: '' })).estado;
        verificar('Limite de reportes: depois de 5 numa hora, o seguinte é recusado (429)', ultimo === 429, ultimo);
        await vizinho.sair();
    }

    // --- XSS: hostile text in the fields that other people see
    const XSS = `${PREFIXO}<script>window.__xss=1</script>"><img src=x onerror=alert(1)>`;
    await S.demo.post('/eventos/novo', { titulo: XSS, descricao: XSS, dia: '2031-05-05', visivel: '1' });
    await S.demo.post('/ocorrencias/novo', { id_condominio: idMarta, titulo: XSS, descricao: XSS, prioridade: 'Baixa', estado: 'Pendente' });
    const idEvXss = idNaLinha((await S.demo.get('/eventos')).texto, 'ZZ-TESTE&lt;script', /\/eventos\/(\d+)\/editar/);
    const idOcXss = idNaLinha((await S.demo.get('/ocorrencias?q=ZZ-TESTE')).texto, 'ZZ-TESTE&lt;script', /\/ocorrencias\/(\d+)"/);
    const paginas = [['/eventos', S.demo], [`/eventos/${idEvXss}/editar`, S.demo], ['/', S.demo], ['/ocorrencias?q=ZZ-TESTE', S.demo], [`/ocorrencias/${idOcXss}`, S.demo], [`/ocorrencias/${idOcXss}/editar`, S.demo],
        ['/meu-condominio/eventos', S.marta], ['/', S.marta], ['/meu-condominio/ocorrencias?q=ZZ-TESTE', S.marta]];
    const inseguras = [];
    let vistas = 0;
    for (const [caminho, sessao] of paginas) {
        if (caminho.includes('null')) continue;
        const r = await sessao.get(caminho); vistas++;
        if (r.texto.includes('<script>window.__xss') || r.texto.includes('<img src=x onerror')) inseguras.push(caminho);
    }
    const detalheM = idOcXss ? await S.marta.get(`/meu-condominio/ocorrencias/${idOcXss}`) : null;
    if (detalheM && (detalheM.texto.includes('<script>window.__xss') || detalheM.texto.includes('<img src=x onerror'))) inseguras.push('detalhe do condómino');
    verificar(`Texto hostil (<script>, <img onerror>) em eventos e ocorrências aparece sempre escapado (${vistas} páginas, 2 perfis)`, inseguras.length === 0 && !!idEvXss && !!idOcXss, inseguras.join(', ') || 'não foi possível criar os dados do teste');

    // --- clean up
    for (const texto of ['ZZ-TESTE']) {
        for (let i = 0; i < 40; i++) {
            const l = await S.demo.get('/ocorrencias?q=' + encodeURIComponent(texto));
            const id = idNaLinha(l.texto, texto, /\/ocorrencias\/(\d+)"/);
            if (!id) break;
            await S.demo.post(`/ocorrencias/${id}/apagar`);
        }
    }
    await limpar();
}

async function testarEntradas() {
    grupo('E. Entradas maliciosas ou estranhas (injeção SQL, valores absurdos, ids inválidos)');
    if (!tem('demo', 'marta')) { saltar('Entradas maliciosas', 'faltam contas'); return; }
    const valores = ["' OR '1'='1", "1; DROP TABLE ocorrencias; --", '" OR ""="', "' UNION SELECT NULL,NULL,NULL-- ", '%', '_', '\\', 'a'.repeat(5000), '-1', '0', '99999999999999999999', '<script>alert(1)</script>', '../../etc/passwd', '\u0000', '💥', '1e309', 'NaN', '[]', '{}'];
    const parametros = ['q', 'estado', 'prioridade', 'condominio', 'ordem', 'dir', 'pagina', 'minhas', 'passados', 'mes'];
    const paginas = [['demo', '/ocorrencias'], ['demo', '/condominos'], ['demo', '/eventos'], ['demo', '/'], ['marta', '/meu-condominio/ocorrencias'], ['marta', '/meu-condominio/eventos'], ['admin', '/admin/utilizadores']];
    let pedidos = 0; const maus = [];
    for (const [chave, pagina] of paginas) {
        if (!tem(chave)) continue;
        for (const parametro of parametros) {
            for (const valor of valores) {
                const r = await S[chave].get(`${pagina}?${parametro}=${encodeURIComponent(valor)}`); pedidos++;
                if (r.estado >= 500 || !semStack(r.texto)) maus.push(`${pagina}?${parametro}=${valor.slice(0, 20)} -> ${r.estado}`);
            }
            for (const consulta of [`${parametro}[]=a`, `${parametro}[x]=b`, `${parametro}=a&${parametro}=b`]) {
                const r = await S[chave].get(`${pagina}?${consulta}`); pedidos++;
                if (r.estado >= 500 || !semStack(r.texto)) maus.push(`${pagina}?${consulta} -> ${r.estado}`);
            }
        }
    }
    verificar(`${pedidos} pedidos GET com valores maliciosos nos parâmetros: nenhum erro 500 nem mensagem técnica`, maus.length === 0, maus.slice(0, 4).join('; '));

    const ids = ['abc', '-1', '0', '99999999999999999999', "1'", '1;DROP', '%00', '1e3', '0x1', '1.5', '%E0%A4%A', 'undefined'];
    const rotas = [['demo', '/ocorrencias/ID'], ['demo', '/ocorrencias/ID/editar'], ['demo', '/condominios/ID/editar'], ['demo', '/eventos/ID/editar'], ['demo', '/condominos/ID/editar'], ['admin', '/admin/utilizadores/ID/editar'], ['marta', '/meu-condominio/ocorrencias/ID']];
    const maus2 = []; let n2 = 0;
    for (const [chave, modelo] of rotas) {
        if (!tem(chave)) continue;
        for (const id of ids) {
            const r = await S[chave].get(modelo.replace('ID', id)); n2++;
            if (r.estado >= 500 || !semStack(r.texto)) maus2.push(`${modelo.replace('ID', id)} -> ${r.estado}`);
            const p = await S[chave].post(modelo.replace('ID', id).replace(/\/editar$/, '/apagar'), {}); n2++;
            if (p.estado >= 500 || !semStack(p.texto)) maus2.push(`POST ${modelo.replace('ID', id).replace(/\/editar$/, '/apagar')} -> ${p.estado}`);
        }
    }
    verificar(`${n2} pedidos com ids inválidos (texto, negativos, enormes, SQL): nenhum erro 500`, maus2.length === 0, maus2.slice(0, 4).join('; '));

    // login with SQL injection
    const intruso = new Sessao('sqli');
    for (const email of ["' OR '1'='1' -- ", "admin@condotransparente.pt'--", "' OR 1=1 LIMIT 1 -- "]) {
        await intruso.get('/login'); const r = await intruso.post('/login', { email, password: "' OR '1'='1" });
        verificar(`Login com SQL injection (${email.slice(0, 24)}) não entra`, r.estado === 200 && (await intruso.get('/ocorrencias')).estado === 302);
    }
    const raro = await S.anonimo.post('/login', { email: ['a@b.pt', 'c@d.pt'], password: ['x', 'y'] });
    verificar('Login com campos repetidos (arrays): trata como inválido, sem erro 500', raro.estado < 500, raro.estado);
    // oversized or broken bodies must not crash anything
    let r = await S.anonimo.post('/login', {}, { corpoBruto: 'email=' + 'a'.repeat(2_000_000) });
    verificar('Corpo de 2 MB num formulário: recusado com 4xx (não 500, sem stack trace)', r.estado >= 400 && r.estado < 500 && semStack(r.texto), r.estado);
    r = await S.anonimo.post('/login', {}, { corpoBruto: 'a=1&'.repeat(20000) });
    verificar('20 000 campos num formulário: recusado com 4xx', r.estado >= 400 && r.estado < 500, r.estado);
    const apos = await S.anonimo.get('/login');
    verificar('A aplicação continua a responder depois destes pedidos', apos.estado === 200);
    // very long values in the forms of an administrator
    const longo = await S.demo.post('/eventos/novo', { titulo: 'x'.repeat(5000), dia: '2031-06-06' });
    verificar('Título de 5000 caracteres num evento: validação (200 com erro), sem gravar nem rebentar', longo.estado === 200 && /Corrija os seguintes erros/.test(longo.texto), longo.estado);
}

async function testarSessoes() {
    grupo('F. Sessões, autenticação e cabeçalhos de segurança');
    const v = new Sessao('visitante');
    const login = await v.get('/login');
    const cookieAntes = v.cookies.get('connect.sid');
    const sc = (login.cabecalhos.getSetCookie()[0] || '').toLowerCase();
    verificar('Cookie de sessão com HttpOnly', sc.includes('httponly'), sc);
    verificar('Cookie de sessão com SameSite=Lax', sc.includes('samesite=lax'), sc);
    if (!sc.includes('secure')) info('O cookie não tem o atributo Secure', 'normal em http://localhost; em produção (HTTPS) deve ser ativado (secure: true)');
    if (tem('demo')) {
        await v.post('/login', { email: CONTAS.demo.email, password: CONTAS.demo.password });
        verificar('O identificador da sessão muda depois do login (previne session fixation)', v.cookies.get('connect.sid') !== cookieAntes);
        const cookieDepois = v.cookies.get('connect.sid');
        await v.get('/');
        await v.sair();
        const replay = new Sessao('replay'); replay.cookies.set('connect.sid', cookieDepois);
        const r = await replay.get('/ocorrencias');
        verificar('Depois do «Sair», o cookie antigo já não dá acesso (replay)', r.estado === 302);
    }
    const falso = new Sessao('falso'); falso.cookies.set('connect.sid', 's%3A' + 'a'.repeat(32) + '.' + 'b'.repeat(43));
    verificar('Um cookie de sessão inventado não dá acesso', (await falso.get('/ocorrencias')).estado === 302);
    // user enumeration and password reflection
    const u1 = new Sessao('u1'), u2 = new Sessao('u2');
    await u1.get('/login'); await u2.get('/login');
    const a = await u1.post('/login', { email: 'nao.existe.zz@exemplo.pt', password: 'qualquer-coisa-1' });
    const b = await u2.post('/login', { email: CONTAS.demo.email, password: 'password-errada-1' });
    const erroDe = t => (/class="mensagem erro"[^>]*>[\s\S]*?<li>([^<]+)<\/li>/.exec(t) || [])[1];
    verificar('Login falhado: a mensagem é a mesma para email desconhecido e password errada (sem enumeração de contas)', a.estado === b.estado && erroDe(a.texto) === erroDe(b.texto) && !!erroDe(a.texto), `${erroDe(a.texto)} / ${erroDe(b.texto)}`);
    verificar('A password escrita não volta no HTML da resposta', !b.texto.includes('password-errada-1') && !a.texto.includes('qualquer-coisa-1'));
    // brute force: the login must be blocked after a few failed attempts (429 + Retry-After)
    const brute = new Sessao('brute'); await brute.get('/login'); let bloqueadoEm = 0, espera = null;
    for (let i = 1; i <= 15 && !bloqueadoEm; i++) {
        const r = await brute.post('/login', { email: 'zz.forca.bruta@exemplo.pt', password: 'tentativa' + i });
        if (r.estado === 429) { bloqueadoEm = i; espera = r.cabecalhos.get('retry-after'); }
    }
    verificar('Limite de tentativas de login: bloqueado (429) ao fim de poucas tentativas falhadas', bloqueadoEm > 0 && bloqueadoEm <= 8, bloqueadoEm ? `bloqueou à tentativa ${bloqueadoEm}` : 'nunca bloqueou em 15 tentativas');
    verificar('O bloqueio indica quanto esperar (cabeçalho Retry-After)', !!espera && Number(espera) > 0, espera);
    const outroEmail = new Sessao('outro'); await outroEmail.get('/login');
    verificar('O bloqueio é por email: outro email do mesmo computador ainda pode tentar (sem 429)', (await outroEmail.post('/login', { email: 'zz.outro@exemplo.pt', password: 'x' })).estado === 200);
    // headers
    const h = (await S.anonimo.get('/login')).cabecalhos;
    verificar('X-Content-Type-Options: nosniff', h.get('x-content-type-options') === 'nosniff');
    verificar('X-Frame-Options: DENY (anti-clickjacking)', h.get('x-frame-options') === 'DENY');
    const csp = h.get('content-security-policy') || '';
    verificar("Content-Security-Policy com frame-ancestors, base-uri, form-action e object-src", ["frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"].every(x => csp.includes(x)), csp);
    verificar('Referrer-Policy definido', !!h.get('referrer-policy'));
    verificar('O cabeçalho X-Powered-By (que revela o Express) não existe', !h.get('x-powered-by'));
    if (tem('demo')) verificar('Páginas de utilizadores com sessão: Cache-Control no-store', /no-store/.test((await S.demo.get('/ocorrencias')).cabecalhos.get('cache-control') || ''));
    const e404 = await S.anonimo.get('/pagina-que-nao-existe');
    verificar('A página 404 não revela detalhes técnicos', e404.estado === 404 && semStack(e404.texto));
    const estatico = await S.anonimo.get('/..%2f..%2fapp.js');
    verificar('Não é possível ler ficheiros fora de public/ (path traversal)', !/require\('express'\)/.test(estatico.texto) && !/SESSION_SECRET/.test(estatico.texto));
    for (const ficheiro of ['/.env', '/app.js', '/db.js', '/package.json', '/routes/auth.js', '/condotransparente.sql', '/node_modules/express/package.json']) {
        const r = await S.anonimo.get(ficheiro);
        if (r.estado === 200 && /express|SESSION_SECRET|DB_PASSWORD|CREATE TABLE/.test(r.texto)) verificar(`${ficheiro} não é servido`, false, 'o ficheiro está acessível!');
    }
    verificar('Ficheiros do projeto (.env, app.js, db.js, rotas, .sql, node_modules) não são servidos', true);
}

// ================================================================ LOAD
function percentil(ordenado, p) { return ordenado.length ? ordenado[Math.min(ordenado.length - 1, Math.floor(ordenado.length * p))] : 0; }
const tabelaCarga = [];

// Runs `vus` virtual users for `segundos`. passo(vu, iteracao) returns the list of [sessao, metodo, caminho, campos, estadosEsperados]
async function correr(nome, vus, segundos, passo, { limiteP95 = LIMITE_P95, informativo = false } = {}) {
    const latencias = []; let erros = 0, inesperados = 0, total = 0; const exemplos = [];
    const fim = performance.now() + segundos * 1000;
    const inicio = performance.now();
    await Promise.all(Array.from({ length: vus }, async (_, vu) => {
        for (let i = 0; performance.now() < fim; i++) {
            let pedidos;
            try { pedidos = await passo(vu, i); } catch (e) { erros++; exemplos.push(String(e.message).slice(0, 80)); continue; }
            for (const [sessao, metodo, caminho, campos, esperados] of pedidos) {
                const t0 = performance.now();
                try {
                    const r = metodo === 'GET' ? await sessao.get(caminho) : await sessao.post(caminho, campos || {});
                    latencias.push(performance.now() - t0); total++;
                    if (r.estado >= 500) { erros++; exemplos.push(`${metodo} ${caminho} -> ${r.estado}`); }
                    else if (!(esperados || [200]).includes(r.estado)) { inesperados++; exemplos.push(`${metodo} ${caminho} -> ${r.estado}`); }
                } catch (e) { erros++; total++; exemplos.push(`${metodo} ${caminho}: ${String(e.message).slice(0, 60)}`); }
            }
        }
    }));
    const duracao = (performance.now() - inicio) / 1000;
    latencias.sort((a, b) => a - b);
    const linha = { nome, vus, pedidos: total, rps: total / duracao, erros, inesperados, p50: percentil(latencias, 0.5), p95: percentil(latencias, 0.95), p99: percentil(latencias, 0.99), max: latencias[latencias.length - 1] || 0 };
    const bom = erros === 0 && inesperados === 0 && linha.p95 <= limiteP95;
    linha.veredito = bom ? 'OK' : (informativo && erros === 0 ? 'INFO' : 'FALHA');
    tabelaCarga.push(linha);
    escrever(`  ${linha.veredito === 'OK' ? '[OK]   ' : linha.veredito === 'INFO' ? '[INFO] ' : '[FALHA]'} ${nome.padEnd(44)} ${String(vus).padStart(3)} VUs ${String(total).padStart(6)} pedidos ${linha.rps.toFixed(0).padStart(5)} req/s  erros ${erros}${inesperados ? '+' + inesperados : ''}  p50 ${linha.p50.toFixed(0)}ms  p95 ${linha.p95.toFixed(0)}ms  p99 ${linha.p99.toFixed(0)}ms  max ${linha.max.toFixed(0)}ms`);
    if (erros || inesperados) escrever(`         exemplos: ${[...new Set(exemplos)].slice(0, 3).join(' | ')}`);
    resultados.push({ grupo: 'Carga', estado: linha.veredito === 'OK' ? 'OK' : linha.veredito === 'INFO' ? 'INFO' : 'FALHA', texto: nome, detalhe: '' });
    return linha;
}

// A small pool of sessions of one account (the virtual users share them: requests of one session may overlap)
async function reserva(email, password, quantas) {
    const lista = [];
    for (let i = 0; i < quantas; i++) { const s = new Sessao('vu' + i); if (await s.entrar(email, password)) lista.push(s); }
    return lista;
}

async function testarCarga() {
    grupo(`G. Carga (${VUS} utilizadores virtuais, ${DURACAO_S} s por cenário, limite p95 = ${LIMITE_P95} ms)`);
    const nSessoes = Math.min(VUS, 8);
    const anon = Array.from({ length: nSessoes }, () => new Sessao('anon'));
    const poolDemo = tem('demo') ? await reserva(CONTAS.demo.email, CONTAS.demo.password, nSessoes) : [];
    const poolMarta = tem('marta') ? await reserva(CONTAS.marta.email, CONTAS.marta.password, nSessoes) : [];
    const poolAdmin = tem('admin') ? await reserva(CONTAS.admin.email, CONTAS.admin.password, nSessoes) : [];
    const de = (pool, vu) => pool[vu % pool.length];

    await correr('Visitante: início, entrar, política de privacidade', VUS, DURACAO_S, vu => [[de(anon, vu), 'GET', '/'], [de(anon, vu), 'GET', '/login'], [de(anon, vu), 'GET', '/privacidade']]);
    if (poolMarta.length) await correr('Condómino: painel, ocorrências, eventos', VUS, DURACAO_S, vu => [[de(poolMarta, vu), 'GET', '/'], [de(poolMarta, vu), 'GET', '/meu-condominio/ocorrencias?minhas=1'], [de(poolMarta, vu), 'GET', '/meu-condominio/ocorrencias?q=a&ordem=titulo&dir=asc'], [de(poolMarta, vu), 'GET', '/meu-condominio/eventos']]);
    if (poolDemo.length) await correr('Administrador: painel (calendário e estatísticas)', VUS, DURACAO_S, vu => [[de(poolDemo, vu), 'GET', '/']]);
    if (poolDemo.length) await correr('Administrador: listas, filtros e ordenação', VUS, DURACAO_S, vu => [[de(poolDemo, vu), 'GET', '/ocorrencias?ordem=prioridade&dir=asc'], [de(poolDemo, vu), 'GET', '/ocorrencias?estado=Pendente&q=a'], [de(poolDemo, vu), 'GET', '/condominios'], [de(poolDemo, vu), 'GET', '/condominos'], [de(poolDemo, vu), 'GET', '/eventos']]);
    if (poolAdmin.length) await correr('Administrador do software: painel e utilizadores', VUS, DURACAO_S, vu => [[de(poolAdmin, vu), 'GET', '/'], [de(poolAdmin, vu), 'GET', '/admin/utilizadores']]);

    // mixed traffic: every virtual user picks a profile at random
    const perfis = [[anon, [['GET', '/']]], [poolMarta, [['GET', '/'], ['GET', '/meu-condominio/ocorrencias'], ['GET', '/meu-condominio/eventos']]], [poolDemo, [['GET', '/'], ['GET', '/ocorrencias'], ['GET', '/eventos'], ['GET', '/condominios']]], [poolAdmin, [['GET', '/admin/utilizadores']]]].filter(([pool]) => pool.length);
    if (perfis.length) await correr('Tráfego misto (visitantes, condóminos, administradores)', VUS, DURACAO_S, vu => {
        const [pool, caminhos] = perfis[Math.floor(Math.random() * perfis.length)];
        const [metodo, caminho] = caminhos[Math.floor(Math.random() * caminhos.length)];
        return [[de(pool, vu), metodo, caminho]];
    });

    // concurrent writes: create and delete events and occurrences (all removed at once)
    if (poolDemo.length) {
        const formOc = await poolDemo[0].get('/ocorrencias/novo');
        const idCond = (opcoesDoSelect(formOc.texto, 'id_condominio')[0] || {}).valor;
        await correr('Escritas concorrentes: criar e apagar eventos e ocorrências', Math.min(VUS, 8), DURACAO_S, async (vu, i) => {
            const s = de(poolDemo, vu); const titulo = `${PREFIXO} carga ${vu}-${i}`;
            if (i % 2 === 0) {
                await s.post('/eventos/novo', { titulo, dia: '2031-07-07' });
                const id = idNaLinha((await s.get('/eventos')).texto, titulo, /\/eventos\/(\d+)\/editar/);
                return id ? [[s, 'POST', `/eventos/${id}/apagar`, {}, [302]]] : [];
            }
            if (!idCond) return [];
            await s.post('/ocorrencias/novo', { id_condominio: idCond, titulo, descricao: 'carga', prioridade: 'Baixa', estado: 'Pendente' });
            const id = idNaLinha((await s.get('/ocorrencias?q=' + encodeURIComponent(titulo))).texto, titulo, /\/ocorrencias\/(\d+)"/);
            return id ? [[s, 'POST', `/ocorrencias/${id}/apagar`, {}, [302]]] : [];
        });
        await limpar();
    }

    // login storm: bcrypt is slow on purpose, so many logins at once load the CPU
    if (tem('demo')) {
        const tempestade = Array.from({ length: Math.min(VUS, 20) }, () => new Sessao('login'));
        const inicio = performance.now();
        const tentativas = await Promise.all(tempestade.map(async s => { await s.get('/login'); const t0 = performance.now(); const ok = await s.entrar(CONTAS.demo.email, CONTAS.demo.password); return [ok, performance.now() - t0]; }));
        const tempos = tentativas.map(t => t[1]).sort((a, b) => a - b);
        verificar(`${tempestade.length} logins simultâneos: todos entram (p95 ${percentil(tempos, 0.95).toFixed(0)} ms, total ${(performance.now() - inicio).toFixed(0)} ms)`, tentativas.every(t => t[0]));
        info('O bcrypt faz o login lento de propósito (proteção contra força bruta); vários logins ao mesmo tempo ocupam o processador', `p95 ${percentil(tempos, 0.95).toFixed(0)} ms`);
    }

    // ramp up: how does the dashboard of the administrator behave with more and more users? (informative above --vus)
    if (poolDemo.length) {
        escrever('\n  Subida progressiva (painel do administrador):');
        for (const n of [5, 10, 25, 50, 100]) await correr(`Painel do administrador com ${n} utilizadores em simultâneo`, n, Math.max(3, Math.floor(DURACAO_S / 2)), vu => [[de(poolDemo, vu), 'GET', '/']], { informativo: n > VUS });
    }
    // still alive?
    const vivo = await new Sessao('fim').get('/login');
    verificar('Depois de toda a carga, a aplicação continua a responder', vivo.estado === 200 && vivo.ms < 2000, `${vivo.estado} em ${vivo.ms.toFixed(0)} ms`);
}

// ================================================================ main
async function principal() {
    escrever('CondoTransparente - testes finais de segurança e carga');
    escrever(`Início: ${new Date().toLocaleString('pt-PT')}   Aplicação: ${BASE}   Node ${process.version}   ${os.type()} ${os.release()}   ${os.cpus().length} CPUs`);
    try { const r = await fetch(BASE + '/login', { signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error('estado ' + r.status); }
    catch (e) { console.error(`\nNão consegui ligar-me a ${BASE} (${e.message}). Arranque a aplicação com "node app.js" noutro terminal e tente de novo.`); process.exit(2); }
    grupo('Preparação');
    await entrarContas();
    await limpar(true);
    if (SO_LIMPAR) { escrever('\nLimpeza feita.'); return; }
    if (SO !== 'carga') { await testarAcessos(); await testarCsrf(); await testarIsolamento(); await testarCondominos(); await testarEntradas(); await testarSessoes(); }
    if (SO !== 'seguranca') await testarCarga();
    await limpar();

    const contar = e => resultados.filter(r => r.estado === e).length;
    escrever('\n== Resumo');
    escrever(`  ${contar('OK')} verificações OK, ${contar('FALHA')} falhas, ${contar('AVISO')} avisos, ${contar('INFO')} notas, ${contar('SALTADO')} saltadas`);
    for (const r of resultados.filter(r => r.estado === 'FALHA')) escrever(`  FALHA [${r.grupo}] ${r.texto}${r.detalhe ? ' -> ' + r.detalhe : ''}`);
    for (const r of resultados.filter(r => r.estado === 'AVISO')) escrever(`  AVISO [${r.grupo}] ${r.texto}${r.detalhe ? ' -> ' + r.detalhe : ''}`);
    escrever(contar('FALHA') === 0 ? '\nRESULTADO: TUDO OK (os avisos são limitações conhecidas).' : '\nRESULTADO: HÁ FALHAS. Veja a lista acima.');
    try { fs.writeFileSync('relatorio-testes-finais.txt', linhasRelatorio.join('\n') + '\n', 'utf8'); console.log('\nRelatório guardado em relatorio-testes-finais.txt'); } catch (e) { console.log('Não consegui guardar o relatório:', e.message); }
    process.exit(contar('FALHA') === 0 ? 0 : 1);
}
principal().catch(async erro => { console.error('\nErro inesperado no script:', erro); try { await limpar(); } catch (e) { /* ignore */ } process.exit(3); });
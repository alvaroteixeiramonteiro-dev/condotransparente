// Home page router: GET / shows the landing page to visitors and a dashboard (painel) to each role.
// The dashboard only shows what the role may see: the software administrator sees statistics about
// the users; the condominium administrator sees the numbers of their own condominiums and occurrences.
const express = require('express');
const db = require('../db'); // MySQL connection pool
const { DIAS_PARADA, acrescentarIdade } = require('../utils/idade'); // Age of an occurrence and stalled flag
const { eventosVisiveis } = require('../utils/eventosCondomino'); // Events visible to the residents of a condominium

const router = express.Router();

// ---------- Calendar helpers ----------
// All the dates here are plain text "YYYY-MM-DD" and the calculations use UTC dates, so the time
// zone of the computer can never move a day.
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const DIAS_SEMANA = [
    ['Seg', 'segunda-feira'], ['Ter', 'terça-feira'], ['Qua', 'quarta-feira'], ['Qui', 'quinta-feira'],
    ['Sex', 'sexta-feira'], ['Sáb', 'sábado'], ['Dom', 'domingo'],
];
const UM_DIA = 24 * 60 * 60 * 1000; // milliseconds in one day

function doisDigitos(n) {
    return String(n).padStart(2, '0');
}

// Today as "YYYY-MM-DD" (local date of the computer)
function hojeTexto() {
    const d = new Date();
    return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
}

// Reads ?mes=YYYY-MM. Anything that is not a valid month (2000 to 2100) falls back to the current month.
function lerMes(texto, hoje) {
    const partes = /^(\d{4})-(\d{2})$/.exec(texto || '');
    if (partes) {
        const ano = Number(partes[1]);
        const mes = Number(partes[2]);
        if (ano >= 2000 && ano <= 2100 && mes >= 1 && mes <= 12) {
            return { ano, mes };
        }
    }
    return { ano: Number(hoje.slice(0, 4)), mes: Number(hoje.slice(5, 7)) };
}

// Builds the cells of the month grid: weeks start on Monday and the first/last weeks
// include the days of the neighbouring months, so that every week has 7 cells.
function construirGrelha(ano, mes, hoje) {
    const primeiro = Date.UTC(ano, mes - 1, 1);
    const diasNoMes = new Date(Date.UTC(ano, mes, 0)).getUTCDate(); // day 0 of next month = last day of this one
    const recuo = (new Date(primeiro).getUTCDay() + 6) % 7; // getUTCDay: 0 = Sunday, so this makes Monday = 0
    const total = Math.ceil((recuo + diasNoMes) / 7) * 7;
    const celulas = [];
    for (let i = 0; i < total; i++) {
        const data = new Date(primeiro + (i - recuo) * UM_DIA);
        const dia = data.toISOString().slice(0, 10);
        celulas.push({
            dia,
            numero: data.getUTCDate(),
            foraDoMes: data.getUTCMonth() !== mes - 1,
            hoje: dia === hoje,
            // "sábado, 5 de dezembro": used by the list shown on small screens
            rotulo: `${DIAS_SEMANA[(i) % 7][1]}, ${data.getUTCDate()} de ${MESES[data.getUTCMonth()]}`,
            eventos: [],
            ocorrencias: 0,
        });
    }
    return celulas;
}

// Month ("YYYY-MM") that is `delta` months away from the given one
function mesVizinho(ano, mes, delta) {
    return new Date(Date.UTC(ano, mes - 1 + delta, 1)).toISOString().slice(0, 7);
}

// Everything the calendar needs for one month: the grid, with the events and the number of
// occurrences registered on each day. Both queries filter by the logged-in user.
async function dadosCalendario(idUtilizador, textoMes) {
    const hoje = hojeTexto();
    const { ano, mes } = lerMes(textoMes, hoje);
    const celulas = construirGrelha(ano, mes, hoje);

    // The grid also shows days of the neighbouring months, so the queries cover the whole grid:
    // from the first cell up to (not including) the day after the last cell.
    const desde = celulas[0].dia;
    const ate = new Date(Date.parse(celulas[celulas.length - 1].dia) + UM_DIA).toISOString().slice(0, 10);

    const [eventos] = await db.query(
        `SELECT id_evento, titulo, DATE_FORMAT(data_evento, '%Y-%m-%d') AS dia, TIME_FORMAT(hora_inicio, '%H:%i') AS hora
         FROM eventos
         WHERE id_utilizador = ? AND data_evento >= ? AND data_evento < ?
         ORDER BY data_evento, hora_inicio`,
        [idUtilizador, desde, ate]
    );
    const [ocorrencias] = await db.query(
        `SELECT DATE_FORMAT(o.data_registo, '%Y-%m-%d') AS dia, COUNT(*) AS total
         FROM ocorrencias o
         JOIN condominios c ON c.id_condominio = o.id_condominio
         WHERE c.id_utilizador = ? AND o.data_registo >= ? AND o.data_registo < ?
         GROUP BY DATE_FORMAT(o.data_registo, '%Y-%m-%d')`,
        [idUtilizador, desde, ate]
    );

    // Put each event and each count in the cell of its day
    const porDia = new Map(celulas.map(c => [c.dia, c]));
    eventos.forEach(e => porDia.get(e.dia)?.eventos.push(e)); // ?. skips a day that is not in the grid
    ocorrencias.forEach(o => {
        const celula = porDia.get(o.dia);
        if (celula) {
            celula.ocorrencias = Number(o.total);
        }
    });

    // The grid is cut into weeks of 7 cells
    const semanas = [];
    for (let i = 0; i < celulas.length; i += 7) {
        semanas.push(celulas.slice(i, i + 7));
    }
    return {
        titulo: `${MESES[mes - 1]} de ${ano}`,
        semanas,
        diasSemana: DIAS_SEMANA,
        // Days of THIS month that have something: the list shown on small screens
        diasComItens: celulas.filter(c => !c.foraDoMes && (c.eventos.length > 0 || c.ocorrencias > 0)),
        anterior: mesVizinho(ano, mes, -1),
        seguinte: mesVizinho(ano, mes, 1),
        eMesAtual: hoje.slice(0, 7) === `${ano}-${doisDigitos(mes)}`,
    };
}

// Numbers for the software administrator. Only statistics about the users: it never reads
// occurrences, and of the condominiums it only checks whether an account has any (never their data).
async function dadosSoftware() {
    // COUNT(CASE WHEN ... THEN 1 END) counts only the rows that match (and returns a number;
    // SUM would come back from MySQL as text).
    const [[totais]] = await db.query(
        `SELECT COUNT(*) AS total,
                COUNT(CASE WHEN papel = 'admin_condominio' THEN 1 END) AS condominio,
                COUNT(CASE WHEN papel = 'admin_software' THEN 1 END) AS software,
                COUNT(CASE WHEN papel = 'condomino' THEN 1 END) AS condominos,
                COUNT(CASE WHEN criado_em >= DATE_SUB(NOW(), INTERVAL 30 DAY) THEN 1 END) AS novos
         FROM utilizadores`
    );
    // Condominium administrators that have not registered any condominium yet
    const [[{ sem_condominios }]] = await db.query(
        `SELECT COUNT(*) AS sem_condominios
         FROM utilizadores u
         WHERE u.papel = 'admin_condominio'
           AND NOT EXISTS (SELECT 1 FROM condominios c WHERE c.id_utilizador = u.id_utilizador)`
    );
    // The five newest accounts. The password hash is NOT selected.
    const [recentes] = await db.query(
        `SELECT id_utilizador, nome, email, papel, criado_em
         FROM utilizadores
         ORDER BY criado_em DESC, id_utilizador DESC
         LIMIT 5`
    );
    return { titulo: 'Painel', totais, sem_condominios, recentes };
}

// Data for a resident (condómino): the condominium and the unit they belong to, a summary of the occurrences THEY
// reported (how many per status and the latest five) and the next events visible to them.
// The condominium comes from the database (the moradores table), never from the request, and the
// query filters by the id of the logged-in user, so nobody sees another resident's data.
// "morador" is undefined when the account is not linked to a condominium yet.
async function dadosCondomino(idUtilizador) {
    const [linhas] = await db.query(
        `SELECT c.id_condominio, c.nome AS condominio, c.morada, m.fracao
         FROM moradores m
         JOIN condominios c ON c.id_condominio = m.id_condominio
         WHERE m.id_utilizador = ?`,
        [idUtilizador]
    );
    // The next events the administrator made visible to this condominium (up to 5); none without a condominium
    const morador = linhas[0];
    if (!morador) {
        return { titulo: 'Painel', morador, proximos: [], reportadas: null, recentes: [], abertasCondominio: 0 };
    }
    const proximos = await eventosVisiveis(morador.id_condominio, { limite: 5 });

    // The occurrences this resident reported, counted by status. Both conditions are always there: the reporter is the
    // logged-in user and the condominium is the resident's own (both come from the session and the database).
    const [[reportadas]] = await db.query(
        `SELECT COUNT(*) AS total,
                COUNT(CASE WHEN estado = 'Pendente' THEN 1 END) AS pendentes,
                COUNT(CASE WHEN estado = 'Em curso' THEN 1 END) AS em_curso,
                COUNT(CASE WHEN estado = 'Resolvida' THEN 1 END) AS resolvidas
         FROM ocorrencias
         WHERE reportada_por = ? AND id_condominio = ?`,
        [idUtilizador, morador.id_condominio]
    );
    // The latest five of them, newest first (the id breaks ties between the same second)
    const [recentes] = await db.query(
        `SELECT id_ocorrencia, titulo, prioridade, estado, data_registo, DATEDIFF(CURDATE(), data_registo) AS dias
         FROM ocorrencias
         WHERE reportada_por = ? AND id_condominio = ?
         ORDER BY data_registo DESC, id_ocorrencia DESC
         LIMIT 5`,
        [idUtilizador, morador.id_condominio]
    );
    acrescentarIdade(recentes); // adds the age ("há 5 dias") and the stalled flag to each row
    // How many occurrences of the condominium are still open (a resident may see all of them, but not who reported them)
    const [[{ abertas }]] = await db.query(
        `SELECT COUNT(*) AS abertas FROM ocorrencias WHERE id_condominio = ? AND estado <> 'Resolvida'`,
        [morador.id_condominio]
    );
    return { titulo: 'Painel', morador, proximos, reportadas, recentes, abertasCondominio: abertas };
}

// Numbers for a condominium administrator. Every query filters by the id of the logged-in user
// (it comes from the session), so nobody sees another user's data.
async function dadosCondominio(idUtilizador, textoMes) {
    const [[{ condominios }]] = await db.query(
        'SELECT COUNT(*) AS condominios FROM condominios WHERE id_utilizador = ?',
        [idUtilizador]
    );
    // "Urgent" = high priority and not resolved yet
    const [[totais]] = await db.query(
        `SELECT COUNT(CASE WHEN o.estado = 'Pendente' THEN 1 END) AS pendentes,
                COUNT(CASE WHEN o.estado = 'Em curso' THEN 1 END) AS em_curso,
                COUNT(CASE WHEN o.estado = 'Resolvida' THEN 1 END) AS resolvidas,
                COUNT(CASE WHEN o.prioridade = 'Alta' AND o.estado <> 'Resolvida' THEN 1 END) AS urgentes,
                COUNT(CASE WHEN o.estado <> 'Resolvida' AND DATEDIFF(CURDATE(), o.data_registo) >= ? THEN 1 END) AS paradas
         FROM ocorrencias o
         JOIN condominios c ON c.id_condominio = o.id_condominio
         WHERE c.id_utilizador = ?`,
        [DIAS_PARADA, idUtilizador] // the values follow the order of the ? placeholders
    );
    // The five occurrences that most need attention: not resolved, high priority first and,
    // inside each priority, the oldest first. FIELD() gives the position of the value in the list.
    const [porTratar] = await db.query(
        `SELECT o.id_ocorrencia, o.titulo, o.prioridade, o.estado, o.data_registo, c.nome AS condominio,
                DATEDIFF(CURDATE(), o.data_registo) AS dias
         FROM ocorrencias o
         JOIN condominios c ON c.id_condominio = o.id_condominio
         WHERE c.id_utilizador = ? AND o.estado <> 'Resolvida'
         ORDER BY FIELD(o.prioridade, 'Alta', 'Média', 'Baixa'), o.data_registo ASC
         LIMIT 5`,
        [idUtilizador]
    );
    acrescentarIdade(porTratar); // adds the age ("há 5 dias") and the stalled flag to each row

    // The next five events of the agenda, from today on
    const [proximos] = await db.query(
        `SELECT id_evento, titulo, DATE_FORMAT(data_evento, '%Y-%m-%d') AS dia, TIME_FORMAT(hora_inicio, '%H:%i') AS hora
         FROM eventos
         WHERE id_utilizador = ? AND data_evento >= CURDATE()
         ORDER BY data_evento, hora_inicio
         LIMIT 5`,
        [idUtilizador]
    );
    return { titulo: 'Painel', condominios, totais, porTratar, diasParada: DIAS_PARADA, proximos, calendario: await dadosCalendario(idUtilizador, textoMes) };
}

// GET / - visitors see the landing page; each role sees its own dashboard
router.get('/', async (req, res) => {
    const sessao = req.session.utilizador;
    if (!sessao) {
        return res.render('index', { titulo: 'Início' });
    }
    if (sessao.papel === 'admin_software') {
        return res.render('painel/software', await dadosSoftware());
    }
    if (sessao.papel === 'condomino') {
        return res.render('painel/condomino', await dadosCondomino(sessao.id));
    }
    res.render('painel/condominio', await dadosCondominio(sessao.id, req.query.mes));
});

module.exports = router;
// Resident router (condómino): what a resident sees of THEIR OWN condominium (occurrences and the events the
// administrator made visible), and the one thing a resident can create: a report (an occurrence with a title
// and an optional description). Served at /meu-condominio.
// A resident can never change or delete an occurrence or an event: only the administrator does that.
const express = require('express');
const db = require('../db'); // MySQL connection pool
const exigirLogin = require('../middleware/auth'); // Access control middleware
const exigirPapel = require('../middleware/papel'); // Role-based access control
const { acrescentarIdade } = require('../utils/idade'); // Age of an occurrence ("há 5 dias") and stalled flag
const { eventosVisiveis } = require('../utils/eventosCondomino'); // Events the administrator made visible to residents
const {
    ESTADOS, PRIORIDADES, POR_PAGINA, COLUNAS,
    lerParametros, construirConsulta, cabecalhosOrdenacao,
} = require('../utils/listagem'); // The same list helpers the administrator's list uses

const idNumerico = require('../middleware/idNumerico'); // Refuses an ":id" that is not a number
const router = express.Router();
router.param('id', idNumerico.para('/meu-condominio/ocorrencias', 'Essa ocorrência não existe.')); // runs for every route that has :id

// Every route in this file requires a logged-in resident. Administrators get a 403 page.
router.use(exigirLogin);
router.use(exigirPapel('condomino'));

// The columns a resident can sort by (no "Condomínio": a resident has only one)
const CHAVES = ['titulo', 'prioridade', 'estado', 'data'];

// The condominium of the logged-in resident, read from the database (moradores table). It NEVER comes from the
// address or from a form, so a resident cannot look at another condominium by changing a number.
// Returns undefined when the account is not linked to a condominium.
async function condominioDoMorador(idUtilizador) {
    const [linhas] = await db.query(
        `SELECT c.id_condominio, c.nome
         FROM moradores m
         JOIN condominios c ON c.id_condominio = m.id_condominio
         WHERE m.id_utilizador = ?`,
        [idUtilizador]
    );
    return linhas[0];
}

// Looks up the resident's condominium and, when the account is not linked to one, answers the request itself
// (message and redirect to the dashboard) and returns undefined. Every route starts with:
//     const casa = await obterCasa(req, res);
//     if (!casa) return;
async function obterCasa(req, res) {
    const casa = await condominioDoMorador(req.session.utilizador.id);
    if (!casa) {
        req.session.msg = { tipo: 'erro', texto: 'A sua conta ainda não está associada a um condomínio.' };
        res.redirect('/');
    }
    return casa;
}

// Limits for a report. The title follows the column (varchar(150)) and the same minimum as the administrator's form;
// the description is OPTIONAL (like in the administrator's form) but limited to the same maximum.
const TITULO_MIN = 3;
const TITULO_MAX = 150;
const DESCRICAO_MAX = 2000;
// Simple protection against floods: no more than this many reports per resident in the last hour
const MAX_REPORTES_POR_HORA = 5;

// Reads a text field of the form. A field sent twice (titulo=a&titulo=b) or as a list arrives as an array or an
// object, not as a string, so anything that is not a string counts as empty.
function lerTexto(valor) {
    return typeof valor === 'string' ? valor.trim() : '';
}

// GET /meu-condominio/eventos - the events the administrator made visible to the residents of this condominium
// (read-only). The condominium comes from the database; ?passados=1 shows the past ones.
router.get('/eventos', async (req, res) => {
    const casa = await obterCasa(req, res);
    if (!casa) return;

    const passados = req.query.passados === '1';
    const eventos = await eventosVisiveis(casa.id_condominio, { passados });
    res.render('condomino/eventos', { titulo: 'Eventos', condominio: casa.nome, eventos, passados });
});

// GET /meu-condominio/ocorrencias - the occurrences of the resident's condominium: search by title, filters (status,
// priority), sorting by column and pages of 10, exactly like the administrator's list, but read-only.
router.get('/ocorrencias', async (req, res) => {
    const idUtilizador = req.session.utilizador.id;
    const casa = await obterCasa(req, res);
    if (!casa) return;

    const p = lerParametros(req.query, CHAVES);
    // "Só as minhas" (?minhas=1): only the occurrences this resident reported. Anything but "1" means all of them.
    const minhas = req.query.minhas === '1';

    // The first condition (always present) limits the list to the resident's own condominium;
    // everything the user types goes ONLY into "valores", never into the SQL text.
    const condicoes = ['o.id_condominio = ?'];
    const valores = [casa.id_condominio];
    if (p.q !== '') {
        condicoes.push('o.titulo LIKE ?');
        valores.push('%' + p.q + '%');
    }
    if (p.estado !== '') {
        condicoes.push('o.estado = ?');
        valores.push(p.estado);
    }
    if (p.prioridade !== '') {
        condicoes.push('o.prioridade = ?');
        valores.push(p.prioridade);
    }
    if (minhas) {
        condicoes.push('o.reportada_por = ?');
        valores.push(idUtilizador); // always the logged-in resident, never a value from the address
    }
    const onde = condicoes.join(' AND ');

    const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total FROM ocorrencias o WHERE ${onde}`, valores);
    const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA));
    p.pagina = Math.min(p.pagina, totalPaginas);

    // The sort column and direction come from the fixed list COLUNAS and from 'ASC'/'DESC' written here
    const sentidoSql = p.sentido === 'asc' ? 'ASC' : 'DESC';
    const [ocorrencias] = await db.query(
        `SELECT o.id_ocorrencia, o.titulo, o.prioridade, o.estado, o.data_registo, o.reportada_por,
                DATEDIFF(CURDATE(), o.data_registo) AS dias
         FROM ocorrencias o
         WHERE ${onde}
         ORDER BY ${COLUNAS[p.ordem].sql} ${sentidoSql}, o.id_ocorrencia ${sentidoSql}
         LIMIT ? OFFSET ?`,
        [...valores, POR_PAGINA, (p.pagina - 1) * POR_PAGINA]
    );
    acrescentarIdade(ocorrencias);
    // "minha" marks the occurrences this resident reported. The id of whoever reported the others is NOT sent to the page:
    // a resident never sees who reported an occurrence.
    ocorrencias.forEach(o => {
        o.minha = o.reportada_por === idUtilizador;
        delete o.reportada_por;
    });

    // Link to the same list with some parameters changed (sorting and pages keep the search and the filters)
    const ligacao = mudancas => {
        // construirConsulta does not know "minhas" (only this list has it), so it is added here to keep it in every link
        const consulta = [construirConsulta(p, mudancas), minhas ? 'minhas=1' : ''].filter(Boolean).join('&');
        return '/meu-condominio/ocorrencias' + (consulta ? '?' + consulta : '');
    };
    const { cabecalhos, colunas } = cabecalhosOrdenacao(p, ligacao, CHAVES);

    res.render('condomino/ocorrencias', {
        titulo: 'Ocorrências do condomínio',
        condominio: casa.nome,
        ocorrencias, total, totalPaginas,
        q: p.q, estado: p.estado, prioridade: p.prioridade, minhas, ordem: p.ordem, sentido: p.sentido, pagina: p.pagina,
        estados: ESTADOS, prioridades: PRIORIDADES, colunas, cabecalhos, ligacao,
    });
});

// GET /meu-condominio/ocorrencias/nova - the form to report an occurrence.
// It must stay BEFORE the /:id route, otherwise Express would read "nova" as an id.
router.get('/ocorrencias/nova', async (req, res) => {
    const casa = await obterCasa(req, res);
    if (!casa) return;

    res.render('condomino/nova', {
        titulo: 'Reportar ocorrência',
        condominio: casa.nome,
        ocorrencia: { titulo: '', descricao: '' },
        erros: [],
    });
});

// POST /meu-condominio/ocorrencias/nova - validates the report and creates the occurrence.
// The resident only chooses the title and the description. EVERYTHING else is decided here, never read from the form:
//   - the condominium comes from the database (moradores), so a report cannot go to another condominium;
//   - the state is always 'Pendente' and the priority 'Média' (the administrator sets the real priority later);
//   - reportada_por is the logged-in resident (from the session).
// Fields sent by a modified form (id_condominio, prioridade, estado, reportada_por...) are simply ignored.
router.post('/ocorrencias/nova', async (req, res) => {
    const idUtilizador = req.session.utilizador.id;
    const casa = await obterCasa(req, res);
    if (!casa) return;

    const ocorrencia = { titulo: lerTexto(req.body.titulo), descricao: lerTexto(req.body.descricao) };

    // Validation (the browser script gives the same feedback earlier, but the server always checks)
    const erros = [];
    if (ocorrencia.titulo.length < TITULO_MIN || ocorrencia.titulo.length > TITULO_MAX) {
        erros.push(`O título é obrigatório e deve ter entre ${TITULO_MIN} e ${TITULO_MAX} caracteres.`);
    }
    if (ocorrencia.descricao.length > DESCRICAO_MAX) {
        erros.push(`A descrição não pode ter mais de ${DESCRICAO_MAX} caracteres.`);
    }

    // Flood protection: only checked when the data is valid (one query less for a typo)
    if (erros.length === 0) {
        const [[{ total }]] = await db.query(
            `SELECT COUNT(*) AS total FROM ocorrencias
             WHERE reportada_por = ? AND data_registo >= DATE_SUB(NOW(), INTERVAL 1 HOUR)`,
            [idUtilizador]
        );
        if (total >= MAX_REPORTES_POR_HORA) {
            // 429 = too many requests. The form is shown again with what was typed.
            return res.status(429).render('condomino/nova', {
                titulo: 'Reportar ocorrência',
                condominio: casa.nome,
                ocorrencia,
                erros: [`Já reportou ${MAX_REPORTES_POR_HORA} ocorrências na última hora. Tente novamente mais tarde.`],
            });
        }
    }

    if (erros.length > 0) {
        return res.render('condomino/nova', { titulo: 'Reportar ocorrência', condominio: casa.nome, ocorrencia, erros });
    }

    // Valid: the fixed values are written in the SQL itself, only the four ? come from the session and the form
    await db.query(
        `INSERT INTO ocorrencias (id_condominio, titulo, descricao, prioridade, estado, reportada_por)
         VALUES (?, ?, ?, 'Média', 'Pendente', ?)`,
        [casa.id_condominio, ocorrencia.titulo, ocorrencia.descricao, idUtilizador]
    );

    // Post/Redirect/Get: the new report is the first row of the list (sorted by date, newest first)
    req.session.msg = { tipo: 'sucesso', texto: 'Ocorrência reportada. O administrador do condomínio vai analisá-la.' };
    res.redirect('/meu-condominio/ocorrencias');
});

// GET /meu-condominio/ocorrencias/:id - one occurrence, only if it belongs to the resident's condominium.
// A number that is not an occurrence, or that belongs to another condominium, gets the same answer.
router.get('/ocorrencias/:id', async (req, res) => {
    const idUtilizador = req.session.utilizador.id;
    const casa = await obterCasa(req, res);
    if (!casa) return;

    // The id in the address must be a number (otherwise it cannot be an occurrence)
    const linhas = /^\d+$/.test(req.params.id)
        ? (await db.query(
            `SELECT o.id_ocorrencia, o.titulo, o.descricao, o.prioridade, o.estado, o.data_registo, o.reportada_por,
                    DATEDIFF(CURDATE(), o.data_registo) AS dias
             FROM ocorrencias o
             WHERE o.id_ocorrencia = ? AND o.id_condominio = ?`,
            [req.params.id, casa.id_condominio]
        ))[0]
        : [];
    if (linhas.length === 0) {
        req.session.msg = { tipo: 'erro', texto: 'Essa ocorrência não existe.' };
        return res.redirect('/meu-condominio/ocorrencias');
    }

    acrescentarIdade(linhas);
    const ocorrencia = linhas[0];
    ocorrencia.minha = ocorrencia.reportada_por === idUtilizador; // see the list: who reported is never sent to the page
    delete ocorrencia.reportada_por;
    ocorrencia.condominio = casa.nome;

    res.render('condomino/ocorrencia', { titulo: ocorrencia.titulo, ocorrencia });
});

module.exports = router;
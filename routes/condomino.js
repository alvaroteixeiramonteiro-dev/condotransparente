// Resident router (condómino): what a resident sees of THEIR OWN condominium. Served at /meu-condominio.
// Everything here is read-only: there is no route that changes data (reporting an occurrence comes in a later step).
const express = require('express');
const db = require('../db'); // MySQL connection pool
const exigirLogin = require('../middleware/auth'); // Access control middleware
const exigirPapel = require('../middleware/papel'); // Role-based access control
const { acrescentarIdade } = require('../utils/idade'); // Age of an occurrence ("há 5 dias") and stalled flag
const {
    ESTADOS, PRIORIDADES, POR_PAGINA, COLUNAS,
    lerParametros, construirConsulta, cabecalhosOrdenacao,
} = require('../utils/listagem'); // The same list helpers the administrator's list uses

const router = express.Router();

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

// GET /meu-condominio/ocorrencias - the occurrences of the resident's condominium: search by title, filters (status,
// priority), sorting by column and pages of 10, exactly like the administrator's list, but read-only.
router.get('/ocorrencias', async (req, res) => {
    const idUtilizador = req.session.utilizador.id;
    const casa = await condominioDoMorador(idUtilizador);
    if (!casa) {
        req.session.msg = { tipo: 'erro', texto: 'A sua conta ainda não está associada a um condomínio.' };
        return res.redirect('/');
    }

    const p = lerParametros(req.query, CHAVES);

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
        const consulta = construirConsulta(p, mudancas);
        return '/meu-condominio/ocorrencias' + (consulta ? '?' + consulta : '');
    };
    const { cabecalhos, colunas } = cabecalhosOrdenacao(p, ligacao, CHAVES);

    res.render('condomino/ocorrencias', {
        titulo: 'Ocorrências do condomínio',
        condominio: casa.nome,
        ocorrencias, total, totalPaginas,
        q: p.q, estado: p.estado, prioridade: p.prioridade, ordem: p.ordem, sentido: p.sentido, pagina: p.pagina,
        estados: ESTADOS, prioridades: PRIORIDADES, colunas, cabecalhos, ligacao,
    });
});

// GET /meu-condominio/ocorrencias/:id - one occurrence, only if it belongs to the resident's condominium.
// A number that is not an occurrence, or that belongs to another condominium, gets the same answer.
router.get('/ocorrencias/:id', async (req, res) => {
    const idUtilizador = req.session.utilizador.id;
    const casa = await condominioDoMorador(idUtilizador);
    if (!casa) {
        req.session.msg = { tipo: 'erro', texto: 'A sua conta ainda não está associada a um condomínio.' };
        return res.redirect('/');
    }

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
// Agenda router: the own events of the logged-in condominium administrator (list, create, edit, delete).
// An event belongs to a user (not to a condominium) and has a date, an optional start time and a title.
// The administrator can also make it visible to the residents (all condominiums or just one): see "visivel_condominos".
const express = require('express');
const db = require('../db'); // MySQL connection pool
const exigirLogin = require('../middleware/auth'); // Access control middleware
const exigirPapel = require('../middleware/papel'); // Role-based access control

const idNumerico = require('../middleware/idNumerico'); // Refuses an ":id" that is not a number
const router = express.Router();
router.param('id', idNumerico); // runs for every route that has :id

// Every route in this file requires a logged-in condominium administrator
router.use(exigirLogin);
router.use(exigirPapel('admin_condominio'));

// How an event is read from the database. DATE_FORMAT and TIME_FORMAT give plain text
// ("2026-12-15" and "19:00"): a DATE column would come back as a JavaScript Date, and the time
// zone could move it to the previous day.
// "e." is the events table; the LEFT JOIN gives the name of the target condominium (NULL = all of them).
const CAMPOS_EVENTO = `e.id_evento, e.titulo, e.descricao,
    DATE_FORMAT(e.data_evento, '%Y-%m-%d') AS dia, TIME_FORMAT(e.hora_inicio, '%H:%i') AS hora,
    e.visivel_condominos AS visivel, e.id_condominio, c.nome AS condominio`;
const TABELAS_EVENTO = `eventos e LEFT JOIN condominios c ON c.id_condominio = e.id_condominio`;

// The condominiums of the logged-in administrator (for the "visible to" select of the form)
async function listaCondominios(idUtilizador) {
    const [linhas] = await db.query(
        'SELECT id_condominio, nome FROM condominios WHERE id_utilizador = ? ORDER BY nome',
        [idUtilizador]
    );
    return linhas;
}

// Reads the form fields into an object, without spaces at the ends.
// The owner (id_utilizador) is NOT read here: it always comes from the session.
function lerEvento(body) {
    return {
        titulo: (body.titulo || '').trim(), // || '' avoids an error when the field is missing
        descricao: (body.descricao || '').trim(),
        dia: (body.dia || '').trim(),
        hora: (body.hora || '').trim(),
        // A checkbox is only sent when ticked ("1"). Anything else (or a missing field) means private.
        visivel: body.visivel === '1',
        // "" = all the condominiums. A field sent twice arrives as an array, not a string: it becomes "?", which matches
        // no condominium, so validarEvento refuses it (it must never widen the event to "all" by accident).
        id_condominio: typeof body.id_condominio === 'string' ? body.id_condominio.trim()
            : (body.id_condominio === undefined ? '' : '?'),
    };
}

// Checks a date typed as YYYY-MM-DD: the format AND that the day exists (2026-02-30 does not).
function diaValido(texto) {
    const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
    if (!partes) {
        return false;
    }
    const ano = Number(partes[1]);
    const mes = Number(partes[2]);
    const dia = Number(partes[3]);
    // Date.UTC rolls an impossible day over to the next month, so compare what comes out
    const data = new Date(Date.UTC(ano, mes - 1, dia));
    return ano >= 2000 && ano <= 2100
        && data.getUTCFullYear() === ano && data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia;
}

// Returns a list of error messages (empty list = valid).
// condominios: the administrator's own condominiums, to check the chosen one is really theirs.
function validarEvento(evento, condominios) {
    const erros = [];
    if (evento.titulo.length < 3 || evento.titulo.length > 120) {
        erros.push('O título é obrigatório e deve ter entre 3 e 120 caracteres.');
    }
    if (!diaValido(evento.dia)) {
        erros.push('A data é obrigatória e tem de ser uma data válida.');
    }
    // The time is optional; when given it must be HH:MM (00:00 to 23:59)
    if (evento.hora !== '' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(evento.hora)) {
        erros.push('A hora tem de ter o formato HH:MM.');
    }
    if (evento.descricao.length > 1000) {
        erros.push('A descrição pode ter no máximo 1000 caracteres.');
    }
    // The condominium only counts when the event is visible. It must be one of the administrator's own:
    // otherwise a modified form could aim the event at somebody else's condominium.
    if (evento.visivel && evento.id_condominio !== ''
        && !condominios.some(c => String(c.id_condominio) === evento.id_condominio)) {
        erros.push('Escolha um condomínio válido.');
    }
    return erros;
}

// Finds an event by the id in the address, but only if it belongs to the logged-in user.
// Returns undefined if the id is not a number, if there is no such event or if it is someone else's.
async function procurarEvento(id, idUtilizador) {
    if (!/^\d+$/.test(id)) {
        return undefined;
    }
    const [linhas] = await db.query(
        `SELECT ${CAMPOS_EVENTO} FROM ${TABELAS_EVENTO} WHERE e.id_evento = ? AND e.id_utilizador = ?`,
        [id, idUtilizador]
    );
    return linhas[0];
}

// ---------- List ----------

// GET /eventos - the upcoming events (from today on) or, with ?passados=1, the past ones.
router.get('/', async (req, res) => {
    const passados = req.query.passados === '1';
    // The two pieces below come from a fixed choice (never from what the user typed), so they are safe to
    // put in the SQL. NULL times (all-day events) come first in ASC order.
    const filtro = passados ? '<' : '>=';
    const ordem = passados ? 'DESC' : 'ASC';
    const [eventos] = await db.query(
        `SELECT ${CAMPOS_EVENTO} FROM ${TABELAS_EVENTO}
         WHERE e.id_utilizador = ? AND e.data_evento ${filtro} CURDATE()
         ORDER BY e.data_evento ${ordem}, e.hora_inicio ${ordem}`,
        [req.session.utilizador.id]
    );
    res.render('eventos/lista', { titulo: 'Agenda', eventos, passados });
});

// ---------- Create ----------

// GET /eventos/novo - empty form. The calendar links here with ?dia=YYYY-MM-DD to pre-fill the date.
router.get('/novo', async (req, res) => {
    const dia = diaValido(req.query.dia || '') ? req.query.dia : ''; // an invalid value is simply ignored
    res.render('eventos/form', {
        titulo: 'Novo evento',
        acao: '/eventos/novo',
        evento: { titulo: '', descricao: '', dia, hora: '', visivel: false, id_condominio: '' },
        condominios: await listaCondominios(req.session.utilizador.id),
        erros: [],
    });
});

// POST /eventos/novo - validates the form and creates the event
router.post('/novo', async (req, res) => {
    const evento = lerEvento(req.body);
    const condominios = await listaCondominios(req.session.utilizador.id);
    const erros = validarEvento(evento, condominios);

    // With errors: show the form again with what the user typed
    if (erros.length > 0) {
        return res.render('eventos/form', { titulo: 'Novo evento', acao: '/eventos/novo', evento, condominios, erros });
    }

    // An empty description or time is stored as NULL (not as an empty text).
    // A private event never keeps a condominium (NULL), so a later change to "visible" starts from "all".
    await db.query(
        `INSERT INTO eventos (id_utilizador, titulo, descricao, data_evento, hora_inicio, visivel_condominos, id_condominio)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [req.session.utilizador.id, evento.titulo, evento.descricao || null, evento.dia, evento.hora ? evento.hora + ':00' : null,
         evento.visivel ? 1 : 0, evento.visivel && evento.id_condominio !== '' ? evento.id_condominio : null]
    );

    req.session.msg = { tipo: 'sucesso', texto: 'Evento criado.' };
    res.redirect('/eventos');
});

// ---------- Edit ----------

// GET /eventos/:id/editar - form with the current values
router.get('/:id/editar', async (req, res) => {
    const encontrado = await procurarEvento(req.params.id, req.session.utilizador.id);
    if (!encontrado) {
        req.session.msg = { tipo: 'erro', texto: 'Esse evento não existe.' };
        return res.redirect('/eventos');
    }
    res.render('eventos/form', {
        titulo: 'Editar evento',
        acao: `/eventos/${encontrado.id_evento}/editar`,
        // The NULLs of the database become empty texts, which is what the form fields expect
        evento: {
            titulo: encontrado.titulo, descricao: encontrado.descricao || '', dia: encontrado.dia, hora: encontrado.hora || '',
            visivel: Number(encontrado.visivel) === 1, id_condominio: encontrado.id_condominio ? String(encontrado.id_condominio) : '',
        },
        condominios: await listaCondominios(req.session.utilizador.id),
        erros: [],
    });
});

// POST /eventos/:id/editar - validates and updates
router.post('/:id/editar', async (req, res) => {
    const encontrado = await procurarEvento(req.params.id, req.session.utilizador.id);
    if (!encontrado) {
        req.session.msg = { tipo: 'erro', texto: 'Esse evento não existe.' };
        return res.redirect('/eventos');
    }

    const evento = lerEvento(req.body);
    const condominios = await listaCondominios(req.session.utilizador.id);
    const erros = validarEvento(evento, condominios);
    if (erros.length > 0) {
        return res.render('eventos/form', {
            titulo: 'Editar evento',
            acao: `/eventos/${encontrado.id_evento}/editar`,
            evento,
            condominios,
            erros,
        });
    }

    // The owner is in the WHERE too, as a second protection
    await db.query(
        `UPDATE eventos SET titulo = ?, descricao = ?, data_evento = ?, hora_inicio = ?,
                visivel_condominos = ?, id_condominio = ?
         WHERE id_evento = ? AND id_utilizador = ?`,
        [evento.titulo, evento.descricao || null, evento.dia, evento.hora ? evento.hora + ':00' : null,
         evento.visivel ? 1 : 0, evento.visivel && evento.id_condominio !== '' ? evento.id_condominio : null,
         encontrado.id_evento, req.session.utilizador.id]
    );

    req.session.msg = { tipo: 'sucesso', texto: 'Evento atualizado.' };
    res.redirect('/eventos');
});

// ---------- Delete ----------

// POST /eventos/:id/apagar - delete an event (POST, never GET: a link must not change data)
router.post('/:id/apagar', async (req, res) => {
    const [resultado] = await db.query(
        'DELETE FROM eventos WHERE id_evento = ? AND id_utilizador = ?',
        [req.params.id, req.session.utilizador.id]
    );

    // No row matched: it does not exist (any more) or it is not the user's
    if (resultado.affectedRows === 0) {
        req.session.msg = { tipo: 'erro', texto: 'Esse evento não existe.' };
    } else {
        req.session.msg = { tipo: 'sucesso', texto: 'Evento apagado.' };
    }
    res.redirect('/eventos');
});

module.exports = router;
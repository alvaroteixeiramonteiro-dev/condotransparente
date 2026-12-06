// Occurrences router: lists (with search and filter) the occurrences of the logged-in user's condominiums.
// More routes (delete) are added here, one commit each.
const express = require('express');
const db = require('../db'); // MySQL connection pool
const exigirLogin = require('../middleware/auth'); // Access control middleware
const exigirPapel = require('../middleware/papel'); // Role-based access control
const { acrescentarIdade } = require('../utils/idade'); // Age of an occurrence ("há 5 dias") and stalled flag

const router = express.Router();

// Every route in this file requires a logged-in condominium administrator.
// The software administrator only manages users and never sees condominiums or occurrences.
router.use(exigirLogin);
router.use(exigirPapel('admin_condominio'));

// Allowed values of the estado column. They must match the ENUM in condotransparente.sql exactly.
// Used to ignore invalid filter values and to validate the create and edit forms.
const ESTADOS = ['Pendente', 'Em curso', 'Resolvida'];
const PRIORIDADES = ['Baixa', 'Média', 'Alta'];

// The one-click button: it only marks an occurrence as resolved. An occurrence that is not
// resolved yet (Pendente or Em curso) gets the button; a resolved one gets none (undefined).
// Any other change of status is made in the edit form.
const BOTAO_RESOLVER = { estado: 'Resolvida', texto: 'Resolver' };
function botaoEstado(estado) {
    return estado === 'Resolvida' ? undefined : BOTAO_RESOLVER;
}

// GET /ocorrencias - list of occurrences, most recent first.
// Optional search by title (?q=...) and filter by status (?estado=...), which can be combined.
router.get('/', async (req, res) => {
    const q = (req.query.q || '').trim();
    const estado = req.query.estado || '';

    // The WHERE clause is built from fixed pieces written here, joined with AND.
    // Everything the user types goes ONLY into "valores", never into the SQL text,
    // so the query stays parameterized (no SQL injection).
    // An occurrence has no owner of its own: its owner is the owner of its condominium.
    // So this first condition, always present, isolates the data per administrator.
    const condicoes = ['c.id_utilizador = ?'];
    const valores = [req.session.utilizador.id];

    // Search: titles that contain the text, in any position (% before and after)
    if (q !== '') {
        condicoes.push('o.titulo LIKE ?');
        valores.push('%' + q + '%');
    }

    // Filter: only if the value is one of the allowed statuses (anything else is ignored)
    if (ESTADOS.includes(estado)) {
        condicoes.push('o.estado = ?');
        valores.push(estado);
    }

    // JOIN links each occurrence to its condominium.
    // Columns are prefixed (o. / c.) because id_condominio exists in both tables.
    const [ocorrencias] = await db.query(
        `SELECT o.id_ocorrencia, o.titulo, o.prioridade, o.estado, o.data_registo, c.nome AS condominio,
                DATEDIFF(CURDATE(), o.data_registo) AS dias
         FROM ocorrencias o
         JOIN condominios c ON c.id_condominio = o.id_condominio
         WHERE ${condicoes.join(' AND ')}
         ORDER BY o.data_registo DESC`,
        valores
    );

    // Each row gets its age ("há 5 dias") and the stalled flag, and its one-click button
    // (undefined when the occurrence is already resolved)
    acrescentarIdade(ocorrencias);
    ocorrencias.forEach(o => {
        o.proximo = botaoEstado(o.estado);
    });

    // q, estado and estados let the view keep the form filled and build the status list
    res.render('ocorrencias/lista', { titulo: 'Ocorrências', ocorrencias, q, estado, estados: ESTADOS });
});

// Reads the form fields into an object, without spaces at the ends.
// The owner (id_utilizador) is NOT read here: it always comes from the session.
function lerOcorrencia(body) {
    return {
        id_condominio: (body.id_condominio || '').trim(), // || '' avoids an error when the field is missing
        titulo: (body.titulo || '').trim(),
        descricao: (body.descricao || '').trim(),
        prioridade: (body.prioridade || '').trim(),
        estado: (body.estado || '').trim(),
    };
}

// Returns a list of error messages (empty if the data is valid).
// It is async because it also checks the database: the chosen condominium must belong
// to the logged-in user (idUtilizador), otherwise someone could create occurrences
// in another administrator's condominium by changing the value of the field.
async function validarOcorrencia(ocorrencia, idUtilizador) {
    const erros = [];

    // Title: the maximum matches varchar(150); the minimum is a business rule
    if (ocorrencia.titulo.length < 3 || ocorrencia.titulo.length > 150) {
        erros.push('O título é obrigatório e deve ter entre 3 e 150 caracteres.');
    }

    // Description is optional; the limit is a business rule (the column is TEXT)
    if (ocorrencia.descricao.length > 2000) {
        erros.push('A descrição não pode ter mais de 2000 caracteres.');
    }

    // Only the values of the lists are accepted (the form could be edited in the browser)
    if (!PRIORIDADES.includes(ocorrencia.prioridade)) {
        erros.push('Escolha uma prioridade da lista.');
    }
    if (!ESTADOS.includes(ocorrencia.estado)) {
        erros.push('Escolha um estado da lista.');
    }

    // The condominium table holds the owner, so the ownership check queries condominios
    const [condominios] = await db.query(
        'SELECT id_condominio FROM condominios WHERE id_condominio = ? AND id_utilizador = ?',
        [ocorrencia.id_condominio, idUtilizador]
    );
    if (condominios.length === 0) {
        erros.push('Escolha um condomínio da lista.');
    }

    return erros;
}

// Returns the condominiums of one administrator (id and name only),
// to fill the condominium dropdown of the occurrence form.
// Filtering by id_utilizador guarantees that nobody sees another administrator's condominiums.
async function listaCondominios(idUtilizador) {
    const [condominios] = await db.query(
        'SELECT id_condominio, nome FROM condominios WHERE id_utilizador = ? ORDER BY nome',
        [idUtilizador]
    );
    return condominios;
}

// GET /ocorrencias/novo: shows the empty form to create an occurrence.
// This route must stay BEFORE any /:id route, otherwise Express would read "novo" as an id.
router.get('/novo', async (req, res) => {
    const condominios = await listaCondominios(req.session.utilizador.id);

    // An occurrence belongs to a condominium: without one there is nothing to choose in the form
    if (condominios.length === 0) {
        req.session.msg = { tipo: 'erro', texto: 'Crie primeiro um condomínio.' };
        return res.redirect('/condominios');
    }

    res.render('ocorrencias/form', {
        titulo: 'Nova ocorrência',
        acao: '/ocorrencias/novo',
        // Empty text fields, with the usual defaults pre-selected
        ocorrencia: { ...lerOcorrencia({}), prioridade: 'Média', estado: 'Pendente' },
        condominios,
        prioridades: PRIORIDADES, // lists used by the form to build the <select> options
        estados: ESTADOS,
        erros: [],
    });
});

// POST /ocorrencias/novo: validates the form and creates the occurrence.
// It must also stay BEFORE any /:id route.
router.post('/novo', async (req, res) => {
    // 1. Read what the user typed (the owner is never read from the form)
    const ocorrencia = lerOcorrencia(req.body);

    // 2. Validate (async: it also checks that the condominium belongs to the logged-in user)
    const erros = await validarOcorrencia(ocorrencia, req.session.utilizador.id);

    // 3. Valid data: insert, show a message and go back to the list (Post/Redirect/Get).
    // id_ocorrencia (AUTO_INCREMENT) and data_registo (default value) are filled by the database.
    if (erros.length === 0) {
        await db.query(
            'INSERT INTO ocorrencias (id_condominio, titulo, descricao, prioridade, estado) VALUES (?, ?, ?, ?, ?)',
            [ocorrencia.id_condominio, ocorrencia.titulo, ocorrencia.descricao, ocorrencia.prioridade, ocorrencia.estado]
        );
        req.session.msg = { tipo: 'sucesso', texto: 'Ocorrência criada.' };
        return res.redirect('/ocorrencias');
    }

    // 4. Invalid data: show the form again with the errors and what the user typed.
    // Everything the form needs must be sent again, because the page is built from scratch.
    res.render('ocorrencias/form', {
        titulo: 'Nova ocorrência',
        acao: '/ocorrencias/novo',
        ocorrencia, // the typed values, so the user does not lose them
        condominios: await listaCondominios(req.session.utilizador.id),
        prioridades: PRIORIDADES,
        estados: ESTADOS,
        erros,
    });
});

// GET /ocorrencias/:id: detail page of one occurrence.
router.get('/:id', async (req, res) => {
    // An occurrence has no owner of its own: its owner is the owner of its condominium.
    // "AND c.id_utilizador = ?" stops an administrator from opening another one's occurrence
    // just by changing the number in the address.
    const [linhas] = await db.query(
        `SELECT o.id_ocorrencia, o.titulo, o.descricao, o.prioridade, o.estado, o.data_registo,
                c.nome AS condominio, DATEDIFF(CURDATE(), o.data_registo) AS dias
         FROM ocorrencias o
         JOIN condominios c ON c.id_condominio = o.id_condominio
         WHERE o.id_ocorrencia = ? AND c.id_utilizador = ?`,
        [req.params.id, req.session.utilizador.id]
    );

    // No row: it does not exist OR it belongs to someone else (same answer for both cases).
    // The detail page answers with a real 404 status, as the other "not found" pages.
    if (linhas.length === 0) {
        return res.status(404).render('404', { titulo: 'Ocorrência não encontrada' });
    }

    acrescentarIdade(linhas); // adds the age and the stalled flag to the row
    linhas[0].proximo = botaoEstado(linhas[0].estado); // the one-click button (undefined when resolved)
    res.render('ocorrencias/ver', { titulo: linhas[0].titulo, ocorrencia: linhas[0] });
});

// GET /ocorrencias/:id/editar - show the form filled with the occurrence's data
router.get('/:id/editar', async (req, res) => {
    const [linhas] = await db.query(
        `SELECT o.id_condominio, o.titulo, o.descricao, o.prioridade, o.estado FROM ocorrencias o
        JOIN condominios c ON c.id_condominio = o.id_condominio
        WHERE o.id_ocorrencia = ? AND c.id_utilizador = ?`,
        [req.params.id, req.session.utilizador.id]
    );

    // No row: it does not exist OR it belongs to someone else (same answer for both cases)
    if (linhas.length === 0) {
        req.session.msg = { tipo: 'erro', texto: 'Essa ocorrência não existe.' };
        return res.redirect('/ocorrencias');
    }

    res.render('ocorrencias/form', {
        titulo: 'Editar ocorrência',
        acao: '/ocorrencias/' + req.params.id + '/editar', // the same form is used to create and to edit
        ocorrencia: linhas[0],
        condominios: await listaCondominios(req.session.utilizador.id),
        prioridades: PRIORIDADES,
        estados: ESTADOS,
        erros: [],
    });
});

// POST /ocorrencias/:id/editar - validate and save the changes
router.post('/:id/editar', async (req, res) => {
    const ocorrencia = lerOcorrencia(req.body);
    const erros = await validarOcorrencia(ocorrencia, req.session.utilizador.id);

    // Invalid data: show the form again, keeping what was typed (early return)
    if (erros.length > 0) {
        return res.render('ocorrencias/form', {
            titulo: 'Editar ocorrência',
            acao: `/ocorrencias/${req.params.id}/editar`,
            ocorrencia, // the typed values, so the user does not lose them
            condominios: await listaCondominios(req.session.utilizador.id),
            prioridades: PRIORIDADES,
            estados: ESTADOS,
            erros,
        });
    }

    // The values follow the order of the ? placeholders.
    // An occurrence has no owner of its own, so the JOIN looks at its CURRENT condominium
    // and "c.id_utilizador = ?" makes sure that condominium belongs to the logged-in user.
    // The NEW condominium (SET o.id_condominio) was already checked by validarOcorrencia.
    const [resultado] = await db.query(
        `UPDATE ocorrencias o
         JOIN condominios c ON c.id_condominio = o.id_condominio
         SET o.id_condominio = ?, o.titulo = ?, o.descricao = ?, o.prioridade = ?, o.estado = ?
         WHERE o.id_ocorrencia = ? AND c.id_utilizador = ?`,
        [
            ocorrencia.id_condominio, ocorrencia.titulo, ocorrencia.descricao,
            ocorrencia.prioridade, ocorrencia.estado,
            req.params.id, req.session.utilizador.id,
        ]
    );

    // No row matched: it does not exist or it is not the user's
    if (resultado.affectedRows === 0) {
        req.session.msg = { tipo: 'erro', texto: 'Essa ocorrência não existe.' };
        return res.redirect('/ocorrencias');
    }

    // Post/Redirect/Get, as in the create route
    req.session.msg = { tipo: 'sucesso', texto: 'Ocorrência atualizada.' };
    res.redirect('/ocorrencias/' + req.params.id);
});

// POST /ocorrencias/:id/estado - change only the status (the one-click buttons of the list and of the detail page).
// The form sends the new status (estado) and where to go back to (voltar: "lista" or "detalhe").
// From the list it also sends the search and filter that were active (q and filtro), to keep them.
router.post('/:id/estado', async (req, res) => {
    const estado = (req.body.estado || '').trim();

    // Where to go back to. The address is built here from fixed pieces and only numbers or
    // values of the lists, never copied from the form, so nobody can redirect to another site.
    let destino = '/ocorrencias';
    if (req.body.voltar === 'detalhe' && /^\d+$/.test(req.params.id)) {
        destino = '/ocorrencias/' + req.params.id;
    } else {
        const filtros = new URLSearchParams(); // encodes the values (for example the space in "Em curso")
        if ((req.body.q || '').trim() !== '') {
            filtros.set('q', req.body.q.trim());
        }
        if (ESTADOS.includes(req.body.filtro)) {
            filtros.set('estado', req.body.filtro);
        }
        const texto = filtros.toString();
        destino = texto ? '/ocorrencias?' + texto : '/ocorrencias';
    }

    // Only the values of the list are accepted (the form could be edited in the browser)
    if (!ESTADOS.includes(estado)) {
        req.session.msg = { tipo: 'erro', texto: 'Estado inválido.' };
        return res.redirect(destino);
    }

    // Same ownership check as the other routes: the owner is the owner of the condominium
    const [resultado] = await db.query(
        `UPDATE ocorrencias o
         JOIN condominios c ON c.id_condominio = o.id_condominio
         SET o.estado = ?
         WHERE o.id_ocorrencia = ? AND c.id_utilizador = ?`,
        [estado, req.params.id, req.session.utilizador.id]
    );

    if (resultado.affectedRows === 0) {
        req.session.msg = { tipo: 'erro', texto: 'Essa ocorrência não existe.' };
        return res.redirect('/ocorrencias'); // the detail page may not exist either
    }

    req.session.msg = { tipo: 'sucesso', texto: `Estado alterado para «${estado}».` };
    res.redirect(destino);
});

// POST /ocorrencias/:id/apagar - delete an occurrence (POST, never GET: a link must not change data)
router.post('/:id/apagar', async (req, res) => {
    // An occurrence has no owner of its own, so the owner is checked through its condominium.
    // "DELETE o" says that rows are deleted from ocorrencias only (not from condominios).
    const [resultado] = await db.query(
        `DELETE o FROM ocorrencias o
        JOIN condominios c on c.id_condominio = o.id_condominio
        WHERE o.id_ocorrencia = ? AND c.id_utilizador = ?`,
        [req.params.id, req.session.utilizador.id]
    );

    // No row matched: it does not exist (any more) or it is not the user's
    if (resultado.affectedRows === 0) {
        req.session.msg = { tipo: 'erro', texto: 'Essa ocorrência não existe.' };
    } else {
        req.session.msg = { tipo: 'sucesso', texto: 'Ocorrência apagada.' };
    }
    
    // Post/Redirect/Get: back to the list (the detail page no longer exists)
    res.redirect('/ocorrencias');
});

module.exports = router;
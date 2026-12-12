// Residents router (condóminos): the condominium administrator creates and manages the resident accounts
// of THEIR OWN condominiums. A resident is a user with papel = 'condomino' plus one row in the moradores
// table (the condominium and the unit). The address of this router is /condominos.
const express = require('express');
const bcrypt = require('bcryptjs'); // Password hashing (bcrypt algorithm, pure JavaScript)
const db = require('../db'); // MySQL connection pool
const exigirLogin = require('../middleware/auth'); // Access control middleware
const exigirPapel = require('../middleware/papel'); // Role-based access control

const idNumerico = require('../middleware/idNumerico'); // Refuses an ":id" that is not a number
const router = express.Router();
router.param('id', idNumerico); // runs for every route that has :id

// Every route in this file requires a logged-in condominium administrator.
// The software administrator and the residents themselves get a 403 page.
router.use(exigirLogin);
router.use(exigirPapel('admin_condominio'));

// Returns the condominiums of one administrator (id and name only): fills the dropdowns and is the list
// of condominiums a resident can be placed in. Filtering by id_utilizador guarantees that nobody sees
// or uses another administrator's condominiums.
async function listaCondominios(idUtilizador) {
    const [condominios] = await db.query(
        'SELECT id_condominio, nome FROM condominios WHERE id_utilizador = ? ORDER BY nome',
        [idUtilizador]
    );
    return condominios;
}

// Reads the form fields into an object, without spaces at the ends.
// The password is NOT read here: it is never trimmed and never sent back to the page.
function lerMorador(body) {
    return {
        nome: (body.nome || '').trim(),
        email: (body.email || '').trim(),
        id_condominio: (body.id_condominio || '').trim(),
        fracao: (body.fracao || '').trim(),
    };
}

// Returns a list of error messages (empty if the data is valid). "condominios" is the list of the
// administrator's own condominiums: the chosen one must be in it, otherwise someone could place a resident
// in another administrator's condominium by changing the value of the field.
function validarMorador(morador, condominios) {
    const erros = [];
    if (morador.nome.length < 3 || morador.nome.length > 100) {
        erros.push('O nome é obrigatório e deve ter entre 3 e 100 caracteres.');
    }
    // Simple email format: something@something.something, with no spaces (the same rule as the registration)
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(morador.email) || morador.email.length > 150) {
        erros.push('O email inserido não é válido.');
    }
    // The unit is free text ("3.º Esq.", "R/C", "Loja 2"); the maximum matches varchar(30)
    if (morador.fracao.length < 1 || morador.fracao.length > 30) {
        erros.push('A fração é obrigatória e deve ter no máximo 30 caracteres.');
    }
    if (!condominios.some(c => String(c.id_condominio) === morador.id_condominio)) {
        erros.push('Escolha um condomínio da lista.');
    }
    return erros;
}

// Finds one resident by the id in the address, but ONLY if they live in a condominium of the logged-in
// administrator (the JOIN with condominios and the last condition). Returns undefined if the id is not a number,
// if there is no such resident or if the resident belongs to someone else: the three cases look the same.
async function procurarMorador(id, idAdministrador) {
    if (!/^\d+$/.test(id)) {
        return undefined;
    }
    const [linhas] = await db.query(
        `SELECT u.id_utilizador, u.nome, u.email, m.id_condominio, m.fracao
         FROM utilizadores u
         JOIN moradores m ON m.id_utilizador = u.id_utilizador
         JOIN condominios c ON c.id_condominio = m.id_condominio
         WHERE u.id_utilizador = ? AND u.papel = 'condomino' AND c.id_utilizador = ?`,
        [id, idAdministrador]
    );
    return linhas[0];
}

// GET /condominos - list of the residents of all the administrator's condominiums.
// Optional filter by condominium (?condominio=...); an id that is not one of the administrator's is ignored.
router.get('/', async (req, res) => {
    const idUtilizador = req.session.utilizador.id;
    const condominios = await listaCondominios(idUtilizador);

    // typeof: ?condominio=1&condominio=2 arrives as an array, which is not accepted
    let condominio = typeof req.query.condominio === 'string' ? req.query.condominio.trim() : '';
    if (!condominios.some(c => String(c.id_condominio) === condominio)) {
        condominio = '';
    }

    // The first condition (always present) isolates the data per administrator; the filter is optional.
    const condicoes = ['c.id_utilizador = ?'];
    const valores = [idUtilizador];
    if (condominio !== '') {
        condicoes.push('m.id_condominio = ?');
        valores.push(condominio);
    }
    const [moradores] = await db.query(
        `SELECT u.id_utilizador, u.nome, u.email, u.criado_em, m.fracao, c.nome AS condominio
         FROM moradores m
         JOIN utilizadores u ON u.id_utilizador = m.id_utilizador
         JOIN condominios c ON c.id_condominio = m.id_condominio
         WHERE ${condicoes.join(' AND ')}
         ORDER BY c.nome, m.fracao, u.nome`,
        valores
    );
    res.render('condominos/lista', { titulo: 'Condóminos', moradores, condominios, condominio });
});

// ---------- Create ----------

// GET /condominos/novo - empty form. This route must stay BEFORE any /:id route.
router.get('/novo', async (req, res) => {
    const condominios = await listaCondominios(req.session.utilizador.id);

    // A resident belongs to a condominium: without one there is nothing to choose in the form
    if (condominios.length === 0) {
        req.session.msg = { tipo: 'erro', texto: 'Crie primeiro um condomínio.' };
        return res.redirect('/condominios');
    }

    // ?condominio=... (the link of the condominiums list) preselects the dropdown; an invalid value just selects the first
    const pre = typeof req.query.condominio === 'string' ? req.query.condominio.trim() : '';
    res.render('condominos/form', {
        titulo: 'Novo condómino',
        acao: '/condominos/novo',
        editar: false,
        condominios,
        morador: { nome: '', email: '', id_condominio: pre, fracao: '' },
        erros: [],
    });
});

// POST /condominos/novo - validates the form and creates the account and the residence.
router.post('/novo', async (req, res) => {
    const condominios = await listaCondominios(req.session.utilizador.id);
    const morador = lerMorador(req.body);
    const password = req.body.password || ''; // not trimmed: spaces are part of it
    const erros = validarMorador(morador, condominios);

    if (password.length < 8) {
        erros.push('A password inicial tem de ter pelo menos 8 caracteres.');
    }
    // The resident is not the one filling in this form, so the administrator confirms in their name
    // that the resident was told about the privacy policy. The date is stored as the consent date.
    if (!req.body.consentimento) {
        erros.push('Tem de confirmar que o condómino foi informado da política de privacidade.');
    }
    // The email must not be taken yet (it is unique among ALL the users). Only worth a query if the rest is valid.
    if (erros.length === 0) {
        const [existentes] = await db.query('SELECT id_utilizador FROM utilizadores WHERE email = ?', [morador.email]);
        if (existentes.length > 0) {
            erros.push('Já existe uma conta com esse email registado.');
        }
    }

    if (erros.length > 0) {
        return res.render('condominos/form', {
            titulo: 'Novo condómino', acao: '/condominos/novo', editar: false, condominios, morador, erros,
        });
    }

    // Two inserts that must go together: the account and the residence. In a transaction, either both
    // happen or none (a resident without a row in moradores would be an account that belongs nowhere).
    const hash = await bcrypt.hash(password, 10);
    const ligacao = await db.getConnection(); // one dedicated connection: a transaction lives in one
    try {
        await ligacao.beginTransaction();
        const [conta] = await ligacao.query(
            "INSERT INTO utilizadores (nome, email, password_hash, papel, consentimento_em) VALUES (?, ?, ?, 'condomino', NOW())",
            [morador.nome, morador.email, hash]
        );
        await ligacao.query(
            'INSERT INTO moradores (id_utilizador, id_condominio, fracao) VALUES (?, ?, ?)',
            [conta.insertId, morador.id_condominio, morador.fracao]
        );
        await ligacao.commit(); // both worked: make it permanent
    } catch (err) {
        await ligacao.rollback(); // something failed: undo both
        // Two requests with the same email at the same time: the database refuses the second one
        if (err.code === 'ER_DUP_ENTRY') {
            return res.render('condominos/form', {
                titulo: 'Novo condómino', acao: '/condominos/novo', editar: false, condominios, morador,
                erros: ['Já existe uma conta com esse email registado.'],
            });
        }
        throw err; // Express 5 sends it to the 500 handler
    } finally {
        ligacao.release(); // ALWAYS give the connection back to the pool
    }

    req.session.msg = { tipo: 'sucesso', texto: 'Condómino criado. Comunique-lhe o email e a password inicial.' };
    res.redirect('/condominos');
});

// ---------- Edit ----------

// GET /condominos/:id/editar - form with the current values
router.get('/:id/editar', async (req, res) => {
    const alvo = await procurarMorador(req.params.id, req.session.utilizador.id);
    if (!alvo) {
        req.session.msg = { tipo: 'erro', texto: 'Esse condómino não existe.' };
        return res.redirect('/condominos');
    }
    res.render('condominos/form', {
        titulo: 'Editar condómino',
        acao: `/condominos/${alvo.id_utilizador}/editar`,
        editar: true,
        condominios: await listaCondominios(req.session.utilizador.id),
        morador: alvo,
        erros: [],
    });
});

// POST /condominos/:id/editar - validates and updates. The password is optional: left empty, the current one is kept.
router.post('/:id/editar', async (req, res) => {
    const alvo = await procurarMorador(req.params.id, req.session.utilizador.id);
    if (!alvo) {
        req.session.msg = { tipo: 'erro', texto: 'Esse condómino não existe.' };
        return res.redirect('/condominos');
    }

    const condominios = await listaCondominios(req.session.utilizador.id);
    const morador = lerMorador(req.body);
    const password = req.body.password || '';
    const erros = validarMorador(morador, condominios);

    if (password !== '' && password.length < 8) {
        erros.push('A nova password tem de ter pelo menos 8 caracteres.');
    }
    // The email must be free, or already be this resident's own
    if (erros.length === 0) {
        const [existentes] = await db.query(
            'SELECT id_utilizador FROM utilizadores WHERE email = ? AND id_utilizador <> ?',
            [morador.email, alvo.id_utilizador]
        );
        if (existentes.length > 0) {
            erros.push('Já existe uma conta com esse email registado.');
        }
    }

    if (erros.length > 0) {
        return res.render('condominos/form', {
            titulo: 'Editar condómino', acao: `/condominos/${alvo.id_utilizador}/editar`, editar: true, condominios, morador, erros,
        });
    }

    // The account and the residence are updated together (transaction), like in the creation
    const ligacao = await db.getConnection();
    try {
        await ligacao.beginTransaction();
        if (password !== '') {
            const hash = await bcrypt.hash(password, 10);
            await ligacao.query(
                'UPDATE utilizadores SET nome = ?, email = ?, password_hash = ? WHERE id_utilizador = ?',
                [morador.nome, morador.email, hash, alvo.id_utilizador]
            );
        } else {
            await ligacao.query(
                'UPDATE utilizadores SET nome = ?, email = ? WHERE id_utilizador = ?',
                [morador.nome, morador.email, alvo.id_utilizador]
            );
        }
        await ligacao.query(
            'UPDATE moradores SET id_condominio = ?, fracao = ? WHERE id_utilizador = ?',
            [morador.id_condominio, morador.fracao, alvo.id_utilizador]
        );
        await ligacao.commit();
    } catch (err) {
        await ligacao.rollback();
        if (err.code === 'ER_DUP_ENTRY') {
            return res.render('condominos/form', {
                titulo: 'Editar condómino', acao: `/condominos/${alvo.id_utilizador}/editar`, editar: true, condominios, morador,
                erros: ['Já existe uma conta com esse email registado.'],
            });
        }
        throw err;
    } finally {
        ligacao.release();
    }

    req.session.msg = { tipo: 'sucesso', texto: 'Condómino atualizado.' };
    res.redirect('/condominos');
});

// ---------- Delete ----------

// POST /condominos/:id/apagar - deletes the resident's account (POST, never GET: a link must not change data).
// The residence goes with it (ON DELETE CASCADE) and the occurrences they reported stay, without their name
// (ON DELETE SET NULL). The browser asks for confirmation in a dialog before sending the form.
router.post('/:id/apagar', async (req, res) => {
    const alvo = await procurarMorador(req.params.id, req.session.utilizador.id);
    if (!alvo) {
        req.session.msg = { tipo: 'erro', texto: 'Esse condómino não existe.' };
        return res.redirect('/condominos');
    }
    // papel = 'condomino' is a second safety belt: this route can never delete an administrator
    await db.query("DELETE FROM utilizadores WHERE id_utilizador = ? AND papel = 'condomino'", [alvo.id_utilizador]);

    req.session.msg = { tipo: 'sucesso', texto: 'Condómino apagado.' };
    res.redirect('/condominos');
});

module.exports = router;
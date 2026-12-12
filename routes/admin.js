// Software administrator router: user management (condominium administrators).
// Every route in this file is only for the software administrator.
const express = require('express');
const bcrypt = require('bcryptjs'); // Password hashing (bcrypt algorithm, pure JavaScript)
const db = require('../db'); // MySQL connection pool
const exigirPapel = require('../middleware/papel'); // Role-based access control

const idNumerico = require('../middleware/idNumerico'); // Refuses an ":id" that is not a number
const router = express.Router();
router.param('id', idNumerico.para('/admin/utilizadores', 'O utilizador não existe.')); // runs for every route that has :id

// Roles the software administrator can GIVE to a user. They must match the ENUM in condotransparente.sql.
// 'condomino' is not here on purpose: a resident belongs to a condominium and is created by that condominium's
// administrator, so the software administrator can neither create residents nor turn someone into one.
const PAPEIS = ['admin_condominio', 'admin_software'];

// Logged-out visitors go to the login; other roles get a 403 page
router.use(exigirPapel('admin_software'));

// GET /admin/utilizadores - list of all the users, with how many condominiums each one has.
// LEFT JOIN keeps the users without condominiums (they count 0). Every selected column that is
// not a COUNT is in the GROUP BY, so the query is valid in MySQL and in MariaDB.
// The password hash is NOT selected: the view never needs it.
router.get('/utilizadores', async (req, res) => {
    const [utilizadores] = await db.query(
        `SELECT u.id_utilizador, u.nome, u.email, u.papel, u.criado_em,
                COUNT(c.id_condominio) AS total_condominios
         FROM utilizadores u
         LEFT JOIN condominios c ON c.id_utilizador = u.id_utilizador
         GROUP BY u.id_utilizador, u.nome, u.email, u.papel, u.criado_em
         ORDER BY u.nome`
    );
    res.render('admin/utilizadores', { titulo: 'Utilizadores', utilizadores });
});

// Reads the form fields into an object, without spaces at the ends.
// The password is NOT read here: it is never trimmed and never sent back to the page.
function lerUtilizador(body) {
    return {
        nome: (body.nome || '').trim(),
        email: (body.email || '').trim(),
        papel: body.papel || '',
    };
}

// Checks the name and the email (the same rules as the registration in routes/auth.js).
// The role is checked by each route, because the rules for it are different.
// Returns a list of error messages (empty list = valid).
function validarUtilizador(utilizador) {
    const erros = [];
    if (utilizador.nome.length < 3 || utilizador.nome.length > 100) {
        erros.push('O nome é obrigatório e deve ter entre 3 e 100 caracteres.');
    }
    // Simple email format: something@something.something, with no spaces
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(utilizador.email)) {
        erros.push('O email inserido não é válido.');
    }
    return erros;
}

// Finds one user by the id in the address. Returns undefined if the id is not a number
// or if there is no such user. The password hash is NOT selected.
async function procurarUtilizador(id) {
    if (!/^\d+$/.test(id)) {
        return undefined;
    }
    const [linhas] = await db.query(
        'SELECT id_utilizador, nome, email, papel FROM utilizadores WHERE id_utilizador = ?',
        [id]
    );
    return linhas[0];
}

// ---------- Create ----------

// GET /admin/utilizadores/novo - empty form. This route has no :id, so it cannot clash with the others.
router.get('/utilizadores/novo', (req, res) => {
    res.render('admin/form', {
        titulo: 'Novo utilizador',
        acao: '/admin/utilizadores/novo',
        editar: false,
        proprio: false,
        papelFixo: false,
        dados: { nome: '', email: '', papel: 'admin_condominio' },
        erros: [],
    });
});

// POST /admin/utilizadores/novo - validates the form and creates the account.
router.post('/utilizadores/novo', async (req, res) => {
    const utilizador = lerUtilizador(req.body);
    const password = req.body.password || ''; // not trimmed: spaces are part of it
    const erros = validarUtilizador(utilizador);

    if (!PAPEIS.includes(utilizador.papel)) {
        erros.push('O perfil escolhido não é válido.');
    }
    if (password.length < 8) {
        erros.push('A password inicial tem de ter pelo menos 8 caracteres.');
    }
    // The user is not the one filling in this form, so the administrator confirms in their name
    // that the user was told about the privacy policy. The date is stored as the consent date.
    if (!req.body.consentimento) {
        erros.push('Tem de confirmar que o utilizador foi informado da política de privacidade.');
    }

    // The email must not be taken yet. Only worth a query if the rest is valid.
    if (erros.length === 0) {
        const [existentes] = await db.query('SELECT id_utilizador FROM utilizadores WHERE email = ?', [utilizador.email]);
        if (existentes.length > 0) {
            erros.push('Já existe uma conta com esse email registado.');
        }
    }

    // With errors: show the form again with what was typed (never the password)
    if (erros.length > 0) {
        return res.render('admin/form', {
            titulo: 'Novo utilizador',
            acao: '/admin/utilizadores/novo',
            editar: false,
            proprio: false,
            papelFixo: false,
            dados: utilizador,
            erros,
        });
    }

    const hash = await bcrypt.hash(password, 10);
    await db.query(
        'INSERT INTO utilizadores (nome, email, password_hash, papel, consentimento_em) VALUES (?, ?, ?, ?, NOW())',
        [utilizador.nome, utilizador.email, hash, utilizador.papel]
    );

    req.session.msg = { tipo: 'sucesso', texto: 'Utilizador criado.' };
    res.redirect('/admin/utilizadores');
});

// ---------- Edit ----------

// GET /admin/utilizadores/:id/editar - form with the current values
router.get('/utilizadores/:id/editar', async (req, res) => {
    const alvo = await procurarUtilizador(req.params.id);
    if (!alvo) {
        req.session.msg = { tipo: 'erro', texto: 'O utilizador não existe.' };
        return res.redirect('/admin/utilizadores');
    }
    res.render('admin/form', {
        titulo: 'Editar utilizador',
        acao: `/admin/utilizadores/${alvo.id_utilizador}/editar`,
        editar: true,
        proprio: alvo.id_utilizador === req.session.utilizador.id, // the own role cannot be changed
        papelFixo: alvo.id_utilizador === req.session.utilizador.id || alvo.papel === 'condomino', // the role of a resident cannot be changed either
        dados: alvo,
        erros: [],
    });
});

// POST /admin/utilizadores/:id/editar - validates and updates. The password is optional:
// left empty, the current one is kept.
router.post('/utilizadores/:id/editar', async (req, res) => {
    const alvo = await procurarUtilizador(req.params.id);
    if (!alvo) {
        req.session.msg = { tipo: 'erro', texto: 'O utilizador não existe.' };
        return res.redirect('/admin/utilizadores');
    }

    const proprio = alvo.id_utilizador === req.session.utilizador.id;
    const utilizador = lerUtilizador(req.body);
    const password = req.body.password || '';
    const erros = validarUtilizador(utilizador);

    // Nobody changes their own role: the role lives in the session, so a change would not take
    // effect until the next login, and the last software administrator could lock everybody out.
    // The role of a resident is fixed too (see PAPEIS). The select is disabled in the form for these
    // cases; the server enforces it anyway.
    const papelFixo = proprio || alvo.papel === 'condomino';
    if (papelFixo) {
        utilizador.papel = alvo.papel;
    }
    if (!papelFixo && !PAPEIS.includes(utilizador.papel)) {
        erros.push('O perfil escolhido não é válido.');
    }
    // Someone who owns condominiums cannot become a software administrator: the data would stay
    // in the database, but nobody could see it any more.
    if (erros.length === 0 && alvo.papel === 'admin_condominio' && utilizador.papel === 'admin_software') {
        const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM condominios WHERE id_utilizador = ?', [alvo.id_utilizador]);
        if (total > 0) {
            erros.push('Este utilizador tem condomínios registados, por isso o perfil não pode ser alterado.');
        }
    }
    if (password !== '' && password.length < 8) {
        erros.push('A nova password tem de ter pelo menos 8 caracteres.');
    }
    // The email must be free, or already be this user's own
    if (erros.length === 0) {
        const [existentes] = await db.query(
            'SELECT id_utilizador FROM utilizadores WHERE email = ? AND id_utilizador <> ?',
            [utilizador.email, alvo.id_utilizador]
        );
        if (existentes.length > 0) {
            erros.push('Já existe uma conta com esse email registado.');
        }
    }

    if (erros.length > 0) {
        return res.render('admin/form', {
            titulo: 'Editar utilizador',
            acao: `/admin/utilizadores/${alvo.id_utilizador}/editar`,
            editar: true,
            proprio,
            papelFixo,
            dados: utilizador,
            erros,
        });
    }

    if (password !== '') {
        const hash = await bcrypt.hash(password, 10);
        await db.query(
            'UPDATE utilizadores SET nome = ?, email = ?, papel = ?, password_hash = ? WHERE id_utilizador = ?',
            [utilizador.nome, utilizador.email, utilizador.papel, hash, alvo.id_utilizador]
        );
    } else {
        await db.query(
            'UPDATE utilizadores SET nome = ?, email = ?, papel = ? WHERE id_utilizador = ?',
            [utilizador.nome, utilizador.email, utilizador.papel, alvo.id_utilizador]
        );
    }

    // Own account: keep the greeting in the header up to date
    if (proprio) {
        req.session.utilizador.nome = utilizador.nome;
    }

    req.session.msg = { tipo: 'sucesso', texto: 'Utilizador atualizado.' };
    res.redirect('/admin/utilizadores');
});

// ---------- Delete ----------

// How many condominiums, occurrences and residents a user has (shown before the deletion).
// LEFT JOIN keeps condominiums without occurrences or residents; COUNT(DISTINCT ...) counts each
// row once, even when the joins multiply the rows (occurrences x residents).
async function contarDados(id) {
    const [[totais]] = await db.query(
        `SELECT COUNT(DISTINCT c.id_condominio) AS condominios, COUNT(DISTINCT o.id_ocorrencia) AS ocorrencias,
                COUNT(DISTINCT m.id_utilizador) AS moradores
         FROM condominios c
         LEFT JOIN ocorrencias o ON o.id_condominio = c.id_condominio
         LEFT JOIN moradores m ON m.id_condominio = c.id_condominio
         WHERE c.id_utilizador = ?`,
        [id]
    );
    return totais;
}

// GET /admin/utilizadores/:id/apagar - confirmation page. It changes nothing: it shows what would be
// deleted and asks for the administrator's password. The deletion itself is a POST.
router.get('/utilizadores/:id/apagar', async (req, res) => {
    const alvo = await procurarUtilizador(req.params.id);
    if (!alvo) {
        req.session.msg = { tipo: 'erro', texto: 'O utilizador não existe.' };
        return res.redirect('/admin/utilizadores');
    }
    // Your own account is deleted from the account page, which also protects the last software administrator
    if (alvo.id_utilizador === req.session.utilizador.id) {
        req.session.msg = { tipo: 'erro', texto: 'Não pode apagar a sua própria conta aqui. Use a página "A minha conta".' };
        return res.redirect('/admin/utilizadores');
    }
    res.render('admin/apagar', {
        titulo: 'Apagar utilizador',
        alvo,
        totais: await contarDados(alvo.id_utilizador),
        erros: [],
    });
});

// POST /admin/utilizadores/:id/apagar - deletes the user and ALL their data, after checking the
// password of the administrator who is doing it (not the password of the user being deleted).
router.post('/utilizadores/:id/apagar', async (req, res) => {
    const alvo = await procurarUtilizador(req.params.id);
    if (!alvo) {
        req.session.msg = { tipo: 'erro', texto: 'O utilizador não existe.' };
        return res.redirect('/admin/utilizadores');
    }
    if (alvo.id_utilizador === req.session.utilizador.id) {
        req.session.msg = { tipo: 'erro', texto: 'Não pode apagar a sua própria conta aqui. Use a página "A minha conta".' };
        return res.redirect('/admin/utilizadores');
    }

    // The password is NOT trimmed: spaces are part of it
    const password = req.body.password || '';
    const [linhas] = await db.query(
        'SELECT password_hash FROM utilizadores WHERE id_utilizador = ?',
        [req.session.utilizador.id]
    );
    // linhas[0] always exists: app.js has just checked that the logged-in account exists.
    // "return" stops THIS route, so a wrong password never reaches the delete.
    if (!(await bcrypt.compare(password, linhas[0].password_hash))) {
        return res.render('admin/apagar', {
            titulo: 'Apagar utilizador',
            alvo,
            totais: await contarDados(alvo.id_utilizador),
            erros: ['A sua password está incorreta. O utilizador não foi apagado.'],
        });
    }

    // Delete in a transaction: either everything is deleted or nothing is.
    // The occurrences and the accounts of the residents (RESTRICT on the condominium) must go before the user;
    // the condominiums go with the user, because of ON DELETE CASCADE.
    const ligacao = await db.getConnection(); // one dedicated connection: a transaction lives in one
    try {
        await ligacao.beginTransaction();
        await ligacao.query(
            `DELETE o FROM ocorrencias o
             JOIN condominios c ON c.id_condominio = o.id_condominio
             WHERE c.id_utilizador = ?`,
            [alvo.id_utilizador]
        );
        await ligacao.query(
            `DELETE u FROM utilizadores u
             JOIN moradores m ON m.id_utilizador = u.id_utilizador
             JOIN condominios c ON c.id_condominio = m.id_condominio
             WHERE c.id_utilizador = ?`,
            [alvo.id_utilizador]
        );
        await ligacao.query('DELETE FROM utilizadores WHERE id_utilizador = ?', [alvo.id_utilizador]);
        await ligacao.commit(); // everything worked: make it permanent
    } catch (err) {
        await ligacao.rollback(); // something failed: undo everything
        throw err; // Express 5 sends it to the 500 handler
    } finally {
        ligacao.release(); // ALWAYS give the connection back to the pool
    }

    req.session.msg = { tipo: 'sucesso', texto: 'Utilizador apagado.' };
    res.redirect('/admin/utilizadores');
});

module.exports = router;
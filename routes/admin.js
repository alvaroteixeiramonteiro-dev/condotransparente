// Software administrator router: user management (condominium administrators).
// Every route in this file is only for the software administrator.
// The delete route is added here in the next step.
const express = require('express');
const bcrypt = require('bcryptjs'); // Password hashing (bcrypt algorithm, pure JavaScript)
const db = require('../db'); // MySQL connection pool
const exigirPapel = require('../middleware/papel'); // Role-based access control

const router = express.Router();

// Allowed values of the papel column. They must match the ENUM in condotransparente.sql exactly.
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
    // The select is disabled in the form for this case; the server enforces it anyway.
    if (proprio) {
        utilizador.papel = alvo.papel;
    }
    if (!PAPEIS.includes(utilizador.papel)) {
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

module.exports = router;
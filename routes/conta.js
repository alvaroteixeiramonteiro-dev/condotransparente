// Account router: shows the logged-in user's account and the data the application keeps about them.
// More routes (delete account) are added here, one commit each.
const express = require('express');
const db = require('../db'); // MySQL connection pool
const exigirLogin = require('../middleware/auth'); // Access control middleware

const router = express.Router();

// Every route in this file requires a logged-in user
router.use(exigirLogin);

const bcrypt = require('bcryptjs'); // Password hashing (bcrypt algorithm, pure JavaScript)

// GET /conta - account page: the personal data stored and how many records the user has.
// There is no id in the address: the user always comes from the session.
router.get('/', async (req, res, next) => {
    // 1. The user's own data (right of access)
    const [linhas] = await db.query(
        `SELECT nome, email, papel, consentimento_em, criado_em FROM utilizadores WHERE id_utilizador = ?`,
        [req.session.utilizador.id]
    );

    // No row: the account no longer exists, so the session is no longer valid
    if (linhas.length === 0) {
        // (logging out is a POST now, so the session is thrown away here and the user goes to the login page)
        return req.session.regenerate((err) => {
            if (err) return next(err);
            req.session.msg = { tipo: 'erro', texto: 'A conta já não existe.' };
            res.redirect('/login');
        });
    }

    // 2. How many condominiums and occurrences the user has (only a condominium administrator owns any).
    // LEFT JOIN keeps condominiums without occurrences; COUNT(DISTINCT ...) counts each
    // condominium once, even when it has several occurrences.
    let totais = { condominios: 0, ocorrencias: 0 };
    if (linhas[0].papel === 'admin_condominio') {
        [[totais]] = await db.query(
            `SELECT COUNT(DISTINCT c.id_condominio) AS condominios, COUNT(o.id_ocorrencia) AS ocorrencias
             FROM condominios c
             LEFT JOIN ocorrencias o ON o.id_condominio = c.id_condominio
             WHERE c.id_utilizador = ?`,
            [req.session.utilizador.id]
        );
    }

    res.render('conta', { titulo: 'A minha conta', conta: linhas[0], totais });
});

// POST /conta/apagar - delete the account and ALL its data (right to erasure, GDPR).
// The password is asked again, so a mistaken click (or someone using an unlocked computer)
// cannot delete everything.
router.post('/apagar', async (req, res, next) => {
    // The password is NOT trimmed: spaces are part of it. "|| ''" avoids errors if it is missing.
    const password = req.body.password || '';

    // 1. The stored hash of the logged-in user
    const [linhas] = await db.query(
        'SELECT password_hash, papel FROM utilizadores WHERE id_utilizador = ?',
        [req.session.utilizador.id]
    );

    // No row: the account no longer exists
    if (linhas.length === 0) {
        // (logging out is a POST now, so the session is thrown away here and the user goes to the login page)
        return req.session.regenerate((err) => {
            if (err) return next(err);
            req.session.msg = { tipo: 'erro', texto: 'A conta já não existe.' };
            res.redirect('/login');
        });
    }

    // 2. Compare the typed password with the hash. With await there is no callback, and the
    // "return" really stops THIS route, so a wrong password never reaches the delete.
    const igual = await bcrypt.compare(password, linhas[0].password_hash);
    if (!igual) {
        req.session.msg = { tipo: 'erro', texto: 'A password está incorreta. A conta não foi apagada.' };
        return res.redirect('/conta');
    }

    // 3. The last software administrator cannot be deleted: nobody would be able to manage the users.
    if (linhas[0].papel === 'admin_software') {
        const [[{ total }]] = await db.query("SELECT COUNT(*) AS total FROM utilizadores WHERE papel = 'admin_software'");
        if (total <= 1) {
            req.session.msg = { tipo: 'erro', texto: 'Esta é a única conta de administrador do software, por isso não pode ser apagada.' };
            return res.redirect('/conta');
        }
    }

    // 4. Delete in a transaction: either everything is deleted or nothing is.
    // Three queries are needed: the occurrences and the residents (both RESTRICT on the condominium) must go before the user.
    const ligacao = await db.getConnection(); // one dedicated connection: a transaction lives in one
    try {
        await ligacao.beginTransaction();
        // 1st: the occurrences (RESTRICT would block the next step)
        await ligacao.query(
            `DELETE o FROM ocorrencias o
             JOIN condominios c ON c.id_condominio = o.id_condominio
             WHERE c.id_utilizador = ?`,
            [req.session.utilizador.id]
        );
        // 2nd: the accounts of the residents of the user's condominiums (their moradores rows go with them, ON DELETE CASCADE).
        // Without this step the residents would be left with an account that belongs to no condominium.
        await ligacao.query(
            `DELETE u FROM utilizadores u
             JOIN moradores m ON m.id_utilizador = u.id_utilizador
             JOIN condominios c ON c.id_condominio = m.id_condominio
             WHERE c.id_utilizador = ?`,
            [req.session.utilizador.id]
        );
        // 3rd: the user (the condominiums go with it, because of ON DELETE CASCADE)
        await ligacao.query('DELETE FROM utilizadores WHERE id_utilizador = ?', [req.session.utilizador.id]);
        await ligacao.commit(); // everything worked: make it permanent
    } catch (err) {
        await ligacao.rollback(); // something failed: undo everything
        throw err; // Express 5 sends it to the 500 handler
    } finally {
        ligacao.release(); // ALWAYS give the connection back to the pool
    }

    // 5. Throw away the old session and start an empty one, which only carries the message
    req.session.regenerate((err) => {
        if (err) return next(err);
        req.session.msg = { tipo: 'sucesso', texto: 'A conta foi apagada. Os seus dados foram removidos.' };
        res.redirect('/');
    });
});

module.exports = router;
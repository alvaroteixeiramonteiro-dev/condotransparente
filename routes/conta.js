// Account router: shows the logged-in user's account and the data the application keeps about them.
// More routes (delete account) are added here, one commit each.
const express = require('express');
const db = require('../db'); // MySQL connection pool
const exigirLogin = require('../middleware/auth'); // Access control middleware

const router = express.Router();

// Every route in this file requires a logged-in user
router.use(exigirLogin);

// GET /conta - account page: the personal data stored and how many records the user has.
// There is no id in the address: the user always comes from the session.
router.get('/', async (req, res) => {
    // 1. The user's own data (right of access)
    const [linhas] = await db.query(
        `SELECT nome, email, consentimento_em, criado_em FROM utilizadores WHERE id_utilizador = ?`,
        [req.session.utilizador.id]
    );

    // No row: the account no longer exists, so the session is no longer valid
    if (linhas.length === 0) {
        req.session.msg = { tipo: 'erro', texto: 'A conta já não existe.' };
        return res.redirect('/logout');
    }

    // 2. How many condominiums and occurrences the user has.
    // LEFT JOIN keeps condominiums without occurrences; COUNT(DISTINCT ...) counts each
    // condominium once, even when it has several occurrences.
    const [totais] = await db.query(
        `SELECT COUNT(DISTINCT c.id_condominio) AS condominios, COUNT(o.id_ocorrencia) AS ocorrencias
         FROM condominios c
         LEFT JOIN ocorrencias o ON o.id_condominio = c.id_condominio
         WHERE c.id_utilizador = ?`,
        [req.session.utilizador.id]
    );

    // Both queries return a list of rows, and each has exactly one: that is why [0]
    res.render('conta', { titulo: 'A minha conta', conta: linhas[0], totais: totais[0] });
});

module.exports = router;
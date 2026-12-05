// Software administrator router: user management (condominium administrators).
// Every route in this file is only for the software administrator.
// The create, edit and delete routes are added here, one commit each.
const express = require('express');
const db = require('../db'); // MySQL connection pool
const exigirPapel = require('../middleware/papel'); // Role-based access control

const router = express.Router();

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

module.exports = router;
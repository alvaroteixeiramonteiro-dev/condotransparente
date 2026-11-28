// Occurrences router: lists (with search and filter) the occurrences of the logged-in user's condominiums.
// More routes (create, detail, edit, delete) are added here, one commit each.
const express = require('express');
const db = require('../db'); // MySQL connection pool
const exigirLogin = require('../middleware/auth'); // Access control middleware

const router = express.Router();

// Every route in this file requires a logged-in user
router.use(exigirLogin);

// Allowed values of the estado column. They must match the ENUM in condotransparente.sql exactly.
// Used to ignore invalid filter values (and later to validate the create and edit forms).
const ESTADOS = ['Pendente', 'Em curso', 'Resolvida'];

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
        `SELECT o.id_ocorrencia, o.titulo, o.prioridade, o.estado, o.data_registo, c.nome AS condominio
         FROM ocorrencias o
         JOIN condominios c ON c.id_condominio = o.id_condominio
         WHERE ${condicoes.join(' AND ')}
         ORDER BY o.data_registo DESC`,
        valores
    );

    // q, estado and estados let the view keep the form filled and build the status list
    res.render('ocorrencias/lista', { titulo: 'Ocorrências', ocorrencias, q, estado, estados: ESTADOS });
});

module.exports = router;
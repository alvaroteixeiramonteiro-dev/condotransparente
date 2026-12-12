// The events a resident (condómino) can see. Used by the resident's events page and by the resident's dashboard.
const db = require('../db'); // MySQL connection pool

// Returns the events of the administrator of the given condominium that are marked as visible to residents and
// that are for this condominium (id_condominio NULL = every condominium of that administrator).
//
// idCondominio is the resident's condominium read from the database (never from the request): the administrator
// comes from the JOIN, so a resident can only reach the events of their own administrator.
// Only the public columns are selected: no id, no owner, no flag.
//   opcoes.passados: true = the past events (newest first); false (default) = from today on (soonest first)
//   opcoes.limite:   maximum number of rows (a number chosen by our code, never by the user)
async function eventosVisiveis(idCondominio, opcoes = {}) {
    const passados = opcoes.passados === true;
    // The pieces below come from a fixed choice, never from what the user typed, so they are safe in the SQL
    const filtro = passados ? '<' : '>=';
    const ordem = passados ? 'DESC' : 'ASC';
    const limite = Number.isInteger(opcoes.limite) ? ` LIMIT ${opcoes.limite}` : '';
    const [eventos] = await db.query(
        `SELECT e.titulo, e.descricao,
                DATE_FORMAT(e.data_evento, '%Y-%m-%d') AS dia, TIME_FORMAT(e.hora_inicio, '%H:%i') AS hora
         FROM condominios c
         JOIN eventos e ON e.id_utilizador = c.id_utilizador
         WHERE c.id_condominio = ?
           AND e.visivel_condominos = 1
           AND (e.id_condominio IS NULL OR e.id_condominio = c.id_condominio)
           AND e.data_evento ${filtro} CURDATE()
         ORDER BY e.data_evento ${ordem}, e.hora_inicio ${ordem}${limite}`,
        [idCondominio]
    );
    return eventos;
}

module.exports = { eventosVisiveis };
// Validates the ":id" part of an address before any route (or query) uses it.
// Used with router.param('id', idNumerico), so it runs for every route that has ":id".
//
// Why: MySQL in strict mode refuses "WHERE id = 'abc'" inside an UPDATE or DELETE (error 1292),
// which would end as a 500 page. An id that is not a whole number cannot exist, so it is
// answered like any other record that does not exist: a message and back to the list.
function validar(destino, texto, req, res, next, id) {
    // 1 to 10 digits: whole, positive and inside the range of the INT columns
    if (!/^\d{1,10}$/.test(id)) {
        req.session.msg = { tipo: 'erro', texto: texto || 'Esse registo não existe.' };
        return res.redirect(destino || req.baseUrl || '/'); // default: where the router is mounted (e.g. /ocorrencias)
    }
    next();
}

// router.param('id', idNumerico): goes back to where the router is mounted
function idNumerico(req, res, next, id) { validar(null, null, req, res, next, id); }
// router.param('id', idNumerico.para('/admin/utilizadores', 'O utilizador não existe.')): goes back to the given page,
// with the given message (both optional)
idNumerico.para = (destino, texto) => (req, res, next, id) => validar(destino, texto, req, res, next, id);

module.exports = idNumerico;
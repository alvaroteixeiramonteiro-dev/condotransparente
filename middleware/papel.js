// Role-based access control: lets the request through only if the logged-in user has the given role.
// Use it AFTER (or instead of) exigirLogin: router.use(exigirPapel('admin_software'));
const exigirLogin = require('./auth'); // Access control middleware (is anybody logged in?)

// Returns a middleware for one role. A function that returns a function is needed because
// Express calls the middleware with (req, res, next) only, so the role is kept in a closure.
function exigirPapel(papel) {
    return (req, res, next) => {
        // Nobody logged in: same behavior as the other protected pages (redirect to the login)
        if (!req.session.utilizador) {
            return exigirLogin(req, res, next);
        }
        // Logged in but with another role: 403 Forbidden (the user is known, but not allowed)
        if (req.session.utilizador.papel !== papel) {
            return res.status(403).render('403', { titulo: 'Acesso negado' });
        }
        next(); // Right role: continue to the route
    };
}

module.exports = exigirPapel;
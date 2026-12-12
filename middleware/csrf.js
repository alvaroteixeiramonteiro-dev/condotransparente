// CSRF protection (Cross-Site Request Forgery): a page of ANOTHER site must not be able to make the browser of a
// logged-in user send a form to this application (for example "delete my condominium"), because the browser would
// attach the session cookie by itself.
//
// How it works (the "synchronizer token" pattern, with no extra library):
//   1. Each session gets a random secret token, kept on the SERVER (req.session.csrfToken).
//   2. Every form that changes data has a hidden field "_csrf" with that token (the views call campoCsrf()).
//   3. Every POST (or any request that is not GET/HEAD/OPTIONS) must send the same token back. A page of another
//      site cannot read our pages (same-origin policy), so it cannot know the token and its request is refused (403).
// Two extra layers: the session cookie is SameSite=Lax (app.js), so browsers do not send it on cross-site POSTs, and
// when the browser sends an Origin header it must be this very site.
// GET requests never change data in this application, so they do not need a token.
const crypto = require('crypto');

// The token of this session. It is created the first time it is needed (a visitor who never opens a form gets none),
// and it changes when the session is regenerated (login, logout, account deleted).
function obterToken(req) {
    if (!req.session.csrfToken) {
        req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    }
    return req.session.csrfToken;
}

// Compares two texts in constant time, so the time taken does not reveal how many characters matched.
// timingSafeEqual needs buffers of the same size, hence the length check first.
function iguais(a, b) {
    const bufferA = Buffer.from(a);
    const bufferB = Buffer.from(b);
    return bufferA.length === bufferB.length && crypto.timingSafeEqual(bufferA, bufferB);
}

// True when the request comes from this very site. A browser sends Origin on every POST; if it is there it must
// have the same host as the address the user typed. "null" (or anything that is not an address) is refused.
// A request without Origin (some old browsers, scripts) is left to the token check alone.
// Only the host (with the port) is compared, not http/https: behind a proxy that handles HTTPS the application may
// see "http" while the browser says "https".
function origemValida(req) {
    const origem = req.get('origin');
    if (origem === undefined) {
        return true;
    }
    try {
        return new URL(origem).host === req.get('host');
    } catch (erro) {
        return false;
    }
}

function protegerCsrf(req, res, next) {
    // For the views: <%- campoCsrf() %> writes the hidden field. The token is only created when a view asks for it.
    // The value is hexadecimal, so it is safe to write without escaping.
    res.locals.campoCsrf = () => `<input type="hidden" name="_csrf" value="${obterToken(req)}">`;

    // Reading never changes data: no token needed
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        return next();
    }

    // The token comes in the form (req.body._csrf, only if it is a plain text: ?_csrf=a&_csrf=b makes a list)
    // or, for scripts, in a header. The expected one is ONLY read from the session.
    const enviado = typeof req.body?._csrf === 'string' ? req.body._csrf : (req.get('x-csrf-token') || '');
    const esperado = req.session.csrfToken;
    if (!origemValida(req) || !esperado || !iguais(enviado, esperado)) {
        return res.status(403).render('csrf', { titulo: 'Pedido recusado' });
    }
    next();
}

module.exports = protegerCsrf;
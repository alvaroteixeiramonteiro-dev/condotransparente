// Load environment variables from the .env file using the dotenv package
require('dotenv').config({ quiet: true });
const express = require('express'); // Express framework for building web applications
const session = require('express-session'); // Middleware for managing user sessions
const db = require('./db'); // MySQL connection pool (used to check the logged-in user on each request)
const protegerCsrf = require('./middleware/csrf'); // CSRF protection: every POST must carry the session's secret token
 
const app = express(); // Create an instance of the Express application
const PORTA = process.env.PORTA || 3000; // Server port, defaulting to 3000 if not set in .env
 
// The ORDER of app.use() matters: a request goes through them from top to bottom.
 
// 1. Configuration
app.set('view engine', 'ejs'); // Set EJS as the templating engine for rendering views

// Security headers on every response (no library needed):
//   X-Content-Type-Options: the browser must trust the declared type of a file (no "sniffing" of scripts)
//   X-Frame-Options + frame-ancestors: no other site may show this one inside a frame (clickjacking)
//   base-uri / form-action / object-src: an injected tag cannot change the base address, send a form to another site
//     or load a plugin
//   Referrer-Policy: the address of our pages is not sent to other sites
//   Permissions-Policy: the pages do not need the camera, the microphone or the location
// There is no script-src rule on purpose: the pages use small inline scripts and styles.
app.use((req, res, next) => {
    res.set({
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
        'Referrer-Policy': 'same-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    });
    next();
});
app.use(express.static('public')); // Serve static files (CSS, JS, images) from the 'public' directory
app.use(express.urlencoded({ extended: true })); // Parse form submissions into req.body
app.disable('x-powered-by'); // Hide the X-Powered-By header for security reasons
 
// Configure session management with express-session.
// It must come BEFORE the routes, which use req.session.
app.use(session({
    secret: process.env.SESSION_SECRET, // Signs the session ID cookie
    resave: false, // Do not save the session if it wasn't modified during the request
    saveUninitialized: false, // Do not create a session until something is stored in it
    // httpOnly: browser JavaScript cannot read the session cookie.
    // sameSite 'lax': the browser does not send the cookie on POSTs that start from another site (extra CSRF layer).
    cookie: { httpOnly: true, sameSite: 'lax' },
    // In production with HTTPS, also set secure: true
}));
 
// 2. Check the logged-in user against the database on EVERY page request.
// The session only keeps the user's id; the name and the role are read again here, so a change
// made by the software administrator (new role, new name) takes effect on the next click, and
// a user who was deleted can no longer use a session that was opened before.
// (The static files above never reach this point, so they cost no query.)
app.use(async (req, res, next) => {
    const sessao = req.session.utilizador;
    if (!sessao) {
        return next(); // Nobody logged in: nothing to check
    }
    const [linhas] = await db.query('SELECT nome, papel FROM utilizadores WHERE id_utilizador = ?', [sessao.id]);
    if (linhas.length === 0) {
        // The account no longer exists: throw the session away and go to the login
        return req.session.regenerate((err) => {
            if (err) return next(err);
            req.session.msg = { tipo: 'erro', texto: 'A sua conta já não existe. A sessão foi terminada.' };
            res.redirect('/login');
        });
    }
    // The account exists: refresh what may have changed since the login
    sessao.nome = linhas[0].nome;
    sessao.papel = linhas[0].papel;
    next();
});

// 3. Data available in ALL views (also before the routes)
app.use((req, res, next) => {
    res.locals.utilizador = req.session.utilizador || null; // Logged-in user, or null
    res.locals.caminho = req.path; // Current path, used by the header to mark the active link
    res.locals.papeis = require('./utils/papeis'); // Names of the roles (full and short), for the views
    res.locals.msg = req.session.msg || null; // Success or error message
    // Pages of a logged-in user hold personal data: the browser must not keep a copy (the Back button after
    // logging out on a shared computer would show them again)
    if (req.session.utilizador) {
        res.set('Cache-Control', 'no-store');
    }
    delete req.session.msg; // Shown once, then removed
    next(); // Proceed to the next middleware or route handler
});
 
// 3b. CSRF protection: refuses every POST that does not carry the secret token of the session (middleware/csrf.js).
// It comes AFTER the data for the views (the refusal page uses the header) and BEFORE the routes. It also gives
// the views the campoCsrf() helper, which writes the hidden field of each form.
app.use(protegerCsrf);

// 4. Routes
app.get('/privacidade', (req, res) => {
    res.render('privacidade', { titulo: 'Política de privacidade' });
});
 
app.use('/', require('./routes/painel')); // Home page: landing page or dashboard (routes/painel.js)
app.use('/', require('./routes/auth')); // Registration, login and logout (routes/auth.js)
app.use('/condominios', require('./routes/condominios')); // Condominiums list and CRUD (routes/condominios.js)
app.use('/ocorrencias', require('./routes/ocorrencias')); // Occurrences (routes/ocorrencias.js)
app.use('/meu-condominio', require('./routes/condomino')); // What a resident sees of their own condominium, read-only (routes/condomino.js)
app.use('/condominos', require('./routes/moradores')); // Residents: created and managed by the condominium administrator (routes/moradores.js)
app.use('/conta', require('./routes/conta')); // Account management routes (routes/conta.js)
app.use('/eventos', require('./routes/eventos')); // Agenda: own events (routes/eventos.js)
app.use('/admin', require('./routes/admin')); // Software administrator: user management (routes/admin.js)
// Any new router is added here, one per commit, as each routes/*.js file is created.
 
// 5. No route matched: page not found
app.use((req, res) => {
    res.status(404).render('404', { titulo: 'Página não encontrada' });
});
 
// 6. Error in a route or in reading the request: log the details of the real server errors, show only a generic message.
// A mistake of the client (a body that is too large = 413, a badly formed request = 400) is NOT a server error: it
// keeps its own 4xx status and is not logged as a failure.
app.use((err, req, res, next) => {
    if (res.headersSent) {
        return next(err); // the answer already started: let Express close the connection
    }
    const estado = Number.isInteger(err.status) && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (estado === 500) {
        console.error(err);
        return res.status(500).send('Ocorreu um erro no servidor.');
    }
    res.status(estado).send('O pedido não pôde ser processado: os dados enviados são inválidos ou demasiado grandes.');
});
 
// Start the server and listen on the configured port
app.listen(PORTA, () => {
    console.log(`Servidor a correr em http://localhost:${PORTA}`);
});

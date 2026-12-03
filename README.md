# CondoTransparente

Web app for logging and tracking maintenance issues in condominium common areas.
Academic MVP built for the UC00615 course (CINEL) with Node.js, Express, EJS and MySQL.

Each administrator registers, adds their own condominiums and logs, searches and edits
occurrences for them. Data is isolated per administrator: nobody can see another user's records.

## Status

Work in progress. Implemented so far:

- [x] Registration, login and logout (hashed passwords, sessions)
- [x] Access control: protected pages redirect visitors to the login
- [x] Condominiums: list with occurrence count, create, edit and delete (with validation)
- [x] Occurrences: list
- [x] Browser-side validation
- [x] Occurrences: search by title and filter by status
- [x] Occurrences: create
- [x] Occurrences: detail page
- [x] Occurrences: edit
- [x] Occurrences: delete
- [x] Account page
- [x] Account deletion (GDPR)
- [x] UI/UX and accessibility pass (design tokens, WCAG AA contrast, keyboard focus, responsive tables)

## Tech stack

- Node.js 22 and Express 5
- EJS templates, HTML, CSS and plain JavaScript
- MySQL 8 (mysql2 with a connection pool)
- bcryptjs (password hashing) and express-session (sessions)

## Design and accessibility

- Design tokens (CSS variables) in `public/css/estilos.css`: colors, radius and shadows are
  defined once and reused everywhere
- Colors follow WCAG 2.1 AA: text has at least 4.5:1 contrast and form field borders at least 3:1
- Status and priority badges use an icon and text, so color is never the only signal
- Keyboard: visible focus on every control (`:focus-visible`), logical tab order and
  `<nav>`/`<main>` landmarks; the current page is marked with `aria-current`
- Forms: visible labels, `autocomplete` hints and validation errors linked to their fields
  (`aria-invalid`, `aria-describedby`, `role="alert"`)
- Tables have a caption and `scope="col"` headings; on screens up to 600px wide each row
  becomes a card
- Responsive layout, tested down to 360px wide
- System font stack, no external fonts or CDNs: no visitor data is sent to third parties
- Checked with axe-core on every page (desktop and 360px) and by navigating with the keyboard only

## Data model

Three tables linked by one-to-many relationships:
`utilizadores` → `condominios` → `ocorrencias`.

- A user (administrator) owns many condominiums. Deleting a user deletes their
  condominiums (`ON DELETE CASCADE`).
- A condominium has many occurrences. A condominium that still has occurrences
  cannot be deleted (`ON DELETE RESTRICT`); the app shows a clear message instead of an error.
- An occurrence has a priority (Baixa, Média, Alta) and a status (Pendente,
  Em curso, Resolvida), stored as `ENUM` columns and also validated on the server
  (only the values of the lists are accepted).

## Security measures

- Passwords stored as bcrypt hashes, never in plain text
- Parameterized queries everywhere (protection against SQL injection)
- Server-side validation of the registration, condominium and occurrence forms
- Protected pages (`exigirLogin` middleware) and per-user data isolation
  (every query filters by the logged-in user). Creating or editing an occurrence also
  checks that the chosen condominium belongs to the logged-in user
- Session cookie with `httpOnly`; the session id is regenerated on login and logout
  (protection against session fixation)
- Explicit privacy consent at registration, and a privacy policy page
- Output escaped in the views (protection against XSS)
- Account deletion asks for the password again and runs in a single transaction (all or nothing)
- The `X-Powered-By` header is disabled, so the server does not announce that it runs Express

## Known limitations

This is an academic MVP, so some things are deliberately left out for now:

- No CSRF protection on the forms
- No rate limiting on the login
- Sessions are kept in memory (the default store) and the cookie is not `secure`;
  for production, use a persistent session store and HTTPS

## Run it locally

1. Install Node.js (LTS) and start MySQL 8 (for example with Laragon).
2. Import `condotransparente.sql` (phpMyAdmin: Import tab). It creates the
   `condotransparente` database and its tables.
   **Warning:** the script starts with `DROP DATABASE IF EXISTS`, so it deletes any
   existing database with that name.
   The script also creates a demo user (`demo@condotransparente.pt` / `Demo1234`) and some
    example data, so you can log in right away.
3. Copy `.env.exemplo` to `.env` and fill in your database settings. Generate a
   session secret with:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
4. Install the dependencies: `npm install`
5. Start the server: `node app.js`
6. Open <http://localhost:3000>

## Project structure

- `app.js`: server setup, middleware and routers
- `db.js`: MySQL connection pool
- `middleware/auth.js`: access control (`exigirLogin`)
- `views/`: EJS pages and partials
- `public/`: static files (`css/estilos.css` and `js/validacao.js`, the browser-side validation)
- `.env.exemplo`: template for the environment variables
- `routes/`: `auth.js` (register, login, logout), `condominios.js`, `ocorrencias.js` and `conta.js` (account page and account deletion)
- `condotransparente.sql`: database script (schema and demo data)

## Use of AI

I used Claude (Anthropic) as a tutor and code reviewer while building this project.

- How I worked: I followed the course materials (the Stack B manual and the
  "Biblioteca" reference app) and wrote my own versions of the files. Claude explained
  the concepts, pointed out mistakes in my code and answered my questions.
- What Claude wrote: for some files, Claude supplied corrected or complete versions
  (for example `routes/condominios.js`, the condominium views and `public/js/validacao.js`),
  and it drafted this README. I reviewed, tested and committed all of it.
- I made all the decisions regarding the structure of this project (data model, validation rules, security
  measures).

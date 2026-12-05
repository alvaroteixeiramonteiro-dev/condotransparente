# CondoTransparente

Web app for logging and tracking maintenance issues in condominium common areas.
Academic MVP built for the UC00615 course (CINEL) with Node.js, Express, EJS and MySQL.

There are two roles:

- **Condominium administrator**: registers, adds their own condominiums, logs, searches and
  edits occurrences for them, and keeps an agenda of personal events. Data is isolated per
  administrator: nobody can see another user's records.
- **Software administrator**: manages the user accounts (list, create, edit and delete) and sees
  statistics about the users. This role has no access to condominiums, occurrences or agendas.

The home page after login is a dashboard, different for each role.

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
- [x] User roles and role-based access control (condominium administrator and software administrator)
- [x] Software administrator: list, create, edit and delete users (deletion asks for the administrator's password)
- [x] Dashboard on the home page, one for each role
- [x] Agenda: personal events (list upcoming and past, create, edit, delete)
- [x] Month calendar on the condominium administrator's dashboard (events and occurrences per day)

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
- Dashboard status bar is only a picture (`aria-hidden`); a text legend carries the same numbers
- Calendar: a real table with a caption and weekday headings, today marked with `aria-current="date"`
  and a filled number (not only a color); on screens up to 700px wide it becomes a list of the days
  that have events or occurrences
- System font stack, no external fonts or CDNs: no visitor data is sent to third parties
- Checked with axe-core on every page (desktop and 360px) and by navigating with the keyboard only

## Data model

Four tables linked by one-to-many relationships:
`utilizadores` → `condominios` → `ocorrencias`, and `utilizadores` → `eventos`.

- A user owns many condominiums. Deleting a user deletes their
  condominiums (`ON DELETE CASCADE`).
- Each user has a role (`papel`: `admin_condominio` or `admin_software`), stored as an `ENUM`.
  New registrations are always condominium administrators; a software administrator can only
  be created by another software administrator.
- A user has many agenda events (`eventos`): title, optional description, date and optional start
  time (no time means the whole day). Deleting a user deletes their events (`ON DELETE CASCADE`).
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
- Role-based access control (`exigirPapel` middleware): a visitor is sent to the login and a
  user with the wrong role gets a 403 page. The `/admin` routes are for software administrators
  only, and condominiums, occurrences and the agenda are for condominium administrators only
- The role is read from the database on every request, so a change of role or a deleted account
  takes effect immediately, even if the session is still open
- The last software administrator cannot delete their account (the system would be left without one)
- Deleting a user as a software administrator asks for the administrator's own password and runs
  in a single transaction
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
- Checking the user in the database on every request costs one extra query per page;
  acceptable at this size, and a cache could be added if needed
- Passwords set by a software administrator have to be communicated to the user outside the app
  (there is no email sending or password reset)
- The agenda is personal: events cannot be shared with other users or linked to a condominium
- The queries use some MySQL-specific functions (`FIELD`, `DATE_FORMAT`, `TIME_FORMAT`,
  `CURDATE`, `DATE_SUB`), so the app is meant for MySQL or MariaDB

## Run it locally

1. Install Node.js (LTS) and start MySQL 8 (for example with Laragon).
2. Import `condotransparente.sql` (phpMyAdmin: Import tab). It creates the
   `condotransparente` database and its tables.
   **Warning:** the script starts with `DROP DATABASE IF EXISTS`, so it deletes any
   existing database with that name.
   The script also creates two demo users and some example data (condominiums, occurrences and
   agenda events dated relative to the day of the import), so you can log in right away:
   - condominium administrator: `demo@condotransparente.pt` / `Demo1234`
   - software administrator: `admin@condotransparente.pt` / `Admin1234`
3. Copy `.env.exemplo` to `.env` and fill in your database settings. Generate a
   session secret with:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
4. Install the dependencies: `npm install`
5. Start the server: `node app.js`
6. Open <http://localhost:3000>

## Project structure

- `app.js`: server setup, middleware and routers
- `db.js`: MySQL connection pool
- `middleware/`: `auth.js` (`exigirLogin`, requires a logged-in user) and `papel.js` (`exigirPapel`, requires a role)
- `views/`: EJS pages and partials (`painel/` dashboards, `eventos/` agenda, `admin/` user management,
  `partials/calendario.ejs` month calendar)
- `public/`: static files (`css/estilos.css` and `js/validacao.js`, the browser-side validation)
- `.env.exemplo`: template for the environment variables
- `routes/`: `painel.js` (home page: landing page and dashboards, including the calendar), `auth.js` (register, login, logout),
  `condominios.js`, `ocorrencias.js`, `eventos.js` (agenda), `conta.js` (account page and account deletion)
  and `admin.js` (user management for software administrators)
- `condotransparente.sql`: database script (schema and demo data)

## Use of AI

I used Claude (Anthropic) as a tutor and code reviewer while building this project.

- How I worked: I followed the course materials (the Stack B manual and the
  "Biblioteca" reference app) and wrote my own versions of the files. Claude explained
  the concepts, pointed out mistakes in my code and answered my questions.
- What Claude wrote: for some files, Claude supplied corrected or complete versions
  (for example `routes/condominios.js`, the condominium views and `public/js/validacao.js`).
  In the second phase it also wrote the role-based access control, the user management,
  the dashboards, the agenda and the calendar, and it drafted this README. It tested them with
  automated checks (HTTP tests and axe-core) before I received the files. I reviewed, tested
  on my own machine and committed all of it.
- I made all the decisions regarding the structure of this project (data model, validation rules, security
  measures).

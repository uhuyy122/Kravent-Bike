# Deploying to Rumahweb shared hosting

The application runs as a Node.js/Express app. Express serves the API and the built React/Vite frontend from the same origin. This setup requires the cPanel Node.js application feature and Node.js 24.

## Prepare the project

Build the frontend locally from the project root:

```sh
npm ci
npm run build
```

Upload the project source, `package.json`, `package-lock.json`, and the generated `dist` directory to the application root. Keep the application root outside `public_html` if cPanel allows it. Do not upload `.env` or `node_modules`.

## Create the cPanel Node.js app

1. In cPanel, create a Node.js application using Node.js 24 and select the domain/path where it should run.
2. Set the application root to the uploaded project directory and the startup file to `app.js`.
3. Run cPanel's NPM install for the app. The app needs the runtime dependencies from `package.json`; it does not need development dependencies because `dist` was built before upload.
4. Add the environment variables below in the app settings, then save and restart the app.
5. Open `/api/health` on the configured domain. A successful response is `{"ok":true}`.

The app reads the port assigned by the hosting platform from `PORT`. Do not hard-code a port in cPanel.

## Configure MySQL/MariaDB

Create a database and database user in cPanel, grant that user access to the database, then import **one** SQL file into that selected database using phpMyAdmin:

- For a new, empty database, use `database/rumahweb_mysql_schema.sql`.
- To use the supplied phpMyAdmin export, import that file instead. Do not import both files. The supplied export contains the schema and default financial settings, but no bike or booking rows.

phpMyAdmin is the database administration interface; the app connects directly to MySQL/MariaDB.

Set these server-only environment variables in the hosting control panel. Do not prefix them with `VITE_`:

- `DB_HOST`
- `DB_PORT` (normally `3306`; use the value supplied by Rumahweb)
- `DB_USER`
- `DB_PASSWORD`
- `DB_NAME`
- `DB_SSL` (`false` for a local connection unless Rumahweb requires TLS)
- `DB_SSL_CA`, when required by the database server
- `ADMIN_ACCESS_PIN`
- `STAFF_ACCESS_PIN`
- `KARYAWAN_ACCESS_PIN`

Set the connection values to the exact details shown by Rumahweb. The app's pool supports TLS certificate verification when `DB_SSL` is enabled. Confirm database storage and fair-use limits with Rumahweb.

## Local development

Copy `.env.example` to `.env`, add the private database connection details and 4-digit access PINs, then run:

```sh
npm run dev
```

The local development command runs Express and Vite together, so `/api` requests are handled by the same API as production.

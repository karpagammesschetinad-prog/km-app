# MongoDB Production Migration

Production uses MongoDB by default. Development continues to use Google Sheets.

## 1. Configure EvenNode

EvenNode provides `APP_CONFIG` automatically. Set the MongoDB password in EvenNode application environment variables:

```env
DATA_STORE=mongodb
MONGODB_PASSWORD=your_evennode_mongodb_password
MONGODB_DATABASE=your_database_name
```

`MONGODB_DATABASE` is optional when `APP_CONFIG.mongo.db` is populated. As an alternative, set:

```env
MONGODB_URI=mongodb://username:password@host:27017/database
```

Do not commit passwords or production credentials.

## 2. Create a source snapshot and migrate

Stop write traffic or enable a maintenance window. On a machine with production Google credentials and local production environment variables:

```bash
npm run migrate:sheets-to-mongo
```

The migration:

1. Reads every production Google Sheet collection.
2. Creates a timestamped JSON backup in `backups/`.
3. Replaces the MongoDB collections with the exported rows.
4. Prints the snapshot path.

Verify the backup and MongoDB record counts before deploying MongoDB mode.

## 3. Deploy production

Set `NODE_ENV=production`, `DATA_STORE=mongodb`, and MongoDB credentials on EvenNode. The server initializes MongoDB and does not use Google Sheets or the Google Sheets daily backup in this mode.

For a temporary rollback:

```env
DATA_STORE=google-sheets
```

The rollback environment still requires the production spreadsheet configuration.

## 4. Development isolation

EvenNode provides only one database, so the app separates environments by collection prefix:

- Production: `Expenses`, `Users`, `Settings`, and all existing collection names.
- Development: `dev_Expenses`, `dev_Users`, `dev_Settings`, and `dev_` for every other collection.

Development does not replace or delete production collections. Copy or seed development data separately, and do not run the sheet migration with `NODE_ENV=development`.

## 5. Applying development schema changes safely

MongoDB is schema-flexible, but code changes can require indexes or default Settings keys. Production schema changes must be deployed in this order:

1. Test and commit the code and migration in development.
2. Run `npm run mongo:schema:check` for a dry run; it creates a schema snapshot in `backups/` and lists pending migrations.
3. Review the pending migration IDs and snapshot.
4. Deploy the application code first, with feature code backward-compatible if needed.
5. Run `npm run mongo:schema:migrate` to apply and record migrations under `_MongoSchemaMigrations`.
6. Run smoke tests against production before deployment completion.

The migration is additive: it adds missing indexes and missing Settings keys without overwriting configured Settings values or existing production records. Roll back application code or restore the MongoDB snapshot only during an approved maintenance window.

## 6. After cutover

- Run the application smoke tests.
- Create a few test records and refresh the page.
- Confirm authentication, expenses, employees, salaries, reports and settings.
- Keep the Google Sheet snapshot until reconciliation is complete.

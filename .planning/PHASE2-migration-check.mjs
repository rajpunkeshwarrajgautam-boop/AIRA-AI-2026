import knex from 'knex';
import fs from 'fs';

const d = knex({
  client: 'pg',
  connection: { host: '127.0.0.1', port: 5432, user: 'aira', password: 'aira', database: 'aira_test_db' },
  pool: { min: 1, max: 3 }
});

try {
  console.log('=== PG VERSION ===');
  const v = await d.raw('SELECT version()');
  console.log(v.rows[0].version.substring(0, 80));

  // Check knex_migrations schema
  console.log('\n=== KNEX_MIGRATIONS SCHEMA ==='.padEnd(65, '-'));
  const cols = await d('information_schema.columns').select('*').whereRaw("table_name='knex_migrations' AND table_schema=current_schema()").orderBy('ordinal_position');
  cols.forEach(c => console.log(`  ${c.column_name.padEnd(20)} | ${c.data_type}`));

  console.log('\n=== MIGRATION LEDGER ==='.padEnd(65, '-'));
  const migs = await d('knex_migrations').select('*').orderBy('id');

  // Get the executed_at column name (could be 'executed_at' or 'name')
  const execCol = cols.find(c => c.column_name.includes('execute'))?.column_name || 'executed_at';

  migs.forEach(m => {
    const name = (m.name || '').substring(0, 55).padEnd(55, ' ');
    let dateStr = '(null)';
    if (m[execCol]) {
      try {
        dateStr = new Date(m[execCol]).toISOString();
      } catch { dateStr = String(m[execCol]); }
    }
    console.log(`  ${String(m.id).padStart(3)} | ${name} | ${dateStr}`);
  });

  console.log('\n=== TOTAL MIGRATIONS ==='.padEnd(65, '-'));
  console.log(`  Total applied: ${migs.length} migrations`);

  const maxId = await d('knex_migrations').max('id as max');
  console.log(`  Max ID: ${maxId[0].max}`);

  // Check for pending migration files in repo
  console.log('\n=== MIGRATION FILES IN REPO ==='.padEnd(65, '-'));
  const migrationsDir = './packages/db/migrations';
  if (fs.existsSync(migrationsDir)) {
    const files = fs.readdirSync(migrationsDir).sort();
    console.log(`  Migration files in repo: ${files.length}`);

    // Check for any migration files not yet applied
    const appliedNames = new Set(migs.map(m => m.name));
    const pendingFiles = files.filter(f => !appliedNames.has(f));
    if (pendingFiles.length > 0) {
      console.log('\n  ⚠️  Pending migrations NOT in ledger:');
      pendingFiles.forEach(f => console.log(`    ${f}`));
    } else {
      console.log('  ✅ All migration files are applied to the database.');
    }
  }

  const tables = await d.raw("SELECT count(*) FROM information_schema.tables WHERE table_schema=current_schema()");
  console.log('\n=== TABLE COUNT ==='.padEnd(65, '-'));
  console.log(`  Tables in public schema: ${tables.rows[0].count}`);

} finally {
  await d.destroy();
}

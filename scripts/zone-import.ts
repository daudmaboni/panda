import { importZone, readZone, withClient } from './lib';

const file = process.argv[2];
if (!file) { console.error('Usage: npm run zone:import -- path/to/zone.json'); process.exit(1); }
const zone = readZone(file);
await withClient(async (db) => {
  await db.query('BEGIN');
  await importZone(db, zone);
  await db.query('COMMIT');
});
console.log(`Imported "${zone.name}". Next: propose and approve fares, then activate the zone in the admin app.`);

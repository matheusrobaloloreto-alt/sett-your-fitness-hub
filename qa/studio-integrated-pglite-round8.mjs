// Local synthetic PostgreSQL engine checks only. No hosted acceptance or
// multi-connection race claim: PGlite is single-connection and in-memory here.
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.SETT_TEST_PGLITE_MODULE || process.env.SETT_QA_PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const files = [
  'supabase/tests/studio_strength_publication_fixture.sql',
  'supabase/migrations/20260908090000_intercycle_anamnesis.sql',
  'supabase/migrations/20260909152020_intercycle_manual_link_ready.sql',
  'supabase/migrations/20260914104500_return_workout_revision_rows.sql',
  'supabase/migrations/20261026174533_automation_dispatch_recovery.sql',
  'supabase/migrations/20261026180257_automation_dispatch_status.sql',
  'supabase/migrations/20261107124507_atomic_studio_strength_publication.sql',
  'supabase/migrations/20261107141629_studio_strength_generation_idempotency.sql',
  'supabase/tests/studio_integrated_modalities_fixture.sql',
  'supabase/migrations/20261109030903_studio_integrated_modalities_publication.sql',
  'supabase/tests/studio_strength_publication_assertions.sql',
  'supabase/tests/studio_integrated_modalities_assertions.sql',
];
try {
  for (const file of files) {
    await db.exec(await readFile(new URL('../' + file, import.meta.url), 'utf8'));
    console.log('PASS', file);
  }
} finally {
  await db.close();
}

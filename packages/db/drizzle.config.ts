// drizzle-kit's configuration, for writing migrations.
import { defineConfig } from 'drizzle-kit';

// `pnpm --filter @daymark/db generate` writes a migration for each schema change into drizzle/.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/schema.ts',
  out: './drizzle',
});

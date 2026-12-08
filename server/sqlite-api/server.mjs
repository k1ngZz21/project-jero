// Entry point: SQLite API on port 4002 (SQLITE_API_PORT).
import { config } from '../shared/config.mjs';
import { serve } from '../shared/serve.mjs';
import { createSqliteApi } from './app.mjs';

serve('sqlite-api', createSqliteApi(), config.sqlite.apiPort);

// Entry point: MySQL API on port 4001 (MYSQL_API_PORT).
import { config } from '../shared/config.mjs';
import { serve } from '../shared/serve.mjs';
import { createMysqlApi } from './app.mjs';

serve('mysql-api', createMysqlApi(), config.mysql.apiPort);

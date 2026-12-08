// Entry point: MongoDB API on port 4003 (MONGO_API_PORT).
import { config } from '../shared/config.mjs';
import { serve } from '../shared/serve.mjs';
import { createMongoApi } from './app.mjs';

serve('mongo-api', createMongoApi(), config.mongo.apiPort);

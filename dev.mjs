import { randomBytes } from 'node:crypto';
import { createHandler, serve } from './server.mjs';

if (process.env.NODE_ENV === 'production') throw new Error('Local test credentials are disabled in production. Use npm start with creator environment configuration.');
// Deliberately test-only. Never use these credentials or generated dev keys live.
const config = { username: 'local-test-owner', password: 'local-test-password-only-2027', signingSecret: randomBytes(48).toString('base64url'), authSecret: randomBytes(48).toString('base64url'), creatorOrigin: 'http://127.0.0.1:4173', publicOrigin: 'http://127.0.0.1:4174' };
const creator = serve(await createHandler({ ...config, mode: 'creator' }), 4173);
const recipient = serve(await createHandler({ ...config, mode: 'recipient' }), 4174);
console.log('Public composer: http://127.0.0.1:4174');
console.log('Owner studio: http://127.0.0.1:4173 (local test credentials documented in README)');
console.log('Local sessions and signed personal links reset when this dev process restarts.');
function stop() { creator.closeAllConnections(); recipient.closeAllConnections(); creator.close(); recipient.close(); }
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

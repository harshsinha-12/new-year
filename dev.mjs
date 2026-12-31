import { randomBytes } from 'node:crypto';
import { createHandler, serve } from './server.mjs';
import { startMockProvider } from './tests/support/mock-provider.mjs';

if (process.env.NODE_ENV === 'production') throw new Error('The local mock identity provider is disabled in production. Use npm start with real OIDC configuration.');
const provider = await startMockProvider({ port: 4175 });
const config = { ...provider, signingSecret: randomBytes(48).toString('base64url'), authSecret: randomBytes(48).toString('base64url'), creatorOrigin: 'http://127.0.0.1:4173', publicOrigin: 'http://127.0.0.1:4174' };
const creator = serve(await createHandler({ ...config, mode: 'creator' }), 4173);
const recipient = serve(await createHandler({ ...config, mode: 'recipient' }), 4174);
console.log('Public composer: http://127.0.0.1:4174');
console.log('Owner studio: http://127.0.0.1:4173');
console.log('LOCAL MOCK OIDC at http://127.0.0.1:4175. Test identities only; no email or live provider.');
console.log('Local sessions and signed personal links reset when this dev process restarts.');
async function stop() { creator.closeAllConnections(); recipient.closeAllConnections(); creator.close(); recipient.close(); await provider.close(); }
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

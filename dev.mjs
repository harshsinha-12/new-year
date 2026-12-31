import { randomBytes } from 'node:crypto';
import { createHandler, serve } from './server.mjs';

// Both roles stay on loopback. Production has no default password or secret.
const signingSecret = randomBytes(48).toString('base64url');
const config = { signingSecret, creatorPassword: process.env.CREATOR_PASSWORD || 'local-wishes-only', creatorOrigin: 'http://127.0.0.1:4173', publicOrigin: 'http://127.0.0.1:4174' };
const creator = serve(await createHandler({ ...config, mode: 'creator' }), 4173);
const recipient = serve(await createHandler({ ...config, mode: 'recipient' }), 4174);
console.log('Private creator: http://127.0.0.1:4173');
console.log('Recipient site: http://127.0.0.1:4174');
console.log(process.env.CREATOR_PASSWORD ? 'Using your CREATOR_PASSWORD.' : 'Local-only studio password: local-wishes-only');
console.log('Local signed links reset when this dev process restarts.');
function stop() { creator.close(); recipient.close(); }
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

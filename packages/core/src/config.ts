import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');

// Load .env and .env.local from repo root
dotenv.config({ path: path.join(repoRoot, '.env') });
dotenv.config({ path: path.join(repoRoot, '.env.local'), override: true });

export function getEnv() {
  const databaseUrl = process.env.DATABASE_URL ?? '';
  const databaseUrlUnpooled =
    process.env.DATABASE_URL_UNPOOLED ||
    (databaseUrl.includes('-pooler.') ? databaseUrl.replace('-pooler.', '.') : databaseUrl);

  return {
    repoRoot,
    nodeEnv: process.env.NODE_ENV ?? 'development',
    port: Number(process.env.PORT ?? 3001),
    publicWebOrigin: process.env.PUBLIC_WEB_ORIGIN ?? 'http://localhost:5173',
    publicApiOrigin: process.env.PUBLIC_API_ORIGIN ?? 'http://localhost:3001',
    internalApiUrl: process.env.INTERNAL_API_URL ?? 'http://localhost:3001',

    databaseUrl,
    databaseUrlUnpooled,

    sessionSecret: process.env.SESSION_SECRET || 'dev-session-secret-change-in-prod',
    masterKey: process.env.MASTER_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    adminToken: process.env.ADMIN_TOKEN || 'dev-admin-token',
    spectatorFullTrace: process.env.SPECTATOR_FULL_TRACE !== 'false',
    canaryLeakNotes: process.env.CANARY_LEAK_NOTES === 'true',

    worldSeed: process.env.WORLD_SEED ?? 'outpost-1',
    worldCenterLat: Number(process.env.WORLD_CENTER_LAT ?? 0),
    worldCenterLng: Number(process.env.WORLD_CENTER_LNG ?? 0),
    h3Resolution: Number(process.env.H3_RESOLUTION ?? 9),
    epochSeconds: Number(process.env.EPOCH_SECONDS ?? 120),
    agentTickSeconds: Number(process.env.AGENT_TICK_SECONDS ?? 60),
    timeScale: Number(process.env.TIME_SCALE ?? 1),

    hederaNetwork: process.env.HEDERA_NETWORK ?? 'testnet',
    hederaOperatorId: process.env.HEDERA_OPERATOR_ID || process.env.HEDERA_ACCOUNT_ID || '',
    hederaOperatorKey: process.env.HEDERA_OPERATOR_KEY || process.env.HEDERA_PRIVATE_KEY || '',
    hederaTreasuryId: process.env.HEDERA_TREASURY_ID ?? '',
    hederaTreasuryKey: process.env.HEDERA_TREASURY_KEY ?? '',
    hederaEmissionPoolId: process.env.HEDERA_EMISSION_POOL_ID ?? '',
    hederaEmissionPoolKey: process.env.HEDERA_EMISSION_POOL_KEY ?? '',
    hederaEscrowId: process.env.HEDERA_ESCROW_ID ?? '',
    hederaEscrowKey: process.env.HEDERA_ESCROW_KEY ?? '',
    hederaVaultPoolId: process.env.HEDERA_VAULT_POOL_ID ?? '',
    hederaVaultPoolKey: process.env.HEDERA_VAULT_POOL_KEY ?? '',
    hederaSinkId: process.env.HEDERA_SINK_ID ?? '',
    outpostEventsTopicId: process.env.OUTPOST_EVENTS_TOPIC_ID ?? '',
    outpostNftTokenId: process.env.OUTPOST_NFT_TOKEN_ID ?? '',
    mirrorNodeUrl: process.env.MIRROR_NODE_URL ?? 'https://testnet.mirrornode.hedera.com',

    x402FacilitatorUrl: process.env.X402_FACILITATOR_URL ?? 'https://api.testnet.blocky402.com',
    x402Network: process.env.X402_NETWORK ?? 'hedera:testnet',

    ensRpcUrl: process.env.ENS_RPC_URL ?? '',
    ensParentName: process.env.ENS_PARENT_NAME ?? 'outpost.eth',
    ensOwnerKey: process.env.ENS_OWNER_KEY ?? '',
    ensSubregistry: process.env.ENS_SUBREGISTRY ?? '',

    llmProvider: (process.env.LLM_PROVIDER ?? 'gemini') as 'gemini' | 'openrouter' | 'demo',
    geminiApiKey: process.env.GEMINI_API_KEY || process.env.GEMINI_KEY || '',
    geminiModel: process.env.GEMINI_MODEL ?? 'gemini-2.5-flash',
    openrouterApiKey: process.env.OPENROUTER_API_KEY ?? '',
    openrouterModel: process.env.OPENROUTER_MODEL ?? 'google/gemini-2.5-flash',
    llmConcurrency: Number(process.env.LLM_CONCURRENCY ?? 4),
    llmDailyTokenCap: Number(process.env.LLM_DAILY_TOKEN_CAP ?? 5_000_000),

    photoStorage: (process.env.PHOTO_STORAGE ?? 'local') as 'local' | 's3',
    photoDir: process.env.PHOTO_DIR ?? './data/photos',
  };
}

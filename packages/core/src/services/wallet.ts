import crypto from 'node:crypto';
import { PrivateKey } from '@hashgraph/sdk';
import { getEnv } from '../config.js';
import { query } from '../db/index.js';

function getMasterKey(): Buffer {
  const hex = getEnv().masterKey.trim();
  const buf = Buffer.from(hex, 'hex');
  if (buf.length !== 32) {
    throw new Error('MASTER_KEY must be a 32-byte (64 hex chars) key');
  }
  return buf;
}

export function encryptSecret(plaintext: string): { enc: Buffer; nonce: Buffer } {
  const key = getMasterKey();
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  return { enc, nonce };
}

export function decryptSecret(enc: Buffer, nonce: Buffer): string {
  const key = getMasterKey();
  const tag = enc.subarray(enc.length - 16);
  const ciphertext = enc.subarray(0, enc.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export function generateAgentKeypair(): {
  privateKeyHex: string;
  publicKeyHex: string;
  evmAddress: string;
  privateKey: PrivateKey;
} {
  const privateKey = PrivateKey.generateECDSA();
  const evmAddress = `0x${privateKey.publicKey.toEvmAddress()}`.toLowerCase();
  return {
    privateKeyHex: privateKey.toStringRaw(),
    publicKeyHex: privateKey.publicKey.toStringRaw(),
    evmAddress,
    privateKey,
  };
}

export async function getAgentWalletCredentials(agentId: string): Promise<{
  hederaAccountId: string;
  evmAddress: string;
  privateKeyHex: string;
}> {
  const res = await query<{
    hedera_account_id: string;
    evm_address: string;
    private_key_enc: Buffer;
    key_nonce: Buffer;
  }>(
    'SELECT hedera_account_id, evm_address, private_key_enc, key_nonce FROM agent_wallets WHERE agent_id = $1',
    [agentId],
  );
  if (res.rows.length === 0) {
    throw new Error(`Wallet not found for agent ${agentId}`);
  }
  const row = res.rows[0];
  return {
    hederaAccountId: row.hedera_account_id,
    evmAddress: row.evm_address,
    privateKeyHex: decryptSecret(row.private_key_enc, row.key_nonce),
  };
}

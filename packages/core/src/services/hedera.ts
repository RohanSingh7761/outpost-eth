import {
  AccountCreateTransaction,
  AccountId,
  Client,
  Hbar,
  PrivateKey,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
  TransferTransaction,
} from '@hashgraph/sdk';
import { getEnv } from '../config.js';
import { logger } from '../logger.js';

export function parseHederaPrivateKey(raw: string): PrivateKey {
  const trimmed = raw.trim();
  if (trimmed.startsWith('0x') || /^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return PrivateKey.fromStringECDSA(trimmed.replace(/^0x/, ''));
  }
  try {
    return PrivateKey.fromStringDer(trimmed);
  } catch {
    return PrivateKey.fromString(trimmed);
  }
}

export function getOperatorClient(): Client {
  const { hederaNetwork, hederaOperatorId, hederaOperatorKey } = getEnv();
  if (!hederaOperatorId || !hederaOperatorKey) {
    throw new Error('HEDERA_OPERATOR_ID / HEDERA_ACCOUNT_ID and HEDERA_OPERATOR_KEY / HEDERA_PRIVATE_KEY are required');
  }
  const client = hederaNetwork === 'mainnet' ? Client.forMainnet() : Client.forTestnet();
  client.setOperator(AccountId.fromString(hederaOperatorId), parseHederaPrivateKey(hederaOperatorKey));
  return client;
}

export async function createHederaAccount(
  privateKey: PrivateKey,
  initialTinybars: bigint,
  client = getOperatorClient(),
): Promise<{ accountId: string; evmAddress: string; txId: string }> {
  const evmAddress = `0x${privateKey.publicKey.toEvmAddress()}`.toLowerCase();
  const tx = new AccountCreateTransaction()
    .setECDSAKeyWithAlias(privateKey)
    .setInitialBalance(Hbar.fromTinybars(initialTinybars.toString()))
    .setMaxAutomaticTokenAssociations(10);

  const response = await tx.execute(client);
  const receipt = await response.getReceipt(client);
  if (!receipt.accountId) {
    throw new Error('AccountCreateTransaction did not return an accountId');
  }
  return {
    accountId: receipt.accountId.toString(),
    evmAddress,
    txId: response.transactionId.toString(),
  };
}

export async function transferHbar(params: {
  fromAccountId: string;
  fromPrivateKey: string;
  toAccountId: string;
  tinybars: bigint;
  memo?: string;
}): Promise<{ txId: string; status: string }> {
  const client = getOperatorClient();
  const signerKey = parseHederaPrivateKey(params.fromPrivateKey);

  const tx = new TransferTransaction()
    .addHbarTransfer(params.fromAccountId, Hbar.fromTinybars((-params.tinybars).toString()))
    .addHbarTransfer(params.toAccountId, Hbar.fromTinybars(params.tinybars.toString()));

  if (params.memo) {
    tx.setTransactionMemo(params.memo.slice(0, 100));
  }

  const frozen = await tx.freezeWith(client);
  const signed = await frozen.sign(signerKey);
  const response = await signed.execute(client);
  const receipt = await response.getReceipt(client);
  return {
    txId: response.transactionId.toString(),
    status: receipt.status.toString(),
  };
}

export async function createHcsTopic(memo = 'OUTPOST Events'): Promise<string> {
  const client = getOperatorClient();
  const tx = new TopicCreateTransaction().setTopicMemo(memo);
  const response = await tx.execute(client);
  const receipt = await response.getReceipt(client);
  if (!receipt.topicId) {
    throw new Error('TopicCreateTransaction failed to return topicId');
  }
  return receipt.topicId.toString();
}

export async function submitHcsMessage(topicId: string, message: string): Promise<{ txId: string; sequence: number }> {
  const client = getOperatorClient();
  const tx = new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(message);
  const response = await tx.execute(client);
  const receipt = await response.getReceipt(client);
  return {
    txId: response.transactionId.toString(),
    sequence: Number(receipt.topicSequenceNumber ?? 0),
  };
}

/** Convert SDK txId `0.0.123@1700000000.123456789` to mirror node format `0.0.123-1700000000-123456789`. */
export function toMirrorTxId(txId: string): string {
  const atIdx = txId.indexOf('@');
  if (atIdx === -1) return txId;
  const account = txId.slice(0, atIdx);
  const rest = txId.slice(atIdx + 1).replace('.', '-');
  return `${account}-${rest}`;
}

export async function getMirrorTxStatus(txId: string): Promise<{
  found: boolean;
  result?: string;
  consensusTimestamp?: string;
}> {
  const { mirrorNodeUrl } = getEnv();
  const mirrorId = toMirrorTxId(txId);
  const url = `${mirrorNodeUrl}/api/v1/transactions/${mirrorId}`;
  const res = await fetch(url);
  if (res.status === 404) return { found: false };
  if (!res.ok) {
    logger.warn({ status: res.status, url }, 'Mirror node tx lookup failed');
    return { found: false };
  }
  const data = (await res.json()) as { transactions?: Array<{ result: string; consensus_timestamp: string }> };
  const tx = data.transactions?.[0];
  if (!tx) return { found: false };
  return { found: true, result: tx.result, consensusTimestamp: tx.consensus_timestamp };
}

export async function getMirrorAccountBalanceTinybars(accountId: string): Promise<bigint> {
  const { mirrorNodeUrl } = getEnv();
  const url = `${mirrorNodeUrl}/api/v1/accounts/${accountId}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Mirror node account lookup failed (${res.status}) for ${accountId}`);
  }
  const data = (await res.json()) as { balance?: { balance: number | string } };
  return BigInt(data.balance?.balance ?? 0);
}

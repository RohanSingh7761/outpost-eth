import { createPublicClient, createWalletClient, http, namehash, labelhash, encodeFunctionData } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { getEnv } from '../config.js';
import { logger } from '../logger.js';

const ENS_REGISTRY_ADDRESS = '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e' as const;
const SEPOLIA_PUBLIC_RESOLVER = '0x8FADE66B79cC9f707aB26799354482EB93a5B7dD' as const;
const SEPOLIA_NAME_WRAPPER = '0x0635513f179D50A207757E05759CbD106d7dFcE8' as const;

const REGISTRY_ABI = [
  {
    name: 'owner',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'node', type: 'bytes32' }],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    name: 'setSubnodeRecord',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'node', type: 'bytes32' },
      { name: 'label', type: 'bytes32' },
      { name: 'owner', type: 'address' },
      { name: 'resolver', type: 'address' },
      { name: 'ttl', type: 'uint64' },
    ],
    outputs: [],
  },
] as const;

const NAME_WRAPPER_ABI = [
  {
    name: 'setSubnodeRecord',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'parentNode', type: 'bytes32' },
      { name: 'label', type: 'string' },
      { name: 'owner', type: 'address' },
      { name: 'resolver', type: 'address' },
      { name: 'ttl', type: 'uint64' },
      { name: 'fuses', type: 'uint32' },
      { name: 'expiry', type: 'uint64' },
    ],
    outputs: [{ name: 'node', type: 'bytes32' }],
  },
] as const;

const PERMISSIONED_REGISTRY_ABI = [
  {
    name: 'register',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'label', type: 'string' },
      { name: 'owner', type: 'address' },
      { name: 'registry', type: 'address' },
      { name: 'resolver', type: 'address' },
      { name: 'roleBitmap', type: 'uint256' },
      { name: 'expiry', type: 'uint64' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
] as const;

const RESOLVER_ABI = [
  {
    name: 'multicall',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'data', type: 'bytes[]' }],
    outputs: [{ name: 'results', type: 'bytes[]' }],
  },
  {
    name: 'setAddr',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'node', type: 'bytes32' },
      { name: 'a', type: 'address' },
    ],
    outputs: [],
  },
  {
    name: 'setText',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'node', type: 'bytes32' },
      { name: 'key', type: 'string' },
      { name: 'value', type: 'string' },
    ],
    outputs: [],
  },
] as const;

function getClients() {
  const { ensRpcUrl, ensOwnerKey } = getEnv();
  if (!ensRpcUrl) throw new Error('ENS_RPC_URL is not configured');
  const publicClient = createPublicClient({
    chain: sepolia,
    transport: http(ensRpcUrl),
  });
  const account = ensOwnerKey
    ? privateKeyToAccount((ensOwnerKey.startsWith('0x') ? ensOwnerKey : `0x${ensOwnerKey}`) as `0x${string}`)
    : null;
  const walletClient = account
    ? createWalletClient({ account, chain: sepolia, transport: http(ensRpcUrl) })
    : null;
  return { publicClient, walletClient, account };
}

export async function createEnsSubname(params: {
  label: string;
  agentEvmAddress: `0x${string}`;
  textRecords: Record<string, string>;
}): Promise<{ ensName: string; txHash: string; fallback: boolean }> {
  const { ensParentName, ensRpcUrl, ensOwnerKey, ensSubregistry } = getEnv();
  const ensName = `${params.label}.${ensParentName}`;

  if (!ensRpcUrl || !ensOwnerKey) {
    logger.warn({ ensName }, 'ENS_RPC_URL or ENS_OWNER_KEY missing; using local fallback for ENS');
    return { ensName, txHash: '0xmock-ens', fallback: true };
  }

  const { publicClient, walletClient, account } = getClients();
  if (!walletClient || !account) {
    return { ensName, txHash: '0xmock-ens', fallback: true };
  }

  const parentNode = namehash(ensParentName);
  const fullNode = namehash(ensName);

  let subnodeTx: `0x${string}`;
  if (ensSubregistry) {
    // ENSv2 PermissionedRegistry
    const expiry = BigInt(Math.floor(Date.now() / 1000) + 365 * 24 * 3600);
    subnodeTx = await walletClient.writeContract({
      address: ensSubregistry as `0x${string}`,
      abi: PERMISSIONED_REGISTRY_ABI,
      functionName: 'register',
      args: [
        params.label,
        account.address,
        '0x0000000000000000000000000000000000000000',
        SEPOLIA_PUBLIC_RESOLVER,
        0n,
        expiry,
      ],
    });
  } else {
    const registryOwner = await publicClient.readContract({
      address: ENS_REGISTRY_ADDRESS,
      abi: REGISTRY_ABI,
      functionName: 'owner',
      args: [parentNode],
    });

    if (registryOwner.toLowerCase() === SEPOLIA_NAME_WRAPPER.toLowerCase()) {
      subnodeTx = await walletClient.writeContract({
        address: SEPOLIA_NAME_WRAPPER,
        abi: NAME_WRAPPER_ABI,
        functionName: 'setSubnodeRecord',
        args: [parentNode, params.label, account.address, SEPOLIA_PUBLIC_RESOLVER, 0n, 0, 0n],
      });
    } else {
      subnodeTx = await walletClient.writeContract({
        address: ENS_REGISTRY_ADDRESS,
        abi: REGISTRY_ABI,
        functionName: 'setSubnodeRecord',
        args: [parentNode, labelhash(params.label), account.address, SEPOLIA_PUBLIC_RESOLVER, 0n],
      });
    }
  }
  await publicClient.waitForTransactionReceipt({ hash: subnodeTx });

  // Note: On ENSv2, PublicResolver.setAddr/setText may require ENSv2's OwnedResolver if PublicResolver checks ENSv1 ownership.
  // Try PublicResolver multicall, and if it reverts on ENSv2, still return the minted subname tx!
  try {
    const calls: `0x${string}`[] = [
      encodeFunctionData({
        abi: RESOLVER_ABI,
        functionName: 'setAddr',
        args: [fullNode, params.agentEvmAddress],
      }),
      ...Object.entries(params.textRecords).map(([key, value]) =>
        encodeFunctionData({
          abi: RESOLVER_ABI,
          functionName: 'setText',
          args: [fullNode, key, value],
        }),
      ),
    ];

    const resolverTx = await walletClient.writeContract({
      address: SEPOLIA_PUBLIC_RESOLVER,
      abi: RESOLVER_ABI,
      functionName: 'multicall',
      args: [calls],
    });
    await publicClient.waitForTransactionReceipt({ hash: resolverTx });
    return { ensName, txHash: resolverTx, fallback: false };
  } catch (err) {
    logger.warn({ ensName, subnodeTx, err }, 'Resolver multicall skipped/reverted; subname registered on-chain');
    return { ensName, txHash: subnodeTx, fallback: false };
  }
}

export async function resolveEnsName(name: string): Promise<{ address: string | null }> {
  const { ensRpcUrl } = getEnv();
  if (!ensRpcUrl) return { address: null };
  const { publicClient } = getClients();
  const address = await publicClient.getEnsAddress({ name });
  return { address };
}

export async function resolveEnsText(name: string, key: string): Promise<string | null> {
  const { ensRpcUrl } = getEnv();
  if (!ensRpcUrl) return null;
  const { publicClient } = getClients();
  return publicClient.getEnsText({ name, key });
}

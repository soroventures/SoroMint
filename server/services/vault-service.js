const { Contract, nativeToScVal, Address } = require('@stellar/stellar-sdk');
const { getRpcServer } = require('./stellar-service');
const Vault = require('../models/Vault');
const { logger } = require('../utils/logger');

const extractTransactionId = (result, context = {}) => {
  if (context.transactionId) {
    return context.transactionId;
  }
  if (result && typeof result === 'object') {
    return result.hash || result.transactionId || result.txHash || undefined;
  }
  return undefined;
};

const buildLogContext = (operation, fields = {}, context = {}) => {
  const payload = {
    component: 'vault-service',
    operation,
  };

  if (context.requestId) {
    payload.requestId = context.requestId;
  }
  if (context.correlationId) {
    payload.correlationId = context.correlationId;
  }
  if (context.traceId) {
    payload.traceId = context.traceId;
  }

  const userId = context.userId || fields.userId || fields.owner || fields.liquidator;
  if (userId !== undefined) {
    payload.userId = userId;
  }

  const transactionId = fields.transactionId || context.transactionId;
  if (transactionId !== undefined) {
    payload.transactionId = transactionId;
  }

  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && !(key in payload)) {
      payload[key] = value;
    }
  }

  return payload;
};

class VaultService {
  async createVault(
    vaultContractId,
    user,
    collateralToken,
    collateralAmount,
    smtAmount,
    context = {}
  ) {
    const baseFields = {
      vaultContractId,
      userId: user,
      owner: user,
      collateralToken,
      collateralAmount: collateralAmount?.toString(),
      smtAmount: smtAmount?.toString(),
    };

    try {
      const rpcServer = getRpcServer();
      const contract = new Contract(vaultContractId);

      const { vaultId, transactionId } = await rpcServer.execute(async (server) => {
        const result = await server.simulateTransaction(
          contract.call(
            'deposit_and_mint',
            nativeToScVal(Address.fromString(user), { type: 'address' }),
            nativeToScVal(Address.fromString(collateralToken), {
              type: 'address',
            }),
            nativeToScVal(collateralAmount, { type: 'i128' }),
            nativeToScVal(smtAmount, { type: 'i128' })
          )
        );

        return {
          vaultId: this.extractVaultIdFromResult(result),
          transactionId: extractTransactionId(result, context),
        };
      });

      const vault = new Vault({
        vaultId: vaultId.toString(),
        contractAddress: vaultContractId,
        owner: user,
        collaterals: [
          {
            tokenAddress: collateralToken,
            amount: collateralAmount.toString(),
          },
        ],
        debt: smtAmount.toString(),
        status: 'active',
      });

      await vault.save();

      logger.info(
        'Vault created',
        buildLogContext(
          'createVault',
          {
            ...baseFields,
            vaultId: vaultId.toString(),
            transactionId,
          },
          context
        )
      );

      return vault;
    } catch (error) {
      logger.error(
        'Failed to create vault',
        buildLogContext('createVault', { ...baseFields, error }, context)
      );
      throw error;
    }
  }

  async addCollateral(
    vaultContractId,
    vaultId,
    collateralToken,
    amount,
    context = {}
  ) {
    const baseFields = {
      vaultContractId,
      vaultId: vaultId?.toString(),
      collateralToken,
      amount: amount?.toString(),
    };

    try {
      const rpcServer = getRpcServer();
      const contract = new Contract(vaultContractId);

      const transactionId = await rpcServer.execute(async (server) => {
        const result = await server.simulateTransaction(
          contract.call(
            'add_collateral',
            nativeToScVal(parseInt(vaultId), { type: 'u64' }),
            nativeToScVal(Address.fromString(collateralToken), {
              type: 'address',
            }),
            nativeToScVal(amount, { type: 'i128' })
          )
        );
        return extractTransactionId(result, context);
      });

      const vault = await Vault.findOne({ vaultId });
      if (vault) {
        const existingCollateral = vault.collaterals.find(
          (c) => c.tokenAddress === collateralToken
        );
        if (existingCollateral) {
          existingCollateral.amount = (
            BigInt(existingCollateral.amount) + BigInt(amount)
          ).toString();
        } else {
          vault.collaterals.push({
            tokenAddress: collateralToken,
            amount: amount.toString(),
          });
        }
        vault.lastUpdated = new Date();
        await vault.save();
      } else {
        logger.warn(
          'Vault not found in database during collateral addition',
          buildLogContext(
            'addCollateral',
            { ...baseFields, transactionId },
            context
          )
        );
      }

      logger.info(
        'Collateral added to vault',
        buildLogContext(
          'addCollateral',
          {
            ...baseFields,
            userId: context.userId || vault?.owner,
            transactionId,
          },
          context
        )
      );

      return vault;
    } catch (error) {
      logger.error(
        'Failed to add collateral to vault',
        buildLogContext('addCollateral', { ...baseFields, error }, context)
      );
      throw error;
    }
  }

  async mintMore(vaultContractId, vaultId, smtAmount, context = {}) {
    const baseFields = {
      vaultContractId,
      vaultId: vaultId?.toString(),
      smtAmount: smtAmount?.toString(),
    };

    try {
      const rpcServer = getRpcServer();
      const contract = new Contract(vaultContractId);

      const transactionId = await rpcServer.execute(async (server) => {
        const result = await server.simulateTransaction(
          contract.call(
            'mint_more',
            nativeToScVal(parseInt(vaultId), { type: 'u64' }),
            nativeToScVal(smtAmount, { type: 'i128' })
          )
        );
        return extractTransactionId(result, context);
      });

      const vault = await Vault.findOne({ vaultId });
      if (vault) {
        vault.debt = (BigInt(vault.debt) + BigInt(smtAmount)).toString();
        vault.lastUpdated = new Date();
        await vault.save();
      } else {
        logger.warn(
          'Vault not found in database during mint',
          buildLogContext('mintMore', { ...baseFields, transactionId }, context)
        );
      }

      logger.info(
        'Additional SMT minted',
        buildLogContext(
          'mintMore',
          {
            ...baseFields,
            userId: context.userId || vault?.owner,
            transactionId,
          },
          context
        )
      );

      return vault;
    } catch (error) {
      logger.error(
        'Failed to mint additional SMT',
        buildLogContext('mintMore', { ...baseFields, error }, context)
      );
      throw error;
    }
  }

  async repayAndWithdraw(
    vaultContractId,
    vaultId,
    repayAmount,
    collateralToken,
    withdrawAmount,
    context = {}
  ) {
    const baseFields = {
      vaultContractId,
      vaultId: vaultId?.toString(),
      repayAmount: repayAmount?.toString(),
      collateralToken,
      withdrawAmount: withdrawAmount?.toString(),
    };

    try {
      const rpcServer = getRpcServer();
      const contract = new Contract(vaultContractId);

      const transactionId = await rpcServer.execute(async (server) => {
        const result = await server.simulateTransaction(
          contract.call(
            'repay_and_withdraw',
            nativeToScVal(parseInt(vaultId), { type: 'u64' }),
            nativeToScVal(repayAmount, { type: 'i128' }),
            nativeToScVal(Address.fromString(collateralToken), {
              type: 'address',
            }),
            nativeToScVal(withdrawAmount, { type: 'i128' })
          )
        );
        return extractTransactionId(result, context);
      });

      const vault = await Vault.findOne({ vaultId });
      if (vault) {
        if (repayAmount > 0) {
          vault.debt = (BigInt(vault.debt) - BigInt(repayAmount)).toString();
        }

        if (withdrawAmount > 0) {
          const collateral = vault.collaterals.find(
            (c) => c.tokenAddress === collateralToken
          );
          if (collateral) {
            collateral.amount = (
              BigInt(collateral.amount) - BigInt(withdrawAmount)
            ).toString();
          }
        }

        if (vault.debt === '0') {
          vault.status = 'closed';
        }

        vault.lastUpdated = new Date();
        await vault.save();
      } else {
        logger.warn(
          'Vault not found in database during repay and withdraw',
          buildLogContext(
            'repayAndWithdraw',
            { ...baseFields, transactionId },
            context
          )
        );
      }

      logger.info(
        'Vault repay and withdraw',
        buildLogContext(
          'repayAndWithdraw',
          {
            ...baseFields,
            userId: context.userId || vault?.owner,
            status: vault?.status,
            transactionId,
          },
          context
        )
      );

      return vault;
    } catch (error) {
      logger.error(
        'Failed to repay and withdraw from vault',
        buildLogContext('repayAndWithdraw', { ...baseFields, error }, context)
      );
      throw error;
    }
  }

  async liquidate(
    vaultContractId,
    vaultId,
    liquidator,
    debtToCover,
    context = {}
  ) {
    const baseFields = {
      vaultContractId,
      vaultId: vaultId?.toString(),
      userId: context.userId || liquidator,
      liquidator,
      debtToCover: debtToCover?.toString(),
    };

    try {
      const rpcServer = getRpcServer();
      const contract = new Contract(vaultContractId);

      const transactionId = await rpcServer.execute(async (server) => {
        const result = await server.simulateTransaction(
          contract.call(
            'liquidate',
            nativeToScVal(parseInt(vaultId), { type: 'u64' }),
            nativeToScVal(Address.fromString(liquidator), { type: 'address' }),
            nativeToScVal(debtToCover, { type: 'i128' })
          )
        );
        return extractTransactionId(result, context);
      });

      const vault = await Vault.findOne({ vaultId });
      if (vault) {
        vault.debt = (BigInt(vault.debt) - BigInt(debtToCover)).toString();
        vault.liquidationHistory.push({
          liquidator,
          debtCovered: debtToCover.toString(),
          timestamp: new Date(),
        });

        if (vault.debt === '0') {
          vault.status = 'liquidated';
        }

        vault.lastUpdated = new Date();
        await vault.save();
      } else {
        logger.warn(
          'Vault not found in database during liquidation',
          buildLogContext('liquidate', { ...baseFields, transactionId }, context)
        );
      }

      logger.info(
        'Vault liquidated',
        buildLogContext(
          'liquidate',
          {
            ...baseFields,
            owner: vault?.owner,
            status: vault?.status,
            transactionId,
          },
          context
        )
      );

      return vault;
    } catch (error) {
      logger.error(
        'Failed to liquidate vault',
        buildLogContext('liquidate', { ...baseFields, error }, context)
      );
      throw error;
    }
  }

  async getVault(vaultContractId, vaultId, context = {}) {
    const baseFields = {
      vaultContractId,
      vaultId: vaultId?.toString(),
    };

    try {
      const rpcServer = getRpcServer();
      const contract = new Contract(vaultContractId);

      const vaultData = await rpcServer.execute(async (server) => {
        const result = await server.simulateTransaction(
          contract.call(
            'get_vault',
            nativeToScVal(parseInt(vaultId), { type: 'u64' })
          )
        );
        return this.parseVaultData(result);
      });

      logger.debug(
        'Vault retrieved from chain',
        buildLogContext('getVault', baseFields, context)
      );

      return vaultData;
    } catch (error) {
      logger.error(
        'Failed to fetch vault from chain',
        buildLogContext('getVault', { ...baseFields, error }, context)
      );
      throw error;
    }
  }

  async getVaultHealth(vaultContractId, vaultId, context = {}) {
    const baseFields = {
      vaultContractId,
      vaultId: vaultId?.toString(),
    };

    try {
      const rpcServer = getRpcServer();
      const contract = new Contract(vaultContractId);

      const health = await rpcServer.execute(async (server) => {
        const result = await server.simulateTransaction(
          contract.call(
            'get_vault_health',
            nativeToScVal(parseInt(vaultId), { type: 'u64' })
          )
        );
        return this.extractI128FromResult(result);
      });

      logger.debug(
        'Vault health retrieved',
        buildLogContext(
          'getVaultHealth',
          { ...baseFields, collateralizationRatio: health },
          context
        )
      );

      return health;
    } catch (error) {
      logger.error(
        'Failed to fetch vault health',
        buildLogContext('getVaultHealth', { ...baseFields, error }, context)
      );
      throw error;
    }
  }

  async getUserVaults(vaultContractId, userAddress, context = {}) {
    const baseFields = {
      vaultContractId,
      userId: context.userId || userAddress,
      owner: userAddress,
    };

    try {
      const vaults = await Vault.find({
        contractAddress: vaultContractId,
        owner: userAddress,
        status: { $in: ['active', 'liquidated'] },
      }).sort({ createdAt: -1 });

      logger.debug(
        'User vaults retrieved',
        buildLogContext(
          'getUserVaults',
          { ...baseFields, count: vaults.length },
          context
        )
      );

      return vaults;
    } catch (error) {
      logger.error(
        'Failed to fetch user vaults',
        buildLogContext('getUserVaults', { ...baseFields, error }, context)
      );
      throw error;
    }
  }

  async getLiquidatableVaults(
    vaultContractId,
    liquidationThreshold = 130,
    context = {}
  ) {
    const baseFields = {
      vaultContractId,
      liquidationThreshold,
    };

    try {
      const vaults = await Vault.find({
        contractAddress: vaultContractId,
        status: 'active',
        collateralizationRatio: { $lt: liquidationThreshold },
      }).sort({ collateralizationRatio: 1 });

      logger.debug(
        'Liquidatable vaults retrieved',
        buildLogContext(
          'getLiquidatableVaults',
          { ...baseFields, count: vaults.length },
          context
        )
      );

      return vaults;
    } catch (error) {
      logger.error(
        'Failed to fetch liquidatable vaults',
        buildLogContext(
          'getLiquidatableVaults',
          { ...baseFields, error },
          context
        )
      );
      throw error;
    }
  }

  async updateVaultHealth(vaultId, collateralizationRatio, context = {}) {
    const baseFields = {
      vaultId: vaultId?.toString(),
      collateralizationRatio,
    };

    try {
      const vault = await Vault.findOne({ vaultId });
      if (vault) {
        vault.collateralizationRatio = collateralizationRatio;
        vault.lastUpdated = new Date();
        await vault.save();

        logger.info(
          'Vault health updated',
          buildLogContext(
            'updateVaultHealth',
            { ...baseFields, userId: context.userId || vault.owner },
            context
          )
        );
      } else {
        logger.warn(
          'Vault not found in database during health update',
          buildLogContext('updateVaultHealth', baseFields, context)
        );
      }
      return vault;
    } catch (error) {
      logger.error(
        'Failed to update vault health',
        buildLogContext('updateVaultHealth', { ...baseFields, error }, context)
      );
      throw error;
    }
  }

  extractVaultIdFromResult(result) {
    return 1;
  }

  parseVaultData(result) {
    return {};
  }

  extractI128FromResult(result) {
    return 0;
  }
}

module.exports = new VaultService();

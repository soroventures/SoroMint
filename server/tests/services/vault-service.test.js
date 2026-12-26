const fs = require('fs');
const path = require('path');

describe('VaultService structured logging', () => {
  const vaultContractId = 'CVAULTCONTRACT1234567890';
  const userAddress =
    'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
  const collateralToken =
    'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
  const liquidatorAddress =
    'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB234';

  let vaultService;
  let mockLogger;
  let mockSimulateTransaction;
  let mockVaultModel;
  let mockSavedVault;

  beforeEach(() => {
    jest.resetModules();

    mockLogger = {
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    };

    mockSimulateTransaction = jest.fn().mockResolvedValue({
      hash: 'tx-sim-001',
    });

    mockSavedVault = {
      vaultId: '1',
      contractAddress: vaultContractId,
      owner: userAddress,
      collaterals: [{ tokenAddress: collateralToken, amount: '1000' }],
      debt: '500',
      status: 'active',
      liquidationHistory: [],
      save: jest.fn().mockResolvedValue(true),
    };

    mockVaultModel = jest.fn(() => mockSavedVault);
    mockVaultModel.findOne = jest.fn().mockResolvedValue(mockSavedVault);
    mockVaultModel.find = jest.fn(() => ({
      sort: jest.fn().mockResolvedValue([mockSavedVault]),
    }));

    jest.doMock('@stellar/stellar-sdk', () => ({
      Contract: jest.fn(() => ({
        call: jest.fn((...args) => ({ op: args })),
      })),
      nativeToScVal: jest.fn((val) => val),
      Address: {
        fromString: jest.fn((addr) => addr),
      },
    }));

    jest.doMock('../../services/stellar-service', () => ({
      getRpcServer: jest.fn(() => ({
        execute: jest.fn(async (fn) =>
          fn({ simulateTransaction: mockSimulateTransaction })
        ),
      })),
    }));

    jest.doMock('../../models/Vault', () => mockVaultModel);
    jest.doMock('../../utils/logger', () => ({ logger: mockLogger }));

    vaultService = require('../../services/vault-service');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('contains no console.log or console.error calls in vault-service.js', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '../../services/vault-service.js'),
      'utf8'
    );
    expect(source).not.toMatch(/console\.(log|error|warn|info|debug)\s*\(/);
  });

  it('logs structured context including userId and transactionId on createVault', async () => {
    const context = {
      requestId: 'req-vault-1',
      correlationId: 'corr-vault-1',
      transactionId: 'tx-create-123',
    };

    await vaultService.createVault(
      vaultContractId,
      userAddress,
      collateralToken,
      '1000',
      '500',
      context
    );

    expect(mockLogger.info).toHaveBeenCalledWith(
      'Vault created',
      expect.objectContaining({
        component: 'vault-service',
        operation: 'createVault',
        requestId: 'req-vault-1',
        correlationId: 'corr-vault-1',
        userId: userAddress,
        transactionId: 'tx-create-123',
        vaultContractId,
        vaultId: '1',
      })
    );
  });

  it('logs structured error with context when createVault fails', async () => {
    const rpcError = new Error('RPC simulation failed');
    mockSimulateTransaction.mockRejectedValueOnce(rpcError);

    await expect(
      vaultService.createVault(
        vaultContractId,
        userAddress,
        collateralToken,
        '1000',
        '500',
        { requestId: 'req-err-1', transactionId: 'tx-err-1' }
      )
    ).rejects.toThrow('RPC simulation failed');

    expect(mockLogger.error).toHaveBeenCalledWith(
      'Failed to create vault',
      expect.objectContaining({
        component: 'vault-service',
        operation: 'createVault',
        requestId: 'req-err-1',
        userId: userAddress,
        transactionId: 'tx-err-1',
        vaultContractId,
        error: rpcError,
      })
    );
  });

  it('logs structured context on addCollateral, mintMore, repayAndWithdraw, and liquidate', async () => {
    const ctx = {
      requestId: 'req-2',
      userId: userAddress,
      transactionId: 'tx-2',
    };

    await vaultService.addCollateral(
      vaultContractId,
      '1',
      collateralToken,
      '200',
      ctx
    );
    expect(mockLogger.info).toHaveBeenCalledWith(
      'Collateral added to vault',
      expect.objectContaining({
        component: 'vault-service',
        operation: 'addCollateral',
        userId: userAddress,
        transactionId: 'tx-2',
        vaultId: '1',
      })
    );

    await vaultService.mintMore(vaultContractId, '1', '100', ctx);
    expect(mockLogger.info).toHaveBeenCalledWith(
      'Additional SMT minted',
      expect.objectContaining({
        component: 'vault-service',
        operation: 'mintMore',
        userId: userAddress,
        transactionId: 'tx-2',
        vaultId: '1',
      })
    );

    await vaultService.repayAndWithdraw(
      vaultContractId,
      '1',
      '100',
      collateralToken,
      '50',
      ctx
    );
    expect(mockLogger.info).toHaveBeenCalledWith(
      'Vault repay and withdraw',
      expect.objectContaining({
        component: 'vault-service',
        operation: 'repayAndWithdraw',
        userId: userAddress,
        transactionId: 'tx-2',
        vaultId: '1',
      })
    );

    await vaultService.liquidate(
      vaultContractId,
      '1',
      liquidatorAddress,
      '100',
      { requestId: 'req-liq', transactionId: 'tx-liq' }
    );
    expect(mockLogger.info).toHaveBeenCalledWith(
      'Vault liquidated',
      expect.objectContaining({
        component: 'vault-service',
        operation: 'liquidate',
        userId: liquidatorAddress,
        transactionId: 'tx-liq',
        vaultId: '1',
      })
    );
  });

  it('logs warning when vault record is not found during mutation', async () => {
    mockVaultModel.findOne.mockResolvedValueOnce(null);

    const result = await vaultService.updateVaultHealth('999', 150, {
      requestId: 'req-missing',
      userId: userAddress,
    });

    expect(result).toBeNull();
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'Vault not found in database during health update',
      expect.objectContaining({
        component: 'vault-service',
        operation: 'updateVaultHealth',
        requestId: 'req-missing',
        userId: userAddress,
        vaultId: '999',
      })
    );
  });

  it('produces valid JSON structured log entries via the configured Winston logger', () => {
    jest.unmock('../../utils/logger');
    const { buildStructuredLogEntry } = require('../../utils/logger');

    const entry = buildStructuredLogEntry('info', 'Vault created', {
      component: 'vault-service',
      operation: 'createVault',
      requestId: 'req-json-1',
      userId: userAddress,
      transactionId: 'tx-json-1',
      vaultId: '1',
    });

    const serialized = JSON.stringify(entry);
    const parsed = JSON.parse(serialized);

    expect(parsed).toMatchObject({
      level: 'info',
      message: 'Vault created',
      service: 'soromint-server',
      requestId: 'req-json-1',
      error: null,
      metadata: expect.objectContaining({
        component: 'vault-service',
        operation: 'createVault',
        userId: userAddress,
        transactionId: 'tx-json-1',
        vaultId: '1',
      }),
    });
    expect(typeof parsed.timestamp).toBe('string');
  });
});

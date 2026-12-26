const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');

describe('Vault routes structured logging', () => {
  const userPublicKey =
    'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

  let app;
  let mockVaultService;
  let mockLogger;

  beforeEach(() => {
    jest.resetModules();

    mockLogger = {
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    };

    mockVaultService = {
      createVault: jest.fn().mockResolvedValue({ vaultId: '1' }),
      addCollateral: jest.fn().mockResolvedValue({ vaultId: '1' }),
      mintMore: jest.fn().mockResolvedValue({ vaultId: '1' }),
      repayAndWithdraw: jest.fn().mockResolvedValue({ vaultId: '1' }),
      liquidate: jest.fn().mockResolvedValue({ vaultId: '1' }),
      getVault: jest.fn().mockResolvedValue({ vaultId: '1' }),
      getVaultHealth: jest.fn().mockResolvedValue(185),
      getUserVaults: jest.fn().mockResolvedValue([]),
      getLiquidatableVaults: jest.fn().mockResolvedValue([]),
    };

    jest.doMock('../../middleware/auth', () => ({
      authenticate: (req, _res, next) => {
        req.user = { publicKey: userPublicKey };
        req.correlationId = 'corr-route-1';
        req.requestId = 'corr-route-1';
        next();
      },
    }));

    jest.doMock('../../services/vault-service', () => mockVaultService);
    jest.doMock('../../utils/logger', () => ({ logger: mockLogger }));

    const vaultRoutes = require('../../routes/vault-routes');
    app = express();
    app.use(express.json());
    app.use('/api/vault', vaultRoutes);
  });

  it('contains no console.log or console.error calls in vault-routes.js', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '../../routes/vault-routes.js'),
      'utf8'
    );
    expect(source).not.toMatch(/console\.(log|error|warn|info|debug)\s*\(/);
  });

  it('passes structured request, user, and transaction context on POST /api/vault/create', async () => {
    const res = await request(app)
      .post('/api/vault/create')
      .set('x-transaction-id', 'tx-hdr-1')
      .send({
        vaultContractId: 'CVAULT1',
        collateralToken: 'CTOKEN1',
        collateralAmount: '1000',
        smtAmount: '500',
      });

    expect(res.status).toBe(201);
    expect(mockLogger.info).toHaveBeenCalledWith(
      'Creating vault',
      expect.objectContaining({
        correlationId: 'corr-route-1',
        requestId: 'corr-route-1',
        userId: userPublicKey,
        transactionId: 'tx-hdr-1',
        vaultContractId: 'CVAULT1',
      })
    );
    expect(mockVaultService.createVault).toHaveBeenCalledWith(
      'CVAULT1',
      userPublicKey,
      'CTOKEN1',
      '1000',
      '500',
      expect.objectContaining({
        correlationId: 'corr-route-1',
        userId: userPublicKey,
        transactionId: 'tx-hdr-1',
      })
    );
  });

  it('returns vault health and logs structured debug context on GET /api/vault/:vaultId/health', async () => {
    const res = await request(app).get(
      '/api/vault/42/health?vaultContractId=CVAULT1'
    );

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: {
        vaultId: '42',
        collateralizationRatio: 185,
      },
    });
    expect(mockLogger.debug).toHaveBeenCalledWith(
      'Fetching vault health',
      expect.objectContaining({
        correlationId: 'corr-route-1',
        userId: userPublicKey,
        vaultId: '42',
        vaultContractId: 'CVAULT1',
      })
    );
  });

  it('logs structured context on POST /api/vault/:vaultId/liquidate', async () => {
    const res = await request(app)
      .post('/api/vault/42/liquidate')
      .send({
        vaultContractId: 'CVAULT1',
        debtToCover: '250',
        transactionId: 'tx-liq-42',
      });

    expect(res.status).toBe(200);
    expect(mockLogger.info).toHaveBeenCalledWith(
      'Liquidating vault',
      expect.objectContaining({
        correlationId: 'corr-route-1',
        userId: userPublicKey,
        transactionId: 'tx-liq-42',
        vaultId: '42',
      })
    );
  });
});

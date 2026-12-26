'use strict';

const express = require('express');
const { asyncHandler, AppError } = require('../middleware/error-handler');
const { authenticate } = require('../middleware/auth');
const vaultService = require('../services/vault-service');
const { logger } = require('../utils/logger');

const router = express.Router();

const buildRouteLogContext = (req, extra = {}) => ({
  requestId: req.requestId || req.correlationId,
  correlationId: req.correlationId,
  userId: req.user?.publicKey || req.user?.id,
  transactionId:
    req.body?.transactionId || req.headers?.['x-transaction-id'] || undefined,
  ...extra,
});

/**
 * @openapi
 * @route POST /api/vault/create
 * @name createVault
 * @description Create a new collateralized vault
 * @tags Vault
 * @security BearerAuth
 * @param {string} vaultContractId - Vault contract address
 * @param {string} collateralToken - Collateral token contract address
 * @param {string} collateralAmount - Initial collateral amount
 * @param {string} smtAmount - SMT amount to mint
 * @returns {object} 201 - Created vault details
 */
router.post(
  '/create',
  authenticate,
  asyncHandler(async (req, res) => {
    const { vaultContractId, collateralToken, collateralAmount, smtAmount } =
      req.body;
    const user = req.user.publicKey;

    if (
      !vaultContractId ||
      !collateralToken ||
      !collateralAmount ||
      !smtAmount
    ) {
      throw new AppError('Missing required fields', 400, 'VALIDATION_ERROR');
    }

    const logContext = buildRouteLogContext(req, {
      userId: user,
      vaultContractId,
    });

    logger.info('Creating vault', {
      ...logContext,
      user,
      collateralToken,
      collateralAmount,
      smtAmount,
    });

    const vault = await vaultService.createVault(
      vaultContractId,
      user,
      collateralToken,
      collateralAmount,
      smtAmount,
      logContext
    );

    res.status(201).json({
      success: true,
      data: vault,
    });
  })
);

/**
 * @openapi
 * @route POST /api/vault/{vaultId}/add-collateral
 * @name addCollateral
 * @description Add collateral to an existing vault
 * @tags Vault
 * @security BearerAuth
 * @param {string} vaultId - Vault ID
 * @param {string} vaultContractId - Vault contract address
 * @param {string} collateralToken - Collateral token address
 * @param {string} amount - Amount to add
 * @returns {object} 200 - Updated vault details
 */
router.post(
  '/:vaultId/add-collateral',
  authenticate,
  asyncHandler(async (req, res) => {
    const { vaultId } = req.params;
    const { vaultContractId, collateralToken, amount } = req.body;
    const logContext = buildRouteLogContext(req, { vaultContractId, vaultId });

    logger.info('Adding collateral to vault', {
      ...logContext,
      collateralToken,
      amount,
    });

    const vault = await vaultService.addCollateral(
      vaultContractId,
      vaultId,
      collateralToken,
      amount,
      logContext
    );

    res.json({
      success: true,
      data: vault,
    });
  })
);

/**
 * @openapi
 * @route POST /api/vault/{vaultId}/mint
 * @name mintVault
 * @description Mint more SMT tokens against existing collateral
 * @tags Vault
 * @security BearerAuth
 * @param {string} vaultId - Vault ID
 * @param {string} vaultContractId - Vault contract address
 * @param {string} smtAmount - SMT amount to mint
 * @returns {object} 200 - Updated vault details
 */
router.post(
  '/:vaultId/mint',
  authenticate,
  asyncHandler(async (req, res) => {
    const { vaultId } = req.params;
    const { vaultContractId, smtAmount } = req.body;
    const logContext = buildRouteLogContext(req, { vaultContractId, vaultId });

    logger.info('Minting additional SMT from vault', {
      ...logContext,
      smtAmount,
    });

    const vault = await vaultService.mintMore(
      vaultContractId,
      vaultId,
      smtAmount,
      logContext
    );

    res.json({
      success: true,
      data: vault,
    });
  })
);

/**
 * @openapi
 * @route POST /api/vault/{vaultId}/repay
 * @name repayVault
 * @description Repay debt and optionally withdraw collateral
 * @tags Vault
 * @security BearerAuth
 * @param {string} vaultId - Vault ID
 * @param {string} vaultContractId - Vault contract address
 * @param {string} repayAmount - Amount to repay (optional)
 * @param {string} collateralToken - Collateral token address (optional)
 * @param {string} withdrawAmount - Collateral to withdraw (optional)
 * @returns {object} 200 - Updated vault details
 */
router.post(
  '/:vaultId/repay',
  authenticate,
  asyncHandler(async (req, res) => {
    const { vaultId } = req.params;
    const { vaultContractId, repayAmount, collateralToken, withdrawAmount } =
      req.body;
    const logContext = buildRouteLogContext(req, { vaultContractId, vaultId });

    logger.info('Repaying vault debt and withdrawing collateral', {
      ...logContext,
      repayAmount: repayAmount || 0,
      collateralToken,
      withdrawAmount: withdrawAmount || 0,
    });

    const vault = await vaultService.repayAndWithdraw(
      vaultContractId,
      vaultId,
      repayAmount || 0,
      collateralToken,
      withdrawAmount || 0,
      logContext
    );

    res.json({
      success: true,
      data: vault,
    });
  })
);

/**
 * @openapi
 * @route POST /api/vault/{vaultId}/liquidate
 * @name liquidateVault
 * @description Liquidate an undercollateralized vault
 * @tags Vault
 * @security BearerAuth
 * @param {string} vaultId - Vault ID to liquidate
 * @param {string} vaultContractId - Vault contract address
 * @param {string} debtToCover - Debt amount to cover
 * @returns {object} 200 - Liquidation result
 */
router.post(
  '/:vaultId/liquidate',
  authenticate,
  asyncHandler(async (req, res) => {
    const { vaultId } = req.params;
    const { vaultContractId, debtToCover } = req.body;
    const liquidator = req.user.publicKey;
    const logContext = buildRouteLogContext(req, {
      userId: liquidator,
      vaultContractId,
      vaultId,
    });

    logger.info('Liquidating vault', {
      ...logContext,
      liquidator,
      debtToCover,
    });

    const vault = await vaultService.liquidate(
      vaultContractId,
      vaultId,
      liquidator,
      debtToCover,
      logContext
    );

    res.json({
      success: true,
      data: vault,
    });
  })
);

router.get(
  '/user/:userAddress',
  authenticate,
  asyncHandler(async (req, res) => {
    const { userAddress } = req.params;
    const { vaultContractId } = req.query;
    const logContext = buildRouteLogContext(req, {
      vaultContractId,
      targetUser: userAddress,
    });

    logger.debug('Fetching user vaults', logContext);

    const vaults = await vaultService.getUserVaults(
      vaultContractId,
      userAddress,
      logContext
    );

    res.json({
      success: true,
      data: vaults,
    });
  })
);

router.get(
  '/liquidatable/list',
  authenticate,
  asyncHandler(async (req, res) => {
    const { vaultContractId, threshold } = req.query;
    const parsedThreshold = threshold ? parseInt(threshold) : 130;
    const logContext = buildRouteLogContext(req, {
      vaultContractId,
      threshold: parsedThreshold,
    });

    logger.debug('Fetching liquidatable vaults', logContext);

    const vaults = await vaultService.getLiquidatableVaults(
      vaultContractId,
      parsedThreshold,
      logContext
    );

    res.json({
      success: true,
      data: vaults,
    });
  })
);

/**
 * @openapi
 * @route GET /api/vault/{vaultId}
 * @name getVault
 * @description Get vault details by ID
 * @tags Vault
 * @security BearerAuth
 * @param {string} vaultId - Vault ID
 * @param {string} vaultContractId - Vault contract address
 * @returns {object} 200 - Vault details
 */
router.get(
  '/:vaultId',
  authenticate,
  asyncHandler(async (req, res) => {
    const { vaultId } = req.params;
    const { vaultContractId } = req.query;
    const logContext = buildRouteLogContext(req, { vaultContractId, vaultId });

    logger.debug('Fetching vault details', logContext);

    const vault = await vaultService.getVault(
      vaultContractId,
      vaultId,
      logContext
    );

    res.json({
      success: true,
      data: vault,
    });
  })
);

/**
 * @openapi
 * @route GET /api/vault/{vaultId}/health
 * @name getVaultHealth
 * @description Get the health factor of a vault
 * @tags Vault
 * @security BearerAuth
 * @param {string} vaultId - Vault ID
 * @param {string} vaultContractId - Vault contract address
 * @returns {object} 200 - Health factor and collateralization ratio
 */
router.get(
  '/:vaultId/health',
  authenticate,
  asyncHandler(async (req, res) => {
    const { vaultId } = req.params;
    const { vaultContractId } = req.query;
    const logContext = buildRouteLogContext(req, { vaultContractId, vaultId });

    logger.debug('Fetching vault health', logContext);

    const health = await vaultService.getVaultHealth(
      vaultContractId,
      vaultId,
      logContext
    );

    res.json({
      success: true,
      data: {
        vaultId,
        collateralizationRatio: health,
      },
    });
  })
);

module.exports = router;

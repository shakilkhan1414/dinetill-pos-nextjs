-- Phase 9 / T4: indexes for realistic data volume (see docs/PERFORMANCE.md).
-- New indexes are created before the ones they replace are dropped, so the
-- foreign keys on Order.branchId, OrderItem.orderId and AuditLog.branchId
-- always have a usable index.

-- Paid-order aggregates: index-only range scan (replaces Order(branchId, completedAt), its prefix).
CREATE INDEX `Order_branchId_completedAt_paid_idx` ON `Order`(`branchId`, `completedAt`, `status`, `paymentStatus`, `cashierId`, `total`, `taxAmount`, `itemDiscountTotal`, `orderDiscountAmount`);
DROP INDEX `Order_branchId_completedAt_idx` ON `Order`;

-- Per-order sums (pieces, line sales, COGS) without reading the row (replaces OrderItem(orderId)).
CREATE INDEX `OrderItem_orderId_sums_idx` ON `OrderItem`(`orderId`, `isMomo`, `piecesPerUnit`, `quantity`, `refundedQty`, `lineTotal`, `unitCost`);
DROP INDEX `OrderItem_orderId_idx` ON `OrderItem`;

-- Last movement per ingredient (stock levels).
CREATE INDEX `StockMovement_branchId_ingredientId_createdAt_idx` ON `StockMovement`(`branchId`, `ingredientId`, `createdAt`);

-- Audit list/count: branch scope + action filter + user join, index-only (replaces AuditLog(branchId)).
CREATE INDEX `AuditLog_branchId_action_userId_createdAt_idx` ON `AuditLog`(`branchId`, `action`, `userId`, `createdAt`);
DROP INDEX `AuditLog_branchId_idx` ON `AuditLog`;

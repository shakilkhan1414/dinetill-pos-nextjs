-- DropForeignKey
ALTER TABLE `Attendance` DROP FOREIGN KEY `Attendance_recordedById_fkey`;

-- DropForeignKey
ALTER TABLE `AuditLog` DROP FOREIGN KEY `AuditLog_branchId_fkey`;

-- DropForeignKey
ALTER TABLE `AuditLog` DROP FOREIGN KEY `AuditLog_userId_fkey`;

-- DropForeignKey
ALTER TABLE `CashRegisterSession` DROP FOREIGN KEY `CashRegisterSession_closedById_fkey`;

-- DropForeignKey
ALTER TABLE `CashRegisterTransaction` DROP FOREIGN KEY `CashRegisterTransaction_expenseId_fkey`;

-- DropForeignKey
ALTER TABLE `CashRegisterTransaction` DROP FOREIGN KEY `CashRegisterTransaction_orderId_fkey`;

-- DropForeignKey
ALTER TABLE `CashRegisterTransaction` DROP FOREIGN KEY `CashRegisterTransaction_refundId_fkey`;

-- DropForeignKey
ALTER TABLE `Employee` DROP FOREIGN KEY `Employee_userId_fkey`;

-- DropForeignKey
ALTER TABLE `Order` DROP FOREIGN KEY `Order_cancelledById_fkey`;

-- DropForeignKey
ALTER TABLE `Order` DROP FOREIGN KEY `Order_discountApprovedById_fkey`;

-- DropForeignKey
ALTER TABLE `Order` DROP FOREIGN KEY `Order_registerSessionId_fkey`;

-- DropForeignKey
ALTER TABLE `Payment` DROP FOREIGN KEY `Payment_receivedById_fkey`;

-- DropForeignKey
ALTER TABLE `PrintJob` DROP FOREIGN KEY `PrintJob_orderId_fkey`;

-- DropForeignKey
ALTER TABLE `PrintJob` DROP FOREIGN KEY `PrintJob_userId_fkey`;

-- DropForeignKey
ALTER TABLE `Refund` DROP FOREIGN KEY `Refund_approvedById_fkey`;

-- DropForeignKey
ALTER TABLE `StockMovement` DROP FOREIGN KEY `StockMovement_orderId_fkey`;

-- DropForeignKey
ALTER TABLE `StockMovement` DROP FOREIGN KEY `StockMovement_purchaseId_fkey`;

-- DropForeignKey
ALTER TABLE `StockMovement` DROP FOREIGN KEY `StockMovement_refundId_fkey`;

-- DropForeignKey
ALTER TABLE `StockMovement` DROP FOREIGN KEY `StockMovement_userId_fkey`;

-- DropIndex
DROP INDEX `Attendance_recordedById_fkey` ON `Attendance`;

-- DropIndex
DROP INDEX `CashRegisterSession_closedById_fkey` ON `CashRegisterSession`;

-- DropIndex
DROP INDEX `Order_cancelledById_fkey` ON `Order`;

-- DropIndex
DROP INDEX `Order_discountApprovedById_fkey` ON `Order`;

-- DropIndex
DROP INDEX `Payment_receivedById_fkey` ON `Payment`;

-- DropIndex
DROP INDEX `PrintJob_userId_fkey` ON `PrintJob`;

-- DropIndex
DROP INDEX `Refund_approvedById_fkey` ON `Refund`;

-- DropIndex
DROP INDEX `StockMovement_userId_fkey` ON `StockMovement`;

-- AddForeignKey
ALTER TABLE `Employee` ADD CONSTRAINT `Employee_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Attendance` ADD CONSTRAINT `Attendance_recordedById_fkey` FOREIGN KEY (`recordedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Order` ADD CONSTRAINT `Order_cancelledById_fkey` FOREIGN KEY (`cancelledById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Order` ADD CONSTRAINT `Order_discountApprovedById_fkey` FOREIGN KEY (`discountApprovedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Order` ADD CONSTRAINT `Order_registerSessionId_fkey` FOREIGN KEY (`registerSessionId`) REFERENCES `CashRegisterSession`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Payment` ADD CONSTRAINT `Payment_receivedById_fkey` FOREIGN KEY (`receivedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Refund` ADD CONSTRAINT `Refund_approvedById_fkey` FOREIGN KEY (`approvedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PrintJob` ADD CONSTRAINT `PrintJob_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PrintJob` ADD CONSTRAINT `PrintJob_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_purchaseId_fkey` FOREIGN KEY (`purchaseId`) REFERENCES `Purchase`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_refundId_fkey` FOREIGN KEY (`refundId`) REFERENCES `Refund`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockMovement` ADD CONSTRAINT `StockMovement_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CashRegisterSession` ADD CONSTRAINT `CashRegisterSession_closedById_fkey` FOREIGN KEY (`closedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CashRegisterTransaction` ADD CONSTRAINT `CashRegisterTransaction_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `Order`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CashRegisterTransaction` ADD CONSTRAINT `CashRegisterTransaction_refundId_fkey` FOREIGN KEY (`refundId`) REFERENCES `Refund`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CashRegisterTransaction` ADD CONSTRAINT `CashRegisterTransaction_expenseId_fkey` FOREIGN KEY (`expenseId`) REFERENCES `Expense`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AuditLog` ADD CONSTRAINT `AuditLog_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AuditLog` ADD CONSTRAINT `AuditLog_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

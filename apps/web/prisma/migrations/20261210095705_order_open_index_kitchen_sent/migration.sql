-- AlterTable
ALTER TABLE `OrderItem` ADD COLUMN `kitchenSentAt` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `Order_branchId_paymentStatus_idx` ON `Order`(`branchId`, `paymentStatus`);

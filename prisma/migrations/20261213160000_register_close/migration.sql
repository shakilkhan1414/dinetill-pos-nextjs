-- AlterTable: append CASH_PURCHASE (existing values keep their order)
ALTER TABLE `CashRegisterTransaction` MODIFY `type` ENUM('CASH_SALE', 'CASH_REFUND', 'CASH_EXPENSE', 'DEPOSIT', 'WITHDRAWAL', 'CASH_PURCHASE') NOT NULL;

-- AlterTable
ALTER TABLE `CashRegisterTransaction` ADD COLUMN `purchaseId` INTEGER NULL;

-- AlterTable
ALTER TABLE `CashRegisterSession` ADD COLUMN `idempotencyKey` VARCHAR(64) NULL;

-- CreateIndex
CREATE UNIQUE INDEX `CashRegisterSession_idempotencyKey_key` ON `CashRegisterSession`(`idempotencyKey`);

-- CreateIndex
CREATE INDEX `CashRegisterTransaction_purchaseId_idx` ON `CashRegisterTransaction`(`purchaseId`);

-- AddForeignKey
ALTER TABLE `CashRegisterTransaction` ADD CONSTRAINT `CashRegisterTransaction_purchaseId_fkey` FOREIGN KEY (`purchaseId`) REFERENCES `Purchase`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

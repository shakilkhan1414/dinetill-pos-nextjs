-- AlterTable
ALTER TABLE `Refund` ADD COLUMN `idempotencyKey` VARCHAR(64) NULL;

-- CreateIndex
CREATE UNIQUE INDEX `Refund_idempotencyKey_key` ON `Refund`(`idempotencyKey`);

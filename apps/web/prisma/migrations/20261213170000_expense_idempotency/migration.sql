-- AlterTable
ALTER TABLE `Expense` ADD COLUMN `idempotencyKey` VARCHAR(64) NULL;

-- CreateIndex
CREATE UNIQUE INDEX `Expense_idempotencyKey_key` ON `Expense`(`idempotencyKey`);

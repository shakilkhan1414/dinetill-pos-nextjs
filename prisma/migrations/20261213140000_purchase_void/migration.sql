-- AlterTable
ALTER TABLE `Purchase` ADD COLUMN `idempotencyKey` VARCHAR(64) NULL,
    ADD COLUMN `voidReason` VARCHAR(500) NULL,
    ADD COLUMN `voidedAt` DATETIME(3) NULL,
    ADD COLUMN `voidedById` INTEGER NULL,
    MODIFY `status` ENUM('RECEIVED', 'VOID') NOT NULL DEFAULT 'RECEIVED';

-- CreateIndex
CREATE UNIQUE INDEX `Purchase_idempotencyKey_key` ON `Purchase`(`idempotencyKey`);

-- AddForeignKey
ALTER TABLE `Purchase` ADD CONSTRAINT `Purchase_voidedById_fkey` FOREIGN KEY (`voidedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

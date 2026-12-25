-- CreateTable
CREATE TABLE `StockRequest` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `key` VARCHAR(64) NOT NULL,
    `action` VARCHAR(40) NOT NULL,
    `branchId` INTEGER NOT NULL,
    `ingredientId` INTEGER NOT NULL,
    `movementId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `StockRequest_key_key`(`key`),
    INDEX `StockRequest_movementId_idx`(`movementId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

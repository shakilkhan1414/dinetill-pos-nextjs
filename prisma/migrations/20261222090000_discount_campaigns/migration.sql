-- Discount campaigns: new tables and columns only.
CREATE TABLE `DiscountCampaign` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `branchId` INTEGER NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `type` ENUM('NONE', 'PERCENT', 'FIXED') NOT NULL,
    `value` DECIMAL(12, 2) NOT NULL,
    `allProducts` BOOLEAN NOT NULL DEFAULT true,
    `startsAt` DATETIME(3) NOT NULL,
    `endsAt` DATETIME(3) NOT NULL,
    `stoppedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `DiscountCampaign_branchId_endsAt_idx`(`branchId`, `endsAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `DiscountCampaignProduct` (
    `campaignId` INTEGER NOT NULL,
    `productId` INTEGER NOT NULL,

    INDEX `DiscountCampaignProduct_productId_idx`(`productId`),
    PRIMARY KEY (`campaignId`, `productId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `DiscountCampaign` ADD CONSTRAINT `DiscountCampaign_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `DiscountCampaignProduct` ADD CONSTRAINT `DiscountCampaignProduct_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `DiscountCampaign`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `DiscountCampaignProduct` ADD CONSTRAINT `DiscountCampaignProduct_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `Order` ADD COLUMN `campaignDiscountTotal` DECIMAL(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE `OrderItem` ADD COLUMN `campaignUnitDiscount` DECIMAL(12, 2) NOT NULL DEFAULT 0;

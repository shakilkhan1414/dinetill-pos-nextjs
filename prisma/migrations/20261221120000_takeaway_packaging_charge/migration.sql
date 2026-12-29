-- Takeaway packaging charge: a per-item rate in the shop settings and the charge stored on each order.
ALTER TABLE `ShopSettings` ADD COLUMN `takeawayChargePerItem` DECIMAL(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE `Order` ADD COLUMN `packagingCharge` DECIMAL(12, 2) NOT NULL DEFAULT 0;

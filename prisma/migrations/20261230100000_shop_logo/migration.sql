-- The shop's own logo, printed on receipts, bills and refund slips (null = name only).
ALTER TABLE `ShopSettings` ADD COLUMN `logo` VARCHAR(255) NULL;

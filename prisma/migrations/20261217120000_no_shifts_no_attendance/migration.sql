-- Single counter, single cashier: cash shifts are no longer required, and
-- the clock-in / attendance feature is removed.
ALTER TABLE `ShopSettings` ALTER COLUMN `requireRegisterSession` SET DEFAULT false;
UPDATE `ShopSettings` SET `requireRegisterSession` = false;
DROP TABLE `Attendance`;

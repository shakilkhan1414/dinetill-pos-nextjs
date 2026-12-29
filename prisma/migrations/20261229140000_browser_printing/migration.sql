-- Receipts print through the browser: printers keep only their paper and receipt settings.
UPDATE `PrintJob` SET `status` = 'SUCCESS', `error` = NULL WHERE `status` = 'FALLBACK_BROWSER';

-- AlterTable
ALTER TABLE `PrintJob` MODIFY `status` ENUM('PENDING', 'SUCCESS', 'FAILED') NOT NULL DEFAULT 'PENDING';

-- AlterTable
ALTER TABLE `Printer` DROP COLUMN `autoCut`,
    DROP COLUMN `baudRate`,
    DROP COLUMN `codePage`,
    DROP COLUMN `comPort`,
    DROP COLUMN `connectionType`,
    DROP COLUMN `fallbackToBrowser`,
    DROP COLUMN `ipAddress`,
    DROP COLUMN `openDrawer`,
    DROP COLUMN `port`,
    DROP COLUMN `systemPrinterName`;

-- AlterTable
ALTER TABLE `ShopSettings` DROP COLUMN `printBridgeToken`,
    DROP COLUMN `printBridgeUrl`,
    DROP COLUMN `printCurrencyLabel`;

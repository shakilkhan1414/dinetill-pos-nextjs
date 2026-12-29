-- The "sold by the piece" flag gets a general name. CHANGE keeps the data and the indexes, and works on MariaDB 10.4 (no RENAME COLUMN there).
ALTER TABLE `Category` CHANGE `isMomo` `countsPieces` BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE `Product` CHANGE `isMomo` `countsPieces` BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE `OrderItem` CHANGE `isMomo` `countsPieces` BOOLEAN NOT NULL DEFAULT false;

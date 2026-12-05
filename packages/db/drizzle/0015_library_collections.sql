CREATE TABLE `library_collections` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`position` integer NOT NULL,
	`cover_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`cover_id`) REFERENCES `library_images`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `library_collections_name` ON `library_collections` (`name`);--> statement-breakpoint
CREATE INDEX `library_collections_position` ON `library_collections` (`position`);--> statement-breakpoint
-- One collection per distinct name the images used to share, in the order the library listed them; names that differ only in letter case become one, as new names are told apart.
INSERT INTO `library_collections` (`id`, `name`, `description`, `position`, `cover_id`, `created_at`) SELECT lower(hex(randomblob(16))), MIN(`collection`), NULL, ROW_NUMBER() OVER (ORDER BY MIN(`collection`)) - 1, NULL, MIN(`created_at`) FROM `library_images` GROUP BY lower(`collection`);--> statement-breakpoint
-- SQLite can't add a required foreign key to a table with rows, so the images move to a new table.
CREATE TABLE `__new_library_images` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`collection_id` text NOT NULL,
	`position` integer NOT NULL,
	`alt` text,
	`focus_x` real,
	`focus_y` real,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`collection_id`) REFERENCES `library_collections`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `__new_library_images` (`id`, `key`, `collection_id`, `position`, `alt`, `focus_x`, `focus_y`, `width`, `height`, `created_at`) SELECT i.`id`, i.`key`, c.`id`, ROW_NUMBER() OVER (PARTITION BY c.`id` ORDER BY i.`collection`, i.`position`, i.`created_at`) - 1, i.`alt`, i.`focus_x`, i.`focus_y`, i.`width`, i.`height`, i.`created_at` FROM `library_images` i JOIN `library_collections` c ON lower(c.`name`) = lower(i.`collection`);--> statement-breakpoint
DROP TABLE `library_images`;--> statement-breakpoint
ALTER TABLE `__new_library_images` RENAME TO `library_images`;--> statement-breakpoint
CREATE UNIQUE INDEX `library_images_key` ON `library_images` (`key`);--> statement-breakpoint
CREATE INDEX `library_images_collection` ON `library_images` (`collection_id`,`position`);
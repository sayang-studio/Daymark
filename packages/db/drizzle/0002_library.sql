CREATE TABLE `library_images` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`collection` text NOT NULL,
	`position` integer NOT NULL,
	`alt` text,
	`focus_x` real,
	`focus_y` real,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `library_images_key` ON `library_images` (`key`);--> statement-breakpoint
CREATE INDEX `library_images_collection` ON `library_images` (`collection`,`position`);
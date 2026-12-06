CREATE TABLE `deck_images` (
	`id` text PRIMARY KEY NOT NULL,
	`deck_id` text NOT NULL,
	`position` integer NOT NULL,
	`source` text NOT NULL,
	`focus_x` real,
	`focus_y` real,
	`alt` text,
	`credit` text,
	`video` text,
	FOREIGN KEY (`deck_id`) REFERENCES `decks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `deck_images_deck` ON `deck_images` (`deck_id`,`position`);
ALTER TABLE `users` ADD `must_confirm_email` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `awaiting_approval` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- Everyone already here joined under the old rules (an invitation, the first account, or open
-- sign-up that asked nobody to confirm): their addresses count as confirmed, so password links
-- keep reaching them.
UPDATE `users` SET `email_verified` = 1;

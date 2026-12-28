ALTER TABLE `guest_link` ADD `collection_id` text REFERENCES collection(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `guest_link` ADD `details` text;
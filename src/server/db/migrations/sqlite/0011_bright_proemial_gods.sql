CREATE TABLE `budget_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`kind` text NOT NULL,
	`category` integer,
	`month` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`amount` integer NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_budget_entries_group_month` ON `budget_entries` (`group_id`,`month`);--> statement-breakpoint
CREATE INDEX `idx_budget_entries_category` ON `budget_entries` (`category`);--> statement-breakpoint
CREATE INDEX `idx_budget_entries_created_by` ON `budget_entries` (`created_by`);
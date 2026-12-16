CREATE TABLE `budget_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`group_id` text NOT NULL,
	`kind` text NOT NULL,
	`category` integer,
	`title` text DEFAULT '' NOT NULL,
	`amount` integer NOT NULL,
	`start_month` text NOT NULL,
	`generated_through` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_budget_rules_group` ON `budget_rules` (`group_id`);--> statement-breakpoint
CREATE INDEX `idx_budget_rules_category` ON `budget_rules` (`category`);--> statement-breakpoint
CREATE INDEX `idx_budget_rules_created_by` ON `budget_rules` (`created_by`);--> statement-breakpoint
CREATE INDEX `idx_budget_rules_generated_through` ON `budget_rules` (`generated_through`);--> statement-breakpoint
ALTER TABLE `budget_entries` ADD `rule_id` text REFERENCES budget_rules(id) ON UPDATE no action ON DELETE set null;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_budget_entries_rule_month` ON `budget_entries` (`rule_id`,`month`) WHERE "rule_id" IS NOT NULL;
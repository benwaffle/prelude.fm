CREATE TABLE `mb_work_version` (
	`work_mbid` text PRIMARY KEY NOT NULL,
	`note` text,
	`original_mbid` text
);
--> statement-breakpoint
CREATE INDEX `mb_work_version_original_idx` ON `mb_work_version` (`original_mbid`) WHERE original_mbid is not null;
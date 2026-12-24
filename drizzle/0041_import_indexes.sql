DROP INDEX `mb_recording_credit_artist_idx`;--> statement-breakpoint
DROP INDEX `mb_release_url_type_idx`;--> statement-breakpoint
DROP INDEX `mb_work_detail_idx`;--> statement-breakpoint
CREATE INDEX `mb_work_stub_idx` ON `mb_work` (`fetched_at`,`mbid`) WHERE detail = 'stub';--> statement-breakpoint
CREATE INDEX `mb_artist_links_unread_idx` ON `mb_artist` (`mbid`) WHERE links_read_at is null;--> statement-breakpoint
CREATE INDEX `mb_artist_details_unread_idx` ON `mb_artist` (`mbid`) WHERE sort_name is null;--> statement-breakpoint
CREATE INDEX `mb_recording_stub_idx` ON `mb_recording` (`mbid`) WHERE detail = 'stub';
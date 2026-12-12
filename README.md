# MeetRecordingAutoMove

**Google Meet recording organization automated with Google Apps Script, Gmail, and Google Drive.**

Automatically detects Google Meet recording notification emails, extracts linked video files, moves them into a designated Drive folder, and renames them using a consistent date-based convention. Developed to reduce repetitive administrative work during online training operations.

## Tech stack

JavaScript · Google Apps Script · GmailApp · DriveApp · PropertiesService · ScriptApp

## How it works

1. Searches Gmail using a configurable query while excluding previously labeled threads.
2. Filters messages by configured subject keywords (all must match) and subject prefixes (any may match).
3. Extracts unique Google Drive file IDs from supported URLs in each matching email's HTML and plain-text bodies.
4. Parses a date from the subject, for example `Sep 7, 2026`.
5. Checks accessible Drive files, skipping notes and transcripts by requiring a `video/` MIME type.
6. Forms a date-based filename with an optional suffix and the existing extension.
7. Checks the destination folder for the same filename, then moves and renames the original video if absent.
8. Labels the Gmail thread as moved or checked, allowing subsequent runs to skip processed threads.

When file processing raises an error, the thread remains unlabeled for a later retry.

## Configuration

Create a Google Apps Script project, paste in [`Code.gs`](Code.gs), and open **Project Settings → Script Properties**.

| Script property | Required | Example | Description |
| --- | --- | --- | --- |
| `DESTINATION_FOLDER_ID` | Yes | `your_folder_id` | Target Drive folder ID. |
| `GMAIL_QUERY` | Yes | `from:meet-recordings-noreply@google.com newer_than:30d` | Candidate-message Gmail query; adapt to your notifications. |
| `PROCESSED_LABEL` | Yes | `Recording Automation/Checked` | Gmail label for inspected threads without recordings to move. |
| `MOVED_LABEL` | Yes | `Recording Automation/Moved` | Gmail label for successfully moved or already-existing recordings. |
| `SUBJECT_KEYWORDS` | No | `["Weekly Meeting"]` | JSON array; every keyword must appear in the subject. Defaults to `[]`. |
| `SUBJECT_PREFIXES` | No | `["Notes:", "Meeting records:"]` | JSON array of allowed prefixes. These are the defaults; `[]` disables prefix matching. |
| `RECORDING_SUFFIX` | No | `Training Cohort` | Suffix placed in parentheses after the date. |
| `RECORDING_DATE_FORMAT` | No | `MMMM d, EEEE, yyyy` | Filename date format (default shown). |
| `TRIGGER_HOUR` | No | `3` | Daily trigger hour, 0–23, in the script timezone; default 3. |

**Example output:** `September 7, Monday, 2026 (Training Cohort).mp4`

The two Gmail labels must be different. `SUBJECT_KEYWORDS` and `SUBJECT_PREFIXES` must be valid JSON arrays, not comma-separated strings.

## Setup and execution

1. Create a project at [Google Apps Script](https://script.google.com/) and paste the repository's `Code.gs` into it.
2. Set the Script Properties above and verify the project's timezone.
3. Run `testEmailDetection()` and inspect the logs for `MATCH` and `SKIP`. This does **not** modify files or Gmail labels.
4. Test `checkForMeetRecordings()` against a controlled folder and matching message. **This function moves and renames actual Drive files.**
5. After successful validation, run `installDailyTrigger()` to schedule daily checks; rerun it after changing `TRIGGER_HOUR`.

Authorize the requested Google services on initial execution. The trigger runs using the account that installed it, which needs sufficient permissions to access and move source recordings. Google schedules daily Apps Script triggers within a time window rather than at an exact minute.

## Operational considerations

- **Duplicate handling:** Checks for an identical target *filename*, not duplicate file contents. An unrelated recording with the same name may be treated as already present.
- **Thread-level processing:** Gmail labels are applied to entire threads. New messages added to previously labeled threads may not be processed.
- **One video per email:** The code returns after the first successfully processed (or already-existing) video linked in a matching message.
- **Unsupported subjects:** If the subject has no date in the supported English `Sep 7, 2026` format, the message is marked checked without moving a file.
- **Retry behavior:** Drive access failures are logged and leave the thread unlabeled so a later run can retry.
- **Move behavior:** Uses `moveTo()` on the original video, not a copy. Test with noncritical recordings and confirm folder permissions first.

## Background

Created during a **Technical Community Officer internship at Edukasyon.ph**, supporting Google Workspace administration for online training sessions. The reusable version demonstrates email parsing, cross-service automation, file operations, configurable workflows, scheduling, and retry-aware processing.

## License

See [LICENSE](LICENSE).

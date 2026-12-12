
/**
 * Google Meet Recording Automation
 *
 * Automatically detects Google Meet recording emails,
 * extracts video recordings, and moves them into a
 * configured Google Drive folder.
 *
 * Configuration is managed through Script Properties.
 */


/**
 * Loads and validates configuration from Script Properties.
 */
function getConfig() {
  const properties = PropertiesService
    .getScriptProperties()
    .getProperties();

  const required = [
    'DESTINATION_FOLDER_ID',
    'GMAIL_QUERY',
    'PROCESSED_LABEL',
    'MOVED_LABEL'
  ];

  for (const key of required) {
    if (!properties[key]?.trim()) {
      throw new Error(
        `Missing required script property: ${key}`
      );
    }
  }

  const triggerHour = Number(
    properties.TRIGGER_HOUR || '3'
  );

  if (
    !Number.isInteger(triggerHour) ||
    triggerHour < 0 ||
    triggerHour > 23
  ) {
    throw new Error(
      'TRIGGER_HOUR must be an integer between 0 and 23.'
    );
  }

  if (
    properties.PROCESSED_LABEL === properties.MOVED_LABEL
  ) {
    throw new Error(
      'PROCESSED_LABEL and MOVED_LABEL must be different.'
    );
  }

  return {
    DESTINATION_FOLDER_ID:
      properties.DESTINATION_FOLDER_ID,

    GMAIL_QUERY:
      properties.GMAIL_QUERY,

    SUBJECT_KEYWORDS:
      parseStringArray(
        properties.SUBJECT_KEYWORDS || '[]',
        'SUBJECT_KEYWORDS'
      ),

    SUBJECT_PREFIXES:
      parseStringArray(
        properties.SUBJECT_PREFIXES ||
          '["Notes:", "Meeting records:"]',
        'SUBJECT_PREFIXES'
      ),

    PROCESSED_LABEL:
      properties.PROCESSED_LABEL,

    MOVED_LABEL:
      properties.MOVED_LABEL,

    RECORDING_SUFFIX:
      properties.RECORDING_SUFFIX || '',

    RECORDING_DATE_FORMAT:
      properties.RECORDING_DATE_FORMAT ||
        'MMMM d, EEEE, yyyy',

    TRIGGER_HOUR: triggerHour
  };
}


/**
 * Parses and validates a JSON array of strings.
 */
function parseStringArray(value, propertyName) {
  let parsed;

  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error(
      `${propertyName} must be a valid JSON array.`
    );
  }

  if (
    !Array.isArray(parsed) ||
    !parsed.every(
      item =>
        typeof item === 'string' &&
        item.trim().length > 0
    )
  ) {
    throw new Error(
      `${propertyName} must be an array of non-empty strings.`
    );
  }

  return parsed;
}


/**
 * Main function.
 *
 * Finds unprocessed recording emails, moves recordings,
 * and labels successfully processed threads.
 */
function checkForMeetRecordings() {
  const config = getConfig();

  const destinationFolder =
    DriveApp.getFolderById(
      config.DESTINATION_FOLDER_ID
    );

  const checkedLabel =
    getOrCreateLabel(config.PROCESSED_LABEL);

  const movedLabel =
    getOrCreateLabel(config.MOVED_LABEL);

  const query =
    `${config.GMAIL_QUERY}` +
    ` -label:"${config.PROCESSED_LABEL}"` +
    ` -label:"${config.MOVED_LABEL}"`;

  const threads = GmailApp.search(query);

  if (threads.length === 0) {
    console.log(
      'No unchecked recording emails found.'
    );
    return;
  }

  console.log(
    `Found ${threads.length} candidate thread(s).`
  );

  for (const thread of threads) {
    const messages = thread.getMessages();

    let threadChecked = false;
    let threadMoved = false;
    let threadFailed = false;

    for (const message of messages) {
      if (!isRecordingEmail(message, config)) {
        continue;
      }

      console.log(
        `Processing: ${message.getSubject()}`
      );

      try {
        const result = processRecordingEmail(
          message,
          destinationFolder,
          config
        );

        if (result.status === 'CHECKED') {
          threadChecked = true;
        }

        if (result.status === 'MOVED') {
          threadMoved = true;
        }

      } catch (error) {
        threadFailed = true;

        console.error(
          `Failed processing "${message.getSubject()}":`,
          error
        );
      }
    }

    // Leave failed threads unlabeled for future retries.
    if (threadFailed) {
      continue;
    }

    if (threadMoved) {
      thread.addLabel(movedLabel);

      console.log(
        `Marked thread as moved: ${config.MOVED_LABEL}`
      );

    } else if (threadChecked) {
      thread.addLabel(checkedLabel);

      console.log(
        `Marked thread as checked: ${config.PROCESSED_LABEL}`
      );
    }
  }
}


/**
 * Checks whether an email matches the configured
 * subject keywords and prefixes.
 */
function isRecordingEmail(message, config) {
  const subject = normalizeText(
    message.getSubject()
  );

  const matchesKeywords =
    config.SUBJECT_KEYWORDS.every(
      keyword =>
        subject.includes(normalizeText(keyword))
    );

  const matchesPrefix =
    config.SUBJECT_PREFIXES.length === 0 ||
    config.SUBJECT_PREFIXES.some(
      prefix =>
        subject.startsWith(normalizeText(prefix))
    );

  return matchesKeywords && matchesPrefix;
}


/**
 * Processes a recording email.
 *
 * CHECKED:
 *   No recording needs to be moved.
 *
 * MOVED:
 *   A recording was successfully moved or already
 *   exists in the destination folder.
 */
function processRecordingEmail(
  message,
  destinationFolder,
  config
) {
  const combinedBody =
    message.getBody() +
    '\n' +
    message.getPlainBody();

  const fileIds =
    extractDriveFileIds(combinedBody);

  if (fileIds.length === 0) {
    console.log(
      `No Google Drive links found in "${message.getSubject()}".`
    );

    return { status: 'CHECKED' };
  }

  const recordingDate =
    extractDateFromSubject(
      message.getSubject()
    );

  if (!recordingDate) {
    console.log(
      `Could not extract recording date: ${message.getSubject()}`
    );

    return { status: 'CHECKED' };
  }

  const formattedDate =
    formatRecordingName(
      recordingDate,
      config
    );

  const newBaseName =
    config.RECORDING_SUFFIX
      ? `${formattedDate} (${config.RECORDING_SUFFIX})`
      : formattedDate;

  console.log(
    `Target recording name: ${newBaseName}`
  );

  let fileAccessError = false;

  for (const fileId of fileIds) {
    try {
      const sourceFile =
        DriveApp.getFileById(fileId);

      const originalName =
        sourceFile.getName();

      const mimeType =
        sourceFile.getMimeType();

      console.log(
        `Checking: ${originalName} (${mimeType})`
      );

      // Ignore notes, transcripts, and other artifacts.
      if (!mimeType.startsWith('video/')) {
        console.log(
          `Ignoring non-video artifact: ${originalName}`
        );
        continue;
      }

      const extension =
        getFileExtension(originalName);

      const newFileName =
        extension
          ? `${newBaseName}.${extension}`
          : newBaseName;

      console.log(
        `Recording found: ${originalName}`
      );

      console.log(
        `Target filename: ${newFileName}`
      );

      // Prevent duplicate recordings.
      if (
        destinationAlreadyContains(
          destinationFolder,
          newFileName
        )
      ) {
        console.log(
          `Recording already exists: ${newFileName}`
        );

        return { status: 'MOVED' };
      }

      // Move the original recording.
      sourceFile.moveTo(destinationFolder);

      // Rename the recording.
      sourceFile.setName(newFileName);

      console.log(
        `SUCCESS: Moved recording as "${newFileName}"`
      );

      console.log(
        `Moved file URL: ${sourceFile.getUrl()}`
      );

      return { status: 'MOVED' };

    } catch (error) {
      fileAccessError = true;

      console.error(
        `Could not process Drive file ${fileId}:`,
        error.message
      );
    }
  }

  // Retry inaccessible files during a future execution.
  if (fileAccessError) {
    throw new Error(
      'One or more Drive files could not be processed.'
    );
  }

  console.log(
    'Google Drive links were found, but no video recording was found.'
  );

  return { status: 'CHECKED' };
}


/**
 * Extracts a date from a Google-generated email subject.
 *
 * Example:
 * Meeting records: "Weekly Meeting" Sep 7, 2026
 */
function extractDateFromSubject(subject) {
  const normalized = normalizeText(subject);

  const match = normalized.match(
    /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2}),\s+(\d{4})\b/i
  );

  if (!match) {
    return null;
  }

  const monthNames = {
    jan: 0,
    feb: 1,
    mar: 2,
    apr: 3,
    may: 4,
    jun: 5,
    jul: 6,
    aug: 7,
    sep: 8,
    oct: 9,
    nov: 10,
    dec: 11
  };

  const month =
    monthNames[match[1].toLowerCase()];

  const day = parseInt(match[2], 10);
  const year = parseInt(match[3], 10);

  const date = new Date(year, month, day);

  // Reject invalid calendar dates.
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month ||
    date.getDate() !== day
  ) {
    return null;
  }

  return date;
}


/**
 * Formats a recording date using the configured
 * date format and the script's timezone.
 */
function formatRecordingName(date, config) {
  return Utilities.formatDate(
    date,
    Session.getScriptTimeZone(),
    config.RECORDING_DATE_FORMAT
  );
}


/**
 * Gets the file extension.
 *
 * Example:
 * "Meeting recording.mp4" -> "mp4"
 */
function getFileExtension(fileName) {
  const lastDot = fileName.lastIndexOf('.');

  if (lastDot === -1) {
    return '';
  }

  return fileName.substring(lastDot + 1);
}


/**
 * Extracts unique Google Drive file IDs from text.
 */
function extractDriveFileIds(text) {
  const ids = new Set();

  const patterns = [
    // https://drive.google.com/file/d/FILE_ID/view
    /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/g,

    // https://drive.google.com/open?id=FILE_ID
    /drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/g,

    // https://drive.google.com/uc?id=FILE_ID
    /drive\.google\.com\/uc\?(?:[^"'&]*&)*id=([a-zA-Z0-9_-]+)/g
  ];

  for (const pattern of patterns) {
    let match;

    while ((match = pattern.exec(text)) !== null) {
      ids.add(match[1]);
    }
  }

  return Array.from(ids);
}


/**
 * Checks whether a file with the same name already
 * exists in the destination folder.
 */
function destinationAlreadyContains(
  destinationFolder,
  fileName
) {
  return destinationFolder
    .getFilesByName(fileName)
    .hasNext();
}


/**
 * Normalizes whitespace in Google-generated subjects,
 * including non-breaking spaces.
 */
function normalizeText(text) {
  return text
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}


/**
 * Gets or creates a Gmail label.
 */
function getOrCreateLabel(labelName) {
  let label =
    GmailApp.getUserLabelByName(labelName);

  if (!label) {
    label = GmailApp.createLabel(labelName);

    console.log(
      `Created Gmail label: ${labelName}`
    );
  }

  return label;
}


/**
 * Tests email detection without moving files
 * or applying Gmail labels.
 */
function testEmailDetection() {
  const config = getConfig();

  const threads =
    GmailApp.search(config.GMAIL_QUERY);

  console.log(
    `Testing ${threads.length} candidate thread(s).`
  );

  for (const thread of threads) {
    for (const message of thread.getMessages()) {
      const subject =
        normalizeText(message.getSubject());

      const status =
        isRecordingEmail(message, config)
          ? 'MATCH'
          : 'SKIP';

      console.log(`${status}: ${subject}`);
    }
  }
}


/**
 * Installs a daily trigger using the configured hour.
 *
 * Run once manually, or whenever TRIGGER_HOUR changes.
 * Existing triggers for the main function are removed
 * to prevent duplicate scheduled executions.
 */
function installDailyTrigger() {
  const config = getConfig();

  const triggers =
    ScriptApp.getProjectTriggers();

  for (const trigger of triggers) {
    if (
      trigger.getHandlerFunction() ===
      'checkForMeetRecordings'
    ) {
      ScriptApp.deleteTrigger(trigger);
    }
  }

  ScriptApp
    .newTrigger('checkForMeetRecordings')
    .timeBased()
    .everyDays(1)
    .atHour(config.TRIGGER_HOUR)
    .inTimezone(Session.getScriptTimeZone())
    .create();

  console.log(
    `Daily trigger installed for hour ${config.TRIGGER_HOUR}:00.`
  );
}

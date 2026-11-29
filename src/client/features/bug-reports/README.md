# Bug reports

`BugReportForm` is the Report a bug page (`#report-bug`), opened from a Settings row for members with or without a profile photo. It has one text field (up to 2,000 characters), lists what is sent with the report, and confirms with “Report sent” and a copy of the text. The report ID is generated in the browser and reused for retries until a send succeeds, so a retry after a lost response cannot send twice. The server owns validation, the daily limit, and email delivery; see the [server feature](../../../server/features/bug-reports/README.md).

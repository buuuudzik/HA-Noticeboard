# Noticeboard for Home Assistant

[Polski](README.pl.md)

A shared board for shift schedules, announcements and upcoming deadlines. Pin a note, collect several PDF schedules in one place or highlight your own shifts directly on a photo or PDF page.

[![Add Noticeboard to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fbuuuudzik%2FHA-Noticeboard)

[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/buuuudzik)

## Screenshots

A sample board with active schedules, a marked-up photo, a notice and a place ready for the next upload.

![Noticeboard with a report deadline, PDF rota, highlighted photo and announcements](screenshots/en/board.png)

<details>
<summary>PDF highlighting and deadlines</summary>

![Two translucent highlights on a PDF rota, with editing and export controls](screenshots/en/pdf-highlighter.png)

![Continuous document view showing successive PDF pages and the saved scroll-position control](screenshots/en/continuous-scroll.png)

![Now displaying the notices scheduled for the current time](screenshots/en/now.png)

![Deadlines view with active, upcoming and completed tasks](screenshots/en/deadlines.png)

</details>

## Install

1. On Home Assistant OS with Supervisor, open the repository button above. You can also add `https://github.com/buuuudzik/HA-Noticeboard` from the app store’s repository menu.
2. Install and start **Noticeboard**. Open the web UI or show it in the Home Assistant sidebar.
3. Choose **Board** to add your first place, or open **Guide** for an in-app walkthrough. Noticeboard follows Home Assistant’s language when it is English, Polish or German. It falls back to English. You can override the language in **Settings**.

For a local installation, copy the inner `noticeboard` directory (the one containing `config.yaml`) to the Supervisor `addons` directory. Refresh the app store to see it under local apps.

## Set up the board

1. Choose **Add a place**. Name it and select a column and position. Start with a text note or leave space for a file.
2. Drop a file onto the card, choose it from your device or use **Camera** on a phone. A place can hold one photo, Word, Excel or UTF-8 text file, or up to 12 PDFs. The maximum upload size is 40 MB per file. PDF, Word, Excel and TXT documents are displayed as ordered page images. The original files remain downloadable.
3. Edit a place to choose **Page by page** or **Continuous scroll**. In the scroll view, **Save scroll position** remembers the file, page and position within it. With several PDFs, choose the one to show on the board and select **Set as current**. With one PDF, move to the relevant page and choose **Save as opening page**.
4. Choose **Highlight** on a photo or a document page. Draw with your finger or mouse, then save. Markings are stored per page without changing the source. **Save marked image** downloads a PNG with the overlay applied.
5. Use **Read note** for a read-only view. **Write a note** opens the editor and asks before discarding unsaved changes. Use the card menu to mark content outdated or clear the place. Clearing keeps its title, position and most recent format. You can replace it with a different supported format next time.

**Automatically highlight text in PDFs** is available when editing a board item. Enter one phrase per line. Use **Settings → Global PDF highlights** to apply phrases to every PDF on the board. Matches appear as you browse the item’s PDFs, including in fullscreen and scroll mode. Scanned pages need a searchable text layer.

## Show notices in Now

In a place’s editor, open **Show in Now**. Set a daily schedule, selected weekdays, a range of days in the month or a date range in the year. You can also limit the hours. To show a rota every Thursday, select **Selected weekdays** and Thursday. For a shift from Thursday at 22:00 until Friday at 06:00, assign Thursday and enter those hours. Empty and outdated places remain on **Board** and stay out of **Now**.

## Add a deadline

Create a one-time task with dates for when it appears and when it is due. For a monthly task such as **Print the report**, set a start day of **30** and a due day of **6**. It appears on day 30 and is due on day 6 of the next month. Shorter months use their last day. Unfinished tasks stay visible after their deadline. Marking one occurrence done keeps the recurring rule in place.

## Data

Slots, files, markings and deadline completion are stored in the app’s `/data` directory. All users with access to the Noticeboard panel can edit the board. The app runs through Home Assistant Ingress and renders previews locally.

## Development

Build from the repository root with `docker build -t ha-noticeboard ./noticeboard`. To run the integration tests in the same image:

```sh
node --test tests/schedule.test.mjs
docker run --rm -v "$PWD/tests:/tests:ro" ha-noticeboard python /tests/test_noticeboard.py
```

In a document preview, tap the full-screen icon in the top-right corner of the preview. Pinch with two fingers or use the zoom buttons, then swipe to pan the page. **Previous highlight** and **Next highlight** jump to saved highlights, including across pages and files. Open **File order** to move documents up or down. The **−** and **+** page buttons follow that order across file boundaries.

In the PDF or photo preview, open **Edit → Edit curtains**, then choose **Cover from top** or **Cover from bottom**. Drag the handles to set the visible area. When the lines meet, the moving line pushes the other one to leave at least 5% of the page visible. Noticeboard saves the positions for each page when you release the handle. A deadline can include a local due time and an estimated duration. The board and deadline list show the time remaining and an in-app alert when it is time to start.

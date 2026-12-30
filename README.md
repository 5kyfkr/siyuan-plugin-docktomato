[简体中文](README_zh_CN.md)

# Dock Tomato

Dock Tomato is a Pomodoro timer and focus stopwatch for SiYuan. Start from the status bar, a task block, or a database cell. Review sessions on a timeline, manage reminders, play background audio, and synchronize timer state across devices. A floating timer is available on desktop and mobile.

![Dock Tomato preview](preview.png)

## 2.5.8 Release notes

- **More reliable recurring task reminders**
  - Fixed recurring task reminders sometimes reporting that they could not be marked complete while Task Horizon was loading, reloading, or advancing to a new occurrence. Dock Tomato now waits for the reminder bridge to become ready and retries with the latest state without completing the next occurrence by mistake.
  - Fixed undoing a completed **Follow task** reminder sometimes reporting failure until Task Horizon was opened. Undo now waits for the restore bridge to become ready and retries once with the latest reminder context. A task that has already been restored is reported as successful even if its local receipt is cleaned up in the background.

<details>
<summary>Previous updates (click to expand)</summary>

## 2.5.7 Release notes

- **Live focus goal ring**
  - Today's goal now includes saved focus records together with the current focus segment. During Pomodoro and stopwatch focus, the ring and hover details update every minute without waiting for the session to end.
  - Paused time and breaks do not add progress, and History statistics still use saved records.

## 2.5.6 Release notes

- Fixed clicking **Done** on a task reminder sometimes reporting that it could not be marked complete until the reminder was saved again. Dock Tomato now retries once with the latest reminder state, without re-saving, and won't mark another time slot or the next task occurrence by mistake.
- Fixed repeated task-attribute sync attempts and pending-update notices after a linked block was deleted at the end of a timer session. Dock Tomato now stops retrying and keeps the focus record.

## 2.5.5 Release notes

- **New daily goal progress ring**
  - The desktop status bar now shows a ring next to the timer by default. It closes and displays a check mark when you reach your goal. To hide the ring, choose **General → Desktop → Daily goal in the status bar → On hover only**.
  - In either mode, hover over the timer to see a progress bar, focus hours (e.g. 1.5 of 3 hours), and a percentage that can exceed 100%.
- The status bar and History now calculate daily progress the same way. Fixed rounding that could show 100% before you reached your goal.

## 2.5.4 Release notes

- **Faster startup and live refresh**
  - Settings, reminders, background playlists, and history now refresh in place when their files change, without reloading the plugin, so startup loading is faster.
  - Open dialogs and unsaved local edits are kept, and timer sync applies only newer remote state.
- Fixed enabling sync after starting with it off, and stale reminder settings after saving.

## 2.5.3 Release notes

- **Recurring reminders and completion history**
  - For **Follow task** reminders, the **Completed** list now includes completions from Task Horizon. Each occurrence shows the actual completion time alongside all scheduled reminder times in one entry.
  - You can still review the last 30 completions after changing a standalone repeat rule or switching repeat modes. Deleting all **Follow task** reminders keeps the task’s due date and repeat rule.
- Repeat progress now shows the current occurrence. Fixed old notifications affecting later occurrences and reminders firing after a one-time task was completed early.
- Failed task updates retry automatically. If retries keep failing, a message confirms that your focus session has been saved.

## 2.5.2 Release notes

- **Redesigned history**
  - Pick a date in the sidebar calendar to see its records. Switch between bar and line charts for the last 7, 30 or 90 days, or the last 30 days with records.
  - Daily, weekly and monthly tables now show goal progress based on both Pomodoro and stopwatch time. Compare focus and breaks by group in Routine statistics.
  - Use **Exact times** in Daily records to enter start and end times. The editor checks for overlaps before saving.
- **Redesigned Pomodoro settings**
  - General settings are grouped by purpose and device. Preview timeline changes live. Unapplied range and size changes survive tab switches, and you’ll be prompted before discarding them.
- Improved narrow-screen layouts and timeline animations. Fixed weekly date shifts in some time zones, a missing time indicator after range changes, and alerts playing at zero volume.

## 2.5.1 Release notes

- **Remember your focus period filter**
  - When you reopen history, Focus statistics restores your last selection of **All time** or a focus period group.
- **Redesigned day summary**
  - See focus time, session count, breaks, and distractions at a glance, with a breakdown of Pomodoros, stopwatch sessions, and linked tasks.
- Updated history record colors and moved **Timeline settings** beside **Pomodoro settings** in the top-right corner.
- Fixed the Routine statistics pie chart legend being clipped on narrow screens.

## 2.5.0 Release notes

- **Redesigned history and statistics**
  - New history shell with a narrower sidebar and compact header, shared by Focus statistics, Routine statistics, and daily records. It follows the active SiYuan theme and adapts to desktop and mobile.
  - The sidebar date field now opens the native date picker and prevents accidental manual edits.
  - Focus statistics adds a 30-day insights strip: today's focus time, best focus day, longest streak, average session, and 30-day goal progress. **View that day** opens the matching daily records.
  - The 30-day chart now aligns its target line with the axis ticks and adds horizontal guides.
  - Daily records show the day summary above the record list, with clearer record icons and previous/next date navigation.
  - Monthly, weekly, and daily tables expand to full height; pagination sits beside the table title.
- Streamlined the statistics filter bar, header, and content spacing for a denser layout.
- Fixed chart target/axis misalignment, history date sorting, and narrow-screen layout issues.

## 2.4.9 Release notes

- The desktop floating timer remembers its last position and restores it after SiYuan restarts.

## 2.4.8 Release notes

- Fixed compatibility with remote SiYuan kernels. Clicking a date in **Daily details** now opens that day’s records, and **Refresh page** works if **Focus period settings** fails to render.

## 2.4.7 Release notes

- Fixed Dock Tomato failing to load with a remote SiYuan kernel.
- Prevented an early completion from advancing a standalone recurring reminder twice on the same day when its next cycle has the same scheduled time. Dock Tomato now shows that the completion was already recorded.
- Made standalone reminder completion more responsive and reliable when notification sync runs slowly or reminder records refresh in the background.
- Improved startup by canceling pending script loads on unload and timing out stalled loads.

## 2.4.6 Release notes

- **New postponement options for recurring tasks**
  - With Task Horizon 3.5.9, change a recurring task’s due date in a **Follow task** reminder and choose **This occurrence only** or **This and future occurrences**.
- Improved the reminder editor to show options for the selected repeat mode and warn when there is no upcoming reminder.
- Improved reminder refresh to use current task dates and reduce stale or duplicate mobile notifications.
- Improved cross-device syncing of standalone reminder completions, undos, skips, and deletions in unencrypted notebooks. Old reminder activity records are cleaned up annually.
- Fixed lunar reminder scheduling in short and leap months, and daily reminder dates across daylight saving time changes.
- Fixed submenu arrow alignment in the document tree context menu.

## 2.4.5 Release notes

- **Improved: Timer reminder saving**
  - Reminder writes are serialized and verified after the transaction is flushed, reducing lost updates and save failures during rapid edits or device sync.
  - Follow-task reminders refresh their task-date context so reminder schedules stay aligned with task state.

## 2.4.4 Release notes

- Improved: Task search now filters out completed tasks and shows up to 10 unfinished matches.

## 2.4.3 Release notes

- **New task search and linking**
  - Open **Link task** from the timer menu and search Task Horizon by task or document name. You can change or clear the link while the timer is running.
- **New drag-and-drop task linking**
  - Drag a single task from Task Horizon onto the status bar timer to link it or replace the current link. A prompt shows what the drop will do.
- Improved cross-device syncing of task links and how timer records are assigned when a session ends.

## 2.4.2 Release notes

- Improved: Overdue reminders dated today show “Today” in the notification popup and reminder dock.

## 2.4.1 Release notes

- **Improved: Task Horizon integration**
  - Edit timer record types, change or remove task links in the calendar, and undo changes. Statistics reflect the updated type and task.
  - Refresh linked views after record changes; preserve neighboring records when only the type or task changes, and prevent stale edits from overwriting updated task links.
- Fixed: Time zone offsets causing incorrect month grouping or labels in monthly statistics.

## 2.4.0 Release notes

- **Added: Task Horizon vertical calendar timeline integration**
  - View, add, and adjust timer records in the vertical calendar timeline. Link added records to tasks and undo additions or edits.
  - Convert schedules into focus records. Conversions and time changes trim or split overlapping records, preserving uncovered portions.
- Improved: Prevent duplicate conversions and keep undo from overwriting later changes; protect running timers and records being saved.

## 2.3.9 Release notes

- **Added: English interface (i18n)**
  - English and Simplified Chinese across timers, the timeline, reminders, history and statistics, audio, settings, and desktop / mobile floating timers.
  - Choose **Follow SiYuan / 简体中文 / English** under **General → Interface language**, then click **Reload interface**. The choice syncs with plugin settings; custom names and content are preserved.
- Improved: Settings tabs scroll horizontally for small screens and longer English labels.
- Improved: Expanded English documentation and translation guidance; improved cross-platform packaging and language resource checks.

See the [Chinese release history](README_zh_CN.md) for 2.3.8 and earlier.

</details>

## Install or update

Requires SiYuan 3.8.1 or later.

- **Marketplace:** open SiYuan Settings → Marketplace → Plugins, search for **Dock Tomato** (底栏番茄钟), install it, and enable it.
- **Manual installation:** extract `package.zip` from a [release](https://github.com/5kyfkr/siyuan-plugin-docktomato/releases) into `{workspace}/data/plugins/siyuan-plugin-docktomato/`, then restart SiYuan.

Keep the plugin folder name when updating. Both languages use the same plugin identity, settings, and history.

## Interface language

Open **Dock Tomato settings → General → System & data → Interface language** and choose **Follow SiYuan**, **简体中文**, or **English**. Click **Reload interface** after saving to apply the choice. Unsupported SiYuan languages fall back to English.

The choice is saved in synchronized plugin settings and shared across devices. Follow SiYuan uses each device's SiYuan language. Allow SiYuan to sync before reloading another device. Task titles, custom routine and group names, notes, attribute names, stored dates, and time zones keep their original meaning.

## Start timing

1. Open the timer from the desktop status bar or the mobile document header.
2. Choose a Pomodoro duration, a focus stopwatch, or a break. Set default durations and quick presets under **General → Timers**.
3. Pause, resume, or finish from the timer controls. Record a distraction when needed; extending a Pomodoro by one minute is configurable.
4. Use a block or database menu to start a timer linked to a task.

The ring next to the timer tracks today's recorded Pomodoro and stopwatch time together with the current focus segment. The ring and hover details update every minute during focus. Breaks and paused time do not add progress. History statistics continue to use saved records. To change the default 3-hour goal, open **View history → Display preferences → Focus goal (hours)**. To see progress only when hovering over the timer, choose **General → Desktop → Daily goal in the status bar → On hover only**.

Desktop settings control the floating window's visibility, style, color mode, opacity, and size. Mobile provides a draggable floating timer. Closing a floating window keeps the timer running.

### Linked task attributes

**Task blocks → Accumulate focus time on task blocks** controls whether the plugin writes to linked tasks. Depending on your settings, it adds focus time in hours (`custom-tomato-time`) or minutes (`custom-tomato-minutes`) and completed Pomodoros (`custom-tomato-count`). Estimates (`custom-tomato-estimate-count`) are set separately and do not increase with time. These are the default attribute names.

Turning this off stops writes to all four attributes. Existing values, timers, task links and history are unaffected.

## Timeline, routines, and history

The bottom timeline shows focus, breaks, and routine activities. Add routine buttons, assign groups, change their order, and optionally link them to blocks.

**Timeline** settings are grouped into **Time range**, **Colors & effects**, **Size & labels**, and **Lumina integration**. Choose **Apply range & size** after changing visible or hidden hours, tick interval, height, opacity, or the desktop expansion area. Switching categories keeps your draft. Closing the window lets you discard it or keep editing. Colors and effects apply immediately and are not reverted when you discard a draft.

Open **History & statistics** to switch between three views. The desktop sidebar shows a monthly calendar and today's goal. On mobile, navigation and the edit switch move to the top.

- **Focus statistics** filters by all time or a configured focus period. The trend covers 7, 30 or 90 calendar days or the last 30 recorded days. Daily, weekly and monthly tables retain the full filtered history. Goal progress combines Pomodoro and stopwatch time and divides it by the current daily goal multiplied by the number of calendar days. The current week and month count only days through today.
- **Routine statistics** compares focus, breaks and unrecorded time for preset or custom dates. Expand a group to inspect its routines. Excluding unrecorded time also adjusts the percentages.
- **Daily records** lets you select an empty day. Selecting a gap in the overview positions the editor without adding a record. Use **Add record** or **Edit mode**, choose a routine and duration, then click empty slots to add records. Use **Exact times** for explicit start and end times. Idle records are excluded from totals. Drag a record or its edges to adjust the interval. Undo restores the last drag on that day.

To adjust the timeline, open **Pomodoro settings** in the header and select **Timeline**. Display preferences include the daily goal, filters, grouping and deletion confirmation. The More menu offers ICS export and clearing history. Back up history first: deleting a day also removes records hidden by filters.

## Reminders

Use a block or database menu to add a reminder. The reminder dock groups upcoming, overdue, and completed reminders. Standalone reminders have their own repeat schedule; task-linked reminders can follow Task Horizon's task schedule.

Reminder settings control SiYuan dialogs, system notifications, sound, and supported WeChat delivery. Availability depends on the client and notification permissions. WeChat delivery sends task titles and times to SiYuan's cloud; enabling it asks for confirmation.

Automatic title date recognition retains its Chinese vocabulary and supported numeric formats. Selecting English does not add an English natural-language date parser. Use the date and time controls for unambiguous scheduling.

## Audio and appearance

Audio settings support completion sounds, background audio, uploaded files, and a focus playlist. Choose playlist repeat or repeat-one playback, adjust volume, and test tracks. Focus and break audio have separate settings.

Appearance settings control themes, colors, indicators, and optional animations. Task block settings control accumulated focus-time and Pomodoro-count attributes.

## Synchronization and integrations

Enable timer synchronization under **Sync** to continue sessions across devices. SiYuan synchronizes workspace files; changes may take time to reach another device. Configure automatic SiYuan sync and task-link synchronization separately.

Dock Tomato works independently. Optional integrations include Task Horizon for task timing and reminders, Lumina for journal entries, and third-party focus plugins. Enable and configure each integration you use. Task Horizon and Dock Tomato have independent language choices.

Settings and history live under `data/storage/petal/siyuan-plugin-docktomato/` in the workspace. Existing legacy data migration and history storage behavior are retained. Back up your workspace before moving or importing data.

## Support and translations

- [Report a bug or request a feature](https://github.com/5kyfkr/siyuan-plugin-docktomato/issues)
- [Releases](https://github.com/5kyfkr/siyuan-plugin-docktomato/releases)
- [Full Chinese guide and previous updates](README_zh_CN.md)
- QQ community: **758666272**; discussion is primarily in Chinese.

Include the plugin and SiYuan versions, device type, reproduction steps, and relevant screenshots in bug reports. Remove private task content.

Edit translations directly in `i18n/en.json` and `i18n/zh-CN.json`. See the [translation maintenance guide](https://github.com/5kyfkr/siyuan-plugin-docktomato/blob/main/docs/i18n.md). Update both README files when changing user workflows or settings.
